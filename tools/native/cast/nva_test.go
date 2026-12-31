package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestNVAInput(t *testing.T) {
	var args nvaArgs
	if json.Unmarshal([]byte(`{"aid":"85","cid":42,"seekTs":"","userDesireQn":"","url":"https://a.bilivideo.com/a.mp4"}`), &args) != nil || args.item() != (nvaItem{85, 42}) || args.URL == "" {
		t.Fatal("optional playback fields")
	}

	nested, _ := json.Marshal(object{"content": `{"aid":"23","cid":42,"seekTs":"","access_key":"ignored"}`})
	if a := extensionArgs(string(nested)); a.item() != (nvaItem{23, 42}) || a.URL != "" || a.position() != 0 {
		t.Fatal("nested media IDs")
	}

	for _, raw := range [][]byte{{0xe0, 4, 0, 0, 0, 1}, {0xc0, 1, 0, 0, 0, 1, 0, 1, 0, 1}, {0xe4, 1, 0, 0, 0, 2}, {0xe0, 2, 0, 0, 0, 0, 1, 7, 'C'}} {
		if _, e := readNVA(bufio.NewReader(bytes.NewReader(raw))); e == nil {
			t.Fatal("accepted broken frame")
		}
	}
	a, e := splitNVA(nvaArgs{URL: "http://cdn.bilivideo.cn/a.mp4?a=x%2Fy&nva_ext=%7B%22content%22%3A%7B%22cid%22%3A42%2C%22aid%22%3A23%2C%22accessKey%22%3A%22test%22%7D%7D&b=2"})
	if e != nil || a.item() != (nvaItem{23, 42}) || a.URL != "http://cdn.bilivideo.cn/a.mp4?a=x%2Fy&b=2" {
		t.Fatal("extension removal")
	}
	if _, e = splitNVA(nvaArgs{URL: "https://cdn.bilivideo.com/a?access_key=test"}); e == nil {
		t.Fatal("credential retained")
	}
	for _, s := range []string{`{"code":0,"data":{"durl":[{},{}]}}`, `{"code":-1,"data":{"durl":[{}]}}`, strings.Repeat(" ", 131073)} {
		if _, e := nvaSingleFile(strings.NewReader(s)); e == nil {
			t.Fatal("accepted incomplete or denied media")
		}
	}
}
func TestSharedTVMetadata(t *testing.T) {
	if !regexp.MustCompile("^XY[A-Z0-9]{35}$").MatchString(nvaID) {
		t.Fatal("invalid TV identity")
	}

	p, e := newPlayer("https://www.zbox.link/", strings.Repeat("s", 32))
	if e != nil {
		t.Fatal(e)
	}
	p.live = &liveReceiver{bili: &biliTrial{nva: &nvaStats{}}}
	p.settings.Store(&receiverSettings{Name: "Ownice T3", DLNA: true})
	ip := net.IPv4(3, 3, 3, 3)
	for _, st := range []string{renderer, avt, nvaSearch, nvaURN, tvUDN, "ssdp:all"} {
		q := []byte("M-SEARCH * HTTP/1.1\r\nMAN: \"ssdp:discover\"\r\nST: " + st + "\r\n\r\n")
		if !bytes.Contains(p.ssdp(q, ip), []byte("USN: "+tvUSN)) {
			t.Fatal(st)
		}
	}
	for _, ad := range append(announcements(ip, true, p.rendererID()), nvaAnnouncements(ip, true)...) {
		if !bytes.Contains(ad, []byte("USN: "+tvUSN)) {
			t.Fatal("inconsistent TV advertisement")
		}
	}
	w := httptest.NewRecorder()
	p.description(w, nil)
	for _, part := range []string{tvUDN, "<friendlyName>我的小电视</friendlyName>", "<manufacturer>Bilibili Inc.</manufacturer>", "<modelName>Ownice T3</modelName>", "<ottVersion>104600</ottVersion>", avt, nvaURN} {
		if !strings.Contains(w.Body.String(), part) {
			t.Fatal(part)
		}
	}
	p.live.bili.nva = nil
	w = httptest.NewRecorder()
	p.description(w, nil)
	if !strings.Contains(w.Body.String(), "<friendlyName>Ownice T3</friendlyName><manufacturer>Community</manufacturer>") {
		t.Fatal("standalone DLNA description changed")
	}
	if p.rendererID() != uuid {
		t.Fatal("standalone DLNA identity changed")
	}
}
func TestNVAReplacement(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p, e := newPlayer("https://www.zbox.link/", strings.Repeat("s", 32))
	if e != nil {
		t.Fatal(e)
	}
	p.live = &liveReceiver{local: net.IPv4(127, 0, 0, 1), bili: &biliTrial{nva: &nvaStats{}}}
	cfg := &receiverSettings{display: ctx, DLNA: true, Automatic: true}
	p.settings.Store(cfg)
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	go p.serveNVA(l, http.NotFoundHandler())
	query := []byte("M-SEARCH * HTTP/1.1\r\nMAN: \"ssdp:discover\"\r\nST: " + nvaSearch + "\r\n\r\n")
	reply := p.ssdp(query, p.live.local)
	if !bytes.Contains(reply, []byte(":9958/description.xml")) || !bytes.Contains(reply, []byte(tvUSN+"::"+nvaSearch)) {
		t.Fatal("missing NVA search")
	}
	c, e := net.Dial("tcp4", l.Addr().String())
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(4 * time.Second))
	r := bufio.NewReader(c)
	fmt.Fprint(c, "SETUP /projection NVA/1.0\r\nSession: test\r\nNvaVersion: 1\r\n\r\n")
	if s, e := r.ReadString('\n'); e != nil || s != "NVA/1.0 200 OK\r\n" {
		t.Fatalf("setup %q %v", s, e)
	}
	for {
		s, e := r.ReadString('\n')
		if e != nil {
			t.Fatal(e)
		}
		if s == "\r\n" {
			break
		}
	}
	for i := 1; i <= 2; i++ {
		body := fmt.Sprintf(`{"url":"http://cdn.bilivideo.com/%d.mp4","aid":"85","cid":%d}`, i, i)
		b := []byte{0xe0, 3, 0, 0, 0, byte(i), 1, 7}
		b = append(b, "Command\x07PlayUrl"...)
		b = binary.BigEndian.AppendUint32(b, uint32(len(body)))
		b = append(b, body...)
		for _, part := range [][]byte{b[:3], b[3:]} {
			if _, e := c.Write(part); e != nil {
				t.Fatal(e)
			}
		}
		var ack [6]byte
		if _, e := io.ReadFull(r, ack[:]); e != nil || ack != [6]byte{0xc0, 0, 0, 0, 0, byte(i)} {
			t.Fatal("ack", ack, e)
		}
		for _, name := range []string{"load", "play"} {
			select {
			case cmd := <-p.commands:
				if cmd.Action != name || name == "load" && cmd.URL != fmt.Sprintf("https://cdn.bilivideo.com/%d.mp4", i) {
					t.Fatal(cmd)
				}
				p.acks <- result{ID: cmd.ID, State: map[string]string{"load": "PAUSED", "play": "PLAYING"}[name], Duration: 7}
			case <-time.After(time.Second):
				t.Fatal("missing", name)
			}
		}
		for _, method := range []string{"OnPlayState", "OnEpisodeSwitch", "OnPlayState", "OnProgress"} {
			q, e := readNVA(r)
			if e != nil || q.method != method {
				t.Fatal(e, q.method, method)
			}
		}
	}
	if p.live.bili.nva.playing.Load() != 2 {
		t.Fatal("replacement not playing")
	}
	p.mu.Lock()
	p.session++
	p.mu.Unlock()
	if _, _, e := p.nvaAction(cfg, "pause", 0); e == nil {
		t.Fatal("controlled unrelated DLNA item")
	}
	p.settings.Store(&receiverSettings{})
	if p.ssdp(query, p.live.local) != nil {
		t.Fatal("advertised when off")
	}
	cancel()
	if _, e := r.ReadByte(); e == nil {
		t.Fatal("session survived display cancellation")
	}
}
func TestNVANumbers(t *testing.T) {
	for _, s := range []string{`{"aid":123,"cid":456}`, `{"aid":"123","cid":"456"}`} {
		var a nvaArgs
		if json.Unmarshal([]byte(s), &a) != nil || a.item() != (nvaItem{123, 456}) {
			t.Fatal("numeric ID parse")
		}
	}
}
