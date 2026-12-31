# Tesla browser audio and the Ownice T3

## Display recovery on BOX_1189B

Installed `2.9.11-oc28+91acf30a11fe` over USB. The seven served files
matched before and after reboot. Standard DLNA and YouTube were advertised
in the manifest, with no TV account extension. The native binaries are unchanged.

[Apple’s wireless CarPlay session](https://developer.apple.com/videos/play/wwdc2017/717/)
distinguishes explicit disconnect from loss of reachability. The receiver
should try CarPlay Control for the same phone before Bluetooth fallback.
The display's message 31 only checks the adapter connection. It does not
implement the phone-side Control API. In particular, a responsive adapter
waiting for a phone is insufficient evidence to force a radio restart.

On wake, Home retries failed cast discovery, preserving the selected mode.
Unsuccessful reads back off from 3 to 48 seconds while visible. The player
probes a live control socket on return, with a nine-second deadline sampled
every three seconds. Any control reply restores the normal watchdog.

`node tools/cast_device/test_live_resize.mjs --wake --logs` used the real
CarPlay stream in Mac Chrome over USB. Two online events triggered one
immediate probe. Control, INIT and the view stayed stable through the
12-second observation. Full view took 245–248 ms and subsequent side views
1717–1794 ms. Logs and clear confirmation worked without erasing data.
This does not test a parked Tesla, actual Wi-Fi loss or UDP casting over USB.

Build with `python3 -I tools/native/multitouch/recovery.py` from the pinned
standard DLNA package. The paired rollback is `restore-recovery.zip`
for `2.9.11-oc28+9dc24987c869`.

## Connections and stereo playback on BOX_1189B

Build `2.9.11-oc28+677c047ae799` was installed over USB. All seven served
files matched. Settings → Logs shows two histories. Refresh reads up to
64 adapter snapshots and the last 96 events for this browser. The adapter
writes only changes, sampled every eight seconds after a six-second startup
delay. A new boot starts a new group. Times use uptime because the box
starts without an accurate wall clock. Wi-Fi client counts do not identify
the phone. Bluetooth readiness means gocsdk and the serial device are
present. A disabled AP during startup can be temporary. Reported dimensions
can outlive a session. Short drops may only appear in the browser history.
The log is readable by clients that can access the adapter web server.
No phone IDs, credentials, media or raw socket payloads are logged.

Clear logs requires a second tap. The browser clears its own entries
locally. For the shared history, Home uses the existing origin-checked
WebTransport receiver over adapter Wi-Fi. A successful reply requires
the startup script to replace and sync the history. Other displays retain
their own local entries. The underlying firmware watchdog log is separate.
The USB test exercised the confirmation prompt without erasing records.
Three earlier records survived a second software reboot. No physical
unplug or in-car failure was tested.

Run `node tools/cast_device/test_live_resize.mjs --logs` on an idle display
with the phone connected. The two live runs covered both 1078 and 1080
stream heights and two round trips each. Worker stats are only requested
with the Video panel open. Frame dimensions are reported on change.
The stereo CP51 v2 conversion benchmark on the Mac measured 11.61 versus
1.27 CPU microseconds per 1024 frames with identical output. This comparison
excludes decoding, networking, browser scheduling and adapter logging.
Rebuild with `sh tools/cast_device/build_dlna.sh arm` followed by
`python3 -I tools/native/multitouch/connections.py` using the pinned base
archives. Install `restore-connections.zip` and reboot to return to
`+f405daeab234`. Rolling back does not erase the history file.

## Stereo and side-window trial on BOX_1189B

The USB-installed build `2.9.11-oc28+f405daeab234` removes the audio test
panel, embedded samples, event recorder client and per-sample peak scan.
Home shrank from 249,637 to 143,520 bytes. Routing, reconnect, bitrate,
navigation audio and shared cast output remain. The earlier six-boot
recorder trial expired. This update does not erase stored logs.
Use `build/carplay-audio/restore-lean.zip` to return to `+ca16352dd54b`.

With the adapter connected over USB and the phone on wireless CarPlay,
close other players before running `node tools/cast_device/test_live_resize.mjs`.
The test uses Chrome with an isolated profile and loads the installed Home.
On this build two side/full round trips held a 1920×1078 stream without
another control connection or INIT. The 1184×920 side window used 1168×1078
with matching touch bounds. Full canvas and mapping settled in 243–244 ms,
side in 1794–1797 ms on return. Full submission is not phone confirmation.
The test does not count iOS icons or measure Tesla hardware performance.
The narrower aspect can leave margins. The control probe addresses stale
browser sockets. Wireless phone rejoin after parking is still unverified.
Use `restore-rejoin.zip` from `+ca16352dd54b` to return to `+bf3efac71ec2`.

Build `2.9.11-oc28+bf3efac71ec2` offers stereo AAC-LC for Type 103,
decodes once on the adapter and delivers 24-bit 48 kHz stereo PCM.
The pacing test counted 1,438 polls over 480 blocks, about 58% fewer
than fixed 3 ms polling. This is not a CPU utilization measurement.
USB readback after reboot showed 256 blocks without gaps, 21.23 ms mean
and 24.45 ms p95 interval versus 21.33 and 24.41 ms previously.
Use `restore-two-channel.zip` on that build to restore `+8b28a4e8acd5`.

## Stereo PCM compatibility trial on BOX_1189B

Build `2.9.11-oc28+8b28a4e8acd5` uses the existing native AAC decoder
for stereo Type 103 music. It sends CP51 v2, 24-bit 48 kHz PCM to the
display (2.31 Mbps including the CP51 header). This does not restore
information lost to AAC encoding. Navigation still uses CPNA and
six-channel APAC still uses the existing decoder.

The owner heard guidance but no Apple Music in the Tesla. A prior log
showed guidance and stereo AAC in one session, without a synchronized
browser trace. Browser AAC failure remains a hypothesis. Seven web files
matched after reboot. The live phone selected APAC, and USB port 7002
delivered 128 six-channel PCM blocks without timestamp gaps, with a
nonzero peak. Stereo playback in the car remains unverified.

Run `sh tools/native/carplay_audio/stereo_pcm.sh` and then
`python3 -I tools/native/multitouch/stereo_pcm.py` against the pinned
qnet-cast package. Roll back with `restore-stereo-pcm.zip` and reboot.

**BOX_1189B delivered six channels of 24-bit, 48 kHz PCM over its audio
WebSocket with a live iPhone.** On `2.9.11-oc28+47d2226d7c4a` the phone
chose Type 103 APAC over IPv6. Two USB reads of 96 and 512 blocks had no
timestamp gaps within either read. The second read verified nonzero low
bytes in 3,125,400 samples. See the [hardware record](../tools/native/carplay_audio/README.md)
for the test and recovery steps. This result establishes the adapter's
decoded output. It does not establish lossless source audio, Dolby Atmos
or six discrete Tesla speaker channels. The player folds to stereo when
the display exposes two channels.

The 5.1 WebSocket payload is 18,448 bytes per 1,024 frames at 48 kHz,
or 6.918 Mbps including framing before WebSocket and network headers.
The meter reports this leg only. It cannot measure the encoded source
bitrate. During the owner's stutter report the sender sustained about
512 blocks every 11 seconds. Average throughput can conceal short stalls.
Home `43a2fce7c958` adds headroom and reports buffer lead and underruns.

[PlayPort's wire format](https://github.com/youcci/playport/blob/main/server/src/main/kotlin/com/playport/server/Wire.kt#L14-L17)
passes codec frames to a [browser decoder](https://github.com/youcci/playport/blob/main/web/src/audio.ts#L70-L106)
for AAC-LC and Opus. The [ChairPlay bridge](https://github.com/NumberOneBot/ChairPlay/tree/main/native/apac)
uses native APAC decoding. The [WebCodecs registry](https://www.w3.org/TR/webcodecs-codec-registry/)
does not list APAC. No working Tesla APAC browser decoder was verified.

## CarPlay app switching on BOX_1189B

Player `2.9.11-oc28+a256d3af0db8` retains the native receiver from
`a57f2b0ce912`. During a silent YouTube → Bilibili switch, the adapter
logged Type 103 teardown at block 4643. Chrome continued receiving data
on port 7002 in groups consistent with legacy stereo PCM. Refreshing
restored sound according to the owner. No sample levels were available
from the failing tab, so neither the source level nor an exact cause was
established.

The new reader keeps Web Audio running across an idle gap on an open
socket. After a tagged packet it accepts 4,096-byte stereo PCM even if
the CP51 envelope metadata arrives late. A confirmed packed 24-bit block
or a socket reset ends that exception. Receivers shows the peak of PCM
queued in the browser after mixing. A silent block window and no scheduled
audio have distinct readings. This measures neither speaker output nor
the iPhone source bitrate. The optional recorder uses numeric field 16
for peak dBFS, with -200 for silence and -201 for unavailable.

USB readback matched both markers and three web files without reboot.
The Wi-Fi Home URL, player and bundle `87f1d8945a70` also matched.
The retrieved reader passed 12 scripted switches with late metadata,
idle gaps and stale decoder callbacks. A live repeat of the switch with
audible output on the new page remains unverified. Rebuild with
`python3 -I tools/native/carplay_audio/priming.py --handoff` and use
`build/carplay-audio/restore-handoff103.zip` for the matching reverse.
Reload the display after either installation.

## Tesla field results and Apple Music recovery

Home `2.9.11-oc28+b765834c8e9d` on BOX_1189B retains native base
`2.9.11-oc28+47d2226d7c4a`. USB readback matched Home, its marker,
the player page and the JS bundle. Open [Home](https://www.zbox.link/cast.html)
and reload once on adapter Wi-Fi. The standalone audioTest URL deliberately
leaves CarPlay disconnected until Done. Use ordinary Home to test Apple Music.

The owner saw CarPlay and an advancing track with no sound. In the earlier
player a tap before arrival of the first packet did not initialize Web Audio.
An unexpected audio socket close could wait for the periodic six-second retry.
Both are plausible failure modes. No synchronized browser log survived to
identify the cause. The new player primes audio on a trusted tap outside
diagnostics and retries unexpected loss of the audio socket after 350 ms,
at most once per six seconds while CarPlay and receiver routing are active.
**Settings → Receivers → Reconnect CarPlay audio** reopens only the audio
socket. It leaves projection focus, video and the phone session alone.
Check the state and bitrate before and after tapping while parked.

The latest native sessions included 24-bit six-channel and stereo decoding
with zero blocks sent while port 7002 had no display. The native timestamps
cannot associate those sessions with the car. With the phone connected
over CarPlay and the box on USB, three separate opens of 7002 each produced
96 consecutive 24-bit, 48 kHz stereo blocks with nonzero signal and no
timestamp gaps within each read. Two reads preceded the recovery update and
one followed it. No music was saved. These checks stop before the Tesla
audio output. In-car recovery and a cold boot of the revised recorder remain
unverified.

### Reading the three in-car photos

| Measured path | Result |
|---|---|
| Web Audio destination | 48 kHz, default 2, maximum 2, request for 8 rejected with IndexSizeError |
| FLAC stream and file | Exact 24-bit samples in stereo and 5.1 at 48 and 96 kHz |
| PCM WAV file | Exact 24-bit samples in stereo and 5.1 at 48 and 96 kHz |
| ALAC | Unavailable in the photographed tests |
| Eight-channel capability query | Positive estimates for FLAC, MP4 FLAC, AAC and Opus. Negative estimates for AC-3, E-AC-3, AC-4 and APAC |

The 96 kHz tests use an offline context or decoder. They do not measure
DAC precision, real-time sample rate or speaker routing. The generic
PCM estimate and successful WAV decode are different tests. The adapter
can decode APAC before handing PCM to the page. The live player mixes
center and corresponding surround into left and right with headroom on
a stereo destination, omitting LFE. It retains discrete 5.1 when exposed.

### Which browser settings matter

The [Web Audio specification](https://www.w3.org/TR/webaudio-1.1/#dom-audiodestinationnode-maxchannelcount)
and [Blink implementation](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/modules/webaudio/realtime_audio_destination_handler.cc#L94-L125)
limit the real-time destination. [Chromium obtains the maximum from the sink](https://github.com/chromium/chromium/blob/main/content/renderer/media/renderer_webaudiodevice_impl.cc#L438-L446).
Extra channels in a decoder, worklet or intermediate track cannot raise this limit.
The upstream [channel-layout switches](https://github.com/chromium/chromium/blob/main/media/base/media_switches.cc#L275-L291)
often suggested online are Windows-only. The [source layout feature](https://github.com/chromium/chromium/blob/main/media/base/media_switches.cc#L697-L704)
affects the [media renderer](https://github.com/chromium/chromium/blob/main/media/renderers/audio_renderer_impl.cc#L650-L666).
A webpage cannot toggle it or establish its state. Upstream sources do not
identify Tesla's exact build flags.

**Audio diagnostics → Check Chrome 5.1 & 7.1 output** silently requests six
and eight channels using interactive, balanced and playback latency hints.
Additional outputs appear only if exposed by the browser. For a separate
media-path test use **Direct media tests → 5.1 → Play FLAC**, then **Stream
FLAC via MSE**, while parked at low volume. Mark the positions heard.
A positive [decoding estimate](https://developer.mozilla.org/en-US/docs/Web/API/MediaCapabilities/decodingInfo)
or six audible pulses alone cannot prove six separate outputs.

### Cross-checks from public projects and owners

- [Saadnajmi's sweep](https://github.com/Saadnajmi/tesla-audio-test/blob/HEAD/index.html#L754-L780)
  sets the destination to the reported maximum. [Tesla Bilibili Player](https://github.com/echo-cool/tesla-bilibili-player)
  feeds decoded AAC into Web Audio.
- FreeStuffCrazy explicitly requests two channels for its
  [Plex](https://github.com/FreeStuffCrazy/player/blob/main/plex-source.js#L235),
  [Emby](https://github.com/FreeStuffCrazy/player/blob/main/emby-source.js#L915)
  and [Jellyfin](https://github.com/FreeStuffCrazy/player/blob/main/jellyfin-source.js#L996)
  transcoding profiles.
- A [TeslaLounge Plex report](https://www.reddit.com/r/TeslaLounge/comments/ukl0eh/)
  describes weak voices with 5.1. An [Emby owner](https://emby.media/community/topic/151285-tesla-in-car-browser-fix-for-no-dialogue-on-51-audio-small-stereo-web-player-for-emby/)
  recovered dialogue by downmixing. These are individual observations.
- [Tesla Immersive Sound](https://www.tesla.com/ownersmanual/modely/en_us/GUID-7A85FB6B-9DF6-4C55-A2F9-793207E48E9D.html)
  adjusts immersion. [Netflix](https://help.netflix.com/en/node/110881) requires a compatible endpoint for 5.1.
  [TIDAL's Tesla integration](https://support.tidal.com/hc/en-us/articles/18906753207953-Tesla-integration)
  describes downloads. None establish discrete output for ordinary third-party browser tabs.

### Recovery and collection

The earlier adapter file and its independent USB export both had zero events.
The startup path opens in append mode. Acknowledgement follows a file sync.
Previously only the originating tab retained unacknowledged data. An original
tab can import that queue if its session storage survives and Home reloads at
the same origin. The new version stores up to 512 numeric events in local
storage, retries pending uploads and exposes **Saved test results**.
Browser storage can still be cleared. **Saved on adapter** is the confirmation
needed before unplugging for a USB collection. A separate startup record in
zq-audio-log-status.txt tracks previous file size and recorder availability.
Three boot attempts remained before installation of the audio recovery build.
The existing trial time, certificate and size limits still apply.

Keep the archives under build/probe-log. Use sound-export.zip and
sound-clear-export.zip for the snapshot and cleanup on this revision. Use
restore-sound.zip to return to fff86a3e0f51, then restore-field.zip to
return to 77ffb907d4f7. The recorder version check moves with Home. Use
the paired packages, since the standalone Home archives omit the boot pin.

```sh
python3 -I tools/cast_device/diagnostic_update.py
python3 -I tools/cast_device/field_update.py
python3 -I tools/cast_device/audio_recovery.py
archive=build/carplay-audio/home-2.9.11-oc28+b765834c8e9d.zip
node tools/cast_device/test_probe_log.cjs
node tools/cast_device/test_audio_check.cjs "$archive"
node tools/cast_device/test_media_check.cjs "$archive"
node tools/cast_device/test_continuity.cjs "$archive"
```

## Previous trial on 77ffb907d4f7

Home `2.9.11-oc28+77ffb907d4f7` runs on the unchanged native base
`2.9.11-oc28+47d2226d7c4a`. Open [Audio diagnostics](https://www.zbox.link/cast.html?audioTest=1)
on adapter Wi-Fi. This link leaves the projection iframe disconnected until
Done. For live-session history use Settings → Receivers instead.

With the car parked, select 5.1 and tap **Check audio & surround**.
The page reports the browser sample rate, default and maximum channel
counts, explicit output request and file, MSE and decoding estimates.
Dolby and APAC rows are capability queries only. The E-AC-3 spatial hint
may be ignored. A positive result cannot establish Atmos rendering.
The Web Audio tone sweep uses the default output up to eight channels.
Direct playback uses quiet 24-bit 48 kHz test signals in WAV, native
FLAC and fragmented MP4 FLAC. The MSE test submits the MP4 fragments
individually. Listen at low volume and mark separate, mixed or missing.
The MediaStream test checks an intermediate track. The silent worklet
checks internal graph width. Neither measures the physical speaker layout.

On Mac Chrome 159, raw packed PCM via WebCodecs crashed the renderer
during the 48 kHz 5.1 test on Home `d444d7f844b0`. The pending marker
identified the interrupted test. The later Home builds remove that
probe for all layouts and rates. The WAV and live PCM paths are separate.
The earlier 5.1 FLAC packet test matched exactly. Mac Chrome accepted
6 and 8 channels at 48 kHz. The Tesla photo showed a maximum of 2.
Neither the cause of the in-car loop nor a change to that limit has been
verified. [Chromium's source layout feature](https://chromium.googlesource.com/chromium/src/+/main/media/renderers/audio_renderer_impl.cc#1069)
is controlled by the browser process. A site cannot enable it.

### Saving and retrieving numeric diagnostics

Recorder `6de337f675b5` runs as UID 65534 on 3.3.3.3 UDP 19449. It
accepts bounded, typed records from the adapter subnet with the Home
origin and confirms writes after sync. The browser pins the temporary
certificate via HTTPS. The receiver checks origin and subnet, which do
not authenticate individual senders. Use trusted adapter Wi-Fi. Stored
values include timestamps, Chromium major version, event codes, audio
and recovery counters and test results. No audio, URLs, track titles,
device IDs or arbitrary message text are stored. The log stops at 192
KiB. The browser may queue up to 96 events in session storage. Wait for
**Saved on adapter**. Pending events are not recoverable from the box.

The separate S99zq-audio-log script allows six boot attempts after install,
four hours per process, with a memory guard. The certificate window is
13 days from build time minus one hour. Files survive power loss.
Initial USB checks matched five web files, and a temporary USB export
contained 12 view events. The snapshot was cleared and the original
log was subsequently verified empty at the owner's request. Mac Chrome
with a system proxy showed pending events. The direct connection logged
events. Cold boot, Tesla WebTransport and in-car probe results remain
unverified.

Keep the installed archives in ignored `build/probe-log/`. For an
authorized USB collection, `export.zip` writes a temporary fixed
`/zq-audio-snapshot.txt` readable on the adapter network. Save it
over the USB HTTPS forward and apply `clear-export.zip` promptly.
Run `python3 -I tools/cast_device/read_probe_log.py <snapshot>`.
The missing URL can return HTTP 200 with a 19-byte error body.
`clear-events.zip` permanently clears the private log and is separate
from snapshot cleanup. For rollback use `remove.zip` first. It preserves
the private log as events.saved. Then restore Home with
`build/carplay-audio/restore-home-2.9.11-oc28+77ffb907d4f7.zip`.
To rebuild the recorder use `sh tools/native/probelog/build.sh` then
`python3 -I tools/cast_device/install_log.py 1798591232` for the
archived trial only. The installer pins the binary and exact start script.

## Earlier in-car 24-bit tests

On Home `2.9.11-oc28+f9a18d39143c`, the owner's Tesla display reported
Chromium 155, 48 kHz and two channels available. The bitrate was idle in
that photo. No decoder or speaker test result was visible. This is one
Web Audio destination on one car. [maxChannelCount](https://developer.mozilla.org/en-US/docs/Web/API/AudioDestinationNode/maxChannelCount)
limits the channel count a page can set. Chromium's
[try-supported-channel-layouts](https://chromium.googlesource.com/chromium/src/+/main/media/base/media_switches.cc#320)
is a Windows switch.

After the owner reported alternating Home and CarPlay, USB readback
showed an earlier run through 24,577 sent blocks at 24 bits, six channels.
A later setup decoded six channels at 24 bits but waited for a display,
flushed and closed with a stream error at zero sent blocks. The latest
watchdog records were clean stops. The log has a gap and lacks a common
timeline with the display. It cannot identify the cause of the switching.

Home `2.9.11-oc28+e9c33ad04964` keeps automatic picture requests from
taking focus when CarPlay has handed control to Home. It keeps the
explicit return action available across video socket loss. When audio
is arriving, the no-video watchdog attempts video recovery and defers
the size-changing INIT that would restart the phone session. Real
session ends, resizes and control disconnects can still change the view.

Under **Settings → Receivers → Audio diagnostics**, **Recent activity**
shows the latest 32 local events with the display clock. The audio tag
indicates recent socket traffic. Page load, player load, focus, control,
session, video and restart events can distinguish different interruptions.
Clear activity deletes that history. An unfinished test label survives a
reload when local storage is available. No samples or device IDs are
logged. This history stays on the display and is unavailable over USB.

While parked, pause playback and wait two seconds. **Check available
outputs** lists outputs exposed without requesting additional permissions.
Choose an output and mode, then **Check channel limit**. This opens one
temporary silent context and checks six and eight channels. The browser
can ignore latency hints. Acceptance doesn't establish physical routing.
Lower the volume for **Test speaker positions** on the default output.

**24-bit format tests** opens a table. Tap one cell per test at 44.1, 48
or 96 kHz. The inline tests compare every generated sample at the requested
rate and position. The earlier WebCodecs tests used packed PCM, FLAC or experimental ALAC
packets. Offline Web Audio tests WAV, FLAC or ALAC in M4A. An exact match
checks decoding only. It cannot measure hardware bit depth. No means
unavailable for that specific test.

On BOX_1189B all five updated files matched over USB. The native base
remained `2.9.11-oc28+47d2226d7c4a`. Both public entries returned Home
redirects. The physical Tesla display still needs a playback and recovery
test. The fixture checks passed against the HTML read back via USB. The packet
checks also passed against the installed bundle using the recorded
BOX_1189B packet. Restore `restore-home-2.9.11-oc28+e9c33ad04964.zip`
to return to Home `f9a18d39143c` before any older rollback. No native
changes or reboot are required.

## Earlier native APAC tests on BOX_1189B

Home `2.9.11-oc28+8d901368033b` adds an explicitly framed 5.1 PCM reader.
The [native hardware test](../tools/native/carplay_audio/README.md) covers
Type 103 negotiation, the adapter's CoreUtils serializer, loopback TCP,
buffering, APAC and AAC-LC decode, and the adapter-to-player packet.
USB diagnostic `adf8b5ce7f7d` round-tripped 73 generated six-channel
blocks through the installed z-link message functions on a private socket
pair. The display socket and phone were outside that test.
Native trial `2.9.11-oc28+79dbd76e49ab` adds CarPlay request dispatch
and audio output to the paired receiver. USB readback verified the install
on BOX_1189B. The first trial did not verify live iPhone negotiation or speaker output.

## CarPlay spatial audio and the T3

[Figure 6 of the Dolby and Qualcomm automotive white paper](https://professional.dolby.com/globalassets/dolby-qualcomm-white-paper-1.pdf#page=12)
shows a head unit signaling supported audio formats to the iPhone. The
CarPlay SDK delivers PCM to the vehicle audio processor. The example
includes 5.1, 7.1 and layouts with height channels. The figure describes
an architecture and omits the wire format and negotiation fields.
[Dolby's CarPlay guide](https://professionalsupport.dolby.com/s/article/Dolby-Atmos-for-Cars-CarPlay-Support-and-iOS-Applications-Developer-Guide)
also describes iOS rendering to the car's supported layout. A channel
count alone cannot identify an Atmos source.

[Apple's integration guidance](https://developer.apple.com/videos/play/wwdc2023/10150/?time=814)
places main buffered audio inside the CarPlay session, alongside the
other audio streams. The retired T3 Music speaker used a separate AirPlay 2
session. Its format offers had no effect on the CarPlay plug-in.

USB readback on BOX_1189B confirmed native `2.9.11-oc28+c39a2bc95188` and
Home `2.9.11-oc28+424604af4cb3`. The following is static evidence from the
matching archive (SHA-256 prefix `d978a99d2d23`), not a live CarPlay capture.

- In `libAirPlay.so` (`25f0c19c6de9`), `AirPlayAudioFormatToASBD` maps
  AAC formats `0x400000` and `0x800000` to 44.1 and 48 kHz respectively.
  Both paths use 1,024 frames per packet and set the channel count to two
  at `0x21e78–0x21e7c`. No multichannel case was found in this converter.
  `AirPlayAudioFormatToPCM` copies the count at `0x22100–0x22102`.
- The [CarPlay reader](../tools/cast_device/carplay-audio.js) keeps the
  original unframed stereo path and recognizes the newer tagged CP51 blocks
  separately. Its input channel count and output device width can differ.

Check the Tesla output as
described [below](#what-to-verify-in-the-car). Advertise only layouts verified
end to end. Test navigation prompts, Siri, calls and return to music in the
same session. Keep stereo when the destination exposes two channels.
This inspection made no changes to the adapter.

## Evidence from the player

The Wi-Fi test used the physical adapter running `2.9.11-oc28+c39a2bc95188` with a local Chrome override. In that override, `payload/cast-main.js` requests `sample:44100,channels:2,bits:16` at INIT. The [PCM reader](../tools/cast_device/carplay-audio.js#L52) consumes 4,096 bytes as 1,024 pairs of signed little-endian 16-bit samples. It creates two Web Audio channels. It adds no lossy encode. This does not establish lossless transport from the phone.

The Mac reported a 48 kHz context and two maximum output channels. A burst of 17 packets represents about 395 ms of source audio. That batching can contribute to lag independently of the speaker layout.

## BOX_1189B receiver audio update

Home `2.9.11-oc28+56cef7365100` was installed over USB on native base `2.9.11-oc28+c39a2bc95188`. All 13 web files matched over USB and the three changed application files matched over Wi-Fi. No native code was replaced. The previous Home is `2.9.11-oc28+ad682c021ca6`. Use `build/hardware-check/restore-home-2.9.11-oc28+56cef7365100.zip` for exact web rollback while this build is installed.

The paired archive has the CarPlay communication plug-in build string 1S70 in libAirPlay and the platform audio library. libAirPlay references APSAudioConverter from libAirPlaySupport, which imports native AAC and Opus functions. The stock libCoreUtils contains NeAACDec symbols. These findings do not establish hardware acceleration, the codec negotiated in a particular session, or support for [Apple's enhanced buffering](https://developer.apple.com/videos/play/wwdc2023/10150/?time=814).

In z-tesla (SHA-256 prefix `5191a44d1677`), the main audio callback at 0x2fa78 gates the format notification at 0x23a04 on a flag at offset 0x84. The audio socket close handler at 0x2200c clears that flag. The player uses AUDIO_INFO for supported 16-bit stereo streams. If the same socket stays up during a rate change, six consecutive complete burst intervals with matching block counts and timing can revise the rate estimate. The Receivers panel labels requested, reported and estimated input rates separately from the Web Audio output rate.

Before the update, network counters on the Mac showed 70,074-byte and 74,196-byte groups in separate runs. Assuming 4,122 wire bytes per 4,096-byte block, the measured rates were approximately 44.4 and 47.8 thousand stereo frames per second. A separate 15-second sample with static video showed about 1.42 Mbps of audio on a 150 Mbps Wi-Fi link with no increase in duplicate, out-of-order or retransmitted bytes. These are observations on the Mac side. CPU utilization and iPhone-side network quality remain unknown.

The update reduces initial scheduling lead from 65 to 35 ms and keeps 65 ms for underrun recovery. Test both input rates and changes of track in the vehicle. End-to-end delay and audible continuity remain unverified.

## Sample depth on BOX_1189B

Home `2.9.11-oc28+7d0c0eb749f4` was installed over USB on the same native base. All 13 web files matched. The rollback package `build/hardware-check/restore-home-2.9.11-oc28+7d0c0eb749f4.zip` restores Home `56cef7365100`. Neither package changes native libraries.

[Apple's wireless CarPlay description](https://developer.apple.com/videos/play/wwdc2016/722/) specifies AAC-LC music. [Apple Music support](https://support.apple.com/en-ae/118295) documents lossless playback through USB CarPlay. A USB cable between the development Mac and the box does not change the phone's wireless audio transport.

The firmware contains an ALAC 48 kHz 24-bit format name. However, in the matching libAirPlaySupport.so (SHA-256 prefix `89306904ffa8`), APSAudioConverterNew at ELF offset 0x18ac has no ALAC decoder branch. APSAudioConverterFillComplexBuffer at 0x1a74 calculates AAC output frames using two bytes per channel. The Apple Music source badge cannot establish the decoded bit depth.

The [LIVI CarPlay format table](https://github.com/f-io/LIVI/blob/3fc3df441745535061249e5487ababaa4c39f4b5/native/crates/livi-cp/src/info.rs#L204-L238) advertises AAC-LC for stream 102. Its [AirPlay formats](https://github.com/f-io/LIVI/blob/3fc3df441745535061249e5487ababaa4c39f4b5/native/crates/livi-cp/src/airplay.rs#L154-L171) separately include 24-bit ALAC. [node-CarPlay's dongle mappings](https://github.com/rhysmorgan134/node-CarPlay/blob/670f19eda2a0b0047a5a538b9602b263f442433a/src/modules/messages/readable.ts#L159-L209) use 16-bit PCM.

The player now accepts 1,024-frame packed stereo S24LE blocks only with matching AUDIO_INFO and 6,144 bytes. S16LE remains the default at 4,096 bytes. Both paths have numeric tests in `tools/cast_device/test_music_format.cjs`. No actual S24LE stream has been verified on this hardware. The bit depth displayed belongs to the adapter PCM input.

## Tesla media services

REA identified the local ARM `z-tesla` (SHA-256 prefix `a97b58e02d2f`) as an adapter artifact with a WebSocket audio FIFO diagnostic at `0x1e3e14`. In the accompanying `libAudioStream.so` (`3330df315446`), `APSAudioSessionGetSupportedFormats` at `0x11b34` returns the constant 4. The meaning of this value is unverified. It cannot be used as a channel count or as evidence of a Tesla codec.

[Tesla’s public build system](https://github.com/teslamotors/buildroot/blob/buildroot-2019.02/README.Tesla#L28-L30) explicitly excludes proprietary infotainment applications. The following evidence comes from a separate public research project.

- Its [launcher](https://github.com/derrickyau9/tsla-infotainment-lab/blob/11aebdf243f0bf82dde41fe86e4850935eeb2910/infotainment_lab/browser.py#L76-L113) creates a dedicated Chromium music instance with a TeslaMusic user agent and a firmware media web app. The lab reuses the browser ALSA output argument.
- Its [service code](https://github.com/derrickyau9/tsla-infotainment-lab/blob/11aebdf243f0bf82dde41fe86e4850935eeb2910/infotainment_lab/vehicle_services.py#L362-L407) tracks web sources including Apple Music, Spotify and YouTube Music. It also checks native Spotify SDK state. A web interface alone cannot identify the decoder.
- The lab's [ALSA configuration](https://github.com/derrickyau9/tsla-infotainment-lab/blob/11aebdf243f0bf82dde41fe86e4850935eeb2910/infotainment_lab/runtime/audio-wslg.conf#L6-L17) maps browser, Chromium app, media server and Spotify outputs to PulseAudio. This host-specific replacement cannot establish the production car's routing.

## What to verify in the car

[Upstream Chromium](https://github.com/chromium/chromium/blob/57a7d730335bc92bc23aee0043090e659fd48e86/content/renderer/media/renderer_webaudiodevice_impl.cc#L481-L490) reports the larger of the preferred output channel count and the backend's reported hardware total, when available. Tesla's Chromium revision and audio backend may differ.

1. In the parked Tesla, start receiver audio and read [window.carAudioOutput](../tools/cast_device/carplay-audio.js#L17-L21) in the player frame. Record vehicle model, software, browser version, rate, channels and maxChannels.
2. If maxChannels is two, keep stereo for this Web Audio destination. Tesla may still distribute it across cabin speakers.
3. If it is six or more, test a separate six-channel source with individual low-volume channel calls and immersive processing off. Verify front left, front right, center, LFE, surround left and surround right independently. A positive decoder capability check alone cannot establish separation.

Do not enable six-channel PCM parsing for the current two-channel packets. A discrete surround path would also need an independently verified multichannel source. No device changes are needed for this research.
