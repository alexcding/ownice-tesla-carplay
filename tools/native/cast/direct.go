//go:build direct

package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
	wt "github.com/quic-go/webtransport-go"
)

func init() { direct = serveDirect }

// Publish only the certificate digest over Home's existing HTTPS origin.
func serveDirect(p *player, failed chan error) error {
	epoch, err := strconv.ParseInt(os.Getenv("CAST_BUILD_TIME"), 10, 64)
	if err != nil {
		return err
	}
	windows := 1
	if os.Getenv("OWNICE_CAST_BOOT") == "1" {
		windows = bootWindows
	}
	leaves, err := makeLeaves(p.live.local, epoch, windows)
	if err != nil {
		return err
	}
	sock, err := net.ListenUDP("udp4", &net.UDPAddr{IP: p.live.local, Port: 19441})
	if err != nil {
		return err
	}
	tlsConfig := &tls.Config{GetCertificate: func(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
		return leaves.forName(hello.ServerName), nil
	}, NextProtos: []string{"h3"}, MinVersion: tls.VersionTLS13}
	var activeLeaf atomic.Pointer[tls.Certificate]
	activeLeaf.Store(leaves.first)
	if p.live.bili.unified {
		raw, e := net.Listen("tcp4", net.JoinHostPort(p.live.local.String(), "8009"))
		if e != nil {
			sock.Close()
			return e
		}
		listener := tls.NewListener(paired{raw, p.live}, &tls.Config{GetCertificate: func(*tls.ClientHelloInfo) (*tls.Certificate, error) { return activeLeaf.Load(), nil }, MinVersion: tls.VersionTLS12})
		go func() { failed <- acceptCast(listener, p) }()
		// A public leaf for the loopback test sender, never a private key.
		if p.live.local.IsLoopback() {
			if e = os.WriteFile("test.crt", pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: leaves.first.Certificate[0]}), 0644); e != nil {
				return e
			}
		}
	}
	s := &wt.Server{H3: &http3.Server{TLSConfig: tlsConfig, MaxHeaderBytes: 8192, QUICConfig: &quic.Config{
		KeepAlivePeriod: 5 * time.Second, MaxIdleTimeout: 17 * time.Second, MaxIncomingStreams: 4, MaxIncomingUniStreams: 6,
		MaxStreamReceiveWindow: 65536, MaxConnectionReceiveWindow: 262144,
	}}, CheckOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == p.origin }}
	var busy, clearing atomic.Bool
	s.H3.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		remote, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil || !boxClient(net.ParseIP(remote)) && !p.live.local.IsLoopback() || (r.URL.Path != "/dlna" && r.URL.Path != "/connections") || r.Header.Get("Origin") != p.origin {
			w.WriteHeader(403)
			return
		}
		if r.URL.Path == "/connections" {
			if os.Getenv("OWNICE_CAST_BOOT") != "1" || !clearing.CompareAndSwap(false, true) {
				w.WriteHeader(409)
				return
			}
			defer clearing.Store(false)
			session, err := s.Upgrade(w, r)
			if err != nil {
				return
			}
			defer session.CloseWithError(0, "")
			clearConnections(session)
			return
		}
		if !busy.CompareAndSwap(false, true) {
			w.WriteHeader(409)
			return
		}
		defer busy.Store(false)
		session, err := s.Upgrade(w, r)
		if err != nil {
			return
		}
		defer session.CloseWithError(0, "")
		leaf := leaves.forName(r.TLS.ServerName)
		activeLeaf.Store(leaf)
		p.playDirect(session, leaf)
	})
	leaves.info.Unified = p.live.bili.unified
	leaves.info.YouTube = p.live.bili.youtube
	leaves.info.NVA = false
	leaves.info.DLNAClock = p.live.bili.unified && p.live.bili.wifi
	info, err := json.Marshal(leaves.info)
	if err != nil {
		sock.Close()
		return err
	}
	if err = os.WriteFile("dlna.json", info, 0644); err != nil {
		sock.Close()
		return err
	}
	go func() { failed <- s.Serve(sock) }()
	return nil
}

func (p *player) playDirect(session *wt.Session, leaf *tls.Certificate) {
	ctx, cancel := context.WithTimeout(session.Context(), 5*time.Second)
	defer cancel()
	stream, err := session.AcceptStream(ctx)
	if err != nil {
		return
	}
	defer stream.Close()
	stream.SetDeadline(time.Now().Add(5 * time.Second))
	scan := bufio.NewScanner(stream)
	scan.Buffer(make([]byte, 2048), 2048)
	if !scan.Scan() {
		return
	}
	mode, wall, hasTime := strings.Cut(scan.Text(), " ")
	if hasTime && mode != "youtube" && !((p.live.bili.unified && p.live.bili.wifi) && (mode == "auto" || mode == "ready")) {
		return
	}
	auto := mode == "auto" && p.live.bili.unified
	yt := mode == "youtube" && p.live.bili.youtube
	if mode != "ready" && !auto && !yt && !(mode == "cast" && p.live.bili.unified) {
		return
	}
	var y *ytSession
	var ytctx context.Context
	var client *lounge
	var now func() time.Time
	if yt || hasTime {
		// The T3 boots in 1970. Use only the connected Home session’s timestamp
		// within the same short window as the pinned WebTransport certificate.
		stamp, e := strconv.ParseInt(wall, 10, 64)
		cert, err := x509.ParseCertificate(leaf.Certificate[0])
		if e != nil || err != nil || stamp < cert.NotBefore.Unix() || stamp >= cert.NotAfter.Unix() {
			return
		}
		started := time.Now()
		now = func() time.Time { return time.Unix(stamp, 0).Add(time.Since(started)) }
	}
	if yt {
		client = newLounge()
		transport := http.DefaultTransport.(*http.Transport).Clone()
		transport.Proxy = nil
		if p.live.bili.wifi && os.Getenv("OWNICE_YT_USB_TEST") == "1" {
			transport.DialContext = p.live.bili.link.dial
		}
		transport.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12, Time: now}
		client.client.Transport = transport
		defer transport.CloseIdleConnections()
		var cancel context.CancelFunc
		ytctx, cancel = context.WithCancel(session.Context())
		y = &ytSession{launch: make(chan launchRequest), cancel: cancel, done: ytctx.Done()}
		defer cancel()
	}
	enable := func(on bool) {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.owner, p.media = "", ""
		p.track = dlnaTrack{}
		if yt {
			cfg := &receiverSettings{Name: "Ownice T3"}
			if on {
				cfg.yt = y
			}
			p.settings.Store(cfg)
			return
		}
		dlna := on && mode != "cast"
		p.settings.Store(&receiverSettings{Name: "Ownice T3", DLNA: dlna, Cast: on && mode != "ready", Automatic: on && auto, display: session.Context(), now: now})
		if notify := p.live.bili.notify; notify != nil && mode != "cast" {
			notify(dlna)
		}
	}
	enable(true)
	defer enable(false)
	out := json.NewEncoder(stream)
	if out.Encode("ready") != nil {
		return
	}
	if yt {
		go p.youtube(ytctx, y, client)
	}
	p.directCommands(session.Context(), stream.SetDeadline, out, scan)
}

func (p *player) directCommands(ctx context.Context, setDeadline func(time.Time) error, out *json.Encoder, scan *bufio.Scanner) {
	for {
		select {
		case <-ctx.Done():
			return
		case c := <-p.commands:
			if setDeadline(time.Now().Add(11*time.Second)) != nil {
				return
			}
			if out.Encode(c) != nil || !scan.Scan() {
				return
			}
			var a result
			if json.Unmarshal(scan.Bytes(), &a) != nil || a.ID != c.ID {
				return
			}
			select {
			case p.acks <- a:
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
				// The caller timed out. The reply was valid and consumed,
				// so the stream is still aligned for the next command.
				continue
			}
		}
	}
}

// This separate session cannot take over the DLNA player or change pairing.
func clearConnections(session *wt.Session) {
	ctx, cancel := context.WithTimeout(session.Context(), 14*time.Second)
	defer cancel()
	stream, err := session.AcceptStream(ctx)
	if err != nil {
		return
	}
	defer stream.Close()
	stream.SetDeadline(time.Now().Add(13 * time.Second))
	scan := bufio.NewScanner(stream)
	scan.Buffer(make([]byte, 64), 64)
	if !scan.Scan() || scan.Text() != "clear-connection-history" {
		return
	}
	const flag = "/run/zq-connections/clear"
	f, err := os.OpenFile(flag, os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return
	}
	_, err = f.WriteString("1")
	if f.Close() != nil || err != nil {
		return
	}
	for i := 0; i < 40; i++ {
		select {
		case <-ctx.Done():
			return
		case <-time.After(250 * time.Millisecond):
		}
		if info, err := os.Stat(flag); err == nil && info.Size() == 0 {
			stream.Write([]byte("cleared\n"))
			stream.Close()
			scan.Scan() // Allow the client to receive the acknowledgment.
			return
		}
	}
}
