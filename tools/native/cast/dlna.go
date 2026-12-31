package main

import (
	"encoding/json"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
)

const connectionManager = "urn:schemas-upnp-org:service:ConnectionManager:1"
const renderingControl = "urn:schemas-upnp-org:service:RenderingControl:1"
const avt = "urn:schemas-upnp-org:service:AVTransport:1"
const soap = "http://schemas.xmlsoap.org/soap/envelope/"
const renderer = "urn:schemas-upnp-org:device:MediaRenderer:1"
const uuid = "uuid:f007b509-2e2b-4254-9be0-7e323c39d001"

// NVA controllers use XY-prefixed TV IDs. Keep the original ID for
// non-NVA deployments and unrelated Cast and Miracast discovery.
// Match bili-cast TV discovery: XY plus 35 uppercase alphanumerics.
const nvaID = "XYOT3F007B5092E2B42549BE07E323C39D001"
const tvUDN = "uuid:" + nvaID

// Compatibility fields from autulin/kodi-bilibili-cast device.py.
// Keep the actual adapter model and the single shared UDN.
const tvFriendlyName = "我的小电视"
const tvManufacturer = "Bilibili Inc."

func (p *player) rendererID() string {
	if p.hasNVA() {
		return tvUDN
	}
	return uuid
}

func (p *player) description(w http.ResponseWriter, r *http.Request) {
	cfg := p.settings.Load()
	if !cfg.DLNA {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/xml; charset=utf-8")
	if p.live != nil && p.live.bili != nil {
		p.live.bili.description.Add(1)
	}
	p.rendererXML(w, cfg.Name, p.rendererID(), p.hasNVA())
}
func (p *player) rendererXML(w http.ResponseWriter, name, id string, nva bool) {
	w.Header().Set("Content-Type", "text/xml; charset=utf-8")
	var extra, service string
	manufacturer := "Community"
	if nva {
		name, manufacturer = tvFriendlyName, tvManufacturer
		p.live.bili.nva.description.Add(1)
		// Target the documented NVA TV profile without claiming an Android
		// host, account login, danmaku or 4K capabilities.
		extra = `<modelDescription>Ownice T3 Bilibili TV receiver</modelDescription><modelNumber>oc28</modelNumber><serialNumber>` + nvaID + `</serialNumber>
<X_brandName>Ownice</X_brandName><ottVersion>104600</ottVersion><channelName>master</channelName><capability>0</capability>`
		service = `<service><serviceType>` + nvaURN + `</serviceType><serviceId>urn:app-bilibili-com:serviceId:NirvanaControl</serviceId><controlURL>/NirvanaControl/action</controlURL><eventSubURL>/NirvanaControl/event</eventSubURL><SCPDURL>/dlna/NirvanaControl.xml</SCPDURL></service>`
	}
	fmt.Fprintf(w, `<root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion>
<device><deviceType>%s</deviceType><friendlyName>%s</friendlyName><manufacturer>%s</manufacturer>
<modelName>Ownice T3</modelName><UDN>%s</UDN>%s<serviceList>%s<service><serviceType>%s</serviceType>
<serviceId>urn:upnp-org:serviceId:AVTransport</serviceId><SCPDURL>/AVTransport.xml</SCPDURL>
<controlURL>/AVTransport</controlURL><eventSubURL/></service>
<service><serviceType>%s</serviceType><serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId><SCPDURL>/ConnectionManager.xml</SCPDURL><controlURL>/ConnectionManager</controlURL><eventSubURL/></service>
<service><serviceType>%s</serviceType><serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId><SCPDURL>/RenderingControl.xml</SCPDURL><controlURL>/RenderingControl</controlURL><eventSubURL/></service>
</serviceList></device></root>`, renderer, html.EscapeString(name), html.EscapeString(manufacturer), id, extra, service, avt, connectionManager, renderingControl)
}

type upnpAction struct{ name, in, out string }

var actions = []upnpAction{
	{"SetAVTransportURI", "CurrentURI CurrentURIMetaData", ""},
	{"Play", "Speed", ""}, {"Pause", "", ""}, {"Stop", "", ""}, {"Seek", "Unit Target", ""},
	{"GetTransportInfo", "", "CurrentTransportState CurrentTransportStatus CurrentSpeed"},
	{"GetMediaInfo", "", "NrTracks MediaDuration CurrentURI CurrentURIMetaData NextURI NextURIMetaData PlayMedium RecordMedium WriteStatus"},
	{"GetPositionInfo", "", "Track TrackDuration TrackMetaData TrackURI RelTime AbsTime RelCount AbsCount"},
}

func scpd(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/xml; charset=utf-8")
	io.WriteString(w, `<scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><actionList>`)
	var variables strings.Builder
	seen := map[string]bool{}
	serviceActions := actions
	switch r.URL.Path {
	case "/dlna/NirvanaControl.xml":
		serviceActions = []upnpAction{{"GetAppInfo", "", "PackageName AppKey Signature CurrentSignedIn"}, {"SwitchQuality", "Qn", ""}, {"GetPlayInfo", "Params", "Content"}, {"GetAccountInfo", "", "VipInfo"}}
	case "/ConnectionManager.xml":
		serviceActions = []upnpAction{{"GetProtocolInfo", "", "Source Sink"}, {"GetCurrentConnectionIDs", "", "ConnectionIDs"}}
	case "/RenderingControl.xml":
		serviceActions = []upnpAction{{"GetVolume", "InstanceID Channel", "CurrentVolume"}, {"SetVolume", "InstanceID Channel DesiredVolume", ""}, {"GetMute", "InstanceID Channel", "CurrentMute"}, {"SetMute", "InstanceID Channel DesiredMute", ""}}
	}
	for _, a := range serviceActions {
		fmt.Fprintf(w, "<action><name>%s</name><argumentList>", a.name)
		for _, group := range []struct{ direction, names string }{{"in", a.in}, {"out", a.out}} {
			if r.URL.Path == "/AVTransport.xml" && group.direction == "in" {
				group.names = "InstanceID " + group.names
			}
			for _, name := range strings.Fields(group.names) {
				fmt.Fprintf(w, "<argument><name>%s</name><direction>%s</direction><relatedStateVariable>%s</relatedStateVariable></argument>", name, group.direction, name)
				if seen[name] {
					continue
				}
				seen[name] = true
				kind := "string"
				switch name {
				case "CurrentMute", "DesiredMute":
					kind = "boolean"
				case "CurrentVolume", "DesiredVolume":
					kind = "ui2"
				case "InstanceID", "Track", "NrTracks":
					kind = "ui4"
				case "RelCount", "AbsCount":
					kind = "i4"
				case "TrackURI", "CurrentURI", "NextURI":
					kind = "uri"
				}
				fmt.Fprintf(&variables, `<stateVariable sendEvents="no"><name>%s</name><dataType>%s</dataType></stateVariable>`, name, kind)
			}
		}
		io.WriteString(w, "</argumentList></action>")
	}
	fmt.Fprintf(w, "</actionList><serviceStateTable>%s</serviceStateTable></scpd>", variables.String())
}

type operation struct {
	Qn                                          int
	CurrentURIMetaData                          string
	XMLName                                     xml.Name
	InstanceID, CurrentURI, Speed, Unit, Target string
	Channel, DesiredVolume, DesiredMute         string
}
type envelope struct {
	XMLName xml.Name `xml:"http://schemas.xmlsoap.org/soap/envelope/ Envelope"`
	Body    struct {
		Actions []operation `xml:",any"`
	} `xml:"http://schemas.xmlsoap.org/soap/envelope/ Body"`
}

// A single-item controller may match a position reply against the exact
// URI it submitted, including the original scheme before HTTPS normalization.
// Never share signed links with another controller, NVA or a later session.
type dlnaTrack struct {
	sender, uri string
}

func (p *player) trackURI(peer string) string {
	if p.live == nil || p.live.bili == nil {
		return p.media
	}
	if p.owner == "dlna" && peer != "" && peer == p.track.sender {
		return p.track.uri
	}
	return ""
}

func clock(sec float64) string {
	n := int(sec)
	return fmt.Sprintf("%02d:%02d:%02d", n/3600, n/60%60, n%60)
}

// TrackMetaData is a second XML document carried as text inside SOAP.
// Pass only the sender-scoped URI, already escaped for the inner resource.
func trackMetadata(uri, duration string, session int) string {
	if uri == "" {
		return ""
	}
	item := fmt.Sprintf(`<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">`+
		`<item id="%d" parentID="0" restricted="1"><dc:title>Cast video</dc:title>`+
		`<upnp:class>object.item.videoItem</upnp:class><res duration="%s" protocolInfo="http-get:*:video/mp4:DLNA.ORG_OP=01;DLNA.ORG_CI=0">%s</res></item></DIDL-Lite>`, session, duration, uri)
	return html.EscapeString(item)
}

func seconds(value string) (float64, error) {
	whole, part, fractional := strings.Cut(strings.TrimSpace(value), ".")
	var fraction float64
	if fractional {
		if len(part) == 0 || len(part) > 9 || strings.Trim(part, "0123456789") != "" {
			return 0, invalid
		}
		fraction, _ = strconv.ParseFloat("0."+part, 64)
	}
	fields := strings.Split(whole, ":")
	if len(fields) != 3 {
		return 0, invalid
	}
	var t int
	for i, x := range fields {
		n, e := strconv.Atoi(x)
		if e != nil || n < 0 || n > 999 || i > 0 && n >= 60 {
			return 0, invalid
		}
		t = 60*t + n
	}
	return float64(t) + fraction, nil
}
func (p *player) transport(w http.ResponseWriter, r *http.Request) {
	if !p.settings.Load().DLNA {
		http.NotFound(w, r)
		return
	}
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	w.Header().Set("Content-Type", `text/xml; charset="utf-8"`)
	wrap := func(status int, body string) {
		// Signed URLs can push a reply past net/http's chunking threshold.
		data := xml.Header + `<s:Envelope xmlns:s="` + soap + `" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>` + body + `</s:Body></s:Envelope>`
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.WriteHeader(status)
		io.WriteString(w, data)
	}
	fault := func(code int) {
		wrap(500, fmt.Sprintf(`<s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>%d</errorCode></UPnPError></detail></s:Fault>`, code))
	}
	var doc envelope
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
	if err != nil || xml.Unmarshal(raw, &doc) != nil || len(doc.Body.Actions) != 1 {
		fault(402)
		return
	}
	op := doc.Body.Actions[0]
	method := op.XMLName.Local
	service := avt
	switch r.URL.Path {
	case "/ConnectionManager":
		service = connectionManager
	case "/RenderingControl":
		service = renderingControl
	case "/NirvanaControl/action":
		service = nvaURN
	}
	if op.XMLName.Space != service || strings.Trim(r.Header.Get("SOAPAction"), "\"") != service+"#"+method {
		fault(401)
		return
	}
	respond := func(body string) {
		wrap(200, fmt.Sprintf(`<u:%sResponse xmlns:u="%s">%s</u:%sResponse>`, method, service, body, method))
	}
	if service == nvaURN {
		if !p.hasNVA() {
			fault(401)
			return
		}
		cfg := p.settings.Load()
		switch method {
		case "SwitchQuality":
			if p.switchQuality(r.Context(), cfg, op.Qn) != nil {
				fault(501)
				return
			}
			respond("")
		case "GetPlayInfo":
			a, item, err := p.nvaAction(cfg, "status", 0)
			if err != nil {
				fault(501)
				return
			}
			body, _ := json.Marshal(object{"playItem": item, "playState": nvaState(a), "position": int(a.Position), "duration": int(a.Duration)})
			respond("<Content>" + html.EscapeString(string(body)) + "</Content>")
		case "GetAccountInfo":
			respond("<VipInfo/>")
		case "GetAppInfo":
			signed := 0
			if cfg.loginCookie() != nil {
				signed = 1
			}
			respond(fmt.Sprintf("<PackageName>ownice.t3</PackageName><AppKey/><Signature/><CurrentSignedIn>%d</CurrentSignedIn>", signed))
		default:
			fault(401)
			return
		}

		return
	}
	if service == connectionManager {
		switch method {
		case "GetProtocolInfo":
			respond("<Source/><Sink>http-get:*:video/mp4:*</Sink>")
		case "GetCurrentConnectionIDs":
			respond("<ConnectionIDs>0</ConnectionIDs>")
		default:
			fault(401)
		}
		return
	}
	if op.InstanceID != "0" {
		fault(718)
		return
	}
	if service == renderingControl {
		if op.Channel != "Master" {
			fault(402)
			return
		}
		action := "audio"
		var value int
		switch method {
		case "GetVolume", "GetMute":
		case "SetVolume":
			action = "volume"
			value, err = strconv.Atoi(op.DesiredVolume)
			if err != nil || value < 0 || value > 100 {
				fault(402)
				return
			}
		case "SetMute":
			action = "mute"
			switch strings.ToLower(op.DesiredMute) {
			case "true", "1":
				value = 1
			case "false", "0":
			default:
				fault(402)
				return
			}
		default:
			fault(401)
			return
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.live == nil || p.live.bili == nil || direct == nil {
			fault(701)
			return
		}
		a, e := p.run("dlna", action, "", float64(value))
		if e != nil {
			fault(701)
			return
		}
		switch method {
		case "GetVolume":
			respond(fmt.Sprintf("<CurrentVolume>%d</CurrentVolume>", a.Volume))
		case "GetMute":
			respond(fmt.Sprintf("<CurrentMute>%d</CurrentMute>", a.Mute))
		default:
			respond("")
		}
		return
	}
	var action string
	var at float64
	var stats *biliTrial
	if p.live != nil {
		stats = p.live.bili
	}
	peer, _, _ := net.SplitHostPort(r.RemoteAddr)
	original := strings.TrimSpace(op.CurrentURI)
	var loadSettings *receiverSettings
	var selection uint64
	var backup string
	var report loadReport
	switch method {
	case "SetAVTransportURI":
		action = "load"
		if stats != nil {
			report = loadReport{Number: stats.loads.Add(1), Source: sourceLabel(original), Outcome: "superseded"}
			defer func() { stats.diag.record(report) }()
			selection = stats.selection.Add(1)
			loadSettings = p.settings.Load()
			var reason string
			op.CurrentURI, reason = p.live.dlnaSource(r.Context(), loadSettings, original, op.CurrentURIMetaData, publicNVA)
			if op.CurrentURI == "" {
				report.Outcome = "rejected-" + reason
				stats.rejected.Add(1)
				stats.diag.rejection.Store(&reason)
				if original == "" {
					stats.empty.Add(1)
				} else if loadSettings.display != nil && p.mu.TryLock() {
					if p.settings.Load() == loadSettings && stats.selection.Load() == selection {
						_, _ = p.run("dlna", "reject", reason, 0)
					}
					p.mu.Unlock()
				}
				fault(714)
				return
			}
			backup = p.live.backupVideo(op.CurrentURIMetaData, op.CurrentURI)

		}
	case "Play", "Pause", "Stop":
		if method == "Stop" && stats != nil {
			stats.selection.Add(1)
		}
		if method == "Play" && op.Speed != "1" {
			fault(717)
			return
		}
		action = strings.ToLower(method)
	case "Seek":
		if stats != nil {
			stats.seeks.Add(1)
		}
		at, err = seconds(op.Target)
		if (op.Unit != "REL_TIME" && op.Unit != "ABS_TIME") || err != nil {
			fault(710)
			return
		}
		action = "seek"
	case "GetTransportInfo", "GetPositionInfo", "GetMediaInfo":
		action = "status"
	default:
		if stats != nil {
			stats.unknown.Add(1)
		}
		fault(401)
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	// A slow public lookup must not replace a newer selection or session.
	if loadSettings != nil && (p.settings.Load() != loadSettings || stats.selection.Load() != selection || r.Context().Err() != nil) {
		fault(701)
		return
	}
	a, err := p.runWithBackup("dlna", action, op.CurrentURI, at, backup)
	if loadSettings != nil {
		report.Outcome = "loaded"
		report.Width, report.Height = a.Width, a.Height
		if err != nil {
			report.Outcome = "session-error"
			if a.State == "ERROR" {
				report.Outcome = "browser-error"
				if a.MediaError > 0 && a.MediaError <= 5 {
					report.Outcome += "-" + strconv.Itoa(a.MediaError)
				}
			}
		}
		if a.Backup && backup != "" {
			report.Outcome += "-backup"
		}
	}
	if err != nil {
		if stats != nil {
			stats.failures.Add(1)
		}
		fault(701)
		return
	}
	if stats != nil {
		switch method {
		case "SetAVTransportURI":
			p.track = dlnaTrack{sender: peer, uri: original}
			stats.accepted.Add(1)
		case "Play":
			stats.playing.Add(1)
		case "Stop":
			stats.stopped.Add(1)
		case "Seek":
			stats.sought.Add(1)
		case "GetTransportInfo":
			stats.transportInfo.Add(1)
		case "GetMediaInfo":
			stats.mediaInfo.Add(1)
		case "GetPositionInfo":
			stats.positions.Add(1)
			if a.Position >= 1 && peer != "" && peer == p.track.sender {
				stats.progress.Add(1)
			}
		}
	}
	body := ""
	if method == "GetTransportInfo" {
		state := map[string]string{"PLAYING": "PLAYING", "IDLE": "STOPPED", "PAUSED": "PAUSED_PLAYBACK"}[a.State]
		body = "<CurrentTransportState>" + state + "</CurrentTransportState><CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>"
	}
	if method == "GetPositionInfo" || method == "GetMediaInfo" {
		w.Header().Set("Cache-Control", "no-store")
		var uri strings.Builder
		track := 0
		if a.State != "IDLE" {
			track = 1
			xml.EscapeText(&uri, []byte(p.trackURI(peer)))
		}
		duration := clock(a.Duration)
		meta := trackMetadata(uri.String(), duration, p.session)
		if method == "GetMediaInfo" {
			body = fmt.Sprintf("<NrTracks>%d</NrTracks><MediaDuration>%s</MediaDuration><CurrentURI>%s</CurrentURI><CurrentURIMetaData>%s</CurrentURIMetaData><NextURI/><NextURIMetaData/><PlayMedium>NETWORK</PlayMedium><RecordMedium>NOT_IMPLEMENTED</RecordMedium><WriteStatus>NOT_IMPLEMENTED</WriteStatus>", track, duration, uri.String(), meta)
		} else {
			body = fmt.Sprintf("<Track>%d</Track><TrackDuration>%s</TrackDuration><TrackMetaData>%s</TrackMetaData><TrackURI>%s</TrackURI><RelTime>%s</RelTime><AbsTime>%s</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>", track, duration, meta, uri.String(), clock(a.Position), clock(a.Position))
		}
	}
	respond(body)
}
