package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const dialService = "urn:dial-multiscreen-org:service:dial:1"
const dialDevice = "urn:dial-multiscreen-org:device:dial:1"
const dialUUID = "uuid:f007b509-2e2b-4254-9be0-7e323c39d002"

type launchRequest struct {
	ctx    context.Context
	code   string
	result chan error
}
type ytSession struct {
	launch chan launchRequest
	cancel context.CancelFunc
	done   <-chan struct{}
}

func (p *player) dial(w http.ResponseWriter, r *http.Request) {
	base := fmt.Sprintf("%s:1400", p.live.local)
	s := p.settings.Load().yt
	if s != nil {
		select {
		case <-s.done:
			s = nil
		default:
		}
	}
	if s == nil || r.Host != base || r.Header.Get("Origin") != "" {
		http.NotFound(w, r)
		return
	}
	root := "http://" + base + "/apps/"
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/xml; charset=utf-8")
	switch {
	case r.URL.Path == "/dial.xml" && r.Method == "GET":
		w.Header().Set("Application-URL", root)
		fmt.Fprintf(w, `<root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><device><deviceType>%s</deviceType><friendlyName>Ownice T3</friendlyName><manufacturer>Community</manufacturer><modelName>Ownice T3</modelName><UDN>%s</UDN></device></root>`, dialDevice, dialUUID)
	case r.URL.Path == "/apps/YouTube" && r.Method == "GET":
		io.WriteString(w, `<service xmlns="urn:dial-multiscreen-org:schemas:dial" dialVer="2.2"><name>YouTube</name><options allowStop="false"/><state>running</state><link rel="run" href="run"/></service>`)
	case r.URL.Path == "/apps/YouTube" && r.Method == "POST":
		raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
		values, err := url.ParseQuery(string(raw))
		code := values.Get("pairingCode")
		if e != nil || err != nil || !pairingID.MatchString(code) || len(values["pairingCode"]) != 1 || values.Get("theme") == "m" {
			w.WriteHeader(400)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		ch := make(chan error, 1)
		select {
		case s.launch <- launchRequest{ctx, code, ch}:
		case <-ctx.Done():
			w.WriteHeader(503)
			return
		}
		select {
		case err := <-ch:
			if err != nil {
				w.WriteHeader(503)
				return
			}
			w.Header().Set("Location", root+"YouTube/run")
			w.WriteHeader(201)
		case <-ctx.Done():
			w.WriteHeader(503)
		}
	default:
		http.NotFound(w, r)
	}
}

func ytPosition(v any) float64 {
	f, e := strconv.ParseFloat(fmt.Sprint(v), 64)
	if e != nil || math.IsNaN(f) || f < 0 || f > 604800 {
		return 0
	}
	return f
}

type ytQueue struct {
	ids   []string
	index int
	id    string
}

func (q *ytQueue) command(m ytMessage) (string, float64) {
	arg := m.args
	switch m.name {
	case "setPlaylist", "updatePlaylist":
		primary, _ := arg["videoId"].(string)
		if primary == "" && m.name == "setPlaylist" {
			var detail struct{ VideoID string }
			if raw, ok := arg["eventDetails"].(string); ok && json.Unmarshal([]byte(raw), &detail) == nil {
				primary = detail.VideoID
			}
		}
		if primary != "" && !videoID.MatchString(primary) {
			return "", 0
		}
		raw, _ := arg["videoIds"].(string)
		ids := strings.Split(raw, ",")
		if raw == "" || len(ids) > 256 {
			ids = []string{primary}
		}
		idx := -1
		for i, id := range ids {
			if !videoID.MatchString(id) {
				return "", 0
			}
			if id == primary {
				idx = i
			}
		}
		// A phone can send a global playlist index with only the selected
		// video, or a stale queue snapshot. Its explicit selection wins.
		if primary != "" && idx < 0 {
			ids = []string{primary}
			idx = 0
		}
		index, err := strconv.Atoi(fmt.Sprint(arg["currentIndex"]))
		if err == nil && index >= 0 && index < len(ids) && (primary == "" || ids[index] == primary) {
			idx = index
		}
		if idx < 0 && m.name == "updatePlaylist" {
			// On an idle receiver, remember queue replacements without starting
			// playback until the phone explicitly sends Play.
			if q.id == "" {
				q.ids, q.index = ids, 0
				return "", 0
			}
			// Adding to the queue does not switch the current picture.
			for i, id := range ids {
				if id == q.id {
					q.ids, q.index = ids, i
					return "status", 0
				}
			}
			return "", 0
		}
		if idx < 0 {
			idx = 0
		}
		q.ids, q.index = ids, idx
		if m.name == "updatePlaylist" && q.id == ids[idx] {
			return "status", 0
		}
	case "next":
		if q.index+1 >= len(q.ids) {
			return "", 0
		}
		q.index++
	case "previous":
		if q.index < 1 {
			return "", 0
		}
		q.index--
	case "play":
		if id, _ := arg["videoId"].(string); id != "" && id != q.id {
			return q.command(ytMessage{"setPlaylist", arg})
		}
		if q.id != "" {
			return "play", 0
		}
		if len(q.ids) == 0 {
			return "", 0
		}
	case "pause":
		return "pause", 0
	case "seekTo":
		val := arg["currentTime"]
		if val == nil || val == "" {
			val = arg["newTime"]
		}
		return "seek", ytPosition(val)
	case "stopVideo":
		return "stop", 0
	case "getNowPlaying", "getState", "remoteConnected":
		return "status", 0
	default:
		return "", 0
	}
	q.id = q.ids[q.index]
	return "load", ytPosition(arg["currentTime"])
}

// A single read pump owns the long poll. Only the command loop sends
// reports, so acknowledgements advance in the order Home handles them.
type ytBatch struct {
	aid    int
	events []ytMessage
}

func (l lounge) listen(ctx context.Context, batches chan<- ytBatch) {
	defer close(batches)
	failures := 0
	for ctx.Err() == nil {
		r, e := l.open(ctx, l.bind(true), nil)
		if e == nil {
			reader := bufio.NewReader(r)
			for {
				events, err := l.readBatch(reader)
				if err != nil {
					break
				}
				failures = 0
				select {
				case batches <- ytBatch{l.aid, events}:
				case <-ctx.Done():
					r.Close()
					return
				}
			}
			r.Close()
		}
		failures++
		if failures >= 4 {
			return
		}
		select {
		case <-time.After(time.Duration(failures) * time.Second):
		case <-ctx.Done():
			return
		}
	}
}
func (p *player) ytAction(s *ytSession, action, id string, pos float64) (result, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.settings.Load().yt != s {
		return idle, invalid
	}
	return p.run("youtube", action, id, pos)
}

// Track actual sender presence separately from the player state. A
// disconnected phone can fall back to local playback even with Home open.
func phonePresent(msg ytMessage) (bool, bool) {
	switch msg.name {
	case "remoteConnected", "setPlaylist":
		return true, true
	case "remoteDisconnected":
		return false, true
	case "loungeStatus":
		raw, ok := msg.args["devices"].(string)
		var devices []struct{ Type string }
		if !ok || json.Unmarshal([]byte(raw), &devices) != nil || devices == nil {
			return false, false
		}
		for _, d := range devices {
			if d.Type == "REMOTE_CONTROL" {
				return true, true
			}
		}
		return false, true
	}
	return false, false
}
func (p *player) youtube(ctx context.Context, s *ytSession, l *lounge) {
	defer s.cancel()
	status := func(label string) { p.live.bili.ytStatus.Store(&label) }
	status("connecting")
	defer func() {
		if ctx.Err() != nil {
			status("closed")
		}
	}()
	defer func() {
		if ctx.Err() == nil {
			p.ytAction(s, "yt-error", "", 0)
		}
	}()
	initial, e := l.start(ctx)
	if e != nil {
		status(e.Error())
		return
	}
	code, e := l.pair(ctx, "")
	if e != nil {
		status(e.Error())
		return
	}
	status("TV code ready")
	if _, e = p.ytAction(s, "yt-code", code, 0); e != nil {
		return
	}
	batches := make(chan ytBatch, 2)
	batches <- ytBatch{l.aid, initial}
	go l.listen(ctx, batches)
	refresh := time.NewTicker(time.Minute)
	defer refresh.Stop()
	clock := time.NewTicker(time.Second)
	defer clock.Stop()
	var q ytQueue
	var paired bool
	var last result
	reportFailures := 0
	for {
		var msgs []ytMessage
		periodic := false
		select {
		case <-ctx.Done():
			return
		case req := <-s.launch:
			reqctx, stop := context.WithCancel(req.ctx)
			remove := context.AfterFunc(ctx, stop)
			_, err := l.pair(reqctx, req.code)
			remove()
			stop()
			req.result <- err
			if err == nil {
				paired = true
				p.ytAction(s, "yt-linked", "", 0)
			}
			continue
		case <-refresh.C:
			if !paired {
				code, e = l.pair(ctx, "")
				if e != nil {
					return
				}
				if _, e = p.ytAction(s, "yt-code", code, 0); e != nil {
					return
				}
			}
			continue
		case <-clock.C:
			if q.id == "" {
				continue
			}
			periodic = true
			msgs = []ytMessage{{name: "getNowPlaying"}}
		case b, ok := <-batches:
			if !ok {
				return
			}
			l.aid = b.aid
			msgs = b.events
		}
		for _, msg := range msgs {
			if msg.name == "gracefulDisconnect" || msg.name == "stop" {
				return
			}
			if present, known := phonePresent(msg); known && paired != present {
				paired = present
				if paired {
					status("phone linked")
					p.ytAction(s, "yt-linked", "", 0)
				} else {
					status("phone disconnected")
					if q.id == "" {
						p.ytAction(s, "yt-unlinked", "", 0)
					}
				}
			}
			if !periodic {
				switch msg.name {
				case "setPlaylist", "updatePlaylist":
					p.live.bili.ytLists.Add(1)
				case "play":
					p.live.bili.ytPlays.Add(1)
				}
			}
			action, pos := q.command(msg)
			if action == "load" {
				p.live.bili.ytLoads.Add(1)
				status("play requested")
			}
			if action == "" {
				continue
			}
			id := ""
			if action == "load" {
				id = q.id
			}
			a, err := p.ytAction(s, action, id, pos)
			if err != nil {
				a = idle
			}
			if q.id != "" {
				status(a.State)
			}
			if periodic && last.State == a.State && last.Duration == a.Duration && math.Abs(a.Position-last.Position) < 0.75 {
				continue
			}
			if err = l.report(ctx, a, q.id, reportFailures > 0 || action == "load" || a.Duration != last.Duration || !periodic && action == "status"); err != nil {
				reportFailures++
				if reportFailures >= 3 {
					return
				}
				continue
			}
			reportFailures = 0
			last = a
			if a.State == "IDLE" && q.id != "" {
				q.id = ""
				if !paired {
					p.ytAction(s, "yt-unlinked", "", 0)
				}
			}
		}
	}
}
