# ownice-tesla-carplay

Community revival of the discontinued **Ownice T3 / zjinnova "T-Box"** wireless CarPlay /
Android Auto adapter for Tesla. The stock firmware shows CarPlay in the Tesla browser as a
re-encoded, upscaled 720p JPEG stream at 30 fps. This project turns it into a
**full-resolution, hardware-decoded H.264 or HEVC stream at up to 60 fps**, with lower
latency, faster encryption, recovery from black screens, and a settings panel in the car.

![CarPlay streamed as HEVC (1936×1080) in the browser, with the video diagnostics overlay](docs/images/carplay-hevc.jpg)

**Latest release: [2.9.11-oc28](https://github.com/alexcding/ownice-tesla-carplay/releases/tag/2.9.11-oc28)**
for the Ownice T3 on stock **2.9.11 / build 202402031913**. It installs through the
adapter's own web page, no terminal needed.

> Unofficial. Not affiliated with Ownice, zjinnova or Tesla. Flashing modified firmware is at
> your own risk; a rollback package is included.

## Biggest wins

1. **No more JPEG re-encoding.** The phone's own H.264 or HEVC stream goes straight to
   the browser's hardware decoder, at full window resolution and up to 60 fps instead of
   an upscaled 720p JPEG stream at 30 fps. **In an AMD Tesla Model Y: about 60 fps with
   about 2 ms decode at 1080p**.
2. **ChaCha20 stream encryption with our ARM NEON implementation.** The adapter's CPU has
   no AES instructions, so the stock AES-GCM streams were expensive to encrypt. The
   video, control and audio streams now use ChaCha20, running on an ARM NEON routine
   (OpenSSL's, pinned, verified and patched into the receiver) instead of plain C. On the
   adapter the NEON routine needs about half the CPU time of the plain one (1.95×,
   measured), and the owner tested it in use: one of the most noticeable speed-ups of the
   project (hands-on comparison, not a timed end-to-end benchmark).
3. **HEVC in the Tesla browser:** typically a better picture than H.264 at the same Wi-Fi
   bitrate, decoded in hardware (verified in the car).
4. **Responsive input** uses pointer events on the main thread while a worker handles
   video reception and decoding.
5. **It just reconnects:** automatic recovery from black screens, one connection when
   the player opens, and correct full-screen and touch mapping at any resolution.

## Highlights

| | Stock 2.9.11 | This project |
|---|---|---|
| **Video path** | Adapter decodes the phone's H.264 and **re-encodes every frame to JPEG** on its small ARM CPU | **Passthrough**: the phone's own H.264 or **HEVC** goes straight to the browser's hardware decoder (WebCodecs) |
| **Resolution** | Requests 80% of the window, capped at **720p**, then upscales | **Native 1080p** by default, plus Medium 1296p and High 1440p. All three resize automatically. |
| **Frame rate** | 30 fps requested | **60 fps**: about 60 fps with about 1 ms decode at HiDPI 1080p in an AMD Tesla Model Y (owner report); 50–61 fps measured while moving in Mac Chrome |
| **Codec** | JPEG only in practice | **HEVC** on the full oc28 build. The published oc15 offers codec selection. |
| **Frame handling** | Every frame passes through the page's main thread | Video socket and decoding live in a **Web Worker**; frames never touch the main thread |
| **Touch** | Drag moves wait for the next animation frame; hover drags CarPlay with a mouse | **Raw input events** sent as they arrive; repeated points skipped; mouse hover ignored |
| **Stream encryption (TLS)** | AES-256-GCM (Chrome's choice) in plain C on a CPU without AES instructions | Video/control/audio streams use **ChaCha20-Poly1305**, in HEVC builds with **ARM NEON**: about **49% less CPU** for the cipher (measured on the adapter) |
| **Wi-Fi** (opt-in) | Access point starts at 20 MHz, **72 Mbit/s** | **40 MHz, 150 Mbit/s** (measured, macOS client) |
| **Black screens** | Restart CarPlay by hand | Automatic session restart when a running session delivers no video |
| **Opening the player** | Sometimes reconnects the phone | **One connection**: reuses the running session's size |
| **Entry page** | Stays on low-res HTTP from `3.3.3.3` or on tall screens | Always moves to `https://www.zbox.link`, where the HD player works |

## Features

### Video and streaming quality

- **Compressed passthrough instead of JPEG re-encoding.** The stock firmware decoded the
  phone's H.264 on the adapter's Allwinner T113 and re-encoded each frame as JPEG. That
  caused artifacts and latency. The player now asks for H.264 or HEVC passthrough and
  decodes in the browser with WebCodecs, in hardware where available.
- **HEVC (H.265) for CarPlay** (native package). The adapter's receiver is patched to
  advertise HEVC to the iPhone, convert its stream for the browser (VPS/SPS/PPS before
  every keyframe), and pass it through. Verified in Mac Chrome and in the Tesla browser:
  `hvc1.1.6.L123.B0` at 1392×1080, 1–5 ms decode, no gaps or resyncs.
- **Automatic resizing.** The paired player keeps the selected stream size
  as the iPhone lays out the interface for the visible area. Other builds retain
  Auto at 1×, Auto HD and manual sizes.
- **60 fps** requested instead of 30. In an AMD Tesla Model Y the owner sees about 60 fps with
  about 1 ms decode at HiDPI 1080p. In Mac Chrome, 54–61 fps was measured with HEVC
  and 50–60 fps with H.264 while moving. An idle CarPlay screen sends only a few frames.
- **Low-latency decoder setup:** `optimizeForLatency` with hardware preferred, and an
  automatic fallback through simpler configurations if the browser refuses one.
- **Automatic HEVC playback** draws the first picture immediately and spaces
  early frames in bursts. It holds at most two decoded frames and targets a
  maximum of 24 ms from arrival, including decode time. A busy browser can
  miss that deadline. Regular 60 Hz input needs no extra wait.
- **Full-screen and side-window layouts:** the picture is fitted and touch-mapped correctly
  after resizing (side window → full screen), at any resolution.

### Latency and touch

- **Worker-owned video socket:** frames go from the network straight to the decoder in a
  Web Worker. The stock path was about one main-thread task per frame; ours is about four
  small notes per second.
- **Automatic touch handling (oc25)** sends presses immediately and tracks one
  pointer through release. It uses `pointerrawupdate` when available and
  `pointermove` otherwise. Repeated points are skipped. A cancelled drag releases
  at the last known point. Older browsers without Pointer Events keep the vendor
  handlers. The old Raw/Stock setting is ignored.
- **Drag response** uses shorter HEVC frame holds during sustained movement.
  After 200 ms of dragging, changed points tell the worker to reduce delay
  where possible. Closely spaced bursts retain their normal pacing. The hint
  expires 160 ms after the last update. Taps still send immediately.
- **Quieter hot paths:** no per-move console logging and no per-frame UI update; frame
  buffers are transferred to the worker, not copied.
- **Touch→frame** measured at about 157 ms median (Mac Chrome) with decode at about 2 ms.
  The rest is the phone and adapter round trip. The Video panel measures it live.

### Reliability and recovery

- **HEVC on startup (full native oc28 build)** restores mode 2 and the HEVC
  flag on every active boot. The player always requests HEVC, ignoring old
  codec choices. Use a browser with HEVC decoding. The iPhone selects the
  actual codec. The Chrome preview shows both the requested and received streams.
  Web-only builds keep H.264 and JPEG.
- **HEVC first picture (from oc23)** With a visible worker-mode player and
  an active wireless CarPlay session, retry the existing receiver keyframe hook
  through video focus acquisition at about 750 and 2250 ms if no picture has
  been drawn. A retry keeps the same socket and resolution. Session end rearms
  recovery even if the video socket stays open. The existing no-input fallback
  still applies if the receiver remains silent. See the [live test record](docs/HEVC_VIDEO_DIAGNOSTICS.md).

- **Black-screen recovery:** the oc19 source keeps the home screen visible until the
  first HEVC picture. With a worker socket, a running session that receives no video
  gets 5 s on the first connection and 8 s after reconnecting. In oc28, after
  two unanswered picture requests and a matching layout reply, the player
  retries just the video socket at 3 s on an already running phone or 5 s on
  a cold start. A replacement gets at least 1.25 s. Recovery can restart
  the session twice per load, at least 20 s apart. The released oc15 waits 8 s.
  See [local tests and limits](tools/guest/README.md).
- **CarPlay window changes** The paired oc28 player switches between
  fullscreen and side layouts without renegotiating the encoded size.
  The canvas and input coordinates follow the same confirmed rectangle.
- **Receiver recovery (oc27)** The supervisor now counts nonzero exits.
  Five failures in 120 seconds restore stock. Clean stops no longer count.
  `tools/flash.sh status` warns about a logged restore, which leaves the web
  version intact. See [native recovery](docs/NATIVE_ROLLBACK.md).
- **Receiver startup (oc22, hardware validation pending)** During the first
  second the HEVC launcher checks every 250 ms for TCP listeners on 9112 and 5002
  plus a bound UDP socket on 5353. Without usleep or UDP evidence it keeps the
  oc20 TCP checks at one and two seconds and the three-second fallback. Sockets
  do not guarantee Bluetooth or discovery readiness. Verify paired cold boots
  before release. Reinstalling oc20 restores its timing after a power cycle.
- **Player startup (oc22)** Load artwork on demand and skip the 500 ms resize
  debounce for a deliberate no-video recovery. The five-second initial grace
  period remains. A phone session restart can still add many seconds.
- **Keyframe on reconnect:** the receiver requests a fresh keyframe when a player
  connects, so a reload shows the picture again without a phone reconnect.
- **Lost-frame protection:** H.264 `frame_num` gaps trigger a clean resync instead of a
  smeared picture. Backlog recovery reopens the stream if decoding falls behind.
- **Bounded fallbacks:** decoder refusals step through distinct configurations; H.264
  backs off and retries instead of staying black.

### Network and security

- **HTTPS entry fix:** the stock entry page stayed on low-res HTTP when opened from
  `http://3.3.3.3` or on tall screens. It now always moves to `https://www.zbox.link`, the
  only name the adapter's certificate covers.
- **ChaCha20 TLS** (default): the receiver's stream connections (video `:5002`, control
  `:9002`, audio `:7002`) negotiate `TLS_CHACHA20_POLY1305_SHA256` instead of
  AES-256-GCM, which the Cortex-A7 can only do in slow plain C. The receiver's
  statically linked OpenSSL 1.1.1 lists AES first and lets the browser choose (Chrome
  picks AES). Our launcher starts it with `OPENSSL_CONF` → `zq-openssl.cnf`, which lists
  ChaCha20 first with server preference. This was verified on the adapter after a power
  cycle against a client offering AES first. The page itself (`:443`) comes from the
  separate stock web server and keeps its own TLS, so the browser's padlock shows AES;
  check a `:5002` WebSocket in DevTools instead. The owner described the result as
  "a lot faster" (subjective).
- **NEON-accelerated ChaCha20** in every HEVC build: OpenSSL's ARM NEON routine, pinned
  and verified, patched into the receiver. On the adapter it used about **49% less CPU
  time** for the cipher (1.95×) and ran 1.90× faster in wall time. That measures the
  cipher alone, not end-to-end streaming.
- **Stock Wi-Fi** is the default for full HEVC builds from oc18. They restore
  both vendor AP scripts so an earlier 40 MHz workaround no longer runs after
  a power cycle. The RTL8821CS on BOX_1189B ran at 20 MHz with stock settings.
  The driver selects the width.

### In-car settings and diagnostics

A **Video** button (camera icon) next to the player's settings button opens a panel:

| Setting | Options |
|---|---|
| Resolution | Native 1080p (default), Medium 1296p or High 1440p on the paired build. Unpaired builds retain Auto, Auto HD and 540p–1440p. |
| Frame rate | Native HEVC always requests 60 fps, including after an upgrade from a saved 30 fps preference. Web-only builds offer 30 or 60. |
| Video | HEVC on native oc28. Web-only builds offer H.264 and JPEG. |
| Playback | Automatic for native HEVC, including upgrades with a saved Smooth preference. Web-only builds retain Low latency and Smooth. |
| Video socket | Worker (fast, default) or Page (stock). Open **Advanced** on the paired build. |

The paired player opens on Native if a saved preset is no longer available.
Select a preset to preview the target size for the current window. **Done**
closes the panel without reloading. After changing the preset or video socket,
choose **Save all & reload**. A resolution change can reconnect CarPlay once
(about 10–16 seconds). Switching between side view and fullscreen within a
preset uses fast resize automatically. Display density stays unchanged.

Open **Advanced** on the paired build for live stream stats including codec, size, fps shown/received, decode time,
queue, bitrate and bits per pixel, resyncs and frame gaps. It shows touch input delay,
touch→frame latency, the adapter's Wi-Fi channel, and a **Decoder** line: which hardware
and software decoders the browser supports, and which configuration is running.
The in-car debug overlay has been removed. The [Chrome preview](#chrome-debug-page)
still shows the session timeline, reconnect duration and receiver status.

### Safe updates

- **Strict patching:** every change is an exact string or instruction replacement with an
  expected match count, against MD5- and SHA-256-pinned stock files. A different base
  fails the build instead of guessing.
- **Rollback:** native installs back up the stock receiver files first. The restore
  package checks backups and manifests before replacing anything.
- **Build identity:** packages carry `zq-build.txt` (version + content hash + options).
  `tools/flash.sh` waits for exactly that build.
- **No vendor secrets:** the stock archive and its private TLS keys are never committed
  or published; patches are applied at build time.

## Download and install

1. Download **`update_tesla_hevc_2.9.11-oc28.zip`** from the
   [release](https://github.com/alexcding/ownice-tesla-carplay/releases/tag/2.9.11-oc28).
   Check its digest against `SHA256SUMS.txt` and leave it zipped.
2. Connect to the adapter's Wi-Fi and open **http://3.3.3.3**.
3. Upload the ZIP with the normal firmware update option, and wait until it finishes.
   Don't cut power while it installs.
4. **Power-cycle the adapter**, then reconnect the phone.
5. Open **https://www.zbox.link** in a Tesla browser with HEVC decoding.
   Native 1080p and automatic resizing are enabled by default.

The oc28 release build ID is `2.9.11-oc28+30c301e4d520`. The installer
applies the receiver changes locally using the verified original library
or its stock backup. If verification fails, check the native status log
before retrying. The exact release package passed local installation,
rollback and Chrome tests. It has not been installed on the test adapter.

Supported base: **Ownice T3 stock 2.9.11 / build 202402031913**. Older firmware (such as
2.9.2) and other models are unverified; update to the official 2.9.11 first. Keep only one
player window connected at a time.

**Partial fix without flashing:** in the Tesla browser on the adapter's Wi-Fi, open exactly
`https://www.zbox.link` and bookmark it. That avoids the stock entry page's HTTP
fallback, but the stock player still uses its JPEG path; passthrough, HEVC and the
other features need the update.

**Native rollback** — Upload `restore_native_2.9.11-oc28.zip` the same way and power-cycle.
This restores the receiver and leaves the web and Wi-Fi changes in place. For a
complete stock reinstall, use the official
[vendor 2.9.11 ZIP](https://cdn.zjinnova.com/tesla/en/update_tesla0817.zip) (MD5
`3a743be56b60df524825cffcf45238cd`; keep a private copy and don't rehost it, as it
contains private keys) or `tools/flash.sh rollback`. See
[native rollback](docs/NATIVE_ROLLBACK.md).

## Known limits

- **First open after another device used the adapter:** one session restart (~15 s) may
  happen when the active stream differs from the selected preset.
- **Very high resolutions cost frame rate:** 2912×1440 gave about 30 fps against 55–60 at
  window size. Start with **Native** on the paired build or **Auto** on other builds.
- **Changing to or from JPEG** still needs the phone disconnected before Apply, then a
  reconnect.
- Still being validated: long idle/return in the car, the in-car codec switch, 802.11ac.
  Android Auto has no HEVC path. See the
  [HEVC diagnostic record](docs/HEVC_VIDEO_DIAGNOSTICS.md).

## Build from source

The builder downloads the pinned official archive (or takes `--firmware stock.zip`),
verifies it, and applies the patches.

```sh
# browser player + HTTPS fix + ChaCha20 TLS
python3 -I tools/build_patch.py --out build/update_tesla.zip

# oc28 release configuration
python3 -m venv build/crypto-env
build/crypto-env/bin/pip install -r tools/requirements-crypto-neon.txt
build/crypto-env/bin/python -I tools/build_patch.py --native-hevc --native-video-diag \
  --keep-compressed-video-focus --native-view-areas --wifi-boot-ht40 --wifi-fast-boot \
  --fast-carplay --fast-touch --fast-bt-reconnect --fast-wifi-info --prewarm-carplay \
  --out build/update_tesla_hevc_2.9.11-oc28.zip

# native rollback package
python3 -I tools/build_patch.py --restore-native --out build/restore_native.zip
```

Native builds need an ARM-capable Clang/LLD (LLVM 22); see
[the native path](docs/CARPLAY_HEVC_NATIVE_PATH.md) and
[crypto release instructions](docs/CRYPTO_RELEASES.md). Browser-only packages leave an
installed native receiver (and its NEON optimization) untouched. `--native-only` is only
for intentionally keeping the installed player files. Wi-Fi options are opt-in
(`--wifi-ht40`, `--wifi-ac`, `--wifi-diag`). For fixed CA channel 44 on the
RTL8821CS, [the stock driver startup test](docs/DEVICE_REFERENCE.md#stock-driver-startup-test-2911-oc287b1e5997a5b1)
uses `--wifi-boot-ht40 --wifi-fast-boot` on a complete HEVC build. It requests
40 MHz before hostapd starts and skips the initial AP shutdown. Keep these
flags separate from the runtime width workaround and other Wi-Fi options.
Every package is versioned plain `2.9.11-ocN`. Options are
recorded in its `zq-build.txt`. Increment the oc number only for a release.
Development builds retain oc28 and use the content hash to identify each revision.

On BOX_1189B, the [CarPlay startup and playback trials](docs/CARPLAY_RECEIVER_COMPARISON.md)
used the following complete build with the existing CA channel 44 setup.

```sh
build/crypto-env/bin/python -I tools/build_patch.py --firmware build/runtime/stock.zip \
  --native-hevc --native-video-diag --keep-compressed-video-focus --native-view-areas \
  --wifi-boot-ht40 --wifi-fast-boot --fast-carplay --out build/fast-carplay.zip
```

The paired view-area build includes the OpenSSL ARM Poly1305 authentication
used in `oc28+4a7bc9412755` alongside ChaCha20 NEON. It accepts only the pinned
receiver. Use `--no-arm-poly1305` to compare with the previous authentication path.
See [verification and rollback](docs/CRYPTO_RESEARCH.md#arm-poly1305-in-the-oc28-receiver).

`--fast-carplay` overlaps receiver and browser startup after serial and discovery
checks. The paired player requests 60 fps and selects the closest aspect
ratio from the three views for the selected preset.

| Preset | Full stream | Wider side view | Narrower side view |
|---|---|---|---|
| Native (default) | 1920×1080 | 1184×920 | 1168×1080 |
| Medium | 2304×1296 | 1424×1106 | 1408×1296 |
| High | 2560×1440 | 1584×1230 | 1552×1440 |

The 1184×920 window is a test estimate. The browser scales without stretching
and may leave margins at other aspect ratios. The picture and touch bounds
change together after the receiver confirms the side view. The browser still
decodes the full stream in side view. Silent video recovery can request a
stream two lines shorter and return to the nominal height on a second attempt.
See the [live resize measurements](docs/CARPLAY_RECEIVER_COMPARISON.md#tracing-resize-on-box_1189b).

Two opt-in [wireless reconnect trials](docs/CARPLAY_RECEIVER_COMPARISON.md#wireless-carplay-reconnect-timing-on-box_1189b)
target BOX_1189B. With `--fast-carplay`, add `--fast-bt-reconnect` to use a
hash-checked RAM copy of the stock Bluetooth service with a one-second
initial auto-connect timer. This timer can affect other Bluetooth modes.
`--fast-wifi-info` lets wireless CarPlay continue once the first complete
Wi-Fi settings reply arrives. Both options require a full HEVC build and
a reboot. Reinstall the previous full package and reboot to revert.

For measurements only, `--trace-startup`
samples boot stages and up to four clean receiver restarts, `--trace-cpu` samples CPU, radio and TCP counters and
`--frame-timing` adds 49 bytes per HEVC picture to compare the stream timestamp
and the receiver's monotonic clock. Leave these probes off for everyday use.
The flags require a matching full installation.

For the phone-first startup experiment, add `--prewarm-carplay` to the
view-area build. When wireless CarPlay starts in HEVC with no browser
connected, the receiver requests video immediately. This can increase phone
power consumption and Wi-Fi activity before anyone opens the player.
Omit the flag and reinstall the full package to disable it. The paired
player also reads the receiver's display dimensions in parallel with the
control handshake to avoid restarting CarPlay from an older browser size.

The experimental `--fast-touch` option requires a complete `--native-hevc`
build. It adds `libzlink.so` to the native backup and changes single-contact
input for every projection mode that uses that library. It sends the header
and body together and requests TCP_NODELAY on the adapter's local control
connection. The paired `libzlink-main.so` waits for the full control header
and body before dispatch. An interrupted message forces the local control
connection to reopen. Wi-Fi, video and audio sockets keep their existing settings.

Run `build/crypto-env/bin/python -I tools/test_touch_transport.py --firmware stock.zip`
to compare both ARM senders offline and exercise the receiver with split
and interrupted messages. With a full write, the sender used one send and
zero heap allocations per event, down from two sends and three allocations.
On BOX_1189B, Mac Chrome sent the launcher and page gestures successfully.
The [timing results](docs/CARPLAY_RECEIVER_COMPARISON.md#window-sized-hevc-on-box_1189b)
exclude physical display refresh. Tesla touch latency remains unverified.
When installing a new HEVC build without `--fast-touch`, the current installer
checks the live sender. If it differs from stock, the installer restores the
verified stock sender alongside the standard reader. A missing or damaged
sender backup stops that transition before any native files are replaced.
For older packages without this check, restore stock native files and reboot
before switching from fast touch to a standard build.

Flash a build over the adapter's web API, then power-cycle:

```sh
tools/flash.sh update build/update_tesla_hevc_2.9.11-oc28.zip
tools/flash.sh status
```

For USB, connect just the adapter to the computer with a data cable and run
`tools/flash.sh --usb status` with ADB installed. The same `--usb` prefix
works with the update and rollback commands. It forwards the adapter's HTTP and
HTTPS ports temporarily, preserving the vendor installer and build checks.
USB installation from oc15 to oc20 was verified on one adapter by build ID
and byte comparison of the served player files. USB rollback remains untested.
Keep USB power connected throughout installation and verification.

### Install and verify over USB

Use one authorized adapter, a data cable and Android Platform Tools.
The Mac can stay on its usual Wi-Fi. Start with read-only checks from the
repository root. Substitute the path to your existing package.

```sh
adb devices
tools/flash.sh --usb status
unzip -p build/fast-carplay.zip usr/z-loader/zq-build
```

Keep a known-good full package for recovery. After confirming the target
and build, run the installer once.

```sh
tools/flash.sh --usb update build/fast-carplay.zip
tools/flash.sh --usb status
```

Wait for installation to finish. Compare the complete `oc28+<hash>` identity
with the package above. Multiple builds share the same version. If the
upload disconnects or times out, check status again before retrying or
removing power. A successful upload alone does not activate boot scripts.

After a verified install, power-cycle the adapter or request a reboot using
the vendor API. This interrupts CarPlay and Wi-Fi. The following optional
command uses a temporary USB forward and sends one reboot request.

```sh
(
  set -eu
  transport=$(adb -d get-devpath)
  case "$transport" in usb:*) ;; *) exit 1 ;; esac
  port=$(adb -s "$transport" forward tcp:0 tcp:80)
  trap 'adb -s "$transport" forward --remove "tcp:$port" || true' EXIT
  curl -fsS --noproxy '*' --max-time 5 \
    --connect-to "3.3.3.3:80:127.0.0.1:$port" http://3.3.3.3/cgi-bin/doreboot.cgi
)
```

An empty response or a disappearing USB connection can occur during
reboot. Once ADB returns, run `tools/flash.sh --usb status` again and check
the reported build, native status and live video. The installed build ID
alone cannot prove which receiver is running. To revert a custom build,
use `--usb update` with the previous matching full package and reboot.
If the older package lacks fast touch and the current one uses it, restore
stock native files and reboot first.
See the [USB reboot observations](docs/DEVICE_REFERENCE.md#wi-fi-radio-static-firmware-2911).

## Development

### Chrome sanity checks

Run these from the repository root with Node.js, Python 3, unzip, FFmpeg
with libx265 and libx264, and Chrome with HEVC WebCodecs support. Keep the
private stock 2.9.11 archive at `build/runtime/stock.zip` or set
`STOCK_FIRMWARE` to its path. Set `CHROME` if Chrome is outside its default
macOS location.

```sh
npm install --prefix build/chrome --no-save --ignore-scripts ws@8
node tools/test_chrome.cjs
node tools/test_chrome.cjs --boot
node tools/test_chrome.cjs --show-boot
node tools/test_chrome.cjs --full
```

The quick run checks the three presets, real page reloads, touch mapping
and stale display reports. Use `--boot` for three Chrome connection checks
or `--show-boot` to watch a simulated cold start, connection loss and
recovery in a temporary Chrome window. The full run adds startup, recovery, pacing and timing
checks. The tests patch the player in memory and use local synthetic video.
They return a nonzero status on failure. No adapter or firmware build is needed.
See the [fixture guide](tools/guest/README.md) for individual scenarios.

### Chrome debug page

Join the adapter's Wi-Fi with the iPhone paired. For the oc28 receiver
with native view areas, start the local web server from the repo root.
It reads the original 2.9.11 archive and patches the browser files in
memory. No firmware build or installation is required.

```sh
python3 -B -I tools/guest/web.py build/runtime/stock.zip --source --wifi
```

Open [the Chrome layout preview](http://127.0.0.1:19117/layouts.html).
Use **Side window** and **Fullscreen 16:9** to resize one live player.
The blue overlay shows session changes, first video and draw times, frame
spacing, decoder queue and black-frame samples. Touches control the phone.
Keep just one player open. Restart the server after edits and reload Chrome.
For a free-resizing window use [the timing page](http://127.0.0.1:19117/player.html?timing)
instead. See the [preview guide](tools/guest/README.md) for packaged USB
and Wi-Fi previews, simulator checks and measurement limits.

### HTTPS development proxy

Test player changes against a live adapter without flashing. A local HTTPS proxy serves
the patched player and `player/*.js` from disk:

```sh
python3 -I tools/dev_player.py --firmware build/stock_2.9.11.zip   # prints the Chrome command
```

To view the adapter's own player on a Mac (`www.zbox.link` must resolve to `3.3.3.3`):

```sh
open -na "Google Chrome" --args --user-data-dir=/tmp/zbox-chrome --no-proxy-server \
  --host-resolver-rules="MAP www.zbox.link 3.3.3.3" https://www.zbox.link/
```

| Script | Purpose |
|---|---|
| `tools/build_patch.py` | build update / native / restore packages |
| `tools/flash.sh` | `status`, `update [zip]`, `rollback [zip]` over Wi-Fi or `--usb` |
| `tools/guest/web.py` | Chrome debug page, layout controls and timing overlay |
| `tools/dev_player.py` | live HTTPS proxy for player development |
| `tools/box_info.sh` | read-only status: version, channel, Wi-Fi, certificate expiry |
| `player/worker.js` | video worker: WebCodecs H.264/HEVC, JPEG fallback, socket, recovery |
| `player/zq-settings.js` | in-car settings panel, stats, session-size and recovery logic |

**Documentation:** [HEVC diagnostics](docs/HEVC_VIDEO_DIAGNOSTICS.md) ·
[HEVC research](docs/HEVC_RESEARCH.md) ·
[codec switching](docs/CODEC_SWITCH_DESIGN.md) ·
[reconnect recovery](docs/HEVC_RECONNECT_FIX.md) ·
[crypto research](docs/CRYPTO_RESEARCH.md) ·
[firmware improvement survey](docs/FIRMWARE_IMPROVEMENTS.md) ·
[receiver candidates](docs/RECEIVER_CANDIDATES.md) ·
[device reference](docs/DEVICE_REFERENCE.md) ·
[contribution rules](AGENTS.md)

## License

MIT. Covers the code in this repository only, not the vendor firmware.
