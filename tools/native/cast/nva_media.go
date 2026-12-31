package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Extract only media identifiers and playback controls. Never store an
// original payload, reuse sender credentials or send them to the browser.
type nvaArgs struct {
	URL                      string
	Aid, Cid, SeekTs, Volume json.Number
	Qn, UserDesireQn         json.Number
}

// Ignore blank optional numeric fields independently. A blank quality
// or seek time must not drop a valid PlayUrl or close the connection.
func (a *nvaArgs) UnmarshalJSON(b []byte) error {
	var fields struct {
		URL                                        string
		Aid, Cid, SeekTs, Volume, Qn, UserDesireQn json.RawMessage
	}
	if err := json.Unmarshal(b, &fields); err != nil {
		return err
	}
	*a = nvaArgs{URL: fields.URL}
	for _, pair := range []struct {
		raw json.RawMessage
		dst *json.Number
	}{
		{fields.Aid, &a.Aid}, {fields.Cid, &a.Cid}, {fields.SeekTs, &a.SeekTs}, {fields.Volume, &a.Volume}, {fields.Qn, &a.Qn}, {fields.UserDesireQn, &a.UserDesireQn},
	} {
		if len(pair.raw) == 0 || string(pair.raw) == `""` {
			continue
		}
		if err := json.Unmarshal(pair.raw, pair.dst); err != nil {
			return err
		}
	}
	return nil
}

type nvaItem struct {
	Aid int64 `json:"aid"`
	Cid int64 `json:"cid"`
}

func (a nvaArgs) item() nvaItem {
	aid, _ := a.Aid.Int64()
	cid, _ := a.Cid.Int64()
	if aid <= 0 || cid <= 0 {
		return nvaItem{}
	}
	return nvaItem{aid, cid}
}
func (a nvaArgs) position() float64 {
	v, e := a.SeekTs.Float64()
	if e != nil || v < 0 || v > 86400 {
		return 0
	}
	return v
}

// Some senders encode content as JSON text. Decode fields independently
// so an empty optional seek time does not discard valid media IDs.
func extensionArgs(s string) nvaArgs {
	var ext struct{ Content json.RawMessage }
	if json.Unmarshal([]byte(s), &ext) != nil {
		return nvaArgs{}
	}
	content := ext.Content
	if len(content) > 0 && content[0] == '"' {
		var nested string
		if json.Unmarshal(content, &nested) != nil {
			return nvaArgs{}
		}
		content = []byte(nested)
	}
	var fields struct{ Aid, Cid, SeekTs json.RawMessage }
	if json.Unmarshal(content, &fields) != nil {
		return nvaArgs{}
	}
	number := func(raw json.RawMessage) json.Number {
		var n json.Number
		if json.Unmarshal(raw, &n) != nil {
			return ""
		}
		return n
	}
	return nvaArgs{Aid: number(fields.Aid), Cid: number(fields.Cid), SeekTs: number(fields.SeekTs)}
}
func splitNVA(a nvaArgs) (nvaArgs, error) {
	if a.URL == "" {
		return a, nil
	}
	if len(a.URL) > 32768 {
		return nvaArgs{}, invalid
	}
	u, e := url.Parse(a.URL)
	if e != nil {
		return nvaArgs{}, invalid
	}
	var keep []string
	for _, pair := range strings.Split(u.RawQuery, "&") {
		k, v, _ := strings.Cut(pair, "=")
		key, e := url.QueryUnescape(k)
		if e != nil {
			return nvaArgs{}, invalid
		}
		switch strings.ToLower(key) {
		case "nva_ext", "_nva_ext_":
			s, e := url.QueryUnescape(v)

			if e == nil {
				ext := extensionArgs(s)
				if ext.item().Cid > 0 {
					a.Aid, a.Cid = ext.Aid, ext.Cid
				}
				if a.SeekTs == "" {
					a.SeekTs = ext.SeekTs
				}
			}
		case "accesskey", "access_key", "access_token", "cookie", "sessdata":
			return nvaArgs{}, invalid
		default:
			keep = append(keep, pair)
		}
	}
	u.RawQuery = strings.Join(keep, "&")
	a.URL = u.String()
	return a, nil
}

type videoAPIError int

func (e videoAPIError) Error() string { return fmt.Sprintf("lookup-api-%d", int(e)) }

type videoHTTPError int

func (e videoHTTPError) Error() string { return fmt.Sprintf("lookup-http-%d", e) }
func (cfg *receiverSettings) loginCookie() *http.Cookie {
	if cfg == nil || cfg.account == nil || cfg.display == nil || cfg.display.Err() != nil {
		return nil
	}
	c := cfg.account.Load()
	if c != nil && !c.Expires.IsZero() && (cfg.now == nil || !cfg.now().Before(c.Expires)) {
		return nil
	}
	return c
}

func lookupFailure(err error) string {
	var dns *net.DNSError
	var netErr net.Error
	var status videoHTTPError
	var code videoAPIError
	var unknown x509.UnknownAuthorityError
	var host x509.HostnameError
	var bad x509.CertificateInvalidError
	var cert *tls.CertificateVerificationError
	switch {
	case errors.As(err, &dns):
		return "lookup-dns"
	case errors.As(err, &code):
		return code.Error()
	case errors.As(err, &unknown):
		return "lookup-ca"
	case errors.As(err, &host):
		return "lookup-hostname"
	case errors.As(err, &bad) && bad.Reason == x509.Expired:
		return "lookup-cert-time"
	case errors.As(err, &cert):
		return "lookup-certificate"
	case errors.As(err, &status):
		return status.Error()
	case errors.As(err, &netErr) && netErr.Timeout():
		return "lookup-timeout"
	case errors.As(err, &netErr):
		return "lookup-network"
	default:
		return "lookup-no-public-file"
	}
}

// ID-only Play is limited to a single public progressive file. Neither
// redirects nor account information are required by this client.
func publicNVA(ctx context.Context, now func() time.Time, item nvaItem) (string, error) {
	// Only ID-only shares need a lookup. Keep the standard 720p progressive profile.
	return fetchVideo(ctx, now, item, 64, 1, nil, nil, func(body io.Reader) (string, error) { return singleVideo(body, false) })
}
func lookupVideo(ctx context.Context, now func() time.Time, item nvaItem, requireHD bool) (string, error) {
	if now == nil || item.Aid <= 0 || item.Cid <= 0 {
		return "", invalid
	}
	return fetchVideo(ctx, now, item, 80, 1, nil, nil, func(body io.Reader) (string, error) { return singleVideo(body, requireHD) })
}

// Public GlobalSign Root R46 from the Mozilla CA bundle. The adapter's
// default roots cover only Google. Scope this addition to api.bilibili.com.
//
//go:embed globalsign-r46.pem
var biliRoot []byte

func videoRoots() (*x509.CertPool, error) {
	roots, err := x509.SystemCertPool()
	if err != nil || roots == nil {
		roots = x509.NewCertPool()
	}
	if !roots.AppendCertsFromPEM(biliRoot) {
		return nil, invalid
	}
	return roots, nil
}

func fetchVideo(ctx context.Context, now func() time.Time, item nvaItem, qn, flags int, auth *http.Cookie, report *lookupReport, parse func(io.Reader) (string, error)) (string, error) {
	if now == nil || item.Aid <= 0 || item.Cid <= 0 {
		return "", invalid
	}
	endpoint := fmt.Sprintf("https://api.bilibili.com/x/player/playurl?avid=%d&cid=%d&qn=%d&fnval=%d&platform=html5", item.Aid, item.Cid, qn, flags)
	return runLookup(ctx, flags, report, func(attempt context.Context) (string, error) {
		req, e := http.NewRequestWithContext(attempt, "GET", endpoint, nil)
		if e != nil {
			return "", e
		}
		req.Header.Set("User-Agent", "OwniceT3/1.0")
		req.Header.Set("Referer", "https://www.bilibili.com/")
		if auth != nil {
			req.AddCookie(auth)
		}
		roots, err := videoRoots()
		if err != nil {
			return "", err
		}
		tr := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, Time: now, MinVersion: tls.VersionTLS12}, DialContext: (&net.Dialer{Timeout: 1800 * time.Millisecond, FallbackDelay: 150 * time.Millisecond}).DialContext, ForceAttemptHTTP2: true, DisableKeepAlives: true, MaxResponseHeaderBytes: 16384}
		cl := &http.Client{Transport: tr, Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		res, e := cl.Do(req)
		if e != nil {
			return "", e
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return "", videoHTTPError(res.StatusCode)
		}
		return parse(res.Body)
	})
}

// Keep diagnostics strictly numeric or fixed labels. Never retain URLs,
// account data, server messages or the raw network error.
type lookupReport struct {
	Attempts []lookupAttempt `json:"attempts"`
}
type lookupAttempt struct {
	Format int    `json:"format"`
	Phase  string `json:"phase"`
	Result string `json:"result"`
	MS     int64  `json:"ms"`
}

func runLookup(ctx context.Context, flags int, report *lookupReport, fn func(context.Context) (string, error)) (string, error) {
	if report == nil {
		return fn(ctx)
	}
	total := 5500 * time.Millisecond
	if flags == 16 {
		total = 4500 * time.Millisecond
	}
	return timedLookup(ctx, flags, report, total, total, fn)
}
func timedLookup(ctx context.Context, flags int, report *lookupReport, total, perTry time.Duration, fn func(context.Context) (string, error)) (string, error) {
	bounded, stop := context.WithTimeout(ctx, total)
	defer stop()
	for i := 0; ; i++ {
		if bounded.Err() != nil {
			return "", bounded.Err()
		}
		var phase atomic.Int32
		trace := &httptrace.ClientTrace{
			DNSStart:             func(httptrace.DNSStartInfo) { phase.Store(1) },
			ConnectStart:         func(string, string) { phase.Store(2) },
			TLSHandshakeStart:    func() { phase.Store(3) },
			WroteRequest:         func(httptrace.WroteRequestInfo) { phase.Store(4) },
			GotFirstResponseByte: func() { phase.Store(5) },
		}
		start := time.Now()
		attempt, cancel := context.WithTimeout(httptrace.WithClientTrace(bounded, trace), perTry)
		value, err := fn(attempt)
		cancel()
		result := "ok"
		if err != nil {
			result = lookupFailure(err)
		}
		step := [...]string{"request", "dns", "connect", "tls", "headers", "body"}[phase.Load()]
		report.Attempts = append(report.Attempts, lookupAttempt{flags, step, result, time.Since(start).Milliseconds()})
		if i > 0 || (result != "lookup-timeout" && result != "lookup-dns" && result != "lookup-network") || bounded.Err() != nil {
			return value, err
		}
	}
}
func nvaSingleFile(r io.Reader) (string, error) {
	return singleVideo(r, false)
}
func singleVideo(r io.Reader, requireHD bool) (string, error) {
	var body struct {
		Code *int
		Data struct {
			Quality int
			Durl    []struct{ URL string }
		}
	}
	data, e := io.ReadAll(io.LimitReader(r, 131073))
	if e != nil {
		return "", e
	}
	if len(data) > 131072 || json.Unmarshal(data, &body) != nil || body.Code == nil {
		return "", invalid
	}
	if *body.Code != 0 {
		return "", videoAPIError(*body.Code)
	}
	if len(body.Data.Durl) != 1 {
		return "", invalid
	}
	if requireHD && body.Data.Quality != 80 {
		return "", invalid
	}
	return body.Data.Durl[0].URL, nil
}
func nvaVolume(n json.Number) (float64, error) {
	v, e := strconv.Atoi(string(n))
	if e != nil || v < 0 || v > 100 {
		return 0, invalid
	}
	return float64(v), nil
}
