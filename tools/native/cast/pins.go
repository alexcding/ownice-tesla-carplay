//go:build direct

package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"math/big"
	"net"
	"time"
)

// The adapter boots in 1970. Home selects a short-lived pinned leaf by
// display date, using a local DNS name as SNI. No system clock changes or
// persistent private key. Adjacent leaves overlap by one day.
const pinStep = 12 * 24 * time.Hour
const pinLifetime = 13 * 24 * time.Hour
const bootWindows = 96

type pinInfo struct {
	SHA256  string `json:"sha256"`
	Expires int64  `json:"expires"`
}
type directInfo struct {
	pinInfo
	Unified   bool      `json:"unified"`
	YouTube   bool      `json:"youtube"`
	DLNAClock bool      `json:"dlnaClock,omitempty"`
	NVA       bool      `json:"nva,omitempty"`
	Windows   []pinInfo `json:"windows,omitempty"`
}
type leafSet struct {
	first  *tls.Certificate
	byName map[string]*tls.Certificate
	info   directInfo
}

func makeLeaves(ip net.IP, epoch int64, count int) (*leafSet, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	set := &leafSet{byName: make(map[string]*tls.Certificate, count)}
	start := time.Unix(epoch, 0).Add(-time.Hour)
	for i := 0; i < count; i++ {
		until := start.Add(pinLifetime)
		name := fmt.Sprintf("cast-%d.zbox.link", until.Unix())
		template := x509.Certificate{SerialNumber: big.NewInt(start.Unix()), NotBefore: start, NotAfter: until,
			DNSNames: []string{"www.zbox.link", name}, IPAddresses: []net.IP{ip},
			KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
		der, e := x509.CreateCertificate(rand.Reader, &template, &template, &key.PublicKey, key)
		if e != nil {
			return nil, e
		}
		leaf := &tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
		set.byName[name] = leaf
		info := pinInfo{fmt.Sprintf("%x", sha256.Sum256(der)), until.Unix()}
		if i == 0 {
			set.first = leaf
			set.info.pinInfo = info
		} else {
			set.info.Windows = append(set.info.Windows, info)
		}
		start = start.Add(pinStep)
	}
	return set, nil
}

func (s *leafSet) forName(name string) *tls.Certificate {
	if leaf := s.byName[name]; leaf != nil {
		return leaf
	}
	return s.first
}
