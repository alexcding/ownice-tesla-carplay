# Local receiver and first-frame tests

## Automated Chrome checks without a device

Follow the [one-time setup](../../README.md#chrome-sanity-checks), then run
`node tools/test_chrome.cjs` for the quick checks or
`node tools/test_chrome.cjs --full` for all cases. Each case runs in an
isolated Chrome profile using loopback sockets. The fixture reads the stock
archive and applies the current player patches in memory. To run the individual
commands below with the same local dependency, first run
`export NODE_PATH="$PWD/build/chrome/node_modules"` from the repository root.

### Watch a simulated cold boot in Chrome

Run `node tools/test_chrome.cjs --show-boot` and keep the temporary window
visible. The left column records progress. The player should show a colored
test pattern, lose its connection, then display a solid blue picture. Chrome
checks the canvas pixels, HEVC codec, stream size and side-view touch bounds.
The window closes six seconds after the result.

For unattended checks use `node tools/test_chrome.cjs --boot`. The full
suite includes the same three cases.

| Case | What Chrome checks |
|---|---|
| Cold boot | Wait for a simulated station to join, retry two refused control connections, then wait through a 5.6-second phone startup without restarting the session. |
| Already connected | Load the player with an active session and show the first picture using one INIT. |
| Connection loss | Drop all player sockets, refuse one reconnect and verify a new blue frame with the original resolution and touch bounds. |

The cold case starts the patched Wi-Fi script in a scratch directory with
stubbed radio, DHCP and access point commands. Chrome can load the player
only after the script observes association. The receiver and phone use local
WebSockets. Test durations include artificial waits. They cannot establish
real boot time, radio width, DHCP lease timing or iPhone pairing performance.

### Check settings and layout changes

Use `node tools/test_view_areas.cjs --source --switch --fresh` to select
Native 1080p → Medium 1296p → High 1440p → Native and verify the decoded
size and touch bounds after each real page reload. Changing presets can
reconnect a real phone. Within a preset, side view and fullscreen should
share one stream. Add `--medium` or `--high` to the basic `--source`
test to exercise those layouts directly.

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

Use `node tools/test_view_areas.cjs --source --warm --fps60 --timing`
to delay the first session message by 800 ms. A display report alone
must leave the 500 ms INIT fallback armed. With `--stale-phone`, another
projection mode arrives after 250 ms and should get one 1280×720 INIT.
Old 720p settings migrate to Native. The tests cover the lower-left launcher,
slider coordinates, stale reports and the removed overlay preference.
**Done** closes the panel. **Advanced** contains the video socket and live
statistics. Preset and socket changes use **Save all & reload**.
Use `--dynamic`, `--views720` or `--side-first`
only with older archives that still offer those modes.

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
The other-browser fixture starts with the nominal height in local storage and
a receiver report two lines shorter. Native requires one 1920×1078/60 INIT.
The cold socket fixture reports STARTING before STARTED,
acknowledges the layout and returns video only on the second video socket.
It checks that the player sends just one INIT. The recovery fixture starts
in STARTED and stays silent until the player requests a different size.
Use `--recover-twice` to simulate END followed by STARTED 13 seconds later
without UPDATE_INFO or video. The Native requests must alternate
1080 → 1078 → 1080 before the receiver returns the first picture.
The delayed-info fixture holds back both UPDATE_INFO and video until the
player requests a layout. The slow-state fixture reloads a recovery-height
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

Run `node tools/test_view_areas.cjs --source --cold-socket`
to simulate a cold start with a silent first video connection.
Add `--warm` to simulate attaching to an existing session. Both cases
must reopen only the video socket and keep the requested size.

Use `--unaligned --fps60 --timing` for 833×781 and 1905×1079 CSS
windows. On Native, Chrome must center the 1168×1080 and 1920×1080 pictures
and send the expected slider positions in each direction.

For a controlled live test open http://127.0.0.1:19116/layouts.html on
Wi-Fi. The buttons change a single player viewport between 1184×920 and
1920×1080. The side size estimates a 1× window from a
[reported 773×601 window at 1.53×](https://www.reddit.com/r/TeslaBrowserApps/comments/1vk5trz/comment/19t3oyo9te7gh/)
rounded for the encoder. Tesla software and window layouts vary. The
in-car player reads its own viewport. The surrounding page scales to the Mac window. The timer measures
when the requested canvas size is visible. Check the decoded dimensions and
codec in the title too. A layout change can interrupt CarPlay for many seconds.
Use `/player.html?timing` instead to follow the actual browser window.

On either Wi-Fi preview port, `/layouts.html?full` starts fullscreen.
`?side=848x780` specifies another side viewport. The current player
selects the view automatically within each resolution preset. The preview overrides `?views`,
`?views720` and `?viewsside` apply only to older packages.

The timing panel separates decoded dimensions from the visible canvas.
Subtract the initial video socket byte and frame counts from the final
counts on the same socket. A reconnect resets them. The bytes include
WebSocket message payloads and exclude TLS, network headers and phone traffic.

To measure both directions automatically, close other live players on the
Mac first. A second client can request its own dimensions between runs.
The test uses `lsof` to check for existing Mac connections to the three
adapter ports before launching Chrome. This check cannot see other devices
or a connection opened after the test starts.
The following test uses an isolated Chrome profile and the real paired phone.
It changes the live display and may interrupt CarPlay. Run it only on an
authorized adapter while parked, with the Mac on its Wi-Fi. Supply the
matching installed package and set `CHROME` if needed.

```sh
python3 -I tools/guest/live_resize.py build/runtime/stock.zip path/to/installed.zip --live-wifi --fast
```

Older archives support `--side-first` to check a continuous 1184×920 stream.
Both transitions require an iPhone configuration match. Each phase checks
the lower-left launcher, two edges and slider coordinates by hit testing.
No pointer events are sent to the phone. Omitting both options uses the package default. The test checks 1184×920 → 1920×1080 →
1184×920, including the touch bounds and decoded dimensions. The fast test
expects the nominal 1080-line stream and fails if the player reconnects,
sends another INIT or reports a resync during the two transitions. A
1078-line recovery stream requires a separate test. The 40 ms sampler
records canvas dimensions and visibility, not physical display latency.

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
