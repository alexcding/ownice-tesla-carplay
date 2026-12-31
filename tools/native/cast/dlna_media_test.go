package main

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestDLNASource(t *testing.T) {
	l := &liveReceiver{bili: &biliTrial{unified: true, wifi: true}}
	cfg := &receiverSettings{now: time.Now}
	const media = "https://cdn.bilivideo.cn/movie.mp4"
	const meta = "<DIDL-Lite><item><res>http://127.0.0.1/path</res><res protocolInfo=\"http-get:*:video/mp4:*\">" + media + "</res></item></DIDL-Lite>"
	ext := "?nva_ext=" + url.QueryEscape(`{"content":{"aid":"100","cid":"123","accessKey":"unused"}}`)
	calls := 0
	result := media
	lookup := func(ctx context.Context, now func() time.Time, item nvaItem) (string, error) {
		calls++
		if _, ok := ctx.Deadline(); !ok || item.Aid != 100 || item.Cid != 123 {
			t.Fatal("unbounded or incorrect lookup")
		}
		return result, nil
	}
	for _, c := range []struct{ raw, meta, uri, reason string }{
		{media + "?x=1", meta, media + "?x=1", ""},
		{"", "", "", "empty"},
		{"", meta, "", "empty"},
		{"bilibili://projection", meta, media, ""},
		{"https://cdn.bilivideo.com:8483/test", "", "", "port"},
		{"http://127.0.0.1/media", "", "", "address"},
		{"https://example.org/movie", "", "", "host"},
		{"bilibili://projection" + ext, "", media, ""},
		{media + "?v=1&nva_ext=" + strings.Repeat("x", 17000), "", media + "?v=1", ""},
		{"bilibili://projection" + ext + "&access_key=denied", "", "", "scheme"},
	} {
		got, reason := l.dlnaSource(context.Background(), cfg, c.raw, c.meta, lookup)
		if got != c.uri || reason != c.reason {
			t.Fatalf("unexpected result with reason %s, expected %s", reason, c.reason)
		}
	}
	result = "http://127.0.0.1/private"
	if uri, reason := l.dlnaSource(context.Background(), cfg, "bilibili://projection"+ext, "", lookup); uri != "" || reason != "source" {
		t.Fatal("lookup result not validated")
	}
	if calls != 2 || l.bili.diag.resolved.Load() != 1 || l.bili.diag.trimmed.Load() != 1 || l.bili.diag.metadata.Load() != 1 {
		t.Fatal("incorrect fallback counters")
	}
}

func TestDLNABackup(t *testing.T) {
	l := &liveReceiver{bili: &biliTrial{}}
	for _, host := range []string{"upos-hz-mirrorakam.akamaized.net", "cdn.bilivideo.net", "a.bilicdn3.com"} {
		s := "https://" + host + "/clip.mp4"
		if !l.permit(s) {
			t.Fatalf("missing %s", host)
		}
	}
	for _, host := range []string{"example.akamaized.net", "cdn.upos-hz-mirrorakam.akamaized.net", "upos-hz-mirrorakam.akamaized.net.example.org", "evilbilicdn3.com", "cdn.bilivideo.net:9898"} {
		if l.permit("https://" + host + "/clip.mp4") {
			t.Fatalf("unexpected %s", host)
		}
	}
	const primary = "https://cdn.bilivideo.com/clip.mp4?sig=ab%2Fc"
	const alternate = "https://upos-hz-mirrorakam.akamaized.net/alternate.mp4"
	meta := "<DIDL-Lite><item><res>" + primary + "</res><res>http://127.0.0.1/video</res><res>" + alternate + "</res></item></DIDL-Lite>"
	if l.backupVideo(meta, primary) != alternate || l.backupVideo("", primary) != "" || l.backupVideo("", primary+"&nva_ext=%7B%7D") != primary {
		t.Fatal("backup URL selection or signature preservation failed")
	}
	p, _ := newPlayer("https://www.zbox.link/", strings.Repeat("a", 32))
	p.live = l
	if _, err := p.runWithBackup("dlna", "load", primary, 0, "http://localhost/video"); err == nil || p.serial != 0 {
		t.Fatal("unexpected backup dispatched")
	}
	go func() {
		c := <-p.commands
		if c.URL != primary || c.Backup != alternate {
			t.Error("browser did not get both sources")
		}
		p.acks <- result{ID: c.ID, State: "PAUSED", Backup: true}
		c = <-p.commands
		p.acks <- result{ID: c.ID, State: "ERROR", MediaError: 4}
	}()
	if _, err := p.runWithBackup("dlna", "load", primary, 0, alternate); err != nil || p.media != alternate || p.owner != "dlna" {
		t.Fatal("failed to adopt backup")
	}
	if a, err := p.run("dlna", "load", primary, 0); err == nil || p.owner != "" || a.MediaError != 4 {
		t.Fatal("stale ownership after failed replacement")
	}
}

func TestDLNAHD(t *testing.T) {
	l := &liveReceiver{bili: &biliTrial{}}
	cfg := &receiverSettings{now: time.Now}
	const media = "https://cdn.bilivideo.com/demo.mp4"
	raw := media + "?nva_ext=" + url.QueryEscape(`{"content":{"aid":42,"cid":5}}`)
	for _, tc := range []struct {
		quality   int
		url, want string
	}{{80, media, media}, {64, media, ""}, {80, "https://example.org/video", ""}} {
		got, _ := l.preferHD(context.Background(), cfg, raw, func(ctx context.Context, _ func() time.Time, item nvaItem, hd bool) (string, error) {
			if _, ok := ctx.Deadline(); !ok || item != (nvaItem{42, 5}) || !hd {
				t.Fatal("incorrect public lookup")
			}
			return singleVideo(strings.NewReader(fmt.Sprintf(`{"code":0,"data":{"quality":%d,"durl":[{"url":"%s"}]}}`, tc.quality, tc.url)), hd)
		})
		if got != tc.want {
			t.Fatal("incorrect HD selection")
		}
	}
	if uri, _ := l.preferHD(context.Background(), cfg, media, nil); uri != "" {
		t.Fatal("missing IDs")
	}
}
