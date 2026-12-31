package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"
)

// Settings live only for the lifetime of the isolated simulator guest.
type receiverSettings struct {
	display   context.Context
	account   *atomic.Pointer[http.Cookie]
	now       func() time.Time
	yt        *ytSession
	Name      string `json:"name"`
	AirPlay   bool   `json:"airplay"`
	Miracast  bool   `json:"miracast"`
	Cast      bool   `json:"cast"`
	DLNA      bool   `json:"dlna"`
	Automatic bool   `json:"automatic"`
	Approval  bool   `json:"approval"`
}

var deviceID = strings.ReplaceAll(strings.TrimPrefix(uuid, "uuid:"), "-", "")

// Called after the player origin and token checks. IDs are read-only.
func (p *player) receiver(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case "POST":
		cfg := *p.settings.Load()
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&cfg) != nil {
			http.Error(w, "Invalid settings", 400)
			return
		}
		cfg.Name = strings.TrimSpace(cfg.Name)
		if cfg.Name == "" || utf8.RuneCountInString(cfg.Name) > 32 || strings.IndexFunc(cfg.Name, unicode.IsControl) >= 0 {
			http.Error(w, "Enter a name of 1 to 32 characters.", 400)
			return
		}
		p.settings.Store(&cfg)
	case "GET":
	default:
		w.WriteHeader(405)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"settings": p.settings.Load(), "deviceId": deviceID, "appId": app})
}
