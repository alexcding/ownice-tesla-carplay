// Live mode has no sample sender or fixed demonstration URL. Only a paired
// sender can request playback. Only a local browser can consume the stream.
package main

import (
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var direct func(*player, chan error) error

type liveReceiver struct {
	local, peer net.IP
	site, demux string
	incoming    chan net.Conn
	bili        *biliTrial
}

// The connected player selects one protocol. Capabilities are independent
// of what is currently advertised and allowed to receive media.
func (p *player) selectReceiver(w http.ResponseWriter, r *http.Request) {
	media := p.live.site != ""
	b := p.live.bili
	available := map[string]bool{"miracast": b == nil, "cast": media || b != nil && b.unified, "dlna": media || b != nil}
	switch r.Method {
	case "POST":
		if b != nil && direct != nil {
			w.WriteHeader(405)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16))
		mode := string(body)
		if err != nil || !(mode == "off" || available[mode]) {
			http.Error(w, "unsupported receiver", http.StatusBadRequest)
			return
		}
		p.mu.Lock()
		p.owner = ""
		p.settings.Store(&receiverSettings{Name: "Ownice T3", Miracast: mode == "miracast", Cast: mode == "cast", DLNA: mode == "dlna"})
		p.mu.Unlock()
	case "GET":
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	info := map[string]any{"settings": p.settings.Load(), "available": available}
	if b != nil {
		if b.nva != nil {
			info["nvaStats"] = b.nva.counts()
		}
		if b.youtube {
			info["youtubeCommands"] = map[string]uint64{"lists": b.ytLists.Load(), "loads": b.ytLoads.Load(), "plays": b.ytPlays.Load()}
			info["youtubeLink"] = b.link.status()
			info["youtubeSelected"] = p.settings.Load().yt != nil
			info["youtubeState"] = b.ytStatus.Load()
		}
		info["dlnaStats"] = map[string]uint64{
			"metadataLoads": b.diag.metadata.Load(), "trimmedLoads": b.diag.trimmed.Load(),
			"lookups": b.diag.lookup.Load(), "resolved": b.diag.resolved.Load(),
			"discovery": b.search.Load(), "queries": b.searches.Load(), "otherTargets": b.unsupported.Load(),
			"description": b.description.Load(), "loads": b.loads.Load(), "rejected": b.rejected.Load(),
			"playing": b.playing.Load(), "empty": b.empty.Load(), "accepted": b.accepted.Load(),
			"failed": b.failures.Load(), "stopped": b.stopped.Load(), "unknown": b.unknown.Load(),
			"transportInfo": b.transportInfo.Load(), "mediaInfo": b.mediaInfo.Load(),
			"positions": b.positions.Load(), "senderProgress": b.progress.Load(),
			"seekRequests": b.seeks.Load(), "seekCompleted": b.sought.Load(),
		}
		info["lastRejection"] = b.diag.rejection.Load()
		info["recentLoads"] = b.diag.history()
	}
	json.NewEncoder(w).Encode(info)
}

func validOrigin(s string) bool {
	u, err := url.Parse(s)
	if err != nil || u.User != nil || u.Hostname() == "" || s != u.Scheme+"://"+u.Host || strings.ContainsAny(s, "\\\r\n") {
		return false
	}
	return u.Scheme == "https" || (u.Scheme == "http" && u.Hostname() == "127.0.0.1")
}

func (l *liveReceiver) permit(s string) bool {
	if l.bili != nil {
		return s != "" && l.biliURL(s) == s
	}
	return validMediaURL(s, l.site)
}
func validMediaURL(s, site string) bool {
	if site == "" || len(s) > 4096 || strings.ContainsAny(s, "\\\r\n\t") {
		return false
	}
	u, err := url.Parse(s)
	return err == nil && u.User == nil && u.Fragment == "" && u.Scheme+"://"+u.Host == site
}

func networkFor(local, peer net.IP) (*net.Interface, error) {
	if peer.To4() == nil || peer.IsUnspecified() || peer.IsMulticast() || peer.IsLoopback() != local.IsLoopback() {
		return nil, invalid
	}
	list, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	for _, link := range list {
		ips, e := link.Addrs()
		if e != nil {
			continue
		}
		for _, a := range ips {
			if n, ok := a.(*net.IPNet); ok && n.IP.Equal(local) && n.Contains(peer) {
				return &link, nil
			}
		}
	}
	return nil, errors.New("select a local interface and a sender on that network")
}

// Restrict before the TLS handshake or protocol parsing.
type paired struct {
	net.Listener
	live *liveReceiver
}

func (l paired) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if l.live.allowed(c.RemoteAddr().(*net.TCPAddr).IP) {
			return c, nil
		}
		c.Close()
	}
}

func serveLive(local, peer net.IP, home, site, cert, key string, announce, bili, wifi, unified, youtube bool) error {
	if youtube && !unified {
		return invalid
	}
	if wifi {
		if !bili || !local.Equal(net.IPv4(3, 3, 3, 3)) {
			return invalid
		}
		peer = net.IPv4(3, 3, 3, 10)
	}
	if (bili && !unified && site != "") || (unified && (direct == nil || site == home && !local.IsLoopback())) {
		return invalid
	}
	link, err := networkFor(local, peer)
	if err != nil {
		return err
	}
	if !validOrigin(home) || (site != "" && !validOrigin(site)) || (!local.IsLoopback() && strings.HasPrefix(site, "http:")) {
		return errors.New("use exact HTTPS origins, or loopback for local development")
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	l := &liveReceiver{local: local, peer: peer, site: site, demux: filepath.Join(filepath.Dir(exe), "cast-demux"), incoming: make(chan net.Conn)}
	if bili {
		l.bili = &biliTrial{wifi: wifi, unified: unified, youtube: youtube}
	} else if f, e := os.Stat(l.demux); e != nil || !f.Mode().IsRegular() || f.Mode().Perm()&0111 == 0 {
		return errors.New("missing cast-demux executable")
	}
	secret := make([]byte, 32)
	if _, err = rand.Read(secret); err != nil {
		return err
	}
	p, err := newPlayer(home+"/", hex.EncodeToString(secret))
	if err != nil {
		return err
	}
	p.live = l
	p.settings.Store(&receiverSettings{Name: "Ownice T3"})
	api := http.NewServeMux()
	if !bili || direct == nil {
		api.HandleFunc("/player", p.browser)
	}
	api.HandleFunc("/receiver", p.browser)
	api.HandleFunc("GET /mirror", p.browser)
	api.HandleFunc("OPTIONS /mirror", p.browser)
	// The key never appears in a URL, page source, or log. Only this exact
	// browser origin may pair, and the API never binds to a network adapter.
	api.HandleFunc("GET /connect", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != home || r.Host != "127.0.0.1:19440" {
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Access-Control-Allow-Origin", home)
		io.WriteString(w, p.token)
	})
	bridge, err := net.Listen("tcp4", "127.0.0.1:19440")
	if err != nil {
		return err
	}
	defer bridge.Close()
	listen := func(port string) (net.Listener, error) {
		s, e := net.Listen("tcp4", net.JoinHostPort(local.String(), port))
		if e != nil {
			return nil, e
		}
		return paired{s, l}, nil
	}
	failed := make(chan error, 4)
	if site != "" && !bili {
		pair, e := tls.LoadX509KeyPair(cert, key)
		if e != nil {
			return e
		}
		cast, e := listen("8009")
		if e != nil {
			return e
		}
		defer cast.Close()
		listener := tls.NewListener(cast, &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS12})
		go func() { failed <- acceptCast(listener, p) }()
	}
	if site != "" || bili {
		dlna, e := listen("1400")
		if e != nil {
			return e
		}
		defer dlna.Close()
		mux := http.NewServeMux()
		mux.HandleFunc("POST /AVTransport", p.transport)
		mux.HandleFunc("GET /device.xml", p.description)
		if youtube {
			mux.HandleFunc("/dial.xml", p.dial)
			mux.HandleFunc("/apps/YouTube", p.dial)
		}
		mux.HandleFunc("GET /AVTransport.xml", scpd)
		for _, name := range []string{"ConnectionManager", "RenderingControl"} {
			mux.HandleFunc("GET /"+name+".xml", scpd)
			mux.HandleFunc("POST /"+name, p.transport)
		}
		server := http.Server{Handler: mux, ReadTimeout: 5 * time.Second, WriteTimeout: 16 * time.Second, IdleTimeout: 25 * time.Second, MaxHeaderBytes: 8192}
		// One standard renderer, with the original DLNA identity and port.
		go func() { failed <- server.Serve(dlna) }()
	}
	if announce {
		if err := p.multicast(link); err != nil {
			return err
		}
	}
	if !bili {
		mice, err := listen("7250")
		if err != nil {
			return err
		}
		defer mice.Close()
		go func() {
			for {
				c, e := mice.Accept()
				if e != nil {
					failed <- e
					return
				}
				if !p.settings.Load().Miracast {
					c.Close()
					continue
				}
				select {
				case l.incoming <- c:
				default:
					c.Close()
				}
			}
		}()
	}
	if bili && direct != nil {
		if err = direct(p, failed); err != nil {
			return err
		}
	}
	server := http.Server{Handler: api, ReadTimeout: 6 * time.Second, IdleTimeout: 20 * time.Second, MaxHeaderBytes: 8192}
	log.Print("Live receiver ready. Open Home and connect under Receivers.")
	go func() { failed <- server.Serve(bridge) }()
	return <-failed
}
