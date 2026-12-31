//go:build direct

package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	wt "github.com/quic-go/webtransport-go"
	qr "github.com/skip2/go-qrcode"
)

// One account per connected display. Only this display's pinned WebTransport
// session can request a QR or confirm it. No credential goes to Home or SOAP.
type qrSession struct {
	stats   *nvaStats
	account *atomic.Pointer[http.Cookie]
	saved   savedLogin
	key     string
	expires time.Time
	client  *http.Client
}
type qrReply struct {
	State string `json:"state"`
	PNG   []byte `json:"png,omitempty"`
}

func serveLogin(s *wt.Session, now func() time.Time, account *atomic.Pointer[http.Cookie], stats *nvaStats) {
	roots, err := videoRoots()
	if err != nil {
		return
	}
	tr := &http.Transport{DialContext: (&net.Dialer{Timeout: 2 * time.Second, FallbackDelay: 150 * time.Millisecond}).DialContext, TLSHandshakeTimeout: 3 * time.Second, ForceAttemptHTTP2: true, IdleConnTimeout: 15 * time.Second, TLSClientConfig: &tls.Config{RootCAs: roots, Time: now, MinVersion: tls.VersionTLS12}, MaxResponseHeaderBytes: 16384}
	defer tr.CloseIdleConnections()
	q := qrSession{stats: stats, saved: savedLogin{path: "/usr/z-loader/ownice-cast/.login/session", now: now}, account: account, client: &http.Client{Transport: tr, Timeout: 9 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	for {
		st, err := s.AcceptStream(s.Context())
		if err != nil {
			return
		}
		st.SetDeadline(time.Now().Add(12 * time.Second))
		raw, err := io.ReadAll(io.LimitReader(st, 96))
		if err == nil && len(raw) < 96 {
			json.NewEncoder(st).Encode(q.step(s.Context(), string(raw)))
		}
		st.CancelRead(0)
		st.Close()
	}
}
func (q *qrSession) step(ctx context.Context, cmd string) qrReply {
	state := func(v string) qrReply { return qrReply{State: v} }
	cmd, key, hasKey := strings.Cut(cmd, " ")
	if cmd == "restore" || cmd == "start" {
		if hasKey && q.saved.bind(key) != nil {
			return state("error")
		}
		if cmd == "restore" {
			if !hasKey {
				return state("error")
			}
			c, err := q.saved.read(false)
			if err != nil {
				return state("read-error")
			}
			if c != nil {
				q.account.Store(c)
			}
		}
	}
	if cmd == "logout" {
		q.account.Store(nil)
		if _, err := q.saved.read(true); err != nil {
			return state("delete-error")
		}
		q.saved.seal = nil
		q.key = ""
		return state("idle")
	}
	if c := q.account.Load(); c != nil && (c.Expires.IsZero() || q.saved.now().Before(c.Expires)) {
		return state("signed")
	}
	if cmd == "cancel" {
		q.key = ""
		return state("idle")
	}
	path := "https://passport.bilibili.com/x/passport-login/web/qrcode/"
	switch cmd {
	case "start":
		q.key = ""
		path += "generate"
	case "poll":
		if q.key == "" || time.Now().After(q.expires) {
			q.key = ""
			return state("expired")
		}
		path += "poll?qrcode_key=" + url.QueryEscape(q.key)
	default:
		return state("idle")
	}
	type response struct {
		Code *int
		Data struct {
			URL  string
			Key  string `json:"qrcode_key"`
			Code *int
		}
	}

	var reply response
	var cookies []*http.Cookie
	var report lookupReport
	// Limit each attempt separately so a stalled first connection leaves
	// enough time to retry within the display stream's 12 second deadline.
	_, err := timedLookup(ctx, 0, &report, 9500*time.Millisecond, 4500*time.Millisecond, func(try context.Context) (string, error) {
		req, err := http.NewRequestWithContext(try, "GET", path, nil)
		if err != nil {
			return "", invalid
		}
		req.Header.Set("User-Agent", "OwniceT3/1.0")
		res, err := q.client.Do(req)
		if err != nil {
			return "", err
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return "", videoHTTPError(res.StatusCode)
		}
		var body response
		if err = json.NewDecoder(io.LimitReader(res.Body, 32768)).Decode(&body); err != nil {
			return "", err
		}
		if body.Code == nil {
			return "", invalid
		}
		reply = body
		cookies = res.Cookies()
		return "", nil
	})
	if q.stats != nil {
		q.stats.qr.Store(&report)
	}
	if err != nil {
		return state(lookupFailure(err))
	}
	if *reply.Code != 0 {
		return state(fmt.Sprintf("API %d", *reply.Code))
	}
	d := reply.Data
	if cmd == "start" {
		u, err := url.Parse(d.URL)
		if err != nil || u.Scheme != "https" || u.Host != "account.bilibili.com" || u.User != nil || u.Path != "/h5/account-h5/auth/scan-web" || len(d.URL) > 512 || d.Key == "" || u.Query().Get("qrcode_key") != d.Key {
			return state("error")
		}
		png, err := qr.Encode(d.URL, qr.Medium, 320)
		if err != nil {
			return state("error")
		}
		q.key = d.Key
		q.expires = time.Now().Add(180 * time.Second)
		return qrReply{State: "scan", PNG: png}
	}
	if d.Code == nil {
		return state("error")
	}
	switch *d.Code {
	case 86101:
		return state("scan")
	case 86090:
		return state("confirm")
	case 86038:
		q.key = ""
		return state("expired")
	case 0:
		q.key = ""
		for _, c := range cookies {
			if c.Name == "SESSDATA" && strings.TrimSpace(c.Value) != "" && c.MaxAge >= 0 && c.Valid() == nil && ctx.Err() == nil {
				if q.saved.seal != nil {
					err := q.saved.save(c)
					q.account.Store(&http.Cookie{Name: c.Name, Value: c.Value, Expires: c.Expires})
					if err != nil {
						return state("temporary")
					}
				} else {
					q.account.Store(&http.Cookie{Name: c.Name, Value: c.Value})
				}
				return state("signed")
			}
		}
		return state("error")
	default:
		return state(fmt.Sprintf("API %d", *d.Code))
	}
}
