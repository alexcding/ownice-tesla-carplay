package main

import (
	"encoding/binary"
	"fmt"
	"net"
	"strings"
	"time"
)

// Directed discovery queries inside the guest. QEMU's restricted user network
// does not bridge LAN multicast. Do not send unsolicited advertisements.
func responder(ip net.IP, port int, reply func([]byte, net.IP) []byte) error {
	c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: ip, Port: port})
	if err != nil {
		return err
	}
	go func() {
		defer c.Close()
		buf := make([]byte, 4097)
		for {
			n, peer, err := c.ReadFromUDP(buf)
			if err != nil {
				return
			}
			if n == len(buf) {
				continue
			}
			if data := reply(buf[:n], ip); len(data) > 0 {
				c.WriteToUDP(data, peer)
			}
		}
	}()
	return nil
}

func (p *player) ssdp(query []byte, ip net.IP) []byte {
	cfg := p.settings.Load()
	if !cfg.DLNA && cfg.yt == nil {
		return nil
	}
	lines := strings.Split(string(query), "\r\n")
	if lines[0] != "M-SEARCH * HTTP/1.1" {
		return nil
	}
	if p.live != nil && p.live.bili != nil {
		p.live.bili.searches.Add(1)
	}
	var target, man string
	for _, line := range lines[1:] {
		if line == "" {
			break
		}
		k, v, _ := strings.Cut(line, ":")
		switch strings.ToLower(k) {
		case "st":
			target = strings.TrimSpace(v)
		case "man":
			man = strings.TrimSpace(v)
		}
	}
	if !strings.EqualFold(strings.Trim(man, `"`), "ssdp:discover") {
		return nil
	}
	if cfg.yt != nil {
		select {
		case <-cfg.yt.done:
			return nil
		default:
		}
		if target == "ssdp:all" {
			target = dialService
		}
		if target != dialService && target != dialDevice {
			return nil
		}
		return []byte(fmt.Sprintf("HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=120\r\nEXT:\r\nLOCATION: http://%s:1400/dial.xml\r\nSERVER: Linux/1 UPnP/1.1 Ownice/1\r\nST: %s\r\nUSN: %s::%s\r\n\r\n", ip, target, dialUUID, target))
	}
	if p.hasNVA() && nvaTarget(target) {
		p.live.bili.nva.search.Add(1)
		return nvaReply(ip, target)
	}
	id := p.rendererID()
	if id == tvUDN && target == tvUSN {
		target = id
	}
	switch target {
	case "ssdp:all":
		target = renderer
	case renderer, avt, connectionManager, renderingControl, id, "upnp:rootdevice":
	default:
		if p.live != nil && p.live.bili != nil {
			p.live.bili.unsupported.Add(1)
		}
		return nil
	}
	if p.live != nil && p.live.bili != nil {
		p.live.bili.search.Add(1)
	}
	usn, location := discoveryInfo(ip, id)
	if target != id {
		usn += "::" + target
	}
	return []byte(fmt.Sprintf("HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=120\r\nEXT:\r\n"+
		"LOCATION: %s\r\nSERVER: Linux UPnP/1.0 Ownice/1\r\nST: %s\r\nUSN: %s\r\n\r\n", location, target, usn))
}

const service = "_googlecast._tcp.local"
const instance = "Ownice-Simulator." + service
const hostname = "ownice-sim.local"

func labels(s string) []byte {
	var b []byte
	for _, v := range strings.Split(s, ".") {
		b = append(b, byte(len(v)))
		b = append(b, v...)
	}
	return append(b, 0)
}

func (p *player) mdns(query []byte, ip net.IP) []byte {
	cfg := p.settings.Load()
	kind, instanceName, host, port := service, instance, hostname, uint16(8009)
	txtFields := []string{"id=" + deviceID, "fn=" + cfg.Name, "md=T3 simulator", "ca=5", "st=0"}
	if p.live != nil {
		host = "ownice-t3.local"
		instanceName = "Ownice-T3." + service
		txtFields[2] = "md=Ownice T3"
		if len(query) > 12 && strings.HasPrefix(strings.ToLower(string(query[12:])), "\x08_display") {
			kind = "_display._tcp.local"
			instanceName = cfg.Name + "." + kind
			port = 7250
			txtFields = []string{"container_id=" + strings.TrimPrefix(uuid, "uuid:")}
		}
	}
	if port == 8009 && !cfg.Cast || port == 7250 && !cfg.Miracast {
		return nil
	}
	// One uncompressed PTR question, Internet class (optionally QU).
	if len(query) < 17 || query[2]&0x80 != 0 || binary.BigEndian.Uint16(query[4:]) != 1 {
		return nil
	}
	i := 12
	for _, label := range strings.Split(kind, ".") {
		if i+1+len(label) > len(query) || int(query[i]) != len(label) ||
			!strings.EqualFold(string(query[i+1:i+1+len(label)]), label) {
			return nil
		}
		i += len(label) + 1
	}
	if len(query) < i+5 || query[i] != 0 || binary.BigEndian.Uint16(query[i+1:]) != 12 ||
		binary.BigEndian.Uint16(query[i+3:])&0x7fff != 1 {
		return nil
	}
	b := []byte{query[0], query[1], 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 3}
	record := func(name string, kind uint16, data []byte) {
		b = append(b, labels(name)...)
		b = binary.BigEndian.AppendUint16(b, kind)
		b = binary.BigEndian.AppendUint16(b, 1)
		b = binary.BigEndian.AppendUint32(b, 120)
		b = binary.BigEndian.AppendUint16(b, uint16(len(data)))
		b = append(b, data...)
	}
	record(kind, 12, labels(instanceName))
	srv := binary.BigEndian.AppendUint16(make([]byte, 4), port)
	record(instanceName, 33, append(srv, labels(host)...))
	var txt []byte
	for _, v := range txtFields {
		txt = append(txt, byte(len(v)))
		txt = append(txt, v...)
	}
	record(instanceName, 16, txt)
	record(host, 1, ip.To4())
	return b
}

// Listen only on the explicitly selected interface. A paired sender can
// request either display or media discovery. No traffic is sent at startup.
func (p *player) multicast(link *net.Interface) error {
	for _, group := range []struct {
		ip    string
		port  int
		reply func([]byte, net.IP) []byte
	}{
		{"224.0.0.251", 5353, p.mdns}, {"239.255.255.250", 1900, p.ssdp},
	} {
		if group.port == 5353 && p.live.bili != nil && !p.live.bili.unified || group.port == 1900 && p.live.site == "" && p.live.bili == nil {
			continue
		}
		dest := &net.UDPAddr{IP: net.ParseIP(group.ip), Port: group.port}
		c, err := net.ListenMulticastUDP("udp4", link, dest)
		if err != nil {
			return err
		}
		if group.port == 1900 && p.live.bili != nil && p.live.bili.unified {
			p.live.bili.notify = func(on bool) {
				for _, packet := range announcements(p.live.local, on, p.rendererID()) {
					c.WriteToUDP(packet, dest)
				}
				if p.hasNVA() {
					for _, packet := range nvaAnnouncements(p.live.local, on) {
						c.WriteToUDP(packet, dest)
					}
				}
			}
			go func() {
				ticker := time.NewTicker(time.Minute)
				defer ticker.Stop()
				for range ticker.C {
					p.mu.Lock()
					if p.settings.Load().DLNA {
						p.live.bili.notify(true)
					}
					p.mu.Unlock()
				}
			}()
		}
		go func() {
			defer c.Close()
			b := make([]byte, 4097)
			for {
				n, sender, e := c.ReadFromUDP(b)
				if e != nil {
					return
				}
				if n == len(b) || !p.live.allowed(sender.IP) {
					continue
				}
				if reply := group.reply(b[:n], p.live.local); len(reply) > 0 {
					if group.port == 5353 && sender.Port == 5353 && b[n-2]&128 == 0 {
						sender = dest
					}
					c.WriteToUDP(reply, sender)

				}
			}
		}()
	}
	return nil
}

// Standard UPnP announcements let passive control points find the renderer.
// The browser session owns their lifetime. Never claim a private NVA service.
func announcements(ip net.IP, on bool, id string) [][]byte {
	var packets [][]byte
	for _, target := range []string{"upnp:rootdevice", id, renderer, avt, connectionManager, renderingControl} {
		usn, location := discoveryInfo(ip, id)
		if target != id {
			usn += "::" + target
		}
		headers := "NTS: ssdp:byebye\r\n"
		if on {
			headers = fmt.Sprintf("NTS: ssdp:alive\r\nCACHE-CONTROL: max-age=120\r\nLOCATION: %s\r\nSERVER: Linux/1 UPnP/1.0 Ownice/1\r\n", location)
		}
		packets = append(packets, []byte("NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nNT: "+target+"\r\nUSN: "+usn+"\r\n"+headers+"\r\n"))
	}
	return packets
}
