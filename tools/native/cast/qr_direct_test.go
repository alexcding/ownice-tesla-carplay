//go:build direct

package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type qrTransport func(*http.Request) (*http.Response, error)

func (f qrTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestQRSession(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cfg := receiverSettings{display: ctx, account: &atomic.Pointer[http.Cookie]{}}
	body := ""
	q := qrSession{account: cfg.account, client: &http.Client{Transport: qrTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "passport.bilibili.com" || r.Header.Get("Cookie") != "" {
			t.Fatal("wrong scope")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Set-Cookie": {"SESSDATA=testonly; Secure; HttpOnly"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
	body = `{"code":0,"data":{"url":"https://evil.example/h5/account-h5/auth/scan-web?qrcode_key=abc","qrcode_key":"abc"}}`
	if q.step(ctx, "start").State != "error" {
		t.Fatal("untrusted QR")
	}
	body = strings.Replace(body, "evil.example", "account.bilibili.com", 1)
	if len(q.step(ctx, "start").PNG) == 0 {
		t.Fatal("no QR")
	}
	q.expires = time.Now().Add(-time.Second)
	if q.step(ctx, "poll").State != "expired" {
		t.Fatal("expired")
	}
	q.step(ctx, "start")
	body = `{"code":0,"data":{"code":86090}}`
	if q.step(ctx, "poll").State != "confirm" || cfg.loginCookie() != nil {
		t.Fatal("unconfirmed")
	}
	body = `{"code":0,"data":{"code":0}}`
	result := q.step(ctx, "poll")
	data, _ := json.Marshal(result)
	if result.State != "signed" || cfg.loginCookie() == nil || strings.Contains(string(data), "testonly") {
		t.Fatal("session isolation")
	}
	q.step(ctx, "logout")
	if cfg.loginCookie() != nil || q.step(ctx, "poll").State != "expired" {
		t.Fatal("logout")
	}
	if lookupFailure(videoHTTPError(403)) != "lookup-http-403" {
		t.Fatal("HTTP diagnostic")
	}
}

func TestSavedLoginRestart(t *testing.T) {
	now := time.Now()
	path := t.TempDir() + "/session"
	create := func() *qrSession {
		return &qrSession{account: &atomic.Pointer[http.Cookie]{}, saved: savedLogin{path: path, now: func() time.Time { return now }}}
	}
	key := strings.Repeat("ab", 32)
	ctx := context.Background()
	q := create()
	if q.step(ctx, "restore "+key).State != "idle" {
		t.Fatal("expected empty")
	}
	q.client = &http.Client{Transport: qrTransport(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{"Set-Cookie": {"SESSDATA=synthetic-cookie; Secure; HttpOnly; Max-Age=3600"}}, Body: io.NopCloser(strings.NewReader(`{"code":0,"data":{"code":0}}`))}, nil
	})}
	q.key = "test"
	q.expires = now.Add(time.Minute)
	if q.step(ctx, "poll").State != "signed" {
		t.Fatal("save failed")
	}
	blob, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(blob), "synthetic-cookie") {
		t.Fatal("unsafe storage")
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("file mode")
	}
	wrong := create()
	if wrong.step(ctx, "restore "+strings.Repeat("99", 32)).State != "idle" {
		t.Fatal("wrong display")
	}
	wrong.step(ctx, "logout")
	fresh := create()
	if fresh.step(ctx, "restore "+key).State != "signed" || fresh.account.Load().Value != "synthetic-cookie" {
		t.Fatal("restore")
	}
	if fresh.step(ctx, "logout").State != "idle" || create().step(ctx, "restore "+key).State != "idle" {
		t.Fatal("logout")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("file retained")
	}
	if err := os.WriteFile(path, blob, 0600); err != nil {
		t.Fatal(err)
	}
	now = now.Add(2 * time.Hour)
	if create().step(ctx, "restore "+key).State != "idle" {
		t.Fatal("expired session")
	}
}

func TestQRTransientTimeout(t *testing.T) {
	calls := 0
	q := qrSession{stats: &nvaStats{}, account: &atomic.Pointer[http.Cookie]{}, key: "fixture", expires: time.Now().Add(time.Minute)}
	q.client = &http.Client{Transport: qrTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Query().Get("qrcode_key") != "fixture" {
			t.Fatal("lost pending code")
		}
		if calls == 1 {
			return nil, context.DeadlineExceeded
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":0,"data":{"code":86101}}`))}, nil
	})}
	if q.step(context.Background(), "poll").State != "scan" || calls != 2 {
		t.Fatal("poll retry failed")
	}
	data, _ := json.Marshal(q.stats.counts())
	if strings.Contains(string(data), "fixture") || len(q.stats.qr.Load().Attempts) != 2 {
		t.Fatal("unexpected diagnostics")
	}
	calls = 0
	q.client.Transport = qrTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 403, Body: http.NoBody}, nil
	})
	if q.step(context.Background(), "poll").State != "lookup-http-403" || calls != 1 {
		t.Fatal("refusal must not retry")
	}
}

// Opt-in endpoint check. Never display or save the short-lived QR.
func TestPassportNetwork(t *testing.T) {
	if os.Getenv("OWNICE_TEST_PASSPORT") != "1" {
		t.Skip("requires internet")
	}
	roots, err := videoRoots()
	if err != nil {
		t.Fatal("no roots")
	}
	tr := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}, ForceAttemptHTTP2: true, MaxResponseHeaderBytes: 16384}
	defer tr.CloseIdleConnections()
	q := qrSession{account: &atomic.Pointer[http.Cookie]{}, stats: &nvaStats{}, client: &http.Client{Transport: tr, Timeout: 9 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	ctx := context.Background()
	for _, action := range []string{"start", "poll"} {
		r := q.step(ctx, action)
		if r.State != "scan" || action == "start" && len(r.PNG) == 0 {
			t.Fatal(action, r.State)
		}
		t.Log(action, q.stats.qr.Load().Attempts)
	}
	if q.step(ctx, "cancel").State != "idle" || q.key != "" {
		t.Fatal("cancel failed")
	}
}
