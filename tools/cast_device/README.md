# Adapter Home

## BOX_1189B standard DLNA build

`2.9.11-oc28+9dc24987c869` restores the single Ownice T3 DLNA renderer
and the progressive player from `+549836103686`, keeping the connection
history controls. It accepts the sender's video directly. ID-only public
lookups request 720p. No NVA listener, QR sign-in, automatic HD upgrade
or DASH playback runs in this build. The existing encrypted session is
untouched and unused. YouTube and compatible Cast V2 remain available.

Run `sh tools/cast_device/build_dlna.sh arm` and then
`python3 -I tools/native/multitouch/standard_dlna.py` with the pinned
`connections.zip` base. The reverse package is `restore-standard-dlna.zip`.
Both directions require restarting the adapter. USB readback matched
seven served files after reboot and the manifest reported NVA off.
This does not establish playback quality on a particular iPhone.


BOX_1189B served web UI `2.9.11-oc28+1fe47f219de4` over USB after the combined receiver
trial installation. The receiver build remains `2.9.11-oc28+048238780642`. Check
`/cast-build.txt` for the Home identity and `/zq-build.txt` for the base.
The HTML, JS and both markers were compared with the archives. No reboot
or change to the native player was required.

On the adapter network, open [Home](https://www.zbox.link/). The web
server normalizes /index.html to /. Both / and /player.html now load
/cast.html. Keep one tab connected. Select CarPlay or Receiver at the top
left. Automatic listens for AirPlay, DLNA and compatible Cast V2 media
while idle. The top-right menu still offers individual modes. Switching
can reconnect Wi-Fi.
During an AirPlay or DLNA video, a tap fades the controls in. Another tap
or three seconds without interaction fades them out. See the
[combined receiver trial](NETWORK.md) for the on-device service and rollback.
The house action must show Home without reloading
the player. Return to CarPlay requires a started CarPlay session with
a picture and head-unit focus. Chrome tests cover these transitions with
a generated HEVC stream and simulated control messages.

## AirPlay latency

The player prefers software decoding for H.264 AirPlay on Mac Chrome.
The original hardware preference remains for HEVC, CarPlay and Tesla.
This trades some Mac CPU use for shorter latency. If the browser rejects
the preference, the original fallback retries without a preference.
An AVC access-unit delimiter before the first SPS is now skipped even
when the previous session used HEVC.

The previous player reported about 70 ms for live 720×1562 H.264 on a Mac.
For a synthetic test with an omitted VUI, the Mac Chrome worker measured
119 ms with the hardware preference versus 2 ms with software. Use
`CAST_NO_VUI=1` to run that specific test. The fixture checks its x264
header before omitting the optional timing and reordering information.
The reported time runs from worker receipt to decoder output. It excludes
transport and display. The live stream's VUI was not captured.

## AirPlay audio and verification

The adapter at 3.3.3.3 advertised Tesla-sender with srcvers 220.68 over
_airplay._tcp. This is the advertised mirroring version. The T3 stock
libzjAirPlay.so contains that value. The separate CarPlay library uses
its own version. No native library is included in this update.

For AAC-LC in ADTS, the web player decodes mono/stereo with WebCodecs and
schedules the samples with Web Audio. The initial lead is 30 ms. If
scheduled sound is over 145 ms ahead of the audio clock, the player
discards the backlog to catch up. This can skip sound during a network
stall. Unsupported formats and browsers retain the existing audio path.
Tap the picture once if Chrome blocks autoplay.

The Chrome check uses silent AAC and test video. Run with CAST_RATE=44100
as well as the default 48000. The test checks recovery from a burst, then
steady playout, Home, resume and cleanup. Its queue times exclude the
phone, adapter and speaker. The two sockets lack a shared presentation
timestamp. Check actual lip sync using a live phone and the intended
speakers before drawing conclusions about end-to-end timing.

## Reproducing the AirPlay web-only update

Use the archives pinned in routes.py. The --player-only flag preserves the installed Home, public entries and preview page.
Keep these and all derived packages outside Git. Use the previous Home ZIP as the input to this incremental update. From the repo root, with the same
Chrome prerequisites as tools/test_view_areas.cjs, run

```sh
base=build/flashed/update_tesla_hevc_2.9.11-oc28+048238780642.zip
previous=build/cast-device/home-2.9.11-oc28+116d9f57785f.zip
out=$(mktemp -d build/cast-device/test.XXXXXXXX)
python3 -I tools/cast_device/routes.py build/runtime/stock.zip "$base" "$previous" --player-only --out "$out"
home=$(find "$out" -name 'home-*.zip')
NODE_PATH=build/chrome/node_modules node tools/cast_device/test_page.cjs build/runtime/stock.zip "$home"
```

The builder checks both input hashes, stages an update and exact reverse
update under a directory named for the source payload hash, then exercises
both against a scratch directory. A later build
can have a different content hash. Use the paths it printed. After a
separately authorized install, verify with
`python3 -I tools/cast_device/verify.py "$base" "$home"` over the box Wi-Fi.
The upload response alone cannot confirm a web-only change.

Rollback uses the matching `restore-home-*.zip` in the same directory with
the same installer and restores the previous player and audio timings.
Both directions refuse an unexpected base or a changed destination.
A later full player install may replace the public pages. Verify the
current files before attempting another update or rollback. The
independent update site, offline checks and diagnostic pages are outside
the update manifest.

## Experimental CarPlay audio output

The integrated `--carplay-audio` build adds **Settings → Receivers → CarPlay audio**.
Receiver is the default. Phone / Bluetooth leaves output selection to iOS.
The choice is stored per browser and read on the next CarPlay INIT. Reconnect
CarPlay after changing it. AirPlay keeps its previous flag and network casts
keep their browser playback path. Older standalone Home builds hide the row.

The native change forwards the parsed phone flag into the session instead of
forcing it to 1. The builder checks the exact receiver after both existing ARM
optimizations, one instruction sequence and the resulting hash. It includes
Home and its public entry routes. Do not install the standalone Home add-on
over this integrated build.

From the repository root, with the project's crypto environment and verified
source cache, build and test locally using these commands.

```sh
python=build/crypto-env/bin/python
stock=build/runtime/stock.zip
set -- --firmware "$stock" --native-hevc --native-video-diag --keep-compressed-video-focus \
  --native-view-areas --fast-bt-reconnect --fast-carplay --fast-touch --fast-wifi-info \
  --frame-timing --prewarm-carplay --trace-startup --wifi-boot-ht40 --wifi-fast-boot
"$python" -I tools/build_patch.py "$@" --out build/audio-baseline.zip
"$python" -I tools/build_patch.py "$@" --carplay-audio --out build/receiver-audio.zip
"$python" -I tools/test_carplay_audio.py "$stock" build/audio-baseline.zip build/receiver-audio.zip
NODE_PATH=build/chrome/node_modules node tools/cast_device/test_page.cjs "$stock" build/receiver-audio.zip --carplay-audio
"$python" -I tools/test_crypto_release.py --firmware "$stock"
```

Local oc28+6ec85a448a86 tests verified INIT flags, the session flag, format
branches and browser switching with simulated streams. The simulator does
not establish actual iPhone negotiation, audible music, directions, Siri,
microphone or call behavior. USB installation and activation need separate
owner authorization. Keep the previous receiver and matching Home files for
recovery. A reboot clears the temporary network receiver.
