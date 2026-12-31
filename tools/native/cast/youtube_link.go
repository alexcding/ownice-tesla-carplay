package main

import (
	"context"
	"errors"
	"net"
	"sync/atomic"
	"time"
)

// When the test adapter is offline, a USB-connected Mac can supply only
// the TCP connection to www.youtube.com. TLS, hostname checks, and all
// pairing operations stay on the adapter. No listener on Wi-Fi.
type ytLink struct {
	state atomic.Pointer[string]
}

func (l *ytLink) set(s string) { l.state.Store(&s) }
func (l *ytLink) status() string {
	if s := l.state.Load(); s != nil {
		return *s
	}
	return "idle"
}
func (l *ytLink) dial(ctx context.Context, network, address string) (net.Conn, error) {
	if address != "www.youtube.com:443" {
		return nil, invalid
	}
	c, e := (&net.Dialer{Timeout: 3200 * time.Millisecond}).DialContext(ctx, "tcp4", address)
	if e == nil {
		l.set("direct")
		return c, nil
	}
	var dns *net.DNSError
	if errors.As(e, &dns) {
		l.set("dns unavailable")
	} else {
		l.set("no direct connection")
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 19442})
	if err != nil {
		return nil, e
	}
	defer listener.Close()
	cancel := context.AfterFunc(ctx, func() { listener.Close() })
	defer cancel()
	listener.SetDeadline(time.Now().Add(2 * time.Second))
	c, err = listener.AcceptTCP()
	if err != nil {
		return nil, e
	}
	l.set("usb")
	return c, nil
}
