package main

import (
	"context"
	"encoding/xml"
	"net"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Only these static categories reach the diagnostic channel. Never log or
// include a sender URL, query, title or parsing error in the rejection.
type dlnaDiagnostics struct {
	metadata, trimmed, lookup, resolved atomic.Uint64
	rejection                           atomic.Pointer[string]
	mu                                  sync.Mutex
	recent                              []loadReport
}

type loadReport struct {
	Number          uint64
	Source, Outcome string
	HD              string `json:",omitempty"`
	Width, Height   int
}

func (d *dlnaDiagnostics) record(r loadReport) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.recent) == 6 {
		d.recent = d.recent[1:]
	}
	d.recent = append(d.recent, r)
}

func (d *dlnaDiagnostics) history() []loadReport {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]loadReport(nil), d.recent...)
}

// Return fixed labels only, including for unknown or malformed origins.
func sourceLabel(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "invalid"
	}
	host := strings.ToLower(u.Hostname())
	if host == "www.zbox.link" {
		return "adapter"
	}
	if family := biliCDN(host); family != "" {
		return family
	}
	for _, suffix := range []string{"akamaized.net", "hdslb.com", "hdslb.org", "bilibili.com", "biliimg.com"} {
		if host == suffix || strings.HasSuffix(host, "."+suffix) {
			return suffix
		}
	}
	return "other"
}

func rejectionReason(raw string) string {
	if raw == "" {
		return "empty"
	}
	if len(raw) > 16384 {
		return "length"
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || strings.ContainsAny(raw, "\\\r\n\t#") {
		return "malformed"
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "scheme"
	}
	if net.ParseIP(u.Hostname()) != nil {
		return "address"
	}
	if u.Port() != "" && u.Port() != "443" && !(u.Scheme == "http" && u.Port() == "80") {
		return "port"
	}
	return "host"
}

type publicLookup func(context.Context, func() time.Time, nvaItem) (string, error)

func (l *liveReceiver) dlnaSource(ctx context.Context, cfg *receiverSettings, raw, metadata string, lookup publicLookup) (string, string) {
	if uri := l.biliURL(raw); uri != "" {
		return uri, ""
	}
	reason := rejectionReason(raw)
	// An empty URI is a clear operation, never replay stale metadata.
	if raw == "" {
		return "", reason
	}
	d := &l.bili.diag
	if uri := l.metadataVideo(metadata, ""); uri != "" {
		d.metadata.Add(1)
		return uri, ""
	}
	return l.projectionSource(ctx, cfg, raw, reason, lookup)
}

func (l *liveReceiver) metadataVideo(metadata, skip string) string {
	var doc struct {
		Resources []struct {
			Protocol string `xml:"protocolInfo,attr"`
			Value    string `xml:",chardata"`
		} `xml:"item>res"`
	}
	if metadata != "" && xml.Unmarshal([]byte(metadata), &doc) == nil {
		for _, res := range doc.Resources {
			if res.Protocol != "" && !strings.HasPrefix(strings.ToLower(res.Protocol), "http-get:*:video/") {
				continue
			}
			if uri := l.biliURL(strings.TrimSpace(res.Value)); uri != "" && uri != skip {
				return uri
			}
		}
	}
	return ""
}

func (l *liveReceiver) backupVideo(metadata, primary string) string {
	if alt := l.metadataVideo(metadata, primary); alt != "" {
		return alt
	}
	if strings.Contains(strings.ToLower(primary), "nva_ext") {
		if args, err := splitNVA(nvaArgs{URL: primary}); err == nil && args.URL != primary {
			return l.biliURL(args.URL)
		}
	}
	return ""
}

func (l *liveReceiver) projectionSource(ctx context.Context, cfg *receiverSettings, raw, reason string, lookup publicLookup) (string, string) {
	d := &l.bili.diag
	// Some senders wrap a projection request in nva_ext. Never fetch
	// the rejected origin. Only numeric IDs may reach the fixed public API.
	if !strings.Contains(strings.ToLower(raw), "nva_ext") || strings.ContainsAny(raw, "\\\r\n\t#") {
		return "", reason
	}
	args, err := splitNVA(nvaArgs{URL: raw})
	if err != nil {
		return "", reason
	}
	if uri := l.biliURL(args.URL); uri != "" {
		d.trimmed.Add(1)
		return uri, ""
	}
	item := args.item()
	if item.Cid == 0 || cfg.now == nil {
		return "", reason
	}
	d.lookup.Add(1)
	limited, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	media, err := lookup(limited, cfg.now, item)
	if err != nil {
		return "", "lookup"
	}
	uri := l.biliURL(media)
	if uri == "" {
		return "", "source"
	}
	d.resolved.Add(1)
	return uri, ""
}

// A public quality lookup is optional. Only numeric IDs go to Bilibili.
// A slow, denied, split or lower quality response leaves the cast intact.
func (l *liveReceiver) preferHD(ctx context.Context, cfg *receiverSettings, raw string,
	lookup func(context.Context, func() time.Time, nvaItem, bool) (string, error)) (string, string) {
	if cfg.now == nil || !strings.Contains(strings.ToLower(raw), "nva_ext") {
		return "", "no-ids-or-clock"
	}
	args, err := splitNVA(nvaArgs{URL: raw})
	if err != nil || args.item().Cid == 0 {
		return "", "no-ids"
	}
	return l.itemHD(ctx, cfg, args.item(), lookup)
}
func (l *liveReceiver) itemHD(ctx context.Context, cfg *receiverSettings, item nvaItem, lookup func(context.Context, func() time.Time, nvaItem, bool) (string, error)) (string, string) {
	if cfg.now == nil || item.Cid == 0 {
		return "", "no-ids-or-clock"
	}
	limited, cancel := context.WithTimeout(ctx, 1100*time.Millisecond)
	defer cancel()
	uri, err := lookup(limited, cfg.now, item, true)
	if limited.Err() != nil {
		return "", "timeout"
	}
	if err != nil {
		return "", "unavailable"
	}
	u, e := url.Parse(uri)
	if e != nil || biliCDN(strings.ToLower(u.Hostname())) == "" || l.biliURL(uri) == "" {
		return "", "unsupported"
	}
	return l.biliURL(uri), "offered"
}
