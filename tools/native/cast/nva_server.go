package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// Both service types describe the same physical renderer.
const nvaURN = "urn:app-bilibili-com:service:NirvanaControl:3"
const nvaSearch = "urn:schemas-upnp-org:service:NirvanaControl:3"

type nvaStats struct {
	qr                                                                                               atomic.Pointer[lookupReport]
	frameErrors, playRequests, urlRequests                                                           atomic.Uint64
	lookup                                                                                           atomic.Pointer[lookupReport]
	stage                                                                                            atomic.Pointer[string]
	scpdReads, soapCalls, setupAttempts                                                              atomic.Uint64
	search, description, setup, restore, commands, urls, ids, resolved, playing, failed, unsupported atomic.Uint64
	connected                                                                                        atomic.Int32
}

func (n *nvaStats) mark(s string) { n.stage.Store(&s) }
func (n *nvaStats) counts() object {
	stage := "idle"
	if v := n.stage.Load(); v != nil {
		stage = *v
	}
	return object{"qrNetwork": n.qr.Load(), "lookup": n.lookup.Load(), "stage": stage, "frameErrors": n.frameErrors.Load(), "playRequests": n.playRequests.Load(), "urlRequests": n.urlRequests.Load(), "scpdReads": n.scpdReads.Load(), "soapCalls": n.soapCalls.Load(), "setupAttempts": n.setupAttempts.Load(), "search": n.search.Load(), "description": n.description.Load(), "setup": n.setup.Load(), "restore": n.restore.Load(), "commands": n.commands.Load(), "urls": n.urls.Load(), "ids": n.ids.Load(), "resolved": n.resolved.Load(), "playing": n.playing.Load(), "failed": n.failed.Load(), "unsupported": n.unsupported.Load(), "connected": n.connected.Load()}
}
func (p *player) hasNVA() bool { return p.live != nil && p.live.bili != nil && p.live.bili.nva != nil }
func nvaTarget(st string) bool { return st == nvaSearch || st == nvaURN }

const tvUSN = "uuid:atvbilibili&" + nvaID

func discoveryInfo(ip net.IP, id string) (string, string) {
	if id == tvUDN {
		return tvUSN, "http://" + ip.String() + ":9958/description.xml"
	}
	return id, "http://" + ip.String() + ":1400/device.xml"
}
func nvaHeaders(ip net.IP, target string) string {
	usn, location := discoveryInfo(ip, tvUDN)
	return fmt.Sprintf("USN: %s::%s\r\nLOCATION: %s\r\nSERVER: Linux/1 UPnP/1.0 Ownice/1\r\nCACHE-CONTROL: max-age=120\r\n", usn, target, location)
}
func nvaReply(ip net.IP, target string) []byte {
	return []byte("HTTP/1.1 200 OK\r\nEXT:\r\nST: " + target + "\r\n" + nvaHeaders(ip, target) + "\r\n")
}
func nvaAnnouncements(ip net.IP, on bool) [][]byte {
	state := "ssdp:byebye"
	if on {
		state = "ssdp:alive"
	}
	var packets [][]byte
	for _, st := range []string{nvaSearch, nvaURN} {
		packets = append(packets, []byte("NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nNT: "+st+"\r\nNTS: "+state+"\r\n"+nvaHeaders(ip, st)+"\r\n"))
	}
	return packets
}

// NVA uses HTTP-style headers but a different protocol token. Translate
// only the first line on the shared port, keeping pipelined binary frames.
type nvaListener struct{ net.Listener }
type nvaConn struct {
	net.Conn
	reader   io.Reader
	upgraded bool
}

func (l nvaListener) Accept() (net.Conn, error) {
	c, e := l.Listener.Accept()
	if e != nil {
		return nil, e
	}
	return &nvaConn{Conn: c}, nil
}
func (c *nvaConn) Read(b []byte) (int, error) {
	if c.reader == nil {
		r := bufio.NewReaderSize(c.Conn, 4096)
		line, e := r.ReadSlice('\n')
		if e != nil {
			return 0, e
		}
		if bytes.HasSuffix(line, []byte(" NVA/1.0\r\n")) {
			c.upgraded = true
			line = bytes.Replace(line, []byte(" NVA/1.0\r\n"), []byte(" HTTP/1.0\r\n"), 1)
		}
		c.reader = io.MultiReader(bytes.NewReader(line), r)
	}
	return c.reader.Read(b)
}

func (p *player) serveNVA(l net.Listener, dlna http.Handler) error {
	stats := p.live.bili.nva
	slots := make(chan struct{}, 3)
	server := &http.Server{ReadTimeout: 5 * time.Second, WriteTimeout: 16 * time.Second, MaxHeaderBytes: 8192}
	server.IdleTimeout = 25 * time.Second
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Support diagnostics on the adapter AP even when USB is disconnected.
		// Only aggregate counters and fixed outcome labels. No CORS, media or IDs.
		if r.URL.Path == "/nva/status" {
			if r.Method != "GET" || r.Host != "3.3.3.3:9958" || r.Header.Get("Origin") != "" || r.Header.Get("X-Ownice-Diagnostics") != "1" {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(stats.counts())
			return
		}
		if r.Method != "SETUP" && r.Method != "RESTORE" && r.Method != "STARTRESTORE" && !strings.HasPrefix(r.URL.Path, "/NirvanaControl/") && r.URL.Path != "/dlna/NirvanaControl.xml" && r.URL.Path != "/dlna/device.xml" && r.URL.Path != "/description.xml" {
			dlna.ServeHTTP(w, r)
			return
		}
		cfg := p.settings.Load()
		if !cfg.DLNA || cfg.display == nil || cfg.display.Err() != nil {
			http.NotFound(w, r)
			return
		}
		switch r.Method {
		case "GET":
			switch r.URL.Path {
			case "/device.xml", "/description.xml", "/dlna/device.xml":

				p.rendererXML(w, cfg.Name, tvUDN, true)
				return
			case "/dlna/NirvanaControl.xml":
				stats.scpdReads.Add(1)
				scpd(w, r)
				return
			}
			dlna.ServeHTTP(w, r)
		case "POST":
			if r.URL.Path == "/NirvanaControl/action" {
				stats.soapCalls.Add(1)
				p.transport(w, r)
				return
			}
			dlna.ServeHTTP(w, r)
		case "SETUP", "RESTORE", "STARTRESTORE":
			stats.setupAttempts.Add(1)
			stats.mark("setup-request")
			if (r.URL.Path != "/projection" && r.URL.Path != "/nva/projection") || r.ContentLength != 0 || r.Header.Get("Origin") != "" {
				http.Error(w, "invalid", 400)
				return
			}
			session := r.Header.Get("Session")
			if session == "" {
				var id [16]byte
				if _, err := rand.Read(id[:]); err != nil {
					http.Error(w, "session", 500)
					return
				}
				session = fmt.Sprintf("%x", id)
			}
			if len(session) > 128 || strings.ContainsAny(session, "\r\n") {
				http.Error(w, "invalid", 400)
				return
			}
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				http.Error(w, "busy", 503)
				return
			}
			c, rw, e := w.(http.Hijacker).Hijack()
			if e != nil {
				return
			}
			defer c.Close()
			if !c.(*nvaConn).upgraded {
				return
			}
			if r.Method == "SETUP" {
				stats.setup.Add(1)
			} else {
				stats.restore.Add(1)
			}
			c.SetWriteDeadline(time.Now().Add(3 * time.Second))
			_, e = fmt.Fprintf(c, "NVA/1.0 200 OK\r\nNvaVersion: 1\r\nSession: %s\r\nUUID: %s\r\nConnection: Keep-Alive\r\nContent-Length: 0\r\n\r\n", session, nvaID)
			if e != nil {
				return
			}
			stats.mark("connected")
			ctx, cancel := context.WithCancel(cfg.display)
			defer cancel()
			stop := context.AfterFunc(ctx, func() { c.Close() })
			defer stop()
			p.nvaSession(ctx, cancel, c, rw.Reader, cfg)
		default:
			http.Error(w, "method", 405)
		}
	})
	return server.Serve(nvaListener{l})
}
