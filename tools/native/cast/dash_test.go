package main

import (
	"context"
	"crypto/sha256"
	"encoding/pem"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestPublicDash(t *testing.T) {
	l := &liveReceiver{bili: &biliTrial{}}
	raw := `{"code":0,"data":{"dash":{"duration":90,"video":[{"id":80,"height":1080,"base_url":"https://a.bilivideo.com/v","codecs":"avc1.640028","segment_base":{"index_range":"800-999"}}],"audio":[{"baseUrl":"https://a.bilivideo.com/a","codecs":"mp4a.40.2","SegmentBase":{"indexRange":"600-800"}}]}}}`
	if pair, e := l.parseDash(strings.NewReader(raw), 80); e != nil || pair.Duration != 90 || pair.Video.Index != "800-999" || pair.Audio.Index != "600-800" {
		t.Fatal(pair, e)
	}
	for _, change := range [][2]string{{"1080", "720"}, {"a.bilivideo.com", "bad.example"}, {"mp4a.40.2", "other"}, {"800-999", "800-2000000"}, {"avc1", "hvc1"}, {`"code":0`, `"code":-1`}} {
		if _, e := l.parseDash(strings.NewReader(strings.Replace(raw, change[0], change[1], 1)), 80); e == nil {
			t.Fatal(change)
		}
	}
}

func TestVideoTrustAndStatus(t *testing.T) {
	block, rest := pem.Decode(biliRoot)
	if block == nil || len(rest) != 0 || fmt.Sprintf("%x", sha256.Sum256(block.Bytes)) != "4fa3126d8d3a11d1c4855a4f807cbad6cf919d3a5a88b03bea2c6372d93c40c9" {
		t.Fatal("unexpected GlobalSign R46 root")
	}
	if _, err := videoRoots(); err != nil {
		t.Fatal(err)
	}
	_, err := nvaSingleFile(strings.NewReader(`{"code":-101,"message":"private"}`))
	if lookupFailure(err) != "lookup-api--101" {
		t.Fatal(err)
	}
}

func TestLookupRetry(t *testing.T) {
	var r lookupReport
	n := 0
	value, err := runLookup(context.Background(), 16, &r, func(ctx context.Context) (string, error) {
		n++
		if n == 1 {
			return "", context.DeadlineExceeded
		}
		return "ok", nil
	})
	if err != nil || value != "ok" || len(r.Attempts) != 2 || r.Attempts[0].Result != "lookup-timeout" {
		t.Fatal(r)
	}
	_, err = runLookup(context.Background(), 1, &r, func(ctx context.Context) (string, error) { return "", videoHTTPError(403) })
	if err == nil || len(r.Attempts) != 3 || r.Attempts[2].Result != "lookup-http-403" {
		t.Fatal(r)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = runLookup(ctx, 1, &r, func(context.Context) (string, error) { t.Fatal("cancelled request retried"); return "", nil })
	if err != context.Canceled {
		t.Fatal(err)
	}
}

func TestLookupReservesRetryTime(t *testing.T) {
	var report lookupReport
	_, err := timedLookup(context.Background(), 0, &report, time.Second, 25*time.Millisecond, func(c context.Context) (string, error) {
		if len(report.Attempts) == 0 {
			<-c.Done()
			return "", c.Err()
		}
		return "", nil
	})
	if err != nil || len(report.Attempts) != 2 {
		t.Fatal(report)
	}
}
