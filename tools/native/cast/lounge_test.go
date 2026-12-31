package main

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestYouTubeOnline(t *testing.T) {
	if os.Getenv("OWNICE_YT_SMOKE") != "1" {
		t.Skip("online smoke test disabled")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	l := newLounge()
	if _, e := l.start(ctx); e != nil {
		t.Fatal(e)
	}
	t.Log("Anonymous session established")
	if _, e := l.pair(ctx, ""); e != nil {
		t.Error(e)
	} else {
		t.Log("Received numeric TV code")
	}
	if e := l.report(ctx, idle, "", true); e != nil {
		t.Fatal(e)
	}
	r, e := l.open(ctx, l.bind(true), nil)
	if e != nil {
		t.Fatal(e)
	}
	defer r.Close()
	if _, e = l.readBatch(bufio.NewReader(r)); e != nil {
		t.Fatal("command channel failed")
	}
	t.Log("Command channel open")
}

func TestYouTubeTimeline(t *testing.T) {
	step := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Error(err)
		}
		f := r.PostForm
		switch step {
		case 0:
			if f.Get("count") != "2" || f.Get("ofs") != "0" || f.Get("req0__sc") != "nowPlaying" || f.Get("req0_videoId") != "abcdefghijk" || f.Get("req1__sc") != "onStateChange" || f.Get("req1_state") != "1" || f.Get("req1_currentTime") != "2.5" || f.Get("req1_seekableEndTime") != "90" || f.Get("req1_loadedTime") != "15" {
				t.Error("incomplete timeline")
			}
		case 1:
			if f.Get("count") != "1" || f.Get("ofs") != "2" || f.Get("req0__sc") != "onStateChange" || f.Get("req0_state") != "2" || f.Get("req0_currentTime") != "36.75" || f.Get("req0_duration") != "90" {
				t.Error("paused seek missing")
			}
		}
		step++
	}))
	defer srv.Close()
	l := newLounge()
	l.base = srv.URL + "/"
	ctx := context.Background()
	if err := l.report(ctx, result{State: "PLAYING", Position: 2.5, Duration: 90, Loaded: 15}, "abcdefghijk", true); err != nil {
		t.Fatal(err)
	}
	q := ytQueue{}
	action, at := q.command(ytMessage{"seekTo", map[string]any{"newTime": "36.75"}})
	if action != "seek" || at != 36.75 {
		t.Fatal("incorrect seek")
	}
	if err := l.report(ctx, result{State: "PAUSED", Position: at, Duration: 90}, "abcdefghijk", false); err != nil {
		t.Fatal(err)
	}
}

func TestSwitchYouTubeOnSameSession(t *testing.T) {
	const a, b = "abcdefghijk", "12345678901"
	q := ytQueue{}
	for i, test := range []struct {
		name         string
		args         map[string]any
		action, want string
	}{
		{"setPlaylist", map[string]any{"videoId": a}, "load", a},
		{"setPlaylist", map[string]any{"videoId": b, "currentIndex": "25"}, "load", b},
		{"setPlaylist", map[string]any{"videoIds": b, "videoId": a}, "load", a},
		{"updatePlaylist", map[string]any{"videoIds": a + "," + b}, "status", a},
		{"updatePlaylist", map[string]any{"videoIds": a + "," + b, "currentIndex": "1"}, "load", b},
		{"setPlaylist", map[string]any{"eventDetails": `{"videoId":"abcdefghijk"}`}, "load", a},
		{"setPlaylist", map[string]any{"videoId": "../bad"}, "", a},
	} {
		action, _ := q.command(ytMessage{test.name, test.args})
		if action != test.action || q.id != test.want {
			t.Fatalf("step %d: %q", i, action)
		}
	}
}

func TestYouTubeAfterIdle(t *testing.T) {
	const a, b = "abcdefghijk", "12345678901"
	var q ytQueue
	q.command(ytMessage{"setPlaylist", map[string]any{"videoId": a}})
	q.id = ""
	if action, _ := q.command(ytMessage{"updatePlaylist", map[string]any{"videoIds": b}}); action != "" {
		t.Fatal("queue edit autoplayed")
	}
	if action, _ := q.command(ytMessage{"play", nil}); action != "load" || q.id != b {
		t.Fatal("lost second video")
	}
	if action, _ := q.command(ytMessage{"play", map[string]any{"videoId": a}}); action != "load" || q.id != a {
		t.Fatal("play did not switch")
	}
	if action, _ := q.command(ytMessage{"play", nil}); action != "play" {
		t.Fatal("resume replaced video")
	}
	for _, v := range []struct {
		raw  string
		want bool
	}{{`[{"type":"REMOTE_CONTROL"}]`, true}, {`[{"type":"LOUNGE_SCREEN"}]`, false}} {
		if present, ok := phonePresent(ytMessage{"loungeStatus", map[string]any{"devices": v.raw}}); !ok || present != v.want {
			t.Fatal("wrong sender state")
		}
	}
}
