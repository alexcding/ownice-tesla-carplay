package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSeekToBeginning(t *testing.T) {
	for _, owner := range []string{"dlna", "cast"} {
		b, err := json.Marshal(command{Action: wireAction(owner, "seek"), Time: 0})
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		if err := json.Unmarshal(b, &got); err != nil || got["action"] != "seek" || got["time"] != float64(0) {
			t.Fatalf("%s zero seek: %s (%v)", owner, b, err)
		}
	}
}

// Exercise the real UDP responders from inside the restricted QEMU network.
// No external multicast or guest-to-host UDP route is required.
func TestDiscovery(t *testing.T) {
	p, err := newPlayer("http://127.0.0.1/clip.mp4", strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	ip := net.IPv4(127, 0, 0, 1)
	query := func(port int, f func([]byte, net.IP) []byte, q []byte) []byte {
		if err := responder(ip, port, f); err != nil {
			t.Fatal(err)
		}
		c, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: ip, Port: port})
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(2 * time.Second))
		if _, err = c.Write(q); err != nil {
			t.Fatal(err)
		}
		b := make([]byte, 1500)
		n, err := c.Read(b)
		if err != nil {
			t.Fatal(err)
		}
		return b[:n]
	}
	response := query(31900, p.ssdp, []byte("M-SEARCH * HTTP/1.1\r\nMAN: \"ssdp:discover\"\r\nST: "+renderer+"\r\n\r\n"))
	if !bytes.Contains(response, []byte("LOCATION: http://127.0.0.1:1400/device.xml")) || !bytes.Contains(response, []byte(renderer)) {
		t.Fatal("SSDP location or ST")
	}
	dns := query(35353, p.mdns, []byte("\x00\x07\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x0b_googlecast\x04_tcp\x05local\x00\x00\x0c\x80\x01"))
	if len(dns) < 12 || binary.BigEndian.Uint16(dns) != 7 || dns[7] != 1 || dns[11] != 3 {
		t.Fatal("DNS header")
	}
	b := dns[12:]
	for _, kind := range []byte{12, 33, 16, 1} {
		for len(b) > 0 && b[0] > 0 {
			skip := int(b[0]) + 1
			if skip > len(b) {
				t.Fatal("label")
			}
			b = b[skip:]
		}
		if len(b) < 11 || b[2] != kind {
			t.Fatal("record", kind)
		}
		n := int(binary.BigEndian.Uint16(b[9:11]))
		if len(b) < 11+n {
			t.Fatal("length")
		}
		value := b[11 : 11+n]
		b = b[11+n:]
		switch kind {
		case 12:
			if !bytes.Contains(value, []byte("Ownice-Simulator")) {
				t.Fatal("PTR")
			}
		case 33:
			if len(value) < 6 || binary.BigEndian.Uint16(value[4:]) != 8009 {
				t.Fatal("SRV")
			}
		case 16:
			if !bytes.Contains(value, []byte("fn=Tesla Cast")) {
				t.Fatal("TXT")
			}
		case 1:
			if !bytes.Equal(value, ip.To4()) {
				t.Fatal("A")
			}
		}
	}
	if len(b) != 0 {
		t.Fatal("extra DNS bytes")
	}
}
func TestBadMessages(t *testing.T) {
	for _, b := range [][]byte{{0, 1, 0, 1}, {0, 0, 0, 2, 18, 128}, {0, 0, 0, 2, 40, 1}, {0, 0, 0, 4, 8, 0, 8, 0}} {
		if _, err := readCast(bytes.NewReader(b)); err == nil {
			t.Fatal("accepted invalid frame")
		}
	}
	p, err := newPlayer("http://127.0.0.1/clip.mp4", strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"", "<Envelope/>", strings.Repeat("X", 32769)} {
		w := httptest.NewRecorder()
		p.transport(w, httptest.NewRequest("POST", "/AVTransport", strings.NewReader(s)))
		if w.Code != 500 {
			t.Fatal("invalid SOAP was accepted")
		}
	}
	if _, err := p.run("dlna", "load", "file:///invalid", 0); err == nil {
		t.Fatal("unexpected URI")
	}
}

func TestSettings(t *testing.T) {
	p, err := newPlayer("http://127.0.0.1/clip.mp4", strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	update := func(body, token string, code int) {
		r := httptest.NewRequest("POST", "/receiver", strings.NewReader(body))
		r.Header.Set("Origin", p.origin)
		r.Header.Set("X-Player", token)
		w := httptest.NewRecorder()
		p.browser(w, r)
		if w.Code != code {
			t.Fatalf("settings response %d", w.Code)
		}
		if code == 200 && (!strings.Contains(w.Body.String(), deviceID) || !strings.Contains(w.Body.String(), app)) {
			t.Fatal("missing identity")
		}
	}
	update(`{"name":"wrong"}`, "", 403)
	update(`{"name":" "}`, p.token, 400)
	update(`{"name":"A & B","deviceId":"wrong"}`, p.token, 200)
	w := httptest.NewRecorder()
	p.description(w, httptest.NewRequest("GET", "/device.xml", nil))
	if !strings.Contains(w.Body.String(), "<friendlyName>A &amp; B</friendlyName>") {
		t.Fatal("name not escaped")
	}
	query := []byte("\x00\x07\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x0b_googlecast\x04_tcp\x05local\x00\x00\x0c\x80\x01")
	ip := net.IPv4(127, 0, 0, 1)
	if !bytes.Contains(p.mdns(query, ip), []byte("fn=A & B")) {
		t.Fatal("Cast rename")
	}
	update(`{"dlna":false,"cast":false}`, p.token, 200)
	if p.mdns(query, ip) != nil || p.ssdp([]byte("M-SEARCH * HTTP/1.1\r\nMAN: \"ssdp:discover\"\r\nST: ssdp:all\r\n\r\n"), ip) != nil {
		t.Fatal("disabled discovery")
	}
}
