// Short field trial. One diagnostic stream on the adapter Wi-Fi, no file API.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
	wt "github.com/quic-go/webtransport-go"
	"math/big"
	"net"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const maxSize = 192 * 1024
const origin = "https://www.zbox.link"

type Event struct {
	At       int64
	Chromium uint16
	Kind     string
	Values   []int32
}

func validate(line []byte) []byte {
	var batch []Event
	if len(line) > 4096 || json.Unmarshal(line, &batch) != nil || len(batch) < 1 || len(batch) > 16 {
		return nil
	}
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	for _, e := range batch {
		if e.At < 1700000000000 || e.At > 2500000000000 || e.Chromium > 999 || len(e.Values) > 16 {
			return nil
		}
		switch e.Kind {
		case "view", "audio", "codec", "output", "format", "format-start", "play", "result", "heard", "worklet", "bridge", "sweep", "interrupted", "media-info", "error":
		default:
			return nil
		}
		if enc.Encode(e) != nil {
			return nil
		}
	}
	return out.Bytes()
}

type recorder struct {
	file *os.File
	mu   sync.Mutex
	last time.Time
}

func (r *recorder) save(batch []byte) string {
	data := validate(batch)
	if data == nil {
		return "invalid"
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if time.Since(r.last) < 300*time.Millisecond {
		return "wait"
	}
	info, err := r.file.Stat()
	if err != nil {
		return "failed"
	}
	if info.Size()+int64(len(data)) > maxSize {
		return "full"
	}
	if _, err = r.file.Write(data); err != nil || r.file.Sync() != nil {
		return "failed"
	}
	r.last = time.Now()
	return "saved"
}
func (r *recorder) listen(s *wt.Session) {
	ctx, cancel := context.WithTimeout(s.Context(), 5*time.Second)
	defer cancel()
	stream, err := s.AcceptStream(ctx)
	if err != nil {
		return
	}
	defer stream.Close()
	lines := bufio.NewScanner(stream)
	lines.Buffer(make([]byte, 4098), 4098)
	for {
		stream.SetDeadline(time.Now().Add(40 * time.Second))
		if !lines.Scan() {
			return
		}
		ack := r.save(lines.Bytes())
		if _, err = fmt.Fprintln(stream, ack); err != nil || ack == "invalid" {
			return
		}
	}
}
func main() {
	if len(os.Args) != 2 || syscall.Setgroups(nil) != nil || syscall.Setgid(65534) != nil || syscall.Setuid(65534) != nil || os.Geteuid() != 65534 {
		os.Exit(1)
	}
	epoch, err := strconv.ParseInt(os.Args[1], 10, 64)
	if err != nil {
		os.Exit(1)
	}
	file, err := os.OpenFile("events", os.O_APPEND|os.O_WRONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		os.Exit(2)
	}
	defer file.Close()
	r := recorder{file: file}
	ip := net.IPv4(3, 3, 3, 3)
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		os.Exit(3)
	}
	start := time.Unix(epoch, 0).Add(-time.Hour)
	cert := x509.Certificate{SerialNumber: big.NewInt(epoch), NotBefore: start, NotAfter: start.Add(13 * 24 * time.Hour),
		IPAddresses: []net.IP{ip}, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, &cert, &cert, &key.PublicKey, key)
	if err != nil {
		os.Exit(4)
	}
	var socket *net.UDPConn
	for i := 0; i < 90; i++ {
		socket, err = net.ListenUDP("udp4", &net.UDPAddr{IP: ip, Port: 19449})
		if err == nil {
			break
		}
		time.Sleep(time.Second)
	}
	if err != nil {
		os.Exit(5)
	}
	defer socket.Close()
	conf := &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, NextProtos: []string{"h3"}, MinVersion: tls.VersionTLS13}
	srv := &wt.Server{H3: &http3.Server{TLSConfig: conf, MaxHeaderBytes: 8192, QUICConfig: &quic.Config{
		MaxIdleTimeout: 45 * time.Second, MaxIncomingStreams: 3, MaxIncomingUniStreams: 6,
		MaxStreamReceiveWindow: 16384, MaxConnectionReceiveWindow: 65536,
	}}, CheckOrigin: func(req *http.Request) bool { return req.Header.Get("Origin") == origin }}
	var active atomic.Int32
	srv.H3.Handler = http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		host, _, _ := net.SplitHostPort(req.RemoteAddr)
		a := net.ParseIP(host).To4()
		if a == nil || a[0] != 3 || a[1] != 3 || a[2] != 3 || a[3] < 10 || a[3] > 30 || req.Header.Get("Origin") != origin || req.URL.Path != "/audio-log" {
			w.WriteHeader(403)
			return
		}
		count := active.Add(1)
		defer active.Add(-1)
		if count > 2 {
			w.WriteHeader(429)
			return
		}
		s, err := srv.Upgrade(w, req)
		if err != nil {
			return
		}
		defer s.CloseWithError(0, "")
		r.listen(s)
	})
	info := fmt.Sprintf(`{"sha256":"%x","expires":%d}`, sha256.Sum256(der), cert.NotAfter.Unix())
	if os.WriteFile("/run/ownice-audio-log.json", []byte(info), 0644) != nil {
		os.Exit(6)
	}
	time.AfterFunc(4*time.Hour, func() { socket.Close() })
	srv.Serve(socket)
}
