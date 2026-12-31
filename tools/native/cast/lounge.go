package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Anonymous YouTube sessions live only while Home is connected. The API
// carries session data in query strings, so never expose raw network errors.
const loungeAPI = "https://www.youtube.com/api/lounge/"

var videoID = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
var tvCode = regexp.MustCompile(`^[0-9]{8,16}$`)
var pairingID = regexp.MustCompile(`^[A-Za-z0-9_-]{6,128}$`)

type lounge struct {
	base, device, screen, secret, token, sid, gsid string
	aid, rid, offset                               int
	client                                         *http.Client
}
type ytMessage struct {
	name string
	args map[string]any
}

func newLounge() *lounge {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		panic(err)
	}
	return &lounge{base: loungeAPI, device: hex.EncodeToString(id[:]), rid: 10000,
		client: &http.Client{Timeout: 75 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (l *lounge) open(ctx context.Context, path string, data url.Values) (io.ReadCloser, error) {
	method := "GET"
	var body io.Reader
	if data != nil {
		method = "POST"
		body = strings.NewReader(data.Encode())
	}
	req, err := http.NewRequestWithContext(ctx, method, l.base+path, body)
	if err != nil {
		return nil, invalid
	}
	if data != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	req.Header.Set("User-Agent", "OwniceT3/1.0")
	resp, err := l.client.Do(req)
	if err != nil {
		var cert *tls.CertificateVerificationError
		var dns *net.DNSError
		switch {
		case errors.As(err, &cert):
			return nil, errors.New("TLS verification failed")
		case errors.As(err, &dns):
			return nil, errors.New("DNS unavailable")
		case errors.Is(err, context.DeadlineExceeded):
			return nil, errors.New("request timed out")
		default:
			return nil, errors.New("YouTube connection failed")
		}
	}
	if resp.StatusCode/100 != 2 {
		resp.Body.Close()
		return nil, fmt.Errorf("YouTube HTTP %d", resp.StatusCode)
	}
	return resp.Body, nil
}
func (l *lounge) post(ctx context.Context, path string, data url.Values) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	r, e := l.open(ctx, path, data)
	if e != nil {
		return "", e
	}
	defer r.Close()
	b, e := io.ReadAll(io.LimitReader(r, 131073))
	if e != nil || len(b) > 131072 {
		return "", invalid
	}
	return string(b), nil
}
func (l *lounge) bind(rpc bool) string {
	q := url.Values{"device": {"LOUNGE_SCREEN"}, "id": {l.device}, "app": {"ownice"}, "name": {"Ownice T3"}, "theme": {"cl"}, "VER": {"8"}, "v": {"2"}, "mdxVersion": {"2"}, "loungeIdToken": {l.token}, "t": {"1"}, "zx": {strconv.FormatInt(time.Now().UnixNano(), 36)}}
	q.Set("screenIdSecret", l.secret)
	q.Set("enforce_screen_id_secret_validation", "true")
	q.Set("deviceInfo", `{"brand":"Ownice","model":"T3","os":"Linux","clientName":"TVHTML5","dialAdditionalDataSupportLevel":"unsupported"}`)
	q.Set("cst", "m")
	q.Set("TYPE", "xmlhttp")
	if l.sid != "" {
		q.Set("SID", l.sid)
		q.Set("gsessionid", l.gsid)
		q.Set("AID", strconv.Itoa(l.aid))
	} else {
		q.Set("CVER", "1")
	}
	if rpc {
		q.Set("RID", "rpc")
		q.Set("CI", "0")
		q.Set("TYPE", "xmlhttp")
	} else {
		l.rid++
		q.Set("RID", strconv.Itoa(l.rid))
	}
	return "bc/bind?" + q.Encode()
}
func (l *lounge) start(ctx context.Context) ([]ytMessage, error) {
	id, e := l.post(ctx, "pairing/generate_screen_id?enable_screen_id_secret_generation=true", nil)
	if e != nil {
		return nil, fmt.Errorf("screen: %w", e)
	}
	var screen struct{ ScreenID, ScreenIDSecret string }
	if json.Unmarshal([]byte(id), &screen) != nil || screen.ScreenID == "" || screen.ScreenIDSecret == "" {
		return nil, errors.New("invalid screen response")
	}
	id = screen.ScreenID
	l.secret = screen.ScreenIDSecret
	l.screen = id
	payload, e := l.post(ctx, "pairing/get_lounge_token_batch", url.Values{"screen_ids": {id}})
	if e != nil {
		return nil, fmt.Errorf("session: %w", e)
	}
	var response struct {
		Screens []struct{ ScreenID, LoungeToken string }
	}
	if json.Unmarshal([]byte(payload), &response) != nil || len(response.Screens) != 1 || response.Screens[0].ScreenID != id || response.Screens[0].LoungeToken == "" {
		return nil, errors.New("missing session")
	}
	l.token = response.Screens[0].LoungeToken
	initial, e := l.post(ctx, l.bind(false), url.Values{"count": {"0"}})
	if e != nil {
		return nil, fmt.Errorf("bind: %w", e)
	}
	r := bufio.NewReader(strings.NewReader(initial))
	var events []ytMessage
	for {
		batch, e := l.readBatch(r)
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, errors.New("invalid bind response")
		}
		events = append(events, batch...)
	}
	if l.sid == "" || l.gsid == "" {
		return nil, errors.New("incomplete bind")
	}
	return events, nil
}
func (l *lounge) pair(ctx context.Context, code string) (string, error) {
	form := url.Values{"screen_id": {l.screen}, "screen_name": {"Ownice T3"}, "device_id": {l.device}, "app": {"ownice"}, "access_type": {"permanent"}}
	form.Set("screenIdSecret", l.secret)
	form.Set("screen_id_secret", l.secret)
	form.Set("enforce_screen_id_secret_validation", "true")
	if code != "" {
		if !pairingID.MatchString(code) {
			return "", invalid
		}
		form.Set("pairing_code", code)
		_, e := l.post(ctx, "pairing/register_pairing_code", form)
		return "", e
	}
	form.Set("lounge_token", l.token)
	s, e := l.post(ctx, "pairing/get_pairing_code?ctx=pair", form)
	if e != nil {
		return "", e
	}
	s = strings.ReplaceAll(strings.TrimSpace(s), " ", "")
	if !tvCode.MatchString(s) {
		return "", errors.New("invalid TV code response")
	}
	return s, nil
}
func (l *lounge) readBatch(r *bufio.Reader) ([]ytMessage, error) {
	line, e := r.ReadSlice('\n')
	if e != nil {
		if e == io.EOF && len(line) > 0 {
			return nil, invalid
		}
		return nil, e
	}
	n, e := strconv.Atoi(strings.TrimSpace(string(line)))
	if e != nil || n < 1 || n > 262144 {
		return nil, invalid
	}
	b := make([]byte, n)
	if _, e = io.ReadFull(r, b); e != nil {
		return nil, invalid
	}
	var rows [][]json.RawMessage
	if json.Unmarshal(b, &rows) != nil {
		return nil, invalid
	}
	var batch []ytMessage
	for _, row := range rows {
		var aid int
		var fields []json.RawMessage
		var name string
		if len(row) != 2 || json.Unmarshal(row[0], &aid) != nil || json.Unmarshal(row[1], &fields) != nil || len(fields) < 1 || json.Unmarshal(fields[0], &name) != nil {
			return nil, invalid
		}
		if aid <= l.aid && l.sid != "" {
			continue
		}
		l.aid = aid
		switch name {
		case "c", "S":
			var val string
			if len(fields) < 2 || json.Unmarshal(fields[1], &val) != nil {
				return nil, invalid
			}
			if name == "c" {
				l.sid = val
			} else {
				l.gsid = val
			}
		case "noop":
		default:
			var args map[string]any
			if len(fields) > 1 {
				json.Unmarshal(fields[1], &args)
			}
			batch = append(batch, ytMessage{name, args})
		}
	}
	return batch, nil
}

// Send the timeline in both the initial media description and the
// incremental state events. Times are seconds, including fractional seeks.
func (l *lounge) report(ctx context.Context, a result, id string, describe bool) error {
	state := map[string]string{"IDLE": "0", "PLAYING": "1", "PAUSED": "2", "BUFFERING": "3"}[a.State]
	data := url.Values{"ofs": {strconv.Itoa(l.offset)}}
	names := []string{"onStateChange"}
	if describe {
		names = []string{"nowPlaying", "onStateChange"}
		if id != "" {
			data.Set("req0_videoId", id)
		}
	}
	for i, name := range names {
		key := "req" + strconv.Itoa(i) + "_"
		data.Set(key+"_sc", name)
		data.Set(key+"state", state)
		data.Set(key+"currentTime", fmt.Sprint(a.Position))
		data.Set(key+"duration", fmt.Sprint(a.Duration))
		data.Set(key+"seekableStartTime", "0")
		data.Set(key+"seekableEndTime", fmt.Sprint(a.Duration))
		data.Set(key+"loadedTime", fmt.Sprint(a.Loaded))
	}
	data.Set("count", strconv.Itoa(len(names)))
	l.offset += len(names)
	_, e := l.post(ctx, l.bind(false), data)
	return e
}
