package main

import (
	"net"
	"net/url"
	"strings"
	"sync/atomic"
)

// The direct receiver forwards only validated media links to Home.
type biliTrial struct {
	selection                                      atomic.Uint64
	diag                                           dlnaDiagnostics
	nva                                            *nvaStats
	ytLists, ytLoads, ytPlays                      atomic.Uint64
	link                                           ytLink
	ytStatus                                       atomic.Pointer[string]
	search, description, loads, rejected, playing  atomic.Uint64
	wifi, unified, youtube                         bool
	notify                                         func(bool)
	searches, unsupported                          atomic.Uint64
	empty, accepted, failures, positions, progress atomic.Uint64
	mediaInfo, transportInfo, unknown, stopped     atomic.Uint64
	seeks, sought                                  atomic.Uint64
}

func (l *liveReceiver) allowed(ip net.IP) bool {
	if l.bili == nil || !l.bili.wifi {
		return ip.Equal(l.peer)
	}
	return boxClient(ip)
}

func boxClient(ip net.IP) bool {
	a := ip.To4()
	return a != nil && a[0] == 3 && a[1] == 3 && a[2] == 3 && a[3] >= 10 && a[3] <= 30
}

func (l *liveReceiver) biliURL(s string) string {
	if l.site != "" && validMediaURL(s, l.site) {
		return s
	}
	if s == "https://www.zbox.link/cast-trial.mp4" {
		return s
	}
	if len(s) > 16384 || strings.ContainsAny(s, "\\\r\n\t#") {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Path == "" {
		return ""
	}
	host := strings.ToLower(u.Host)
	if strings.HasSuffix(host, ":443") || u.Scheme == "http" && strings.HasSuffix(host, ":80") {
		host = strings.ToLower(u.Hostname())
	}
	for _, c := range host {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '.' || c == '-') {
			return ""
		}
	}
	if strings.HasPrefix(host, ".") || strings.Contains(host, "..") {
		return ""
	}
	if biliCDN(host) != "" {
		u.Host = host
		u.Scheme = "https"
		return u.String()
	}
	return ""
}

// Only the Bilibili tenant on shared infrastructure is trusted.
// https://github.com/v2fly/domain-list-community/blob/master/data/bilibili-cdn
func biliCDN(host string) string {
	if host == "upos-hz-mirrorakam.akamaized.net" {
		return "bili-akamai"
	}
	for _, domain := range []string{"bilivideo.com", "bilivideo.cn", "bilivideo.net", "acgvideo.com",
		"bilicdn1.com", "bilicdn2.com", "bilicdn3.com", "bilicdn4.com", "bilicdn5.com"} {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return domain
		}
	}
	return ""
}
