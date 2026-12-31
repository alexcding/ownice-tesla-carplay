# Network casting on BOX_1189B

## Display-bound saved Bilibili login, 2026-12-30

Build `2.9.11-oc28+9c73a0dea53e` replaces the session-only prompt.
Sign-in is manual. Home no longer opens a QR from the URL. The receiver
keeps one encrypted session in `/usr/z-loader/ownice-cast/.login/session`
outside the web root. The display keeps a random key in local storage
for its browser profile and origin. Reopening Home restores the session
on that display. Clearing site data loses the key. Signing in on another
display replaces the saved session. Use Sign out before transferring
the adapter or rolling back. Rollback alone does not delete ciphertext.
If storage is unavailable or no usable expiry is provided, the login is
temporary. Playback requests from other clients on the same adapter
network can use the active receiver, so use a trusted network.

Build the direct service with dlna.mod to `build/nva/save-dlna` and run
`python3 -I tools/native/multitouch/save_cast.py`. Restore the retry
build with `restore-save-cast.zip`. Synthetic cookie tests cover reload,
wrong-key isolation, deletion and expiry. Real account persistence across
a hardware power cycle remains unverified.

## Session-only Bilibili QR sign-in, 2026-12-30

After the trust update, an iPhone Play request reached the API but
returned an unspecified non-200 response. Build `2.9.11-oc28+66383fcafa4c`
records the HTTP status and adds **Sign in to Bilibili** under the video
casting controls in Automatic and Bilibili modes. Open Home with
`?design=4&biliLogin=1` for the prompt. The receiver uses the
[web QR flow](https://github.com/bilibili-plugins/bilibili-api-collect/blob/master/docs/login/login_action/QR.md)
and renders the QR locally. It does not identify as a signed-in TV client
or grant paid content rights. Only use on a trusted adapter network.
Other connected senders can request playback during the signed-in session.

Only the current WebTransport display can start, poll or clear the login.
The session cookie stays in adapter memory for Bilibili API metadata requests.
Signing out, switching services or disconnecting the display discards local
access. This does not revoke a server-side session. No QR, login URL, phone
credentials or cookie should be included in a diagnostic report.

Build the direct ARM service with dlna.mod to `build/nva/qr-dlna`, run
`python3 -I tools/native/multitouch/qr_cast.py`, and retain
`build/carplay-audio/restore-qr-cast.zip` for rollback. Seven web files
matched after USB reboot and GetAppInfo reported signed out initially.
Live sign-in and playback quality require phone confirmation.

## Native playback lookup trial, 2026-12-30

The iPhone recognized the shared receiver after the discovery name changed
to 我的小电视 on the name trial. This is an unofficial receiver. On
`25603b8ed13a` three ID-only requests ended at `lookup-certificate`.
Build `2.9.11-oc28+a95409e0567d` adds the public GlobalSign R46 root to
the Bilibili API client and reports numeric API failures without payloads.
Build the direct ARM service as `build/nva/ca-dlna` and run
`python3 -I tools/native/multitouch/ca_cast.py` against the pinned
diag-cast archive. Roll back with `build/carplay-audio/restore-ca-cast.zip`
and reboot.

Seven web files matched over USB after reboot. SSDP, two DLNA loads,
seeks, two native test clip loads and session restore passed. Two
invalid-ID requests with the connection held open ended at
`lookup-timeout`. The Mac received HTTP 200 for the same metadata URL
over a separate uplink. This does not verify adapter internet access,
login requirements, playback of a real video or 1080p availability.

## Native discovery identifier trial, 2026-12-30

On build `3d1407bd88ce` the iPhone still listed Ownice T3 under low
resolution. The box received more description reads without a new
NVA session. Build `2.9.11-oc28+8029b9fba1ee` uses XY followed by 35
uppercase letters or digits as in bili-cast's bili_device_uuid.
The new scpdReads, soapCalls and setupAttempts counters include local
tests and do not identify clients. Compare deltas after tests finish.
Seven web files matched after reboot. SSDP returned one identifier.
DLNA replacement, seeking and NVA setup, restore and resume passed
on port 9958 with a Mac sender. iPhone classification remains unverified.
Build the direct ARM service to `../../../build/nva/id-dlna` then run
`python3 -I tools/native/multitouch/id_cast.py`. To restore the prior
identifier use `build/carplay-audio/restore-id-cast.zip` and reboot.

## Single advertised NVA and DLNA renderer with DASH, 2026-12-30

Build `2.9.11-oc28+3d1407bd88ce` advertises one Ownice T3 at
`:9958/description.xml` and keeps port 1400 for cached DLNA clients.
The USN uses the same atvbilibili& marker on announcements and replies
as [bili-cast](https://github.com/BaiBaiAi/bili-cast). The service exposes
GetAppInfo, GetAccountInfo (signed out), GetPlayInfo and SwitchQuality.
The [Kodi receiver](https://github.com/autulin/kodi-bilibili-cast)
documents separate DASH video and audio representations.

Given usable numeric IDs, the adapter requests public DASH metadata and
selects AVC video and AAC audio. The display fetches SegmentBase byte
ranges and uses MediaSource. This requires adapter internet access,
display access to the CDN and cross-origin range support. Initial
failure can fall back to the sender's URL. An ID-only request has no
sender link. No login, subscriber-only tracks or encrypted metadata
processing. A working NVA socket does not guarantee an HD source.

After USB installation and reboot seven files matched. SSDP returned
one marked identity. For the silent fixture open Home with
`?design=4&dashTest=1` and run
`python3 -I tools/cast_device/test_dlna_progress.py --play-test-clip`.
Only the adapter test clip is replaced by local fragmented video and
audio in that mode. Chrome reported 1920×1080 for three DLNA loads and
two Mac NVA loads. Twenty-one seeks succeeded, an out-of-range request
failed as intended, and NVA restored a paused clip and resumed at 3 s.
The fixture exercises the browser index parser and playback, not
Bilibili CDN access. Use `cast_status.py` to check live phone loads.

Build the direct ARM service below to `../../../build/nva/dash-dlna`.
With FFmpeg and libx264 installed run
`python3 -I tools/native/multitouch/dash_cast.py` from the root.
Rollback uses `build/carplay-audio/restore-dash-cast.zip` and a reboot.

## Shared TV discovery trial, 2026-12-30

Build `2.9.11-oc28+6bb8fc4e1756` uses one XY-prefixed identifier in
SSDP, the device XML and NVA sessions. Ownice T3 stays the friendly name.
The compatibility fields target the [documented NVA TV profile](https://www.xfangfang.cn/028)
with ottVersion 104600 and channelName master. Capability remains zero.
This is a community receiver. Strict DLNA clients may reject a nonstandard
identifier and a cached entry may survive the change for 120 seconds.

After the USB update and reboot all seven web files matched. With direct
Chrome connected, both discovery targets returned one ID on port 1400
and 9958 stayed closed. The DLNA clip passed replacement, startup, seeking,
pause and resume tests. A Mac NVA client played two items, restored the
second and resumed at three seconds. The test clip is 480×270. To check
the iPhone separately, look for new NVA setup or command counts and the
decoded dimensions in `python3 -I tools/cast_device/cast_status.py`.

The owner reported no entry in the iPhone app's Bilibili TV section.
The subsequent bilivideo.com load decoded at 1280×720 over DLNA without
usable media IDs. NVA remained at one setup and eleven commands from the
Mac test. The profile did not enable native iPhone recognition.

Build the direct ARM service below to `../../../build/nva/tv-dlna` and
run `python3 -I tools/native/multitouch/tv_cast.py` from the root.
Rollback uses `build/carplay-audio/restore-tv-cast.zip` and a reboot.

## Shared NVA and DLNA, 2026-12-30

Build `2.9.11-oc28+55f083b27506` serves both protocols on port 1400
under the original Ownice T3 UUID. No second renderer or port 9958.
NVA URL loads with media IDs can try the same public 1080p lookup as
DLNA and retry the sender URL. The box identifies itself as a community
receiver. Bilibili may still choose ordinary DLNA or limit quality.
Check changes in setup and commands, not description requests, to
identify an NVA session. Both protocols read the same description.

Seven web files matched before and after USB reboot. Chrome showed
Offline with the Mac proxy enabled. A separate direct Chrome profile
connected. Multicast searches returned one UUID. DLNA passed two loads,
21 seeks, out-of-range rejection and cleanup. A Mac NVA sender played
two silent adapter clips, restored the paused second item, resumed at
three seconds and stopped. These tests use 480×270 video.

Build the direct ARM service below to `../../../build/nva/shared-dlna`
and run `python3 -I tools/native/multitouch/shared_cast.py` from the root.
Rollback uses `build/carplay-audio/restore-shared-cast.zip` and a reboot.

## Single receiver HD trial, 2026-12-30

Build `2.9.11-oc28+92f48f280128` puts Wireless projection first and
Video casting second. Last video shows the dimensions Chrome decoded.
For eligible Bilibili casts the adapter tries a public 1080p lookup
with a 1.1 second deadline. It needs video IDs, a display clock and
adapter internet access. The phone's original stream remains the fallback.

After installation and reboot, discovery returned Ownice T3 alone and
port 9958 was closed. Chrome reported 480×270 for the local test clip.
Both loads, 21 seeks and rejection of the out-of-range seek passed.
This test does not establish Bilibili 1080p availability.
Build the direct ARM service described below to `../../../build/nva/hd-dlna`
and run `python3 -I tools/native/multitouch/hd_cast.py`. Roll back with
`build/carplay-audio/restore-hd-cast.zip` and reboot the adapter.

## Single Bilibili receiver, 2026-12-30

Build `2.9.11-oc28+549836103686` removes the optional NVA startup
flag and Home instructions. Ordinary DLNA keeps the display clock for
public video lookup. After USB installation and reboot the player files
matched, discovery returned Ownice T3 on port 1400 and the old 9958
listener was closed. The phone cast a 2:52 Bilibili video, completed
one seek and advanced from 0:06 to 0:08. The idle-only test skipped
to preserve playback. Build the direct ARM service as described below
to `../../../build/nva/single-dlna` and run
`python3 -I tools/native/multitouch/single_cast.py`. Rollback uses
`build/carplay-audio/restore-single-cast.zip` and an adapter reboot.

## Repeated seeks to zero at startup, 2026-12-30

On the 14:51 phone clip below, Chrome showed seeks from 0.6 and 1.4
seconds back to zero. It subsequently received 352 seconds and showed
that frame. No other intended target can be recovered from a zero.

Web build `2.9.11-oc28+c02018eb6752` accepts the first zero. In Automatic
or DLNA mode on the adapter, a burst that starts before two seconds of
playback can report the advancing clock for further zero requests less
than 1.8 seconds apart. The window expires eight seconds after the first
Play. A pause or nonzero seek ends it immediately. Replacing the clip
starts a new window. A deliberate rapidly repeated restart within this
window can look identical to a sender retry. Receivers → Last cast seeks
marks the skipped requests as `startup repeat`.

Run `python3 -I tools/native/multitouch/dlna_startup.py` against the
pinned dlna-next archive. All seven player files matched after USB
installation. The native service stayed on `9f90e5978818`. Rollback
uses `build/carplay-audio/restore-dlna-startup.zip` and a Home reload.

After the phone clip finished, Mac Chrome reloaded from BOX_1189B.
`python3 -I tools/cast_device/test_dlna_progress.py --play-test-clip`
replayed the zero sequence on two successive loads. Both returned
0, 1 and 2 seconds and accepted an early jump to 5 and a return to 0.
Chrome showed repeats at 1.4 and 2.5 seconds without a rewind. Pause,
resume and cleanup passed. Across the run 21 requests succeeded and
one deliberate out-of-range request failed. The iPhone slider itself
was not tested on the new build.

## Replacing a Bilibili video, 2026-12-30

On `96a04278009b` four additional load requests included two accepted
loads, one host rejection and one other failure. The aggregate counts
could not establish the order or the rejected hostname.

Build `2.9.11-oc28+56592a42df7b` with receiver `9f90e5978818` adds
the exact Bilibili Akamai tenant, bilivideo.net and bilicdn1–5.com
from the [Bilibili CDN list](https://github.com/v2fly/domain-list-community/blob/master/data/bilibili-cdn).
Other Akamai tenants remain blocked. When a primary link is valid but
Chrome cannot load it, Home can try one distinct validated resource from
the same metadata or a link without NVA metadata. Both attempts share
the original 8.5-second budget. The adapter retains six load reports
in memory with sequence, source family and outcome only. An older
`lastRejection` may predate a successful load. Check `recentLoads`
for the selection number. Browser error codes 1–4 are MediaError codes
and 5 denotes the load timeout.

Build using the direct ARM command below with the output path
`../../../build/nva/next-dlna`. Run
`python3 -I tools/native/multitouch/dlna_next.py` on the pinned media
archive. Rollback uses `build/carplay-audio/restore-dlna-next.zip` and
an adapter reboot.

On BOX_1189B the service was ready on attempt one after USB installation
and reboot. All seven player files matched. Mac Chrome played the
alternate test resource, retained playback across a deliberate host
rejection, then accepted a direct load. The physical test exited when
the phone replaced the clip with a 29:18 bilivideo.com video (load 5).
Playback advanced from 0:07 through 0:21. Loads 1 and 3 were deliberate
test rejections. Browser failure followed by backup playback was checked
in the command-loop test, separately from the live sender.

The iPhone subsequently replaced the 29:18 clip with an 8:43 clip
(load 6), then a 14:51 clip (load 7) without a browser reload. All
three used direct bilivideo.com links. The second advanced through
4:06–4:10. On the third, Chrome showed repeated requests for zero
during startup, then a request for 352 seconds with a matching frame
and a suppressed duplicate. The adapter clock reached 5:54. No phone
load was rejected during this sequence. It did not exercise the newly
permitted domains or the retry path.

## DLNA source selection, 2026-12-30

On `bb7ff7960afb`, two nonempty requests were rejected before browser
playback. No new track was accepted and none of six seek requests
completed. The earlier counters did not record the reason for rejection.

Home `2.9.11-oc28+96a04278009b` and receiver `d40efff1c221` keep direct
playback first. For a rejected nonempty link, try a permitted video
resource from DIDL-Lite. If the sender included NVA metadata, retry a
validated link without that metadata or use the existing public lookup
with numeric video IDs. The latter requires adapter internet access and
a valid display clock. The result must be one permitted media file.
Rejected origins are never fetched. The display shows a short error and
keeps the message in Receivers until a video loads. Last cast seeks is
available on Home even before the first seek. The USB status command
reports fallback counts and the latest rejection category since boot.

Build using the direct ARM command below with output
`../../../build/nva/media-dlna`, then run
`python3 -I tools/native/multitouch/dlna_media.py` with the pinned
`seek-frames.zip` and `dlna-slider.zip`. Rollback uses
`build/carplay-audio/restore-dlna-media.zip` and an adapter reboot.

After USB update and reboot, all seven web files matched and the service
reported ready on attempt one. With Mac Chrome on adapter Wi-Fi the
physical test intentionally rejected an unsupported wrapper, then played
the adapter clip from its metadata, followed by two direct loads. Eleven
seeks succeeded. One deliberate out-of-range seek was rejected without
closing the video. The test baseline was four loads, one rejection
(`scheme`), one metadata load, one failed seek and zero public lookups.
Numeric ID resolution was tested with a local fixture only. The original
phone links were not retained for replay.

## DLNA seek verification, 2026-12-30

The slider build counted nine successful seeks during a 61-second phone
cast, but accepted any browser `seeked` event. On `2.9.11-oc28+158677c682e0`,
the browser checks the resulting time within 250 ms, retries a clamped
seek once and preserves the current video after a failed jump. During
another phone cast, seven requests completed. The last observed request
showed 8.0 seconds before, requested and reached. This does not establish
the other six targets or the frame shown on the display.

Web build `2.9.11-oc28+bb7ff7960afb` retains receiver `fa4c05a826d1`.
It ignores an immediate duplicate seek when already within 50 ms of the
target. Receivers → Last cast seeks shows up to eight recent commands
from one clip in page memory. Times are in seconds. Frame time comes from
the first video frame callback observed after the jump. Paused, hidden
or rapidly superseded jumps can have no frame sample. Reloading clears
the history. No URL, media title or phone identity is stored here.

Build with `python3 -I tools/native/multitouch/verified_seek.py` using
the pinned `verified-seek.zip` as input. USB installation matched all
seven player files. With Mac Chrome on the adapter Wi-Fi,
`python3 -I tools/cast_device/test_dlna_progress.py --play-test-clip`
played two copies of the eight-second test clip, with 11 successful seeks
and one intentional out-of-range request (UPnP 701). Chrome reported
frames at 5, 1 and 0 seconds, skipped the repeated 1-second jump and
continued playback. The deliberate 45-second request on this short clip
checks recovery only. Both this run and the previous build's negative
test incremented the cumulative failure count. To restore the previous
web build, use `build/carplay-audio/restore-seek-frames.zip` and reload
Home. No receiver restart is required.

## iPhone slider compatibility, 2026-12-30

On the progress build below, the sender polled throughout a 61-second
clip. The adapter generated 60 replies with a nonzero position for the
phone while Bilibili displayed 0:00. That confirms a difference between
the playback clock and the phone UI. It does not identify a parser error.

Build `2.9.11-oc28+7785c787b861` uses receiver `fa4c05a826d1`.
Following the response fields used by the [Bilibili iPad receiver](https://github.com/Yiiiike/bilibili-mobile-cast-to-pc/blob/main/src/cast_receiver.py#L960-L977),
position and media replies include escaped DIDL-Lite video metadata.
The duration and resource match the outer SOAP response, with the same
sender restriction. Responses have an explicit byte length even when
a long link takes the XML past the HTTP chunking threshold. Seek accepts
fractional seconds. `seekRequests` counts Seek calls before target
validation and `seekCompleted` counts browser acknowledgments.

Use the same Go build as below with output `../../../build/nva/slider-dlna`.
Run `python3 -I tools/native/multitouch/dlna_slider.py` with the progress
archive in place. Use `build/carplay-audio/restore-dlna-slider.zip` and
reboot to restore `4898c7273022`. No CarPlay player or audio route changes.

After USB installation and reboot, the status file reported the new
service ready on attempt one. All seven player files matched the package.
Mac Chrome on the adapter Wi-Fi played the local test clip twice. Both
loads progressed to 0:02. The test decoded the nested metadata and
confirmed three acknowledged seeks to 1.5, 0 and 4 seconds, followed by
resume and stop. The first three seek counts came from this test.

## DLNA progress on shared Web Audio, 2026-12-30

On `2.9.11-oc28+391edf7a166b`, Bilibili on iPhone showed 0:00 while
the browser played a 10:47 video. Twelve position requests from the Mac
returned in 13–16 ms. Playback advanced from 0:33 to 0:44. This measures
the display connection only. The old receiver sent an empty TrackURI on
every live DLNA cast and did not implement GetMediaInfo.

`2.9.11-oc28+4898c7273022` pairs the same player with ARM service
`347bf3bfd83c`. For a single video the [AVTransport specification](https://upnp.org/specs/av/UPnP-av-AVTransport-v1-Service.pdf)
describes the current track and transport resource in sections 2.2.17–18.
GetPositionInfo and GetMediaInfo now report the same original URI only
to the IP address that submitted the current item. The normalized playback
URL still passes the existing host checks. The sender match relies on a
stable client address on the trusted adapter Wi-Fi. Never log the XML
responses for a real cast because playback links can contain access tokens.

With Chrome connected over Wi-Fi, run
`python3 -I tools/cast_device/cast_status.py --seconds 90` over USB.
Compare counters around one phone action without a second controller.

* `loads` counts SetAVTransportURI attempts. `empty` is a subset of
  `rejected`. A rejection alone does not identify a failed video.
* `accepted` counts loaded items. `playing` counts Play acknowledgements,
  including resumes. `failed` counts failed browser or session operations.
* `positions` counts position replies, including other controllers.
  `senderProgress` counts replies to the submitting IP at one second or
  later. It cannot confirm delivery to the app or an update to its UI.
* `mediaInfo`, `transportInfo`, `stopped` and `unknown` count media and
  transport replies, acknowledged stops and unsupported transport actions.

Build with the Go toolchain below, changing the output path to
`../../../build/nva/progress-dlna`. Run
`python3 -I tools/native/multitouch/dlna_progress.py` with the pinned
shared-output and NVA archives. The forward and reverse packages under
`build/carplay-audio/` are `dlna-progress.zip` and `restore-dlna-progress.zip`.
Both require a reboot. Check the running hash in `ownice-cast.txt`.
With the receiver idle, `python3 -I tools/cast_device/test_dlna_progress.py --play-test-clip`
loads the adapter's silent test clip twice, checks progress and exercises
pause, seek, resume and stop. iPhone behavior requires a separate live test.

USB readback after the reboot matched all seven Home files. The startup
report showed `347bf3bfd83c` ready on the first attempt. With Mac Chrome
connected to the physical adapter, both loads returned the correct clip
and advanced from 0:01 to 0:02. Pause, seek to 0:04, resume and clearing
the track on stop passed. The Mac test accounted for two accepted loads,
three plays, eleven position queries and eight sender progress replies.

## NVA trial on BOX_1189B, 2026-12-30

Home `2.9.11-oc28+631fce1519c8` retains the ARM receiver `c28aa4fa8425`
from `2.9.11-oc28+4066c04807d4` and removes the test gesture overlay.
Select **Automatic** or **Bilibili · DLNA** under Receivers
with the display on the adapter Wi-Fi in CarPlay mode. In the phone's
device list choose **Ownice T3 · 必连** to test the NVA extension.
**Ownice T3** is still available for ordinary DLNA. Both share the same
player. AirPlay and YouTube mode disable both discovery records.

The [NVA protocol notes](https://www.xfangfang.cn/028) and
[Macast Nirvana](https://github.com/xfangfang/Macast-plugins/tree/main/nirvana)
describe the command framing, progress and state notifications. This
implementation advertises its own identity on port 9958. It supports
setup, restore, URL replacement, progress, volume, pause, resume, seek
and stop. ID-only Play can request a public, single-file MP4 via
[Bilibili's playback endpoint](https://lxb007981.github.io/bilibili-API-collect/video/videostream_url.html).
The public API can deny requests, return split streams or require a login.
Home supplies a clock within the current certificate window for HTTPS
validation. There is no account login, paid playback, quality selection,
danmaku, automatic playlist retrieval or guarantee of sender recognition.
The browser fetches permitted media directly. The receiver logs counts
only. Its local status API separates NVA setup, restore, URL and ID
requests, resolutions and successful starts from ordinary DLNA loads.
Use `python3 -I tools/cast_device/cast_status.py --seconds 90` with
BOX_1189B on USB to watch changes while the display stays on Wi-Fi.
Compare counters before and after a tap. An increase in DLNA loads
without a new NVA command indicates the sender used the fallback.

After USB installation and reboot the seven Home files matched the
package and the receiver reported ready on attempt one. A Mac NVA sender
discovered the physical box via multicast, loaded the silent eight-second
adapter clip twice under distinct item IDs on one connection, restored
the second paused item, sought to three seconds, resumed, and stopped.
Chrome was the connected display. The sender recorded progress for both
loads. This verifies the URL path only. An iPhone tap must generate a
new command to replace the picture.

Rebuild the direct ARM binary under `tools/native/cast` with the pinned
dependencies, Go 1.27.5, `CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7` and
`go build -tags direct -modfile=dlna.mod -mod=readonly -trimpath -ldflags='-s -w' -o ../../../build/nva/dlna .`.
Run `python3 -I tools/native/multitouch/nva_home.py` from the project root
with the pinned Home and previous add-on archives. It tests both directions.
To revert from `631fce1519c8`, first install `build/carplay-audio/restore-touch-only.zip`
to return to `4066c04807d4`. To revert the NVA trial from that build, use
`build/carplay-audio/restore-nva-c28aa4fa8425.zip` over USB and reboot.
The older removal sequence below applies only after this rollback.

## Previous persistent installation verified on 2026-12-30

Home `2.9.11-oc28+64de273b79fb` and add-on `6f7f7ca4b66f` were installed on
BOX_1189B. The add-on starts independently of native projection. The
CarPlay and AirPlay binaries, Wi-Fi setup and bootloader were unchanged.

Open Home in one HTTPS tab on the adapter Wi-Fi. In CarPlay mode, go to
**Settings → Receivers → Network casting → Cast service**. Automatic listens
for Bilibili over DLNA and compatible Cast V2 senders as **Ownice T3**.
Only one sender plays at a time. YouTube uses its own TV-code selection
and needs internet on the adapter for pairing and in the browser for playback.
This service does not provide certified Chromecast device authentication.
AirPlay mode suspends network casting. Discovery requires the connected Home
tab over Wi-Fi, including when showing CarPlay. USB port forwarding alone
does not carry WebTransport on UDP 19441.

If Chrome shows **Cast service → Offline** while CarPlay works, check how
Chrome resolves the proxy for the WebTransport destination. Chromium
[requires a direct connection](https://chromium.googlesource.com/chromium/src/+/main/net/quic/dedicated_web_transport_http3_client.cc#776)
before it opens the socket. A DIRECT forwarding rule inside an HTTP proxy
still leaves Chrome configured to use that proxy. Check the first window's
`3.3.3.3:19441` or the later `cast-<expires>.zbox.link:19441` address.
Verify with the Cast service selector enabled and an SSDP search from a
second client. The startup log alone only establishes process readiness.

After a USB-triggered reboot the add-on started on its first attempt.
All seven Home files matched the package and the WebTransport certificate
changed. With a Wi-Fi protocol client on the Mac, SSDP returned the renderer,
DLNA GetTransportInfo succeeded in Automatic and Bilibili-only modes,
Cast V2 answered PING, and YouTube returned a TV code. Automatic resumed
after acknowledging the code and pending status request. A client leaving
a command unanswered can occupy the session for several seconds. One
pre-reboot pairing attempt failed. These checks did not exercise iPhone
playback, sound or the Tesla display.

### Bilibili on iPhone after installation

With Automatic active, the live renderer switched from a 9:24 item to
a 7:33 item. The USB receiver counters advanced from two to three DLNA
loads, with no URL rejections. The owner then tapped a different video
in the iPhone feed without selecting Cast. That video played locally.
The box kept playing the 7:33 item and advanced from 0:09 to 1:28, with
three loads, four successful Play commands and zero rejected URLs.
No new `SetAVTransportURI` reached the load counter during that selection.
These counters do not track other SOAP actions or prove what the phone
attempted. Test feed selection separately from end-of-episode autoplay.
Use the app's Cast control to send a new selection to Ownice T3.
The [Nirvana receiver](https://github.com/xfangfang/Macast-plugins/tree/main/nirvana)
is a separate protocol candidate for continuous casting. Compatibility
with this iPhone client remains unverified.

### Maintenance

This upgrade depends on the previous trial's `cast-dlna.json` link, the
active native build, and the exact Home marker. For a future Home update,
review the startup marker guard and rebuild the add-on together with Home.
`tools/native/multitouch/cast_boot.py` uses the pinned receiver-settings
archive. `tools/cast_device/persistent.py` verifies the local ARM build,
Home page and public root bundle from the prior YouTube package and tests
install and removal before packaging. Keep these artifacts local.

Read `/ownice-cast.txt` for startup status. The startup script waits nine
seconds, requires 13,000 KiB available and makes up to three attempts.
Runtime state is in RAM. The 96 overlapping WebTransport certificate
windows end on 2030-02-24 at 23:00 UTC. Home HTTPS validity is separate.

For rollback, install `build/persistent-cast/remove-6f7f7ca4b66f.zip` first,
then `build/carplay-audio/restore-cast-boot.zip` and reboot. This restores
Home `2.9.11-oc28+661b1024f75b` and leaves the original trial link intact.

## Earlier temporary trial

Installed on receiver base `2.9.11-oc28+048238780642` with Home
`2.9.11-oc28+1fe47f219de4` and temporary receiver package `234629d25520`.
Home, its player frame and marker matched over USB. The web files also
matched over Wi-Fi. No change to the native projection receiver, startup
scripts or Wi-Fi configuration on the box. The add-on ends on power loss.
The short-lived certificate has a 13-day validity window.

Select **Receiver → Automatic** in one Home tab on the adapter Wi-Fi.
AirPlay uses the existing Apple player while it is idle. The temporary
service accepts DLNA and Cast V2 controls for Ownice T3. Home disconnects
the network receiver when Apple mirroring is active. A network picture
replaces the Apple frame, and ending playback returns to Home. A paused
network session retains ownership. Manual service selection remains available.

## Verification

The dedicated Mac Chrome profile used a direct connection. A Mac sender
discovered Ownice T3 via mDNS, verified the temporary TLS certificate against
the HTTPS fingerprint, launched Default Media Receiver CC1AD845 and loaded
the silent 8-second H.264 test pattern hosted on the box. Playback advanced
to 1.32 s, paused, sought to 3 s, resumed to 4.02 s and stopped. In the
same Automatic session, a Mac SSDP search returned the renderer, DLNA
playback advanced to 1 s, paused, sought to 3 s and resumed to 4 s.
Neither test used an external content provider. No physical YouTube,
Bilibili, Tesla browser or audio playback success is implied. Go race tests,
vet, the Chrome loopback tests for both direct modes and the CarPlay,
AirPlay, Cast, DLNA and mirror cancellation regressions passed.

## VibeCast 0.2.2 installation on BOX_1189B

Installed the standalone ARMv7 CLI and license over USB on the same base
and Home builds listed above. The package SHA-256 starts with `e965a5917d54`.
The installation directory is `/usr/z-loader/ownice-vibecast-0.2.2/`.
Startup scripts are unchanged. VibeCast is inactive.

The box reported the expected executable and license hashes in
`/vibecast-install.txt` and passed the CLI help check. The local-only startup
test explicitly supplied a missing manifest in a fresh temporary directory.
It exited at manifest loading as expected. That test checks the ARM runtime
and does not search the device for credentials or test sender authentication.
No Cast identity was supplied. [VibeCast requires a Google-trusted Cast
device identity](https://github.com/emilsvennesson/vibecast#certificates)
before the player bridge starts. YouTube discovery and playback remain
unverified. The existing Automatic receiver reported Cast and DLNA enabled
after installation. Home, its player frame and the build marker still matched.

With the pinned local builds in `build/vibecast/vibecast-0.2.2-local/`,
`python3 -I tools/cast_device/vibecast_package.py` checks the installer and
builds both packages. The reverse package
`build/vibecast/device/remove-vibecast-0.2.2.zip` checks the installed
hashes and directory contents before removing the executable, license and
status file. Removal was tested on a scratch tree only. No reboot was performed.

## Compatibility

- Cast V2 is a subset for compatible URL senders. Google device authentication,
  YouTube-specific receiver support, tab mirroring and DRM are absent.
  [Google Cast](https://developers.google.com/cast/docs/overview) and
  [Android Auto](https://developer.android.com/training/cars) are separate
  receiver paths. The stock firmware identifies as Allwinner KunoOS.
- The trial shares the DLNA URL policy below. It accepts the exact local test
  clip and the listed Bilibili CDN hosts. The optional trusted media origin
  is intended for the separate development build. The phone and player must
  be able to reach their own respective networks. Only use trusted Wi-Fi.
- [bili-tv-cast](https://github.com/hijikadasa-ai/bili-tv-cast) is a sender.
  [Macast Nirvana](https://github.com/xfangfang/Macast-plugins/tree/main/nirvana)
  describes Bilibili's separate NVA receiver. The box advertises ordinary DLNA
  and does not claim NVA capability. No iPhone-originated discovery or URL
  has been confirmed. SSDP alive and departure notifications now follow the
  browser session. Diagnostics count queries, unsupported targets, discovery
  responses and media commands without storing a sender's signed URL in logs.
- Miracast remains a separate development build. The
  [Android TV reference](https://github.com/weekdayjast/MiracastReceiver)
  cannot be installed as an APK on this Linux adapter.

## Reproduction and rollback

Use the build prerequisites below. Build both direct binaries and run
`python3 -I tools/cast_device/trial.py --unified` with the previous verified
trial archives available. Build Home with routes.py using the verified
8c0f738131eb Home as input. Run `node tools/cast_device/test_direct.cjs "$home" --unified`
and repeat without --unified to check backward compatibility.

The checked archives are preserved under the ignored
`build/live-cast/verified-1fe47f219de4/`. With separate authorization,
restore Home using restore-home-2.9.11-oc28+1fe47f219de4.zip first.
Then remove-unified.zip removes the new temporary service. The
previous-dlna.zip archive restarts the prior temporary receiver within its
certificate window. All native transition packages require the exact
8c0f738131eb Home and previous preflight marker or matching service identity.
No package reboots the adapter.

## Earlier on-device Bilibili DLNA trial

BOX_1189B runs receiver base `2.9.11-oc28+048238780642`. The experimental
DLNA add-on `2d4c55f0d0a9` and Home `2.9.11-oc28+8c0f738131eb` were
installed over USB. The installed Home files matched the archive. The
adapter accepted a pinned WebTransport handshake and a ready message.
Mac Chrome in the dedicated direct profile connected over Tsl-12d9.
The Mac received a MediaRenderer:1 discovery response for Ownice T3.
The browser played a silent eight-second MP4 served by the box. SOAP
returned PLAYING, position 1 s, successful pause, seek and resume, then
position 4 s. This establishes local playback only. The first discovery,
three description requests, one load and two play events were Mac checks.
No iPhone-originated request was confirmed during that test.
A separate loopback Chrome test checked both fades, tap dismissal,
playback and release. The regular Mac window showed AirPlay when
the dedicated Chrome profile was active. Use only the DLNA player window.

With the browser and phone on the adapter Wi-Fi, open
[Home](https://www.zbox.link/), select **Receiver → DLNA** and use
**TV → Ownice T3** in Bilibili. Allow Bilibili local network access on iOS.
Use one player tab. The browser needs WebTransport, a direct UDP path
to the adapter and internet access to the Bilibili video host. The phone
sends a link and controls. Tesla cellular routing, real iPhone links, sound
and format support need testing. This trial accepts direct video URLs on
bilivideo.com, bilivideo.cn and acgvideo.com and their subdomains. HTTP links
are upgraded to HTTPS. DRM, separate audio and video URLs, and playlists
that Chrome cannot decode natively are unsupported.

The process runs as UID 65534 from /run. The receiver starts with discovery
off. A single Home tab connects with WebTransport on UDP 19441 using the
certificate fingerprint from the adapter's HTTPS /cast-dlna.json. The
browser origin must be https://www.zbox.link. While connected, clients in
the Wi-Fi DHCP range 3.3.3.10 through 3.3.3.30 can discover and control
playback over SSDP and TCP 1400. The IP range is not authentication. Use
a trusted Wi-Fi network. The diagnostic endpoint stays on loopback. No
vendor keys or changes to projection, boot or Wi-Fi scripts are needed.

The native trial ends on power loss. Its ephemeral certificate expires
13 days after the build window begins. The adapter clock reported 1970.
The Home update, status file, fingerprint symlink and silent clip remain on
disk. Restore in order from the archived build/live-cast/verified-8c0f738131eb folder
with separate deployment authorization for each step.

1. restore-home-2.9.11-oc28+8c0f738131eb.zip
2. restore-home-2.9.11-oc28+0472b1b37418.zip
3. remove-dlna.zip
4. remove-preflight.zip

The first two archives return Home to `2.9.11-oc28+65e66840b221`.
The native removal checks that Home version, the trial binary hash, clip
hash and running executable path. Keep these exact archives for rollback.
Copy them elsewhere before rebuilding into the same directory.

## Build the direct trial

Use Go 1.26 or later. The optional dlna.mod dependency set is separate
from the regular receiver. The trial builder never uploads firmware.
Run the preflight package separately and review its status first.

```sh
sh tools/cast_device/build_dlna.sh host
sh tools/cast_device/build_dlna.sh arm
mkdir -p build/live-cast/trial
ffmpeg -loglevel error -f lavfi -i testsrc2=size=480x270:rate=24 -t 8 -c:v libx264 -preset veryfast -pix_fmt yuv420p -crf 30 -movflags +faststart -an build/live-cast/trial/cast-trial.mp4
python3 -I tools/cast_device/trial.py
node tools/cast_device/test_direct.cjs "$home"
```

## Earlier loopback development build

Local development build `2.9.11-oc28+f6fac742992e` uses the AirPlay Home archive
`2.9.11-oc28+116d9f57785f` and receiver base `2.9.11-oc28+048238780642`.
The web change is limited to `cast.html` and `cast-build.txt`. The separate
native service and its demultiplexer are local binaries. They are absent
from the web update. No adapter installation was part of this test.

## What works locally

Open **Settings → Receivers → Connect local receiver** with the service running.
The page contacts loopback only after this tap. Use one Chrome tab.
The browser lists the services that are enabled. A video or mirror overlays
the existing player. Tap the video to reveal **Stop casting**. Disconnecting
the service removes its controls. A browser that blocks autoplay may need
a tap for sound. Audio mixing with the projection underneath is unverified.

- **Miracast over an existing IP network** accepts a version 1
  [Source Ready](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-mice/8f34dbd9-167f-4cd9-b348-b20f710240f9)
  message on TCP 7250 from the configured address. The receiver connects
  back to that peer on 7236, negotiates Wi-Fi Display RTSP, and accepts
  unprotected RTP/MP2T on the negotiated UDP port. The parser handles
  one video PES per picture, H.264 or HEVC at 720p30 and AAC ADTS.
  It waits for parameter sets and an IDR after packet loss. The browser
  decodes the picture with the packaged worker. There is no Wi-Fi Direct
  pairing, PIN, HDCP or encrypted stream support. Standard phone discovery
  may depend on [P2P advertisements](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-mice/940d808c-97f8-418e-a8a9-c471dc0d21bb).
- **Cast V2** on TLS port 8009 supports a subset of the Default Media
  Receiver protocol for compatible media senders. The service does not
  implement Google device authentication, custom apps, tab mirroring or
  DRM. It cannot act as a certified Chromecast.
- **DLNA** supports AVTransport on TCP 1400 with no event subscription.
  Both media protocols allow only URLs on the configured origin. The
  browser fetches the media with anonymous CORS. Use a trusted media
  host with appropriate CORS headers and no redirects to other origins.
  Omit the media origin to run Miracast alone.

## Reproduce from the repository root

Use a local Go 1.23+ toolchain, a C compiler, Zig for ARM, FFmpeg with
x264 and x265, OpenSSL, Node, Chrome and the pinned archives listed above.
Generated artifacts belong under the ignored build directory.

```sh
sh tools/cast_device/build_live.sh host
sh tools/cast_device/build_live.sh arm
(cd tools/native/cast && go test -race ./... && go vet ./...)
base=build/flashed/update_tesla_hevc_2.9.11-oc28+048238780642.zip
previous=build/cast-device/home-2.9.11-oc28+116d9f57785f.zip
python3 -I tools/cast_device/routes.py build/runtime/stock.zip "$base" "$previous" --out build/live-cast/from-air
home=build/live-cast/from-air/home-2.9.11-oc28+f6fac742992e.zip
node tools/cast_device/test_network.cjs "$home"
NODE_PATH=build/chrome/node_modules node tools/cast_device/test_page.cjs build/runtime/stock.zip "$home"
```

Use the Home path printed by the builder if the source changes.
The network test starts the Mac receiver, a temporary Chrome profile
and loopback senders. It uses a disposable TLS identity, generated
moving test patterns and silent audio. The Apple iframe stays offline in
that test. The separate player checks cover the Apple controls. Chrome
played Cast V2 and DLNA media, returned to Home on stop, and showed
motion after deliberate packet loss in both mirror codecs. The test
also checks local cancellation and denial of a different browser origin.
The ARMv7 binaries compiled. Physical senders, multicast interoperability,
ARM runtime, performance on the T3 and Tesla Chrome remain untested.

## Service configuration

For an independent test, run the host binary with the IPv4 addresses
of a local interface and a single trusted sender on its subnet. Use a
separate owner-provided TLS identity for the Cast listener. Never use
the adapter's bundled TLS material.

```sh
build/live-cast/host/receiver -live -bind "$LOCAL_IP" -peer "$SENDER_IP" \
  -home "$HOME_ORIGIN" -media-origin "$MEDIA_ORIGIN" -cert "$CAST_CERT" -key "$CAST_KEY"
```

The Home origin must exactly match the page, including a non-default
port. Use HTTPS or HTTP on 127.0.0.1 for local testing. The media origin
must use HTTPS for LAN tests. The optional `-multicast` flag enables
basic mDNS PTR and SSDP responses on the selected interface. Use an
isolated trusted network. An IP filter does not authenticate the sender.
There is one receiver identity, one permitted sender IP and one browser.
The browser API listens on 127.0.0.1 port 19440. A future USB test with
the service on the T3 would require forwarding this port to the Mac.
Tesla Chrome cannot reach the box through its own loopback address.
The DLNA-only trial above replaces that loopback player connection with WebTransport.

Stop the service and close the temporary browser to finish a local run.
The builder exercises the matching reverse update on a scratch web root.
Any future device rollout requires independent permission and a verified
starting manifest. A web update alone cannot install the native service.

## YouTube and Bilibili trial on BOX_1189B

The later USB test used base `2.9.11-oc28+048238780642`, Home
`2.9.11-oc28+022023271b46` and temporary receiver archive `d08efe0089dd`
(executable SHA-256 prefix `55828c021d93`). The build marker, Home and
player frame matched the package. The device reported 15560 KiB available
after startup. There were no changes to projection startup or system time.

Select YouTube in Home, then Cast → Link with TV code on the iPhone.
The Go receiver makes an anonymous YouTube Lounge session and offers DIAL
only in this mode. The session ends on a receiver switch or disconnect.
The Chrome player loads an official YouTube embed and fetches its own
media. The adapter handles the remote commands. The protocol is unofficial
and may change. See [yt-cast-receiver](https://github.com/patrickkfkan/yt-cast-receiver)
and the [YouTube player API](https://developers.google.com/youtube/iframe_api_reference).

The adapter reported 1970 over HTTP. The session uses the Home browser's
time within the WebTransport trial window for outbound TLS validation.
Public GTS roots are checked against their SHA-256 identifiers at build
time. Direct pairing failed on this network. For the approved USB test,
`python3 -I tools/cast_device/youtube_usb.py 1800` supplies a temporary
TCP connection to www.youtube.com:443 over a USB forward if direct dialing
fails. The adapter verifies TLS. No phone pairing code is logged. Only
this USB-assisted route was verified. The Mac stayed on the adapter Wi-Fi
and used its other interface for internet access. Tesla browser connectivity
and standalone internet routing are unverified.

The owner's iPhone linked, and the requested video reached the browser.
Starting at zero advanced the clock in Chrome, confirmed by the owner.
The player also returned error 5 during resume and later during playback.
Seeking to 6037 seconds stalled. The underlying media failure is unresolved.
A separate local Home build adds a one-time retry from zero on error 5
during resume, fills the window while playing, and restores controls on pause.
The offline Chrome layout test uses simulated events. This build remains
local and needs a matching receiver removal guard before deployment.

Bilibili uses the DLNA selector. The first trial `9bec6990769e` passed
SSDP, playback, pause, seek and resume on the adapter with a Mac sender
and silent local clip. Format, volume and mute commands passed in loopback
Chrome. No Bilibili iPhone discovery or real CDN playback was confirmed.

The executable, temporary trust bundle and player connection live in RAM.
Keep the matching removal package. To reverse the trial with authorization,
remove the new receiver first, restore Home, then reinstall the prior
temporary service if still within its trial validity. The corresponding
local archives are `build/youtube/remove-youtube-bilibili.zip`,
`build/youtube/ui/restore-home-2.9.11-oc28+022023271b46.zip` and
`build/youtube/previous-unified.zip`. The rollback was tested on scratch
files. A power cycle ends the temporary service and leaves the Home files.

### YouTube progress and video switching

Home `2.9.11-oc28+2fd35b2bcda1` and receiver `3263556685fe` are paired
test packages under `build/youtube/sync/`. The progress report now includes
the playable range and state changes. A one-second status poll uses the
embedded player's actual position. The receiver favors the selected video
when an index refers to a longer playlist than the supplied queue.
The browser ignores taps in the video frame. Pause on the phone to restore
Home controls. A blocked autoplay request may still need user interaction.

The Go tests cover successive selections, queue edits and a fractional seek.
The offline Chrome test injects player events for sizing, pause, timeline,
error recovery and stale callbacks. The online Mac test verifies a separate
anonymous session. Neither test establishes reliable switching on iOS.

The sync trial must start from Home `022023271b46` and receiver
`d08efe0089dd`. Keep the removal and restore archives paired with their
matching build. With owner approval, reversing the sync trial requires its
own removal archive, then the sync Home restore, then the original
`build/youtube/youtube-bilibili.zip` while still valid.

### Second video investigation on BOX_1189B

Installed and verified Home `2.9.11-oc28+4cd50c3bdcb4` with temporary
receiver `80b42af3b6c9` on base `2.9.11-oc28+048238780642`. The executable
hash starts with `6ecba6977709`. Chrome showed a code and the phone paired.
During the reported second selection, the receiver counted one playlist
message and one load total. Chrome played the first video and observed
error 5, one retry of the same video and a phone disconnect. The counts
are taken before queue parsing. They do not identify what the phone sent
or what YouTube delivered to the lower-level message parser.

Sources checked against the implementation include pyytlounge 3.6.0
(`wrapper.py`, `play_video`), yt-cast-receiver 2.1.0 (`YouTubeApp` and
`Playlist`), and VibeCast 7ce47af (`lounge.rs`). The sender sends a
setPlaylist command for an explicit video selection. A queue-only update
has different semantics. VibeCast also retains a pending Next request
until the queue expands. This difference cannot explain a second playlist
command missing from the counter on its own.

To reproduce the independent check, run from `tools/native/cast` with a
Python 3.12 virtual environment containing pyytlounge 3.6.0. This test
uses a fresh real anonymous session and synthetic IDs, with no media
fetches. The browser responses are simulated. The test never reads the
adapter's pairing code.

```sh
YT_REFERENCE=/path/to/venv/bin/python go test -count=1 -run TestReferenceSender -v .
```

Rollback requires separate permission. Remove the queue receiver using
`build/youtube/queue/remove-youtube-bilibili.zip`, restore its paired Home
archive, then reinstall the prior sync receiver while it is still valid.

Both the short test and the `YT_LONG_TEST=1` run passed on the Mac.
The long run sent the second selection after 82 seconds of simulated
progress and received confirmation for both IDs in one session (85.02 s).
This exercises the command path across the 75-second HTTP timeout. It
does not establish which commands the iPhone app issued or whether the
browser can sustain video playback.
