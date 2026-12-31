package main

import (
	"bytes"
	"os"
	"testing"
)

func TestLog(t *testing.T) {
	f, e := os.CreateTemp(t.TempDir(), "events")
	if e != nil {
		t.Fatal(e)
	}
	defer f.Close()
	r := recorder{file: f}
	for _, s := range []string{"[]", "no", `[{"At":1800000000000,"Kind":"secret"}]`, `[{"At":1800000000000,"Kind":"output","Values":["bad"]}]`} {
		if r.save([]byte(s)) != "invalid" {
			t.Fatal(s)
		}
	}
	batch := []byte(`[{"At":1800000000000,"Chromium":155,"Kind":"output","Values":[48000,2],"ignore":"private"}]`)
	if r.save(batch) != "saved" || r.save(batch) != "wait" {
		t.Fatal("save or rate limit")
	}
	b, e := os.ReadFile(f.Name())
	if e != nil || bytes.Contains(b, []byte("private")) {
		t.Fatal("unexpected field")
	}
	if f.Truncate(maxSize) != nil {
		t.Fatal("truncate")
	}
	r2 := recorder{file: f}
	if r2.save(batch) != "full" {
		t.Fatal("limit")
	}
}
