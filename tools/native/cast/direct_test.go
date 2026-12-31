//go:build direct

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestDirectDelayedSeek(t *testing.T) {
	for _, delay := range []time.Duration{6 * time.Second, 10500 * time.Millisecond} {
		t.Run(delay.String(), func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				p, err := newPlayer("https://example.com/test.mp4", strings.Repeat("x", 32))
				if err != nil {
					t.Fatal(err)
				}
				p.live = &liveReceiver{bili: &biliTrial{unified: true}}
				p.owner = "dlna"
				server, browser := net.Pipe()
				defer server.Close()
				defer browser.Close()
				ctx, cancel := context.WithCancel(context.Background())
				defer cancel()
				go p.directCommands(ctx, server.SetDeadline, json.NewEncoder(server), bufio.NewScanner(server))
				go func() {
					in, out := json.NewDecoder(browser), json.NewEncoder(browser)
					for _, want := range []string{"seek", "status"} {
						var c command
						if err := in.Decode(&c); err != nil || c.Action != want {
							t.Errorf("got %s, want %s: %v", c.Action, want, err)
							return
						}
						if want == "seek" {
							time.Sleep(delay)
						}
						if err := out.Encode(result{ID: c.ID, State: "PLAYING", Position: 12}); err != nil {
							t.Error(err)
							return
						}
					}
				}()
				p.mu.Lock()
				defer p.mu.Unlock()
				a, err := p.run("dlna", "seek", "", 12)
				if delay < 10*time.Second {
					if err != nil || a.Position != 12 {
						t.Fatalf("seek: %v %v", a, err)
					}
				} else if err == nil || err.Error() != "browser timeout" {
					t.Fatalf("expected expired seek, got %v", err)
				}
				if a, err = p.run("dlna", "status", "", 0); err != nil || a.State != "PLAYING" || a.ID != 2 {
					t.Fatalf("status after seek: %v %v", a, err)
				}
			})
		})
	}
}
