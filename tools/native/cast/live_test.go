package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMediaScope(t *testing.T) {
	l := liveReceiver{site: "https://media.example"}
	if !l.permit("https://media.example/video.mp4?clip=10") {
		t.Fatal("permitted URL rejected")
	}
	for _, s := range []string{"https://media.example.fake/v", "file:///test", "http://media.example/v", "https://media.example@evil.example/v", "https://media.example\\@evil.example/v", "https://u:p@media.example/v"} {
		if l.permit(s) {
			t.Fatal("unexpected URL", s)
		}
	}
	for _, s := range []string{"*", "https://", "http://public.example", "https://media.example/path", "https://u:p@localhost", "http://127.0.0.1.evil.example"} {
		if validOrigin(s) {
			t.Fatal("unexpected origin", s)
		}
	}
}

func TestReady(t *testing.T) {
	frame := []byte{0, 9, 1, 1, 2, 0, 2, 28, 68}
	if sourceReady(bytes.NewReader(frame)) != nil {
		t.Fatal("valid default port")
	}
	for i := range frame {
		bad := bytes.Clone(frame)
		bad[i] ^= 128
		if sourceReady(bytes.NewReader(bad)) == nil {
			t.Fatalf("accepted altered byte %d", i)
		}
	}
}

func TestLiveDNS(t *testing.T) {
	p, err := newPlayer("https://www.zbox.link/", strings.Repeat("z", 64))
	if err != nil {
		t.Fatal(err)
	}
	p.live = &liveReceiver{}
	for name, port := range map[string]uint16{"_display._tcp.local": 7250, service: 8009} {
		query := make([]byte, 12)
		query[5] = 1
		query = append(query, labels(name)...)
		query = append(query, 0, 12, 128, 1)
		resp := p.mdns(query, net.IPv4(127, 0, 0, 1))
		srv := binary.BigEndian.AppendUint16(make([]byte, 4), port)
		if !bytes.Contains(resp, append(srv, labels("ownice-t3.local")...)) || bytes.Contains(resp, []byte("simulator")) {
			t.Fatal("wrong service", name)
		}
	}
}

func TestRejectProtectedAndMalformed(t *testing.T) {
	for _, input := range []string{
		"SET_PARAMETER * RTSP/1.0\r\nCSeq: 1\r\nContent-Length: 32\r\n\r\nwfd_content_protection: HDCP2.1\r\n",
		"OPTIONS * RTSP/1.0\r\nCSeq: 1\r\nCSeq: 2\r\n\r\n",
		"SET_PARAMETER * RTSP/1.0\r\nCSeq: 2\r\nContent-Length: 65536\r\n\r\n",
	} {
		c, other := net.Pipe()
		s := rtsp{c, bufio.NewReader(strings.NewReader(input))}
		if err := s.session(7236, make(chan struct{})); err != invalid {
			t.Fatalf("expected rejection: %v", err)
		}
		c.Close()
		other.Close()
	}
}

func TestExclusiveService(t *testing.T) {
	p, err := newPlayer("https://www.zbox.link/", strings.Repeat("a", 64))
	if err != nil {
		t.Fatal(err)
	}
	p.live = &liveReceiver{}
	selectMode := func(mode string, code int) {
		r := httptest.NewRequest("POST", "/receiver", strings.NewReader(mode))
		r.Header.Set("Origin", p.origin)
		r.Header.Set("X-Player", p.token)
		w := httptest.NewRecorder()
		p.browser(w, r)
		if w.Code != code {
			t.Fatalf("%s: %d", mode, w.Code)
		}
	}
	selectMode("miracast", 200)
	selectMode("cast", 400)
	if !p.settings.Load().Miracast {
		t.Fatal("invalid choice changed selection")
	}
	p.live.site = "https://example.com"
	for _, mode := range []string{"cast", "dlna", "miracast", "off"} {
		selectMode(mode, 200)
		cfg := p.settings.Load()
		if cfg.Cast != (mode == "cast") || cfg.DLNA != (mode == "dlna") || cfg.Miracast != (mode == "miracast") || cfg.AirPlay {
			t.Fatalf("wrong active services for %s", mode)
		}
	}
	selectMode("dlna,cast", 400)
}

func TestBiliTrialScope(t *testing.T) {
	l := &liveReceiver{bili: &biliTrial{wifi: true}}
	for _, host := range []string{"cdn.bilivideo.com", "a-b.bilivideo.cn", "cdn.acgvideo.com"} {
		suffix := host + "/m.mp4?token=ab%2Bc&n=3"
		if got := l.biliURL("http://" + suffix); got != "https://"+suffix || !l.permit(got) {
			t.Fatalf("unexpected normalized host %s", host)
		}
	}
	for _, raw := range []string{"https://example.com/x", "https://cdn.bilivideo.com.invalid/test", "https://evilbilivideo.com/test",
		"https://www.zbox.link/cgi-bin/checkver.cgi", "https://@cdn.bilivideo.com/test", "http://127.0.0.1/video",
		"https://x.bilivideo.com:333/video", "https://cdn.bilivideo.com/x#fragment", "file:///foo", "https://u@cdn.bilivideo.com/test"} {
		if l.biliURL(raw) != "" || l.permit(raw) {
			t.Fatalf("unsafe URL %s", raw)
		}
	}
	for _, i := range []byte{0, 9, 10, 11, 30, 31, 255} {
		if l.allowed(net.IPv4(3, 3, 3, i)) != (i >= 10 && i <= 30) || l.allowed(net.IPv4(3, 3, 4, i)) {
			t.Fatal("wrong sender range", i)
		}
	}
	p, _ := newPlayer("https://www.zbox.link/", strings.Repeat("a", 64))
	p.live = l
	q := []byte("M-SEARCH * HTTP/1.1\r\nMAN: \"ssdp:discover\"\r\nST: ssdp:all\r\n\r\n")
	for _, on := range []bool{false, true, false} {
		p.settings.Store(&receiverSettings{DLNA: on})
		if (len(p.ssdp(q, net.IPv4(3, 3, 3, 3))) != 0) != on {
			t.Fatal("stale discovery")
		}
	}
	if l.bili.search.Load() != 1 {
		t.Fatal("wrong discovery counter")
	}
}

func TestAutomaticDiscovery(t *testing.T) {
	p, _ := newPlayer("https://www.zbox.link/", strings.Repeat("a", 64))
	p.live = &liveReceiver{bili: &biliTrial{unified: true}}
	ip := net.IPv4(3, 3, 3, 3)
	query := append(make([]byte, 12), labels(service)...)
	query[5] = 1
	query = append(query, 0, 12, 0, 1)
	for _, on := range []bool{true, false} {
		p.settings.Store(&receiverSettings{Automatic: on, Cast: on, DLNA: on, Name: "Ownice T3"})
		ads := announcements(ip, on, uuid)
		if len(ads) != 6 {
			t.Fatal("wrong announcement count")
		}
		for _, b := range ads {
			if bytes.Contains(b, []byte("LOCATION: http://3.3.3.3:1400/device.xml")) != on || bytes.Contains(b, []byte("ssdp:byebye")) == on {
				t.Fatal("bad SSDP lifetime")
			}
		}
		if bytes.Contains(p.mdns(query, ip), []byte("fn=Ownice T3")) != on {
			t.Fatal("Cast discovery state")
		}
		if len(p.ssdp([]byte("M-SEARCH * HTTP/1.1\r\nMAN: ssdp:discover\r\nST: ssdp:all\r\n\r\n"), ip)) > 0 != on {
			t.Fatal("DLNA discovery state")
		}
	}
}
