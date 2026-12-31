package main

import (
	"context"
	"net"
	"strings"
	"testing"
	"time"
)

func TestFailedResumeReleasesAutomaticPlayer(t *testing.T) {
	for _, source := range []string{"cast", "dlna"} {
		t.Run(source, func(t *testing.T) {
			p, err := newPlayer("https://www.zbox.link/", strings.Repeat("s", 32))
			if err != nil {
				t.Fatal(err)
			}
			p.live = &liveReceiver{local: net.IPv4(127, 0, 0, 1), bili: &biliTrial{nva: &nvaStats{}}}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			cfg := &receiverSettings{display: ctx, DLNA: true, Cast: true, Automatic: true}
			p.settings.Store(cfg)
			var calls []string
			done := make(chan struct{})
			go func() {
				defer close(done)
				for {
					select {
					case <-ctx.Done():
						return
					case cmd := <-p.commands:
						calls = append(calls, cmd.Action)
						state := map[string]string{"load": "PAUSED", "status": "PAUSED", "seek": "ERROR", "stop": "IDLE", "play": "PLAYING"}[cmd.Action]
						p.acks <- result{ID: cmd.ID, State: state, Duration: 7}
					}
				}
			}()
			const uri = "https://www.zbox.link/cast-trial.mp4"
			conn := connection{id: "cast-1", launched: true, selection: cfg}
			load := message{namespace: prefix + "media", to: conn.id, data: request{Type: "LOAD"}}
			load.data.Media.ContentID = uri
			if source == "cast" {
				load.data.CurrentTime = 42
				if got := p.handle(&conn, load); got["type"] != "LOAD_FAILED" {
					t.Fatal(got)
				}
				if _, _, err := p.nvaLoad(ctx, cfg, nvaArgs{URL: uri}); err != nil {
					t.Fatal(err)
				}
			} else {
				if _, _, err := p.nvaLoad(ctx, cfg, nvaArgs{URL: uri, SeekTs: "42"}); err == nil {
					t.Fatal("accepted invalid resume")
				}
				if got := p.handle(&conn, load); got["type"] != "MEDIA_STATUS" {
					t.Fatal(got)
				}
			}
			owner := p.owner
			if owner == "" || owner == map[string]string{"cast": conn.id, "dlna": "dlna"}[source] {
				t.Fatal(owner)
			}
			if _, err := p.run(owner, "seek", "", 42); err == nil || p.owner != owner {
				t.Fatal("ordinary seek released session")
			}
			cancel()
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("browser did not stop")
			}
			if got := strings.Join(calls, ","); got != "load,seek,stop,load,play,seek" {
				t.Fatal(got)
			}
		})
	}
}
