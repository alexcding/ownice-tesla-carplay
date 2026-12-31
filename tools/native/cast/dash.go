package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// The display fetches the media. Playback metadata passes through
// the adapter. Never forward account credentials or unvalidated CDN URLs.
type dashTrack struct {
	URL   string `json:"url"`
	Codec string `json:"codec"`
	Index string `json:"index"`
}
type dashPair struct {
	Video    dashTrack `json:"video"`
	Audio    dashTrack `json:"audio"`
	Duration float64   `json:"duration"`
}
type adaptation struct {
	ID, Height, Bandwidth int
	BaseURL, Codecs       string
	Alternate             string `json:"base_url"`
	SegmentBase           struct{ IndexRange string }
	Snake                 struct {
		IndexRange string `json:"index_range"`
	} `json:"segment_base"`
}

var avcCodec = regexp.MustCompile("^avc1[.][0-9a-fA-F]{6}$")

func (l *liveReceiver) representation(list []adaptation, qn int) dashTrack {
	var best dashTrack
	rate := -1
	for _, r := range list {
		if qn == 0 {
			if r.Codecs != "mp4a.40.2" {
				continue
			}
		} else if r.ID != qn || !avcCodec.MatchString(r.Codecs) || (qn == 80 && r.Height < 1080) {
			continue
		}
		if r.BaseURL == "" {
			r.BaseURL = r.Alternate
		}
		if sourceLabel(r.BaseURL) == "adapter" {
			continue
		}
		u := l.biliURL(r.BaseURL)
		if u == "" || r.Bandwidth <= rate {
			continue
		}
		index := r.SegmentBase.IndexRange
		if index == "" {
			index = r.Snake.IndexRange
		}
		low, high, ok := strings.Cut(index, "-")
		a, e := strconv.Atoi(low)
		b, f := strconv.Atoi(high)
		if !ok || e != nil || f != nil || a < 8 || b <= a || b > 1048575 {
			continue
		}
		best = dashTrack{u, r.Codecs, index}
		rate = r.Bandwidth
	}
	return best
}
func (l *liveReceiver) parseDash(r io.Reader, qn int) (*dashPair, error) {
	var response struct {
		Code *int
		Data struct {
			Dash struct {
				Duration     float64
				Video, Audio []adaptation
			}
		}
	}
	raw, e := io.ReadAll(io.LimitReader(r, 262145))
	if e != nil {
		return nil, e
	}
	if len(raw) > 262144 || json.Unmarshal(raw, &response) != nil || response.Code == nil {
		return nil, invalid
	}
	if *response.Code != 0 {
		return nil, videoAPIError(*response.Code)
	}
	d := response.Data.Dash
	pair := &dashPair{l.representation(d.Video, qn), l.representation(d.Audio, 0), d.Duration}
	if pair.Duration <= 0 || pair.Duration > 86400 || pair.Video.URL == "" || pair.Audio.URL == "" {
		return nil, invalid
	}
	return pair, nil
}
func (l *liveReceiver) dashFor(ctx context.Context, cfg *receiverSettings, item nvaItem, qn int, signed bool, report *lookupReport) *dashPair {
	if cfg.now == nil || item.Cid <= 0 || (qn != 80 && qn != 64) {
		return nil
	}
	limit := 1500 * time.Millisecond
	var cookie *http.Cookie
	if signed {
		cookie = cfg.loginCookie()
		if cookie != nil {
			limit = 4500 * time.Millisecond
		}
	}
	limited, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	var pair *dashPair
	_, err := fetchVideo(limited, cfg.now, item, qn, 16, cookie, report, func(r io.Reader) (string, error) {
		var e error
		pair, e = l.parseDash(r, qn)
		return "", e
	})
	if err != nil {
		return nil
	}
	return pair
}

// Preserve the current picture until a requested representation is available.
// A new sender selection supersedes this lookup.
func (p *player) switchQuality(ctx context.Context, cfg *receiverSettings, qn int) error {
	p.mu.Lock()
	session := p.nva
	seq := p.live.bili.selection.Load()
	valid := p.owner == "dlna" && session.session == p.session && session.item.Cid > 0 && p.settings.Load() == cfg
	p.mu.Unlock()
	if !valid || (qn != 64 && qn != 80) {
		return invalid
	}
	if session.qn == qn {
		return nil
	}
	pair := p.live.dashFor(ctx, cfg, session.item, qn, true, nil)
	if pair == nil {
		return invalid
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil || p.settings.Load() != cfg || p.session != session.session || p.owner != "dlna" || seq != p.live.bili.selection.Load() {
		return invalid
	}
	status, e := p.run("dlna", "status", "", 0)
	if e != nil || status.State == "IDLE" {
		return invalid
	}
	loaded, e := p.runMedia("dlna", "load", pair.Video.URL, 0, session.original, pair)
	if e != nil {
		return e
	}
	session.session = p.session
	session.qn = qn
	if loaded.Backup {
		session.qn = 0
	}
	p.nva = session
	if status.Position > 0 && status.Position < loaded.Duration {
		if _, e = p.run("dlna", "seek", "", status.Position); e != nil {
			return e
		}
	}
	if status.State == "PLAYING" {
		if _, e = p.run("dlna", "play", "", 0); e != nil {
			return e
		}
	}
	if loaded.Backup {
		return invalid
	}
	return nil
}
