package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

const prefix = "urn:x-cast:com.google.cast."
const app = "CC1AD845"

type object = map[string]any
type request struct {
	Type           string
	RequestID      int
	AppID          string
	MediaSessionID int
	Autoplay       *bool
	CurrentTime    float64
	Media          struct{ ContentID, ContentURL string }
	AppIDs         []string
}
type message struct {
	from, to, namespace string
	data                request
}

// Only the UTF-8 subset of CastMessage. Binary messages, including device
// authentication, are unsupported. Never synthesize an authentication reply.
func readCast(r io.Reader) (message, error) {
	var msg message
	var size uint32
	if err := binary.Read(r, binary.BigEndian, &size); err != nil {
		return msg, err
	}
	if size == 0 || size > 65536 {
		return msg, invalid
	}
	b := make([]byte, size)
	if _, err := io.ReadFull(r, b); err != nil {
		return msg, err
	}
	var seen [7]bool
	for len(b) > 0 {
		tag := b[0]
		b = b[1:]
		f := tag >> 3
		if f < 1 || f > 6 || seen[f] {
			return msg, invalid
		}
		seen[f] = true
		n, k := binary.Uvarint(b)
		if k <= 0 {
			return msg, invalid
		}
		b = b[k:]
		if f == 1 || f == 5 {
			if tag&7 != 0 || n != 0 {
				return msg, invalid
			}
			continue
		}
		if tag&7 != 2 || n == 0 || n > uint64(len(b)) || !utf8.Valid(b[:n]) {
			return msg, invalid
		}
		switch f {
		case 2:
			msg.from = string(b[:n])
		case 3:
			msg.to = string(b[:n])
		case 4:
			msg.namespace = string(b[:n])
		case 6:
			if json.Unmarshal(b[:n], &msg.data) != nil {
				return msg, invalid
			}
		}
		b = b[n:]
	}
	if !seen[1] || !seen[5] || msg.from == "" || len(msg.from) > 256 || msg.to == "" ||
		len(msg.to) > 256 || !strings.HasPrefix(msg.namespace, prefix) || msg.data.Type == "" {
		return msg, invalid
	}
	return msg, nil
}
func (m message) reply(w io.Writer, response object) error {
	response["requestId"] = m.data.RequestID
	payload, err := json.Marshal(response)
	if err != nil {
		return err
	}
	b := []byte{0, 0, 0, 0, 8, 0}
	add := func(tag byte, s string) {
		b = append(b, tag)
		b = binary.AppendUvarint(b, uint64(len(s)))
		b = append(b, s...)
	}
	add(18, m.to)
	add(26, m.from)
	add(34, m.namespace)
	b = append(b, 40, 0)
	add(50, string(payload))
	binary.BigEndian.PutUint32(b, uint32(len(b)-4))
	_, err = w.Write(b)
	return err
}

type connection struct {
	id        string
	launched  bool
	selection *receiverSettings
}

var serial atomic.Uint64

func (p *player) serveCast(c net.Conn) error {
	s := connection{selection: p.settings.Load(), id: fmt.Sprintf("cast-%d", serial.Add(1))}
	defer func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		// Stale disconnects must not dismiss a replacement Cast or DLNA load.
		if p.owner == s.id {
			p.run(s.id, "stop", "", 0)
		}
	}()
	for {
		c.SetDeadline(time.Now().Add(45 * time.Second))
		msg, err := readCast(c)
		if err != nil {
			return err
		}
		if p.live != nil && p.settings.Load() != s.selection {
			return msg.reply(c, object{"type": "INVALID_REQUEST"})
		}
		if res := p.handle(&s, msg); res != nil {
			if err := msg.reply(c, res); err != nil {
				return err
			}
		}
	}
}
func (p *player) handle(s *connection, m message) object {
	if !p.settings.Load().Cast {
		return object{"type": "LAUNCH_ERROR"}
	}
	q := m.data
	ns := strings.TrimPrefix(m.namespace, prefix)
	if ns == "tp.connection" && (q.Type == "CONNECT" || q.Type == "CLOSE") {
		return nil
	}
	if ns == "tp.heartbeat" && q.Type == "PING" {
		return object{"type": "PONG"}
	}
	bad := object{"type": "INVALID_REQUEST"}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.live != nil && s.selection != nil && p.settings.Load() != s.selection {
		return bad
	}
	if ns == "receiver" && m.to == "receiver-0" {
		switch q.Type {
		case "GET_APP_AVAILABILITY":
			availability := map[string]string{}
			for _, id := range q.AppIDs {
				availability[id] = "APP_UNAVAILABLE"
				if id == app {
					availability[id] = "APP_AVAILABLE"
				}
			}
			return object{"type": "GET_APP_AVAILABILITY", "availability": availability}
		case "LAUNCH":
			if q.AppID != app {
				return object{"type": "LAUNCH_ERROR"}
			}
			s.launched = true
		case "STOP":
			if _, err := p.run(s.id, "stop", "", 0); err != nil {
				return bad
			}
			s.launched = false
		case "GET_STATUS":
		default:
			return bad
		}
		apps := []object{}
		if s.launched {
			apps = append(apps, object{"appId": app, "sessionId": s.id, "transportId": s.id, "displayName": "Ownice Media",
				"namespaces": []object{{"name": prefix + "media"}}})
		}
		return object{"type": "RECEIVER_STATUS", "status": object{"applications": apps}}
	}
	if !s.launched || ns != "media" || m.to != s.id {
		return bad
	}
	var a result
	var err error
	switch q.Type {
	case "LOAD":
		uri := q.Media.ContentID
		if q.Media.ContentURL != "" {
			uri = q.Media.ContentURL
		}
		if p.live != nil && p.live.bili != nil {
			uri = p.live.biliURL(uri)
		}
		if q.CurrentTime < 0 {
			return bad
		}
		a, err = p.run(s.id, "load", uri, 0)
		if err == nil && q.CurrentTime > 0 {
			a, err = p.resumeLoad(s.id, q.CurrentTime)
		}
		if err == nil && (q.Autoplay == nil || *q.Autoplay) {
			a, err = p.run(s.id, "play", "", 0)
		}
		if err != nil {
			return object{"type": "LOAD_FAILED"}
		}
	case "GET_STATUS":
		a, err = p.run(s.id, "status", "", 0)
		if err == nil && a.State == "IDLE" {
			return object{"type": "MEDIA_STATUS", "status": []object{}}
		}
	case "PLAY", "PAUSE", "STOP", "SEEK":
		if p.owner != s.id || q.MediaSessionID != p.session || q.CurrentTime < 0 {
			return bad
		}
		a, err = p.run(s.id, strings.ToLower(q.Type), "", q.CurrentTime)
	default:
		return bad
	}
	if err != nil {
		return bad
	}
	status := object{"mediaSessionId": p.session, "playerState": a.State, "currentTime": a.Position, "playbackRate": 1}
	if q.Type == "LOAD" {
		status["media"] = object{"contentId": p.media, "duration": a.Duration, "streamType": "BUFFERED"}
	}
	return object{"type": "MEDIA_STATUS", "status": []object{status}}
}
