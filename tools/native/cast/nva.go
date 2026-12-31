package main

// Binary NVA command channel. Protocol notes: https://www.xfangfang.cn/028
import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"sync"
	"time"
)

const (
	nvaCmd        = 0xe0
	nvaReplyFrame = 0xc0
	nvaPing       = 0xe4
)

type nvaRequest struct {
	serial uint32
	method string
	args   nvaArgs
}

func readNVA(r *bufio.Reader) (nvaRequest, error) {
	var req nvaRequest
	var head [6]byte
	if _, err := io.ReadFull(r, head[:]); err != nil {
		return req, err
	}
	req.serial = binary.BigEndian.Uint32(head[2:])
	count := head[1]
	switch head[0] {
	case nvaPing:
		if count != 0 {
			return req, invalid
		}
	case nvaReplyFrame:
		if count > 1 {
			return req, invalid
		}
	case nvaCmd:
		if count != 2 && count != 3 {
			return req, invalid
		}
		var tag [10]byte
		if _, e := io.ReadFull(r, tag[:]); e != nil || string(tag[:9]) != "\x01\x07Command" || tag[9] == 0 || tag[9] > 64 {
			return req, invalid
		}
		name := make([]byte, int(tag[9]))
		if _, e := io.ReadFull(r, name); e != nil {
			return req, e
		}
		req.method = string(name)
		count -= 2
	default:
		return req, invalid
	}
	if count == 1 {
		var size uint32
		if e := binary.Read(r, binary.BigEndian, &size); e != nil || size > 65536 {
			return req, invalid
		}
		if req.method == "" {
			_, e := io.CopyN(io.Discard, r, int64(size))
			return req, e
		}
		b := make([]byte, size)
		if _, e := io.ReadFull(r, b); e != nil {
			return req, e
		}
		if len(b) > 0 && json.Unmarshal(b, &req.args) != nil {
			return req, invalid
		}
	}
	return req, nil
}

type nvaWriter struct {
	c   net.Conn
	mu  sync.Mutex
	seq uint32
}

func (w *nvaWriter) send(kind byte, serial uint32, method string, v object) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if kind != nvaReplyFrame {
		w.seq++
		serial = w.seq
	}
	b := binary.BigEndian.AppendUint32([]byte{kind, 0}, serial)
	if kind == nvaCmd {
		b[1] = 2
		b = append(b, "\x01\x07Command"...)
		b = append(b, byte(len(method)))
		b = append(b, method...)
	}
	if v != nil {
		data, e := json.Marshal(v)
		if e != nil {
			return e
		}
		b[1]++
		b = binary.BigEndian.AppendUint32(b, uint32(len(data)))
		b = append(b, data...)
	}
	w.c.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_, e := w.c.Write(b)
	return e
}
func (w *nvaWriter) notify(method string, v object) error { return w.send(nvaCmd, 0, method, v) }

// One display owns the player. A restored NVA connection can only control
// media from that display, never a later DLNA or Cast replacement.
type nvaMedia struct {
	session  int
	item     nvaItem
	original string
	qn       int
}

func (p *player) nvaAction(cfg *receiverSettings, action string, value float64) (result, nvaItem, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.settings.Load() != cfg || cfg.display.Err() != nil {
		return idle, nvaItem{}, invalid
	}
	if action == "audio" || action == "volume" {
		a, e := p.run("dlna", action, "", value)
		return a, nvaItem{}, e
	}
	if p.owner != "dlna" || p.nva.session != p.session || p.nva.session == 0 {
		if action == "status" || action == "stop" {
			return idle, nvaItem{}, nil
		}
		return idle, nvaItem{}, invalid
	}
	a, e := p.run("dlna", action, "", value)
	return a, p.nva.item, e
}
func (p *player) nvaLoad(ctx context.Context, cfg *receiverSettings, args nvaArgs) (result, nvaItem, error) {
	b := p.live.bili.nva
	b.mark("parsing")
	var reportLookup lookupReport
	b.lookup.Store(nil)
	defer func() {
		if len(reportLookup.Attempts) > 0 {
			b.lookup.Store(&reportLookup)
		}
	}()
	a, e := splitNVA(args)
	if e != nil {
		b.mark("invalid-link")
		return idle, nvaItem{}, e
	}
	item := a.item()
	selection := p.live.bili.selection.Add(1)
	report := loadReport{Source: "NVA", Outcome: "failed"}
	defer func() { p.live.bili.diag.record(report) }()
	var backup string
	uri := p.live.biliURL(a.URL)
	original := uri
	qn, _ := a.UserDesireQn.Int64()
	if qn != 64 {
		qn = 80
	}
	var dash *dashPair
	if sourceLabel(uri) != "adapter" && item.Cid > 0 {
		dash = p.live.dashFor(ctx, cfg, item, int(qn), true, &reportLookup)
	}
	if uri != "" {
		b.urls.Add(1)
	} else {
		b.ids.Add(1)
	}
	if dash != nil {
		backup, uri = uri, dash.Video.URL
		report.HD = "dash"
		b.resolved.Add(1)
	} else if uri == "" {
		if item.Cid == 0 {
			b.mark("missing-link-or-ids")
			return idle, item, invalid
		}
		b.mark("lookup")
		if cfg.now == nil {
			b.mark("missing-clock")
			return idle, item, invalid
		}
		media, err := fetchVideo(ctx, cfg.now, item, 80, 1, cfg.loginCookie(), &reportLookup, nvaSingleFile)
		if err != nil {
			b.mark(lookupFailure(err))
			return idle, item, err
		}
		b.mark("validating-source")
		uri = p.live.biliURL(media)
		if uri == "" {
			return idle, item, invalid
		}
		b.resolved.Add(1)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil || p.settings.Load() != cfg || p.live.bili.selection.Load() != selection {
		return idle, item, invalid
	}
	b.mark("browser-loading")
	loaded, e := p.runMedia("dlna", "load", uri, 0, backup, dash)
	if e != nil {
		b.mark("browser-load-failed")
		return idle, item, e
	}
	report.Width, report.Height = loaded.Width, loaded.Height
	report.Number = uint64(p.session)
	report.Outcome = "loaded"
	if loaded.Backup {
		report.Outcome = "loaded-backup"
	}
	if dash == nil || loaded.Backup {
		qn = 0
	}
	p.nva = nvaMedia{p.session, item, original, int(qn)}
	if offset := a.position(); offset > 0 {
		b.mark("seeking")
		if _, e = p.resumeLoad("dlna", offset); e != nil {
			report.Outcome = "seek-failed"
			b.mark("seek-failed")
			return idle, item, e
		}
	}
	b.mark("browser-play")
	res, e := p.run("dlna", "play", "", 0)
	if e == nil {
		b.playing.Add(1)
		b.mark("started")
	}
	return res, item, e
}
func nvaState(r result) int {
	switch r.State {
	case "PLAYING":
		return 4
	case "PAUSED":
		return 5
	}
	return 7
}
func (p *player) nvaSession(ctx context.Context, cancel context.CancelFunc, c net.Conn, reader *bufio.Reader, cfg *receiverSettings) {
	stats := p.live.bili.nva
	stats.connected.Add(1)
	defer stats.connected.Add(-1)
	defer cancel()
	writer := &nvaWriter{c: c}
	requests := make(chan nvaRequest, 8)
	go func() {
		defer cancel()
		for {
			// A sender may only listen for progress for the entire movie.
			// Bound a partial frame, not the interval between commands.
			c.SetReadDeadline(time.Time{})
			if _, e := reader.Peek(1); e != nil {
				return
			}
			c.SetReadDeadline(time.Now().Add(5 * time.Second))
			q, e := readNVA(reader)
			if e != nil {
				stats.frameErrors.Add(1)
				stats.mark("invalid-frame")
				return
			}
			if q.method == "" {
				continue
			}
			select {
			case requests <- q:
			case <-ctx.Done():
				return
			default:
				return
			}
		}
	}()
	go func() {
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				if writer.send(nvaPing, 0, "", nil) != nil {
					cancel()
					return
				}
			}
		}
	}()
	last := 7
	publish := func(a result, item nvaItem, load bool) error {
		state := nvaState(a)
		if load && item.Cid != 0 {
			if e := writer.notify("OnEpisodeSwitch", object{"playItem": item}); e != nil {
				return e
			}
		}
		if state != last || load {
			if e := writer.notify("OnPlayState", object{"playState": state}); e != nil {
				return e
			}
			last = state
		}
		if state != 7 {
			return writer.notify("OnProgress", object{"position": int(a.Position), "duration": int(a.Duration)})
		}
		return nil
	}
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if p.settings.Load() != cfg {
				return
			}
			a, item, e := p.nvaAction(cfg, "status", 0)
			if e == nil && publish(a, item, false) != nil {
				return
			}
		case q := <-requests:
			if p.settings.Load() != cfg || ctx.Err() != nil {
				return
			}
			stats.commands.Add(1)
			var response object
			var a result
			var item nvaItem
			var e error
			load := false
			switch q.method {
			case "Play", "PlayUrl":
				if q.method == "Play" {
					stats.playRequests.Add(1)
				} else {
					stats.urlRequests.Add(1)
				}
				if writer.send(nvaReplyFrame, q.serial, "", nil) != nil || writer.notify("OnPlayState", object{"playState": 3}) != nil {
					return
				}
				load = true
				a, item, e = p.nvaLoad(ctx, cfg, q.args)
			case "Pause", "Resume", "Stop", "Seek":
				action := map[string]string{"Pause": "pause", "Resume": "play", "Stop": "stop", "Seek": "seek"}[q.method]
				a, item, e = p.nvaAction(cfg, action, q.args.position())
			case "GetVolume", "SetVolume":
				action := "audio"
				var volume float64
				if q.method == "SetVolume" {
					action = "volume"
					volume, e = nvaVolume(q.args.Volume)
				}
				if e == nil {
					a, _, e = p.nvaAction(cfg, action, volume)
				}
				if q.method == "GetVolume" {
					response = object{"volume": a.Volume}
				}
			case "SwitchQuality":
				qn, _ := q.args.Qn.Int64()
				e = p.switchQuality(ctx, cfg, int(qn))
				response = object{"success": e == nil}
			case "GetPlayInfo":
				a, item, e = p.nvaAction(cfg, "status", 0)
				response = object{"playItem": item, "aid": item.Aid, "cid": item.Cid, "playState": nvaState(a), "position": int(a.Position), "duration": int(a.Duration)}
			case "GetTVInfo":
				response = object{"name": tvFriendlyName, "uuid": nvaID}
			default:
				stats.unsupported.Add(1)
			}
			if e != nil {
				stats.failed.Add(1)
				if load {
					last = 0
					if publish(idle, nvaItem{}, false) != nil {
						return
					}
				}
			}
			if !load && writer.send(nvaReplyFrame, q.serial, "", response) != nil {
				return
			}
			if e == nil && (load || q.method == "Pause" || q.method == "Resume" || q.method == "Seek" || q.method == "Stop") {
				if publish(a, item, load) != nil {
					return
				}
			}
		}
	}
}
