package main

import (
	"encoding/xml"
	"fmt"
	"html"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestDLNAProgress(t *testing.T) {
	p, err := newPlayer("https://www.zbox.link/", strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	stats := &biliTrial{}
	p.live = &liveReceiver{bili: stats}
	done := make(chan struct{})
	defer close(done)
	go func() {
		for {
			select {
			case <-done:
				return
			case c := <-p.commands:
				a := result{ID: c.ID, State: "PLAYING", Position: 42, Duration: 647}
				if c.Action == "load" {
					a.State = "PAUSED"
				}
				if c.Action == "stop" {
					a.State = "IDLE"
				}
				p.acks <- a
			}
		}
	}()
	const sender = "3.3.3.12:1456"
	call := func(remote, method, extra string, code int) string {
		t.Helper()
		body := fmt.Sprintf(`<s:Envelope xmlns:s="%s"><s:Body><u:%s xmlns:u="%s"><InstanceID>0</InstanceID>%s</u:%s></s:Body></s:Envelope>`, soap, method, avt, extra, method)
		r := httptest.NewRequest("POST", "/AVTransport", strings.NewReader(body))
		r.RemoteAddr = remote
		r.Header.Set("SOAPAction", avt+"#"+method)
		w := httptest.NewRecorder()
		p.transport(w, r)
		if w.Code != code || w.Header().Get("Content-Length") != strconv.Itoa(w.Body.Len()) || xml.Unmarshal(w.Body.Bytes(), new(envelope)) != nil {
			t.Fatalf("%s: %d %s", method, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	for _, id := range []string{"first", "next" + strings.Repeat("a", 3000)} {
		link := "http://cdn.bilivideo.com/" + id + ".mp4?x=1&amp;y=2"
		call(sender, "SetAVTransportURI", "<CurrentURI>"+link+"</CurrentURI>", 200)
		call(sender, "Play", "<Speed>1</Speed>", 200)
		pos := call("3.3.3.12:2589", "GetPositionInfo", "", 200)
		var reply struct {
			Metadata string `xml:"Body>GetPositionInfoResponse>TrackMetaData"`
			Count    int    `xml:"Body>GetPositionInfoResponse>RelCount"`
		}
		var metadata struct {
			Resource struct {
				Duration string `xml:"duration,attr"`
				URL      string `xml:",chardata"`
			} `xml:"item>res"`
		}
		if xml.Unmarshal([]byte(pos), &reply) != nil || reply.Count != 2147483647 ||
			xml.Unmarshal([]byte(reply.Metadata), &metadata) != nil ||
			metadata.Resource.URL != html.UnescapeString(link) || metadata.Resource.Duration != "00:10:47" {
			t.Fatal("invalid position metadata")
		}
		for _, want := range []string{"<TrackURI>" + link + "</TrackURI>", "<RelTime>00:00:42</RelTime>", "<TrackDuration>00:10:47</TrackDuration>"} {
			if !strings.Contains(pos, want) {
				t.Fatal(pos)
			}
		}
		meta := call(sender, "GetMediaInfo", "", 200)
		if !strings.Contains(meta, "<CurrentURI>"+link+"</CurrentURI>") || !strings.Contains(meta, "<MediaDuration>00:10:47</MediaDuration>") {
			t.Fatal(meta)
		}
		for _, action := range []string{"GetPositionInfo", "GetMediaInfo"} {
			if strings.Contains(call("3.3.3.11:6000", action, "", 200), "bilivideo") {
				t.Fatal("leaked URL")
			}
		}
	}
	call(sender, "Seek", "<Unit>REL_TIME</Unit><Target>00:00:03.125</Target>", 200)
	call(sender, "Seek", "<Unit>REL_TIME</Unit><Target>00:00:10.nan</Target>", 500)
	if stats.seeks.Load() != 2 || stats.sought.Load() != 1 {
		t.Fatal("seek counts")
	}
	call(sender, "SetAVTransportURI", "<CurrentURI/>", 500)
	call(sender, "SetAVTransportURI", "<CurrentURI>https://invalid.example/movie</CurrentURI>", 500)
	if stats.progress.Load() != 2 || stats.accepted.Load() != 2 || stats.empty.Load() != 1 || stats.rejected.Load() != 2 {
		t.Fatal("incorrect progress counts")
	}
	call(sender, "Stop", "", 200)
	if strings.Contains(call(sender, "GetPositionInfo", "", 200), "bilivideo") || p.track.uri != "" {
		t.Fatal("stale URL")
	}
}

func TestSeekFractions(t *testing.T) {
	for s, want := range map[string]float64{"0:00:00": 0, "0:01:01.125": 61.125, "00:00:12.5": 12.5} {
		if got, err := seconds(s); err != nil || got != want {
			t.Fatalf("unexpected target %s", s)
		}
	}
	for _, s := range []string{"00:00:60.0", "00:00:13.", "00:00:03.1e2", "00:00:03.0.0"} {
		if _, err := seconds(s); err == nil {
			t.Fatalf("invalid seek allowed: %s", s)
		}
	}
}
