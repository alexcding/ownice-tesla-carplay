//go:build direct

package main

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Single saved account. Only ciphertext is durable on the adapter. The
// display supplies an independent random key over its pinned session.
var loginFiles sync.Mutex

type savedLogin struct {
	path string
	now  func() time.Time
	seal cipher.AEAD
}
type loginRecord struct {
	Value string
	Until int64
}

func (s *savedLogin) bind(key string) error {
	raw, err := hex.DecodeString(key)
	if err != nil || len(raw) != 32 {
		return invalid
	}
	block, err := aes.NewCipher(raw)
	if err != nil {
		return err
	}
	s.seal, err = cipher.NewGCMWithRandomNonce(block)
	return err
}
func (s *savedLogin) save(c *http.Cookie) error {
	if s.seal == nil || s.path == "" || s.now == nil {
		return invalid
	}
	now := s.now()
	until := c.Expires
	if c.MaxAge > 0 && c.MaxAge <= 400*86400 {
		until = now.Add(time.Duration(c.MaxAge) * time.Second)
	}
	if !until.After(now) || c.Name != "SESSDATA" || c.Value == "" || len(c.Value) > 4096 || c.Valid() != nil {
		return invalid
	}
	plain, err := json.Marshal(loginRecord{c.Value, until.Unix()})
	if err != nil {
		return err
	}
	blob := s.seal.Seal(nil, nil, plain, []byte("ownice-bili-v1"))
	loginFiles.Lock()
	defer loginFiles.Unlock()
	f, err := os.CreateTemp(filepath.Dir(s.path), ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(blob)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), s.path); err != nil {
		return err
	}
	return s.syncDir()
}
func (s *savedLogin) syncDir() error {
	dir, err := os.Open(filepath.Dir(s.path))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
func (s *savedLogin) read(remove bool) (*http.Cookie, error) {
	if s.seal == nil || s.path == "" || s.now == nil {
		return nil, nil
	}
	loginFiles.Lock()
	defer loginFiles.Unlock()
	f, err := os.Open(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	blob, err := io.ReadAll(io.LimitReader(f, 16384))
	if err != nil {
		return nil, err
	}
	plain, err := s.seal.Open(nil, nil, blob, []byte("ownice-bili-v1"))
	if err != nil {
		return nil, nil
	} // Different display or damaged file.
	var rec loginRecord
	if json.Unmarshal(plain, &rec) != nil {
		return nil, invalid
	}
	if remove || rec.Until <= s.now().Unix() {
		if err = os.Remove(s.path); err != nil {
			return nil, err
		}
		return nil, s.syncDir()
	}
	c := &http.Cookie{Name: "SESSDATA", Value: rec.Value, Expires: time.Unix(rec.Until, 0)}
	if strings.TrimSpace(c.Value) == "" || c.Valid() != nil {
		return nil, invalid
	}
	return c, nil
}
