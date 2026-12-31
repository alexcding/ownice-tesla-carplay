# Local casting simulator

This exercises the browser player from the current source or an archived oc28 update with an ARM
Miracast video bridge and a native Cast V2 and DLNA control service. It runs without a
T3, a phone, vendor TLS material or a firmware build. All listeners on the
host use 127.0.0.1. Use a trusted local package. The player JavaScript runs
in a temporary Chrome profile.

## Reproduce

Run from the repository root on macOS with Node 26, Chrome, Go 1.23+, Zig, QEMU
(`qemu-system-arm`), FFmpeg with libx264, libx265, AAC and ALAC, ffprobe, macOS afconvert, make, curl, OpenSSL, unzip, cpio and tar.
The runtime directory needs the project's pinned 2.9.11 `stock.zip` for
the vendor stylesheet and source preview, plus two Debian armhf packages. The script verifies
both Debian package hashes before extracting the guest tools and kernel.

- [busybox-static.deb](https://deb.debian.org/debian/pool/main/b/busybox/busybox-static_1.35.0-4+deb12u1+b1_armhf.deb)
- [linux-image-6.1.0-50-armmp.deb](https://deb.debian.org/debian/pool/main/l/linux/linux-image-6.1.0-50-armmp_6.1.176-1_armhf.deb)

Use the local runtime cache if available. Set the two paths to the cache
and the archived package. Reserve loopback UDP 29300 and TCP 29301–29304 for
QEMU and TCP 29305 for the archived player. Go can come from PATH or
`build/cast/go/bin/go`. The native service uses only the Go standard library.
Go 1.27.5 produced a roughly 7 MiB stripped static ARMv7 binary. The script
also builds and executes the receiver tests inside the guest.

```sh
npm install --prefix build/cast --ignore-scripts ws@8
export NODE_PATH="$PWD/build/cast/node_modules"
runtime=build/runtime
image=build/flashed/update_tesla_hevc_2.9.11-oc28+88dcb2ed5936.zip
SIM_LOSS=0 bash tools/cast_sim/run.sh "$runtime" "$image"
SIM_CARPLAY_AUDIO=phone bash tools/cast_sim/run.sh "$runtime" "$image"
```

For the current source player, reuse the environment above and run
`SIM_WEB=1 bash tools/cast_sim/run.sh "$runtime" --source`. The paired
browser assets are assembled in memory using `player_patches.preview_files`.
Restart this instance after editing the upstream player. Simulator UI assets
load from disk on refresh. Native audio tracing requires an archived package.
To keep another simulator running, set `SIM_WEB_PORT=29315` and open
[the source simulator](http://127.0.0.1:29315/). Each instance needs the
web port and five preceding loopback ports, with independent receiver state.

For the archived interactive player, use the same environment and run
`SIM_WEB=1 bash tools/cast_sim/run.sh "$runtime" "$image"`. Open
[the simulator](http://127.0.0.1:29305/) in one browser tab. Stop with Ctrl+C.
Tap **CarPlay** at the top left of Home to start the simulated CarPlay feed.
For a manual refresh, use **Settings → Device → Reconnect player** on Home.
The gear opens one floating Settings dialog. Categories appear in a left
sidebar, or across the top on narrow screens. **Receivers** manages casting.
**Video** hosts the selected player's controls. The current source player
offers Native (1080p), Medium (1296p) and High (1440p). For archived players
with DPI controls, the simulator confirms changes locally until server restart.
Neither setting resizes the test picture or changes a physical adapter. **Device** offers the driver
side, connection mode, language and a local reconnect action. Hardware Wi-Fi
setup, firmware management and factory reset are outside this simulator.
Use **Appearance** on Home to scroll through [three designs](http://127.0.0.1:29305/designs).
Tap a card to select it, swipe the list with one finger or drag the right
scrollbar. The simulator treats single touch as the baseline. The settings
dialog animates opacity and transforms, respects reduced motion, and skips
backdrop blur during projection. Run `node tools/cast_sim/test_themes.cjs`
for simulated lighting, tap, drag and scroll tests.

The Tesla card combines Model 3 or Model Y with Studio or Night Drive.
Tap a paint circle to update the preview and Home immediately. The simulator
calls the default gray finish Space Gray. The seven illustrative colors draw
on [2026 U.S. order samples](https://deliverystatus.app/guides/tesla-delivery-time-by-configuration).
The browser saves the last configuration locally. Explicit URL options
override it. Old Desert links open Model 3 Studio.

Daybreak, Ripple and Tesla adjust their lighting once per minute using the browser's local clock. Dawn
spans 05:00–08:00 and dusk spans 17:00–20:00, without geolocation. The car
illustrations use proportions from the Tesla owner manuals for
[Model 3](https://www.tesla.com/ownersmanual/model3/en_us/GUID-56562137-FC31-4110-A13C-9A9FC6657BF0.html)
and [Model Y](https://service.tesla.com/docs/Public/OwnersManual/modely/en_us/GUID-1E76B638-7B12-4D9A-8767-94B7F1E92A0E.html).
Night Drive uses the [Model 3 rear elevation](https://service.tesla.com/docs/Public/OwnersManual/model3/en_us/GUID-6C6C3944-9674-4E81-A0E8-94D60B6D87B9.html),
[Model Y exterior](https://service.tesla.com/docs/Public/OwnersManual/modely/en_us/GUID-6C6C3944-9674-4E81-A0E8-94D60B6D87B9.html)
and [Tesla's Model Y rear photo](https://www.tesla.com/learn/introducing-new-model-y) as references.
Artwork is original and contains no live vehicle data. Retired designs open Daybreak.
Visible cards render the same Home code in lightweight previews without player
sockets. Selecting a design leaves the receiver session running.
The design and CarPlay audio route are saved in the local page URL.

**Simulator** contains the test sender, audio route, sound and diagnostics.
Use **Start CarPlay** for the HEVC base or **Simulate cast**
to send a stream over Home or CarPlay. This separate sender socket works
without first selecting any receiver. Stop cast and natural completion
reveal the previous screen. Home ends a demo. Sound starts off so an incoming
video can autoplay. Enable it in the Simulator menu. Browser mixing cannot
pause external Bluetooth audio.

On Home, choose the gear → **Receivers**. The panel shows
the guest's read-only Cast device and app IDs. The name defaults to
**Tesla Cast** and is shared by Cast DNS-SD and DLNA device descriptions.
Changes survive page reloads until the guest restarts. Protocol switches
control the sender menu. Disabling Cast or DLNA also
suppresses that service's discovery replies and playback commands.
**Incoming casts** defaults to automatic playback. **Ask when busy** prompts
before replacing current playback. **Always ask** prompts even on Home. These prompts apply to the simulator sender
and provide no network authentication. Incoming requests dismiss the dialog.

- **CarPlay** shows the simulated HEVC base. **AirPlay** sends a portrait
  mirror with AAC-LC until stopped. **AirPlay Audio** plays two seconds
  of 16- or 24-bit ALAC, AAC-ELD or PCM over the base picture.
- **Miracast** runs the RTSP and RTP sender through the ARM bridge. The
  simulator prefers HEVC Main 720p30. Player status reads the actual
  decoder codec. Set `SIM_MIRACAST_CODEC=h264` at startup to force AVC.
  The interactive page checks WebCodecs support first. If HEVC is unavailable,
  the worker rejects it or the fixture ends without a picture, the simulator
  tries the AVC fixture once. Each attempt gets its own audio and video sockets
  and four seconds to display its first frame. If either connection drops,
  the attempt times out or both codecs fail, the previous screen returns.
  Check **Simulator → Player status** for the reason, then resend to retry.
  **Chromecast** and **DLNA** send the three-second MP4 to the guest
  using Cast V2 and SOAP, respectively. The dialog uses the same test
  senders as the automated checks, limited to loopback fixtures.
- The live player also serves the stock offline health check so the
  archived player does not restart every twelve seconds on missing responses.

For a silent recording run, set `SIM_RECORD=1 SIM_CARPLAY_AUDIO=receiver`.
Chrome writes the canvas output and browser mix with diagnostic labels to
`build/cast/airplay.webm`. The recording uses Opus. The sample checks run
before mixing and recording.

The first run downloads the pinned FFmpeg 9.1 source archive to
`build/cast` and verifies its SHA-256 before building just the AAC and ALAC
decoders. To build offline, put `ffmpeg-9.1.tar.xz` there in advance.
The simulator-only ARM executable links libavcodec and libavutil. No
FFmpeg executable or library is added to the firmware.

The automated harness exits after testing all modes. A failure, including
failure to draw the expected frames, exits nonzero. The test uses a
generated three-second 1280×720 Miracast stream at 30 fps with stereo AAC.
File casting uses its own H.264 MP4. To test only Miracast and the CarPlay
handoff, use the runtime environment above and run each command separately.

```sh
SIM_MIRACAST_ONLY=1 SIM_LOSS=0 bash tools/cast_sim/run.sh "$runtime" --source
SIM_MIRACAST_ONLY=1 SIM_LOSS=1 bash tools/cast_sim/run.sh "$runtime" --source
SIM_MIRACAST_ONLY=1 SIM_MIRACAST_CODEC=h264 SIM_LOSS=1 bash tools/cast_sim/run.sh "$runtime" --source
```

These automated runs assert the requested codec directly, so a fallback cannot
hide a failure. They skip the AirPlay ARM decoder build, `afconvert`, AirPlay
audio and video fixtures and the MP4. They still run the shared guest control
service and CarPlay underlay. The full interactive server (`SIM_WEB=1`) needs
all fixtures. Run `node --test tools/cast_sim/test_miracast.cjs` for the
interactive retry, socket timeout and decoder refusal tests with simulated peers.

The default headless test uses a silent browser output. For a visible Chrome
window with audible test tones, prepend `SIM_PREVIEW=1` to either command.
The tested update archive SHA-256 was
`2f0f4e95dfaa158d55fd6dbe467cbac1bfbb4d98742ea73b8737bed7701eda5e`.

## Where each part runs

- **Miracast.** Two Node peers exchange a fixed Wi-Fi Display RTSP
  M1–M7 negotiation and teardown over TCP. The HEVC fixture uses the R2
  video and audio parameters. The AVC fixture uses R1. The interactive retry
  switches between these fixed peers. It does not test discovery or
  renegotiation with a real phone. The simulated source sends
  RTP payload type 33 over UDP. A static ARM Linux C program in an isolated
  Cortex-A7 QEMU guest extracts HEVC or H.264 and AAC from MPEG-TS. The host forwards
  the pictures and timestamped ADTS audio on separate WebSockets without
  transcoding. The guest has no device passthrough or shared filesystem.
- **Browser.** The archived HTML, Vue bundle, settings and worker run in
  headless Chrome. The harness redirects sockets to loopback and simulates
  a running HEVC CarPlay session (phone type 5). The same control and video
  sockets must survive all handoffs. A second instance of the packaged
  worker draws Miracast or a synthetic portrait H.264 feed. The overlay
  stays hidden until a frame is ready, then reveals the live CarPlay canvas
  on disconnect. Cast and DLNA use a video element that releases the
  display on stop, error or natural completion. All player edits are in memory.
- **Native service.** [Source](../native/cast/) runs on the emulated Cortex-A7.
  Chrome polls the guest for commands and reports playback, time and duration.
  The simulator restricts loads to the generated MP4. Only the current owner
  can control playback. A late stop from a superseded Cast session is rejected.
- **DLNA.** A Node sender requests the device and service descriptions and
  sends SOAP AVTransport actions to the guest. The service supports playback,
  relative-time seeks and status queries. It has no event subscription service.
- **Cast V2.** The test sender uses a disposable TLS identity pinned to this
  run. The guest handles CastMessage framing, heartbeat, Default Media Receiver
  launch, status, load, playback controls and seek. Binary device authentication,
  certified Google receivers and app-specific protocols are outside this test.
- **Discovery.** Directed SSDP and DNS-SD queries run over UDP on guest
  loopback in the ARM tests. Host-to-guest UDP probes reached the guest, but
  replies timed out on the restricted QEMU network. No LAN multicast is sent.

## Browser audio

All playback runs in Chrome. For simulated AirPlay the harness starts at
the negotiated codec boundary. It generates AAC-ELD with macOS AudioToolbox
and ALAC with FFmpeg. Raw access units plus their codec configuration go to
the ARM guest on port 19004. The guest sends stereo float PCM to the browser
via the loopback relay. PCM can also be supplied directly. Screen mirroring
accepts AAC-LC in the browser and AAC-ELD via the bridge. Music-only playback
takes audio focus once samples arrive and leaves CarPlay visible. An active
video cast takes priority. Audio returns on socket close.

With the archived oc28 player, AAC-ELD at 44.1 kHz played in the browser.
All 88,200 stereo frames of 16-bit ALAC at 44.1 kHz and all 96,000 frames
of 24-bit ALAC at 48 kHz matched the generated PCM sample for sample before
browser playback. Web Audio mixes at 48 kHz, so 44.1 kHz is resampled.
Neither speaker output nor Apple discovery, pairing or codec negotiation
is tested. The synthetic sender selects each codec explicitly.

### CarPlay audio selection

The simulator defaults to browser audio. On Home open **Simulator** and choose **CarPlay · Phone
audio** for the external route. The choice reloads the idle simulator and
is hidden during playback. Browser audio requests `is_use_phone_audio=0`
and uses the archived AAC socket and MediaSource player. Phone audio requests
`1` and sends no simulated CarPlay audio. The simulator keeps
`is_hu_audio_focus_on=0` in both modes. It uses the stock AirPlay branch's
`android_wireless=2048` in place of the LINK branch's Android Auto request.
The guest runs no Android Auto service. Shared libraries remain unchanged.

For a native check with the pinned oc28+88dcb2ed5936 archive, set
`SIM_AUDIO_PYTHON` to the path to Python with Unicorn 2.1.4 before launching
the simulator. The trace result then gates the simulated AAC sender. Without
this optional check the sender uses the INIT field directly. Run the trace
alone with `"$SIM_AUDIO_PYTHON" -I tools/cast_sim/audio_route.py "$runtime/stock.zip" "$image"`.

- In the archived z-tesla, the parser stores the phone preference at state
  offset 0x2e. The session builder forces 1 at 0x2fdb4. The emulator changes
  only the in-memory block starting at 0x2fdb2 to forward the preference.
- The trace runs selected instructions in z-tesla, libzlink.so,
  libzlink-main.so and libAudioStream.so through the CarPlay disable-output
  setter and getter. It models the intervening control transport by sharing
  the relevant message field. In libAirPlay.so the branch at 0xda1e skips
  the audioInputFormats entry when the flag is 1. Both paths reach the
  audioOutputFormats entry. These are dictionary keys and do not establish
  actual iPhone audio direction, microphone behavior or Bluetooth selection.
- The trace does not run Apple negotiation or encode received phone audio.
  The simulator supplies generated AAC after the route decision. No patched
  native file is written. A real receiver test would have to confirm AAC
  delivery, music, Siri, calls, microphone and navigation independently.

### Browser playback

Miracast and the initial AirPlay mirror tests
use WebCodecs for AAC-LC at 48 kHz, stereo. The browser schedules decoded
samples from 90 kHz timestamps with an initial 65 ms lead and rebases after
long stalls. MP4 casts use Chrome's audio/video playback clock.

The Web Audio mixer changes focus with a 12 ms gain ramp once the picture
is ready. While a file cast is paused, browser playback stays silent. On
stop, media end or disconnect, the previous browser route returns. A silent
mirror connection waiting for its first picture never acquires focus.
The test checks the mixed signal at 375 Hz (CarPlay), 750 Hz (Miracast),
1125 Hz (simulated AirPlay) and 1500 Hz (MP4). It checks the intended tone
and suppression of other tones after settling. It does not measure lip sync,
physical speakers, actual Bluetooth behavior or Tesla autoplay policy.

## Results and limits

Current source simulator (965e6d1 with local Miracast changes): Chrome
reported `hvc1.1.6.L93.90` in the Miracast worker, 90/90 pictures drawn
on a clean stream and 67/90 after packet loss. The AVC loss test drew
67/90 with `avc1.64001f`. All three returned to the existing CarPlay session
with audio restored. The archived results below used H.264 for Miracast.

| Scenario | Observed with oc28+88dcb2ed5936 |
|---|---|
| Miracast clean | 90 frames forwarded, 90 drawn, decoder queue 0 at end |
| Miracast packet loss | 67 forwarded and drawn, no decoder error or browser resync |
| Simulated AirPlay output | Three start/stop cycles plus a sender that closes without sending video |
| DLNA and Cast V2 | Load, play, pause, seek, resume and stop acknowledged by Chrome |
| Return to CarPlay | Tested on mirror disconnect, explicit stop, natural end and Cast socket close |

The loss run omits one RTP packet from zero-based frame 37. The bridge
discards the damaged picture and dependent frames 38–59, then resumes at
frame 60 with inline SPS, PPS and IDR (also VPS for HEVC). This skips about 0.77 seconds at
30 fps. It does not request an earlier keyframe. The fixture has a single
video PID and one picture per PES. The bridge does not support general
multi-program streams, encrypted content or reordering. Canvas submissions
do not measure end-to-end display latency.

### Automatic return to CarPlay

The simulated AirPlay input begins **after** the receiver has produced Annex B
video. Across the final two runs, all 253 animation-frame samples of the active canvas had
non-black pixels. The mirror became visible 22–34 ms after the browser's first
draw notification. The next animation callback came 1–16 ms after processing
a disconnect. Both figures exclude network setup, phone pairing and physical
display presentation. The pixel probe runs only for these generated patterns.
Production handoff decisions never depend on the brightness of a video.

This exercises the web portion of oc28. It does not boot the vendor OS or
test two simultaneous Apple sessions. The stock AirPlay selector changes
the requested wireless mode and may restart the access point. See the
[AirPlay notes](../../docs/AIRPLAY.md). Real concurrent use would need a
separate mirroring source that leaves the CarPlay session and AP intact, or
verified support for integrated AirPlay video. The test does not establish
that the T3 or one iPhone can supply both streams. Multicast, real senders,
vehicle audio arbitration, Wi-Fi Direct, resource use on the board and parked-state
handling remain untested. No production or recovery files change.

## Protocol references

- [Wi-Fi Display 2.1](https://raw.githubusercontent.com/wiki/albfan/miraclecast/files/Wi-Fi_Display_Technical_Specification_v2.1_0.pdf#page=125),
  sections 6.1.21–6.1.22 and Tables 76–78 for the simulated R2 exchange
- [MiracastReceiver](https://github.com/weekdayjast/MiracastReceiver) and
  [AOSP Wi-Fi Display sink](https://android.googlesource.com/platform/frameworks/av/+/8060060/media/libstagefright/wifi-display/sink/WifiDisplaySink.cpp)
- [Cast channel message definitions](https://chromium.googlesource.com/openscreen/+/refs/heads/main/cast/common/channel/proto/cast_channel.proto)
  and [media receiver scope](https://github.com/weekdayjast/MiracastReceiver/blob/main/MiracastReceiver/GOOGLE-CAST.md)
- [UPnP AV architecture](https://openconnectivity.org/wp-content/uploads/2015/11/UPnP-av-AVArchitecture-v1-20020622.pdf)
