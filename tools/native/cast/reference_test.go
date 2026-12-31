package main

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// An opt-in external interoperability check. Two synthetic video ids are
// sent through one real pairing. The mock browser never requests any media.
func TestReferenceSender(t *testing.T) {
	python := os.Getenv("YT_REFERENCE")
	if python == "" {
		t.Skip("set YT_REFERENCE to a Python interpreter with pyytlounge 3.6.0")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	p, _ := newPlayer("https://www.zbox.link/", strings.Repeat("x", 32))
	p.live = &liveReceiver{bili: &biliTrial{youtube: true}}
	s := &ytSession{cancel: cancel, done: ctx.Done()}
	p.settings.Store(&receiverSettings{yt: s})
	go p.youtube(ctx, s, newLounge())
	var logs bytes.Buffer
	done := make(chan error, 1)
	active := false
	n := 0
	started := false
	var playStart time.Time
	for {
		select {
		case <-ctx.Done():
			t.Fatalf("session ended after %d selections", n)
		case err := <-done:
			t.Log(logs.String())
			if err != nil || n != 2 {
				t.Fatalf("sender %v, received %d", err, n)
			}
			return
		case c := <-p.commands:
			if c.Action != "status" {
				t.Log("browser action", c.Action)
			}
			switch c.Action {
			case "yt-code":
				if !started {
					started = true
					cmd := exec.CommandContext(ctx, python, "-I", "reference_sender.py")
					cmd.Stdin = strings.NewReader(c.URL + "\n")
					cmd.Stdout = &logs
					go func() { done <- cmd.Run() }()
				}
			case "yt-load":
				if n >= 2 || c.URL != []string{"testvideo10", "testvideo20"}[n] {
					t.Fatal("unexpected selection")
				}
				n++
				playStart = time.Now()
				active = true
			case "stop":
				active = false
			}
			a := result{ID: c.ID, State: "IDLE"}
			if active {
				a.State = "PLAYING"
				a.Duration = 100
				a.Position = time.Since(playStart).Seconds()
			}
			select {
			case p.acks <- a:
			case <-ctx.Done():
				t.Fatal("ack timeout")
			}
		}
	}
}
