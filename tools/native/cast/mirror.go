package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// MS-MICE Source Ready, plaintext version 1, default WFD port. Don't
// negotiate protected streams or follow a source-provided address.
func sourceReady(r io.Reader) error {
	var hdr [4]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return err
	}
	n := int(binary.BigEndian.Uint16(hdr[:]))
	if n < 9 || n > 2048 || hdr[2] != 1 || hdr[3] != 1 {
		return invalid
	}
	b := make([]byte, n-4)
	if _, err := io.ReadFull(r, b); err != nil {
		return err
	}
	found := false
	for len(b) > 0 {
		if len(b) < 3 {
			return invalid
		}
		size := int(binary.BigEndian.Uint16(b[1:]))
		if size > len(b)-3 {
			return invalid
		}
		switch b[0] {
		case 1:
			if size == 0 || size%2 != 0 {
				return invalid
			}
		case 2:
			if found || size != 2 || binary.BigEndian.Uint16(b[3:]) != 7236 {
				return invalid
			}
			found = true
		case 3:
			if size != 16 {
				return invalid
			}
		default:
			return invalid
		}
		b = b[3+size:]
	}
	if !found {
		return invalid
	}
	return nil
}

type packet struct {
	line, body string
	headers    map[string]string
}
type rtsp struct {
	net.Conn
	r *bufio.Reader
}

func (s rtsp) read() (packet, error) {
	var p packet
	p.headers = make(map[string]string)
	s.SetDeadline(time.Now().Add(35 * time.Second))
	for i := 0; i < 48; i++ {
		b, err := s.r.ReadSlice('\n')
		if err != nil {
			return p, err
		}
		line := strings.TrimSuffix(string(b), "\r\n")
		if strings.ContainsAny(line, "\r\n\x00") {
			return p, invalid
		}
		if i == 0 {
			p.line = line
			continue
		}
		if line == "" {
			if _, err := strconv.ParseUint(p.headers["cseq"], 10, 32); err != nil {
				return p, invalid
			}
			if val, ok := p.headers["content-length"]; ok {
				n, err := strconv.ParseUint(val, 10, 14)
				if err != nil {
					return p, invalid
				}
				b := make([]byte, n)
				if _, err = io.ReadFull(s.r, b); err != nil {
					return p, err
				}
				p.body = string(b)
			}
			return p, nil
		}
		k, v, ok := strings.Cut(line, ":")
		k = strings.ToLower(strings.TrimSpace(k))
		if _, dup := p.headers[k]; !ok || dup {
			return p, invalid
		}
		p.headers[k] = strings.TrimSpace(v)
	}
	return p, invalid
}
func (s rtsp) send(line, seq, headers, body string) error {
	if body != "" {
		headers += fmt.Sprintf("Content-Type: text/parameters\r\nContent-Length: %d\r\n", len(body))
	}
	s.SetWriteDeadline(time.Now().Add(3 * time.Second))
	_, err := fmt.Fprintf(s, "%s\r\nCSeq: %s\r\n%s\r\n%s", line, seq, headers, body)
	return err
}

const okLine = "RTSP/1.0 200 OK"
const avc = "28 00 02 02 00000021 00000000 00000000 00 0000 0000 00 none none"
const hevc = "28 02 01 0001 000000000020 000000000000 000000000000 00 0000 0000 00 00"

func (s rtsp) session(port int, playing chan<- struct{}) error {
	caps := map[string]string{
		"wfd_video_formats": avc, "wfd2_video_formats": hevc,
		"wfd_audio_codecs": "AAC 00000001 00", "wfd2_audio_codecs": "AAC 00000001 00",
		"wfd_client_rtp_ports":   fmt.Sprintf("RTP/AVP/UDP;unicast %d 0 mode=play", port),
		"wfd_content_protection": "none", "wfd_uibc_capability": "none",
	}
	var uri, session, stage string
	for {
		m, err := s.read()
		if err != nil {
			return err
		}
		seq := m.headers["cseq"]
		method, _, _ := strings.Cut(m.line, " ")
		reply := func(body string) error { return s.send(okLine, seq, "", body) }
		switch method {
		case "OPTIONS":
			if stage != "" {
				return invalid
			}
			err = s.send(okLine, seq, "Public: org.wfa.wfd1.0, GET_PARAMETER, SET_PARAMETER\r\n", "")
			if err == nil {
				err = s.send("OPTIONS * RTSP/1.0", "101", "Require: org.wfa.wfd1.0\r\n", "")
			}
			stage = "options"
		case "RTSP/1.0":
			if m.line != okLine {
				return invalid
			}
			switch {
			case stage == "options" && seq == "101":
				stage = "parameters"
			case stage == "setup" && seq == "102":
				session, _, _ = strings.Cut(m.headers["session"], ";")
				if session == "" || len(session) > 128 {
					return invalid
				}
				err = s.send("PLAY "+uri+" RTSP/1.0", "103", "Session: "+session+"\r\n", "")
				stage = "play"
			case stage == "play" && seq == "103":
				stage = "playing"
				close(playing)
			case stage == "closing" && seq == "104":
				return nil
			default:
				return invalid
			}
		case "GET_PARAMETER":
			var answer strings.Builder
			for _, v := range strings.Split(m.body, "\r\n") {
				if val, ok := caps[v]; ok {
					fmt.Fprintf(&answer, "%s: %s\r\n", v, val)
				}
			}
			err = reply(answer.String())
		case "SET_PARAMETER":
			var trigger string
			for _, line := range strings.Split(m.body, "\r\n") {
				key, value, _ := strings.Cut(line, ":")
				value = strings.TrimSpace(value)
				switch key {
				case "wfd_content_protection":
					if value != "none" {
						return invalid
					}
				case "wfd_trigger_method":
					trigger = value
				case "wfd_presentation_URL":
					raw, _, _ := strings.Cut(value, " ")
					u, e := url.Parse(raw)
					if e != nil || u.Scheme != "rtsp" || u.Host == "" || u.User != nil || strings.ContainsAny(raw, "\r\n\x00") {
						return invalid
					}
					uri = raw
				}
			}
			if err = reply(""); err != nil {
				return err
			}
			switch trigger {
			case "SETUP":
				if stage != "parameters" || uri == "" {
					return invalid
				}
				err = s.send("SETUP "+uri+" RTSP/1.0", "102", fmt.Sprintf("Transport: RTP/AVP/UDP;unicast;client_port=%d\r\n", port), "")
				stage = "setup"
			case "TEARDOWN":
				err = s.send("TEARDOWN "+uri+" RTSP/1.0", "104", "Session: "+session+"\r\n", "")
				stage = "closing"
			case "":
			default:
				return invalid
			}
		case "TEARDOWN":
			return reply("")
		default:
			return invalid
		}
		if err != nil {
			return err
		}
	}
}

func (l *liveReceiver) stream(w http.ResponseWriter, r *http.Request) {
	select {
	case <-r.Context().Done():
		return
	case <-time.After(15 * time.Second):
		w.WriteHeader(204)
		return
	case signal := <-l.incoming:
		defer signal.Close()
		signal.SetReadDeadline(time.Now().Add(5 * time.Second))
		if sourceReady(signal) != nil {
			// A rejected sender must not tear down the browser's Cast connection.
			w.WriteHeader(http.StatusNoContent)
			return
		}
		signal.SetReadDeadline(time.Time{})
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		go func() { var b [1]byte; signal.Read(b[:]); cancel() }()
		dial := net.Dialer{Timeout: 4 * time.Second, LocalAddr: &net.TCPAddr{IP: l.local}}
		c, e := dial.DialContext(ctx, "tcp4", net.JoinHostPort(l.peer.String(), "7236"))
		if e != nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		defer c.Close()
		udp, e := net.ListenUDP("udp4", &net.UDPAddr{IP: l.local})
		if e != nil {
			w.WriteHeader(502)
			return
		}
		defer udp.Close()
		playing := make(chan struct{})
		go func() {
			defer cancel()
			s := rtsp{c, bufio.NewReader(c)}
			s.session(udp.LocalAddr().(*net.UDPAddr).Port, playing)
		}()
		select {
		case <-playing:
		case <-ctx.Done():
			w.WriteHeader(http.StatusNoContent)
			return
		case <-time.After(12 * time.Second):
			w.WriteHeader(http.StatusNoContent)
			return
		}
		cmd := exec.CommandContext(ctx, l.demux)
		in, e := cmd.StdinPipe()
		if e != nil {
			w.WriteHeader(500)
			return
		}
		defer in.Close()
		out, e := cmd.StdoutPipe()
		if e != nil {
			w.WriteHeader(500)
			return
		}
		if cmd.Start() != nil {
			w.WriteHeader(500)
			return
		}
		defer func() { cancel(); cmd.Wait() }()
		go func() {
			defer cancel()
			b := make([]byte, 65538)
			for {
				udp.SetReadDeadline(time.Now().Add(12 * time.Second))
				n, from, e := udp.ReadFromUDP(b[2:])
				if e != nil {
					return
				}
				if !from.IP.Equal(l.peer) || n < 12 || n > 65535 {
					continue
				}
				binary.BigEndian.PutUint16(b, uint16(n))
				if _, e = in.Write(b[:n+2]); e != nil {
					return
				}
			}
		}()
		w.Header().Set("Content-Type", "application/octet-stream")
		rc := http.NewResponseController(w)
		b := make([]byte, 32768)
		for {
			n, e := out.Read(b)
			if e != nil {
				return
			}
			rc.SetWriteDeadline(time.Now().Add(3 * time.Second))
			if _, e = w.Write(b[:n]); e != nil {
				return
			}
			if rc.Flush() != nil {
				return
			}
		}
	}
}
