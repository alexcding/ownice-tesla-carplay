//go:build direct

package main

import (
	"crypto/sha256"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"net"
	"testing"
	"time"
)

func TestBootPins(t *testing.T) {
	at := time.Now().Unix()
	ip := net.IPv4(3, 3, 3, 3)
	s, err := makeLeaves(ip, at, bootWindows)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(s.info)
	if err != nil {
		t.Fatal(err)
	}
	var info directInfo
	if err = json.Unmarshal(raw, &info); err != nil {
		t.Fatal(err)
	}
	if len(info.Windows) != bootWindows-1 || len(raw) > 16384 {
		t.Fatal("unexpected manifest size", len(raw))
	}
	for i, p := range append([]pinInfo{info.pinInfo}, info.Windows...) {
		name := fmt.Sprintf("cast-%d.zbox.link", p.Expires)
		leaf := s.forName(name)
		der := leaf.Certificate[0]
		cert, err := x509.ParseCertificate(der)
		if err != nil {
			t.Fatal(err)
		}
		if fmt.Sprintf("%x", sha256.Sum256(der)) != p.SHA256 || cert.NotAfter.Unix() != p.Expires || cert.NotAfter.Sub(cert.NotBefore) != pinLifetime || cert.VerifyHostname(name) != nil || cert.VerifyHostname(ip.String()) != nil {
			t.Fatal("wrong certificate", i)
		}
		if i == 0 && (s.forName("") != leaf || cert.NotBefore.Unix() > at) {
			t.Fatal("initial pin")
		}
		if i > 0 && info.Windows[i-1].Expires-info.Expires != int64(i)*int64(pinStep/time.Second) {
			t.Fatal("window gap")
		}
	}
}
