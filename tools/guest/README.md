# Local receiver and first-frame tests

## Preview the paired browser source without packaging

With a matching view-area receiver installed and the Mac on the adapter's
Wi-Fi, run `python3 -I tools/guest/web.py build/runtime/stock.zip --source --wifi`.
Open [the local preview](http://127.0.0.1:19117/layouts.html) in Chrome.
Keep only one live player open. A second preview can leave the first
showing an old frame while its control socket still works. Restart the
server after source changes. The server patches the page in memory and
uses the installed receiver for live video and touch.

The local timing panel shows the first control connection attempt, first
successful open, first INIT, STARTED, video input and draw relative to page
load. The touch line separates the age of the pointer event at dispatch
from time in the handler through WebSocket send. Queued bytes are sampled
before that write. The current player reports the next frame after a quiet
period only for the matching press, including arrival to canvas submission.
If the release was sent before arrival, it also reports release to arrival.
The picture may be unrelated to the press. Physical screen latency is
outside these measurements. Run
`node tools/test_view_areas.cjs --source --fps60 --timing` to check this
without a device. The fixture pauses video before the last gesture and
resumes 40 ms after receiving its release.

For the simulated receiver, run `node tools/test_view_areas.cjs --source`
with one of `--stalled-layout`, `--wake-on-layout`, `--delayed-info`,
`--slow-state`, `--other-browser`, `--cold-socket`, `--recover`, `--fps60` or `--burst`.
The burst fixture delivers three HEVC pictures every 50 ms and compares
arrival and canvas submission gaps. It checks that the current source halves
the count of gaps above 33.34 ms while retaining near-60 fps throughput.
Pass an older package in place of `--source` to measure its default playback.
Combine `--burst --timing` to stop the fixture after motion and verify the
overlay reports zero new frames separately from the last motion sample.
The headless fixture cannot measure physical display refresh or radio retries.
The other-browser fixture starts with 1080 lines in local storage and
a 1078-line receiver report. It requires a single 1920×1078/60 INIT.
The cold socket fixture reports STARTING before STARTED,
acknowledges the layout and returns video only on the second video socket.
It checks that the player sends just one INIT. The recovery fixture starts
in STARTED and stays silent until the player requests a different size.
The delayed-info fixture holds back both UPDATE_INFO and video until the
player requests a layout. The slow-state fixture reloads a 1920×1078
session and delays the new control report for one second. Both pages
must request the same size to avoid restarting the phone.
These tests require Chrome, the Node ws module, ffmpeg with libx265, unzip
and the stock archive. They use loopback sockets only.

In the scaled preview, the player uses `pointermove` because Chrome can
report raw moves relative to the outer window. To check a physical drag,
pause a track and move the progress thumb slightly in each direction.
Check the first movement and release in both layouts. Direct navigation
to the player still uses `pointerrawupdate` when available.

## Run the receiver

On Apple silicon with Homebrew QEMU, Python 3 and OpenSSL, use the pinned
official stock archive and a full native HEVC package built as in the root
README. Run from the repository root.

```sh
bash tools/guest/run.sh build/runtime/stock.zip build/update_tesla_hevc_2.9.11-oc28.zip
```

Open http://127.0.0.1:19113/player.html after the guest reports LISTEN.
Ctrl-C stops the foreground run. The launcher caches checksum-pinned Debian
bookworm armhf packages in ignored build/runtime. It assembles a temporary
initramfs, using the packaged receiver and its three patched libraries,
stock dependencies, z-link and gocsdk. It generates a disposable localhost
certificate and excludes the vendor TLS files. The guest has no host mounts.
QEMU restricts networking and forwards control and TLS video only to Mac
loopback ports 19112 and 15002. Stop the guest after testing.

The page uses a local static server, the packaged bundle and the real guest
control WebSocket. Its title shows the session state. No CGI service is
provided, so the name and version queries are unavailable. This HTTP view
only exercises control and the home screen. It does not use the HTTPS video
worker. The stock HTTP bundle can log missing-worker errors on INIT/unload.
Observed on oc16 with a Debian 6.1 guest: control and video handshakes
succeeded, session 8 (VIDEO_LOST), no phone frames. Bluetooth expects a
serial controller on ttyS1. QEMU has no T3 Bluetooth, SDIO radio, or CarPlay
authentication hardware. These results do not validate the board's boot,
pairing, radio, or phone latency.

## Exercise browser playback

Requires Node, Chrome with HEVC WebCodecs, ffmpeg with libx264 and libx265,
and ws. Use an empty local dependency directory.

```sh
npm install --prefix build/browser --ignore-scripts ws@8
export NODE_PATH="$PWD/build/browser/node_modules"
node tools/test_hevc_browser.cjs --oc15
node tools/test_hevc_browser.cjs
node tools/test_hevc_browser.cjs --serve
```

The headless tests run on a temporary loopback port with the actual settings
and worker code and a minimal bundle stand-in. The oc15 baseline runs four
cases using the settings from the Git tag. Current settings add a fifth case
where a single late HEVC delta needs a fresh keyframe after both initial
requests. The simulator responds immediately to that third request.
In one Mac Chrome comparison
the silent case drew at 9.53 s on oc15 and 5.78 s on oc16. A healthy sender
delayed beyond 5 s can now trigger an unnecessary restart. Check on hardware
before release. The dashboard at http://127.0.0.1:9112/ runs until stopped.

For the full bundle, leave --serve running and start another terminal.

```sh
python3 tools/guest/web.py build/runtime/stock.zip build/update_tesla_hevc_2.9.11-oc28.zip --simulate
```

- http://127.0.0.1:19114/player.html?avc sends H.264 immediately.
- http://127.0.0.1:19114/player.html?fast sends HEVC immediately.
  After INIT the simulator reports a 640 × 360 stream. Switch between narrow
  and full screen. The pattern should stay visible with one INIT and zero restarts.
- http://127.0.0.1:19114/player.html waits for a changed-size INIT.

The simulator uses a fresh profile on each load. With `?avc` the simulated
sender supplies AVC even when the oc28 native player requests HEVC. The title counts outgoing presses, moves and releases,
shows the last mapped point and reports the median time from the pointer-down
listener to WebSocket send for the last 20 presses. A tap should add one
press and one release. At 1280 × 720, clicking (44, 680) on `?fast` should
send (22, 340). This measures browser dispatch only. On a Mac, oc20 with
HEVC selected and oc25 with defaults both measured 0.10 ms median over
20 simulated mouse taps in the in-app browser. Tesla touch latency is unverified.

This host routes sockets to the simulator,
enables the worker on secure-context loopback and shows INIT and worker
draw times in the tab title. The immediate cases send on socket open even
before INIT. The silent case responds as soon as the changed INIT arrives.
Neither measures phone reconnect time. The Video panel's From load line
uses page timestamps for first INIT calculation, worker video notification
and draw notification. They can belong to different attempts on one page.

## Live USB player

With one USB adapter visible in `adb devices`, run these in separate terminals.

```sh
python3 tools/guest/usb.py
python3 tools/guest/web.py build/runtime/stock.zip build/update_tesla_hevc_2.9.11-oc28.zip --usb
```

For a matching paired receiver, the second command can instead use
`python3 -I tools/guest/web.py build/runtime/stock.zip --source --usb`.
This serves the same local source as the Wi-Fi preview on the USB port.

Open http://127.0.0.1:19115/player.html on the Mac. The local player requests
HEVC on first use. Its control, video and audio WebSockets reach the installed
receiver over ADB with TLS certificate verification. The phone still connects
wirelessly to the adapter. Taps control the live phone session. The local web
host does not provide box settings CGIs or install the package. Stop both
processes with Ctrl-C to remove the temporary forwards and close the player.
Stop the QEMU guest before starting USB mode because both use port 15002.


## Compare connection timing

For Wi-Fi, join the box network and use the same web.py command with
`--wifi` instead of `--usb`. Open http://127.0.0.1:19116/player.html?timing
instead of the USB page. The browser loads local assets and connects directly
to the adapter's three TLS WebSockets at www.zbox.link. Use one player at a time.
Different localhost ports have separate remembered sizes. Switching can restart
the phone session. The USB monitor uses http://127.0.0.1:19115/player.html?timing.

For a controlled live test open http://127.0.0.1:19116/layouts.html on
Wi-Fi. The buttons change a single player viewport between 848×782 and
1920×1080. The surrounding page scales to the Mac window. The timer measures
when the requested canvas size is visible. Check the decoded dimensions and
codec in the title too. A layout change can interrupt CarPlay for many seconds.
Use `/player.html?timing` instead to follow the actual browser window.

The overlay reads the adapter's fixed `/zq-native.txt` endpoint every five
seconds while visible. Reported stops are the latest logged since installation,
not proof of what caused the current session to end. Times are relative to navigation. First session, video and draw can come from
different attempts. The local sampler checks a reduced canvas when the canvas
is the center hit target. It cannot detect browser compositor failures, hidden
video, or every short flash. The S states and INIT dimensions show restarts.

The USB layout test is http://127.0.0.1:19115/layouts.html. Input and draw
rates cover the most recent measured burst of 8–360 intervals. A gap over
250 ms starts a new burst and increments the pause counter. A short burst
can exceed 60 fps when queued pictures arrive together. These are canvas
submissions. Display refresh and visible frame rate require separate tests.
Only `--frame-timing` packages also report raw screen callback deltas and
the rate at which the converter hands pictures to the receiver. Transit
change measures the growth or shrinkage of the delay from that callback
to the browser across the sample. It cannot measure one-way latency.
With valid receiver timestamps the overlay also splits input intervals
above 33.34 ms into those already long at the receiver and those that
crossed the threshold afterwards. The latter include adapter processing,
TCP, Wi-Fi and browser scheduling. The counters compare the same frames
at both ends and reset after an input pause above 250 ms.

With the simulator running and oc28 loaded, http://127.0.0.1:19114/resize.html
exercises trusted iframe resizes before and after the delayed first frame.


With the oc28 player and simulator, `/player.html?retry` models a lost
first picture. The server responds to an acquisition at least 600 ms after
INIT. Expect one INIT, one picture retry and zero restarts.

The local Wi-Fi host also supports `/player.html?miss` for a deliberate
missed-start test on a connected phone. It suppresses early video locally
until the first retry or four seconds, whichever comes first. It may trigger
normal session recovery if video is unavailable. Return to
`/player.html?timing` for normal playback. Neither filter is in firmware.
