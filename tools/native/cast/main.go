// Native media controls for Ownice. The browser owns
// decoding. Neither the SOAP nor Cast endpoint fetches sender-supplied URLs.
package main

import (
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

type command struct {
	ID     uint64    `json:"id"`
	Action string    `json:"action"`
	URL    string    `json:"url,omitempty"`
	Backup string    `json:"backup,omitempty"`
	Dash   *dashPair `json:"dash,omitempty"`
	Time   float64   `json:"time"`
}
type result struct {
	Width      int     `json:"width,omitempty"`
	Height     int     `json:"height,omitempty"`
	Backup     bool    `json:"backup,omitempty"`
	MediaError int     `json:"mediaError,omitempty"`
	ID         uint64  `json:"id"`
	State      string  `json:"state"`
	Position   float64 `json:"position"`
	Duration   float64 `json:"duration"`
	Loaded     float64 `json:"loaded,omitempty"`
	Volume     int     `json:"volume,omitempty"`
	Mute       int     `json:"mute,omitempty"`
}

// Serialize changes across both protocols. A late ack must never complete
// the next command after a timeout or a browser reconnect.
type player struct {
	nva                  nvaMedia
	track                dlnaTrack
	live                 *liveReceiver
	settings             atomic.Pointer[receiverSettings]
	mu                   sync.Mutex
	media, origin, token string
	commands             chan command
	acks                 chan result
	serial               uint64
	owner                string
	session              int
}

func newPlayer(media, token string) (*player, error) {
	u, err := url.Parse(media)
	if err != nil || !u.IsAbs() || u.Host == "" || u.User != nil || u.Fragment != "" ||
		(u.Scheme != "http" && u.Scheme != "https") || len(token) < 32 {
		return nil, errors.New("expected an exact HTTP(S) media URL and a private player token")
	}
	p := &player{media: media, origin: u.Scheme + "://" + u.Host, token: token,
		commands: make(chan command), acks: make(chan result)}
	p.settings.Store(&receiverSettings{Name: "Tesla Cast", AirPlay: true, Miracast: true, Cast: true, DLNA: true, Automatic: true})
	return p, nil
}

func (p *player) browser(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != p.origin {
		http.Error(w, "origin", 403)
		return
	}
	h := w.Header()
	h.Set("Access-Control-Allow-Origin", p.origin)
	h.Set("Cache-Control", "no-store")
	h.Set("Access-Control-Allow-Headers", "X-Player")
	h.Set("Access-Control-Allow-Methods", "GET, POST")
	if r.Method == "OPTIONS" {
		w.WriteHeader(204)
		return
	}
	if r.Header.Get("X-Player") != p.token {
		http.Error(w, "player", 403)
		return
	}
	if p.live != nil {
		if r.URL.Path == "/mirror" && r.Method == "GET" {
			if !p.settings.Load().Miracast {
				w.WriteHeader(http.StatusConflict)
				return
			}
			p.live.stream(w, r)
			return
		}
		if r.URL.Path == "/receiver" {
			p.selectReceiver(w, r)
			return
		}
	}
	if r.URL.Path == "/receiver" {
		p.receiver(w, r)
		return
	}
	switch r.Method {
	case "GET":
		select {
		case c := <-p.commands:
			h.Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(c)
		case <-time.After(10 * time.Second):
			w.WriteHeader(204)
		case <-r.Context().Done():
		}
	case "POST":
		var ack result
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&ack) != nil {
			http.Error(w, "ack", 400)
			return
		}
		select {
		case p.acks <- ack:
			w.WriteHeader(204)
		case <-time.After(time.Second):
			http.Error(w, "expired", 409)
		case <-r.Context().Done():
		}
	default:
		w.WriteHeader(405)
	}
}

var idle = result{State: "IDLE"}
var invalid = errors.New("invalid session or media")

// Caller holds mu across the entire protocol action, including autoplay.
func (p *player) run(owner, action, media string, position float64) (result, error) {
	return p.runWithBackup(owner, action, media, position, "")
}

// Called under mu only after a successful load. Ordinary seek failures
// leave playback intact, but a failed resume must release this new load.
func (p *player) resumeLoad(owner string, position float64) (result, error) {
	a, err := p.run(owner, "seek", "", position)
	if err != nil {
		_, _ = p.run(owner, "stop", "", 0)
	}
	return a, err
}

func (p *player) runWithBackup(owner, action, media string, position float64, backup string) (result, error) {
	return p.runMedia(owner, action, media, position, backup, nil)
}
func (p *player) runMedia(owner, action, media string, position float64, backup string, dash *dashPair) (result, error) {
	if dash != nil && (owner != "dlna" || action != "load" || p.live == nil || !p.live.permit(dash.Video.URL) || !p.live.permit(dash.Audio.URL) || media != dash.Video.URL) {
		return idle, invalid
	}
	if backup != "" && (action != "load" || owner != "dlna" || p.live == nil || !p.live.permit(backup)) {
		return idle, invalid
	}
	if p.live != nil {
		cfg := p.settings.Load()
		if owner == "youtube" {
			if cfg.yt == nil {
				return idle, invalid
			}
		} else if owner == "dlna" && !cfg.DLNA || owner != "dlna" && !cfg.Cast {
			return idle, invalid
		}
	}
	if owner == "youtube" {
		switch action {
		case "load":
			if !videoID.MatchString(media) {
				return idle, invalid
			}
		case "yt-code":
			if !tvCode.MatchString(media) {
				return idle, invalid
			}
		case "yt-linked", "yt-unlinked", "yt-error", "status", "pause", "play", "stop", "seek":
		default:
			return idle, invalid
		}
	} else if action == "load" {
		if (p.live == nil && media != p.media) || (p.live != nil && !p.live.permit(media)) {
			return idle, invalid
		}
		// Only a free browser can accept a new protocol. Query it to release
		// stale ownership after natural completion, even for a paused player.
		if p.settings.Load().Automatic && p.live != nil && p.owner != "" && p.owner != owner {
			if a, e := p.run(p.owner, "status", "", 0); e != nil || a.State != "IDLE" {
				return idle, invalid
			}
		}
	} else if owner == "dlna" && (action == "audio" || action == "volume" || action == "mute" || action == "reject") {
		if p.owner != "" && p.owner != "dlna" {
			return idle, invalid
		}
	} else if p.owner != owner {
		if action == "status" || action == "stop" {
			return idle, nil
		}
		return idle, invalid
	}
	p.serial++
	timeout := 5 * time.Second
	if action == "reject" {
		timeout = 350 * time.Millisecond
	}
	// Direct media waits up to 8.5s for metadata or seeked in network.js.
	if (action == "load" || action == "seek") && p.live != nil && p.live.bili != nil {
		timeout = 10 * time.Second
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case p.commands <- command{ID: p.serial, Action: wireAction(owner, action), URL: media, Time: position, Backup: backup, Dash: dash}:
	case <-timer.C:
		return idle, errors.New("player offline")
	}
	for {
		select {
		case a := <-p.acks:
			if a.ID != p.serial {
				continue
			}
			if owner == "dlna" && (action == "audio" || action == "volume" || action == "mute" || action == "reject") {
				if a.State == "ERROR" {
					return idle, invalid
				}
				return a, nil
			}
			if owner == "youtube" && (a.State == "IDLE" || a.State == "PLAYING" || a.State == "PAUSED" || a.State == "BUFFERING") {
				return a, nil
			}
			if a.State != "IDLE" && a.State != "PLAYING" && a.State != "PAUSED" {
				if owner == "dlna" && action == "load" && a.State == "ERROR" {
					// The browser closed the old element before trying the replacement.
					p.owner = ""
					p.track = dlnaTrack{}
					return a, errors.New("media load failed")
				}
				return idle, errors.New("playback failed")
			}
			if action == "load" && a.State == "PAUSED" {
				p.track = dlnaTrack{}
				p.media = media
				if a.Backup && backup != "" {
					p.media = backup
				}
				p.owner = owner
				p.session++
			}
			if a.State == "IDLE" {
				p.track = dlnaTrack{}
				p.owner = ""
			}
			if required := map[string]string{"load": "PAUSED", "play": "PLAYING", "pause": "PAUSED", "stop": "IDLE"}[action]; required != "" && required != a.State {
				return idle, invalid
			}
			return a, nil
		case <-timer.C:
			return idle, errors.New("browser timeout")
		}
	}
}

func wireAction(owner, action string) string {
	if owner == "youtube" && action == "load" {
		return "yt-load"
	}
	return action
}
func main() {
	youtube := flag.Bool("youtube", false, "offer YouTube TV pairing in the direct receiver")
	host := flag.String("bind", "127.0.0.1", "local IPv4 address for sender traffic")
	live := flag.Bool("live", false, "receive from a paired LAN peer and use a loopback browser bridge")
	peer := flag.String("peer", "", "permitted IPv4 sender on the local network")
	origin := flag.String("home", "https://www.zbox.link", "permitted Home origin")
	site := flag.String("media-origin", "", "allowed HTTPS media origin for Cast V2 and DLNA")
	unified := flag.Bool("unified", false, "direct Home receiver with shared Cast V2 and DLNA playback")
	bili := flag.Bool("bilibili", false, "DLNA only for Bilibili video hosts")
	announce := flag.Bool("multicast", false, "answer LAN discovery queries on the selected interface")
	media := flag.String("media", "", "only permitted media URL")
	token := flag.String("token-file", "", "private browser token file")
	cert := flag.String("cert", "", "test certificate")
	key := flag.String("key", "", "test certificate key")
	discovery := flag.Bool("directed-discovery", false, "answer directed SSDP and DNS-SD queries in QEMU")
	flag.Parse()
	ip := net.ParseIP(*host)
	if ip.To4() == nil || ip.IsUnspecified() || ip.IsMulticast() {
		log.Fatal("invalid bind address")
	}
	if *live {
		log.Fatal(serveLive(ip, net.ParseIP(*peer), *origin, *site, *cert, *key, *announce, *bili || *unified, *peer == "box-wifi", *unified, *youtube))
	}
	secret, err := os.ReadFile(*token)
	if err != nil {
		log.Fatal(err)
	}
	p, err := newPlayer(*media, string(secret))
	if err != nil {
		log.Fatal(err)
	}
	pair, err := tls.LoadX509KeyPair(*cert, *key)
	if err != nil {
		log.Fatal(err)
	}
	cast, err := tls.Listen("tcp4", *host+":8009", &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS12})
	if err != nil {
		log.Fatal(err)
	}
	dlna, err := net.Listen("tcp4", *host+":1400")
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/player", p.browser)
	mux.HandleFunc("/receiver", p.browser)
	mux.HandleFunc("/AVTransport", p.transport)
	mux.HandleFunc("GET /device.xml", p.description)
	mux.HandleFunc("GET /AVTransport.xml", scpd)
	srv := http.Server{Handler: mux, ReadTimeout: 5 * time.Second, WriteTimeout: 16 * time.Second, IdleTimeout: 20 * time.Second, MaxHeaderBytes: 8192}
	go func() { log.Fatal(srv.Serve(dlna)) }()
	if *discovery {
		if err := responder(ip, 1900, p.ssdp); err != nil {
			log.Fatal(err)
		}
		if err := responder(ip, 5353, p.mdns); err != nil {
			log.Fatal(err)
		}
	}
	fmt.Println("CAST READY")
	log.Fatal(acceptCast(cast, p))
}

func acceptCast(cast net.Listener, p *player) error {
	slots := make(chan struct{}, 8)
	for {
		conn, err := cast.Accept()
		if err != nil {
			return err
		}
		if !p.settings.Load().Cast {
			conn.Close()
			continue
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { conn.Close(); <-slots }()
				if err := p.serveCast(conn); err != nil && !errors.Is(err, io.EOF) {
					log.Print("Cast connection closed")
				}
			}()
		default:
			conn.Close()
		}
	}
}
