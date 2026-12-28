# CarPlay receiver comparison for the Ownice T3

On BOX_1189B, `2.9.11-oc28+88dcb2ed5936` shortened the wait for video by about five seconds in USB reboot trials. A full phone reconnect can still take many seconds.

| # | Priority | Area | Finding |
|---|---|---|---|
| 1 | High | First picture | A predictive frame can leave the player waiting indefinitely |
| 2 | High | Startup | The first client check happens too late to time the handoff |
| 3 | Medium | Smoothness | Browser timing cannot separate source cadence from transit delay |
| 4 | Low | Touch | The player forwards one contact |
| 5 | Low | Appearance | Map night mode needs a verified input |

This comparison covers selected public source snapshots and the owner's BOX_1189B. Links pin the revisions inspected. No peer code or firmware was installed. The list describes the original findings on +d1b357b007e2. Results below cover the changes tested over USB with the paired iPhone and Mac Chrome.

## 1. Recover a late first picture without a second INIT

[OCBM's receiver](https://github.com/lvalen91/ocbm/blob/1173ebb120cb43f18ea95da441861da005d323aa/box/carplayd/src/main.rs#L1780-L1817) keeps a picture request pending if the viewer arrives before the event channel is ready. [Its HEVC renderer](https://github.com/lvalen91/ocbm/blob/1173ebb120cb43f18ea95da441861da005d323aa/host/gm_ccpa/app/src/main/java/zeno/gmccpa/av/HevcRenderer.kt#L245-L265) requests another keyframe when predictive pictures arrive first. [DiPlay](https://github.com/shihabal3amri/DiPlay/blob/1586afea15f2bf2ee49c5e53e5bcf3747ce707a7/shared/src/main/java/com/shilapi/xcertplay/airplay/CarPlayMediaEngine.kt#L179-L194) tracks the first render separately from sending a keyframe request.

The T3 already has a native keyframe request on video focus. Our two browser retries at 750 and 2250 ms can both precede usable video. A lone predictive frame then disarms the zero-input restart, while the worker only checks its keyframe deadline when more data arrives. The browser cannot tell whether the phone received either request.

**Local fix** — The worker tells the page when it still needs a keyframe. A matching frame notification after both retries permits one extra focus request on the same visible, unpainted connection, at least 500 ms after the previous request. This uses the existing control path and leaves the zero-input restart policy unchanged. A phone ignoring all requests can still leave the page waiting.

**Verification** — In headless Mac Chrome, the synthetic source ignored the first two requests and sent one HEVC delta at about 2.8 s. Before the change the page received it at 2.928 s and had no picture at 11.5 s. With the change, input at 2.952 s led to a draw at 3.100 s with zero restarts. The simulated receiver answers the extra request immediately. This does not measure iPhone response time. Repeat with a paired phone after idle, checking first render, picture requests and session transitions. The first installed fix was +ff740d3a5a45. In +88dcb2ed5936 a silent socket that had painted a previous session also gets one video-only reopen after two picture requests and 4.5 seconds of silence. A worker-side freshness check protects recent input. The 5 s initial and 8 s reconnect recovery limits still apply on their respective sockets. In the final simulator run the late delta led to a draw 94 ms later.

`player/worker.js:567–575,622–625,656–664` · `player/zq-settings.js:166–177,497–534` · `tools/player_patches.py:33–40` · `tools/native/stream_diag_main.c:7–16` · `tools/test_settings_codecs.mjs:362–393` · `tools/test_hevc_browser.cjs:138–195`

## 2. Locate the wait between Wi-Fi readiness and the first picture

[DiPlay](https://github.com/shihabal3amri/DiPlay/blob/1586afea15f2bf2ee49c5e53e5bcf3747ce707a7/shared/src/main/java/com/shilapi/xcertplay/orchestration/FirstTcpWatchdog.kt#L22-L46) times the session invitation, the first external TCP acceptance on the matching listener and session establishment. [LIVI](https://github.com/f-io/LIVI/blob/2dc684519052b91a3c7ab5c5306ce81def8d9538/native/crates/livi-helper-stack/src/reconnect.rs#L67-L99) checks for active links and pairing before retrying a remembered phone. These are useful checks before changing Bluetooth retry intervals.

On this T3, the first observed AP enablement was 3.91 s. A scripted 15 s delay precedes the later station check. The 20.09 s sample proves only that some client had associated by then. The Tesla browser and phone can both be Wi-Fi clients. The earlier 15.4–15.9 s measurements cover a full session restart after a layout change, a different timeline.

**Change** — On this board, `--fast-carplay` reduces the Bluetooth startup wait from two seconds to one when serial, mount and configuration checks pass. Removing the wait entirely failed to produce the serial indicator in one trial, so that variant was discarded. Start z-link when the serial device, z-tesla process and mDNS listener are available. Waiting for the browser sockets could consume the full three seconds. The player checks closed connections at 250 ms and 750 ms, then once per second. It leaves open and connecting sockets alone.

**Hardware observations** — Each column is a single reboot. The first five rows are first observations in seconds of adapter uptime from the optional `--trace-startup` sampler. Each poll waits 250 ms plus process overhead. The last row uses the Mac's elapsed time from the reboot API request and includes shutdown. It counts the first new phone video checkpoint seen over USB, which can lag the actual event. Boot traces survive upgrades, so only use a trace generated in the current test.

| Event | +ef806a2b71a5 baseline | +5933d955d663 | +68507592bbfe | +88dcb2ed5936 |
|---|---:|---:|---:|---:|
| z-link running | 6.77 | 3.74 | 4.27 | — |
| Control listening | 9.88 | 6.28 | 6.62 | — |
| First associated station | 18.45 | 13.90 | 14.09 | — |
| First IPv6 link-local TCP connection | 22.25 | 17.50 | 18.05 | — |
| Three link-local connections | 24.24 | 19.75 | 19.50 | — |
| New phone video checkpoint after reboot request | 31.86 | 26.27 | 26.36 | 27.04 |

The station and TCP counters do not identify the phone or prove the purpose of a connection. Keep IPv6 enabled. The final package omits the startup sampler and per-frame timing. Its separate Wi-Fi monitor reported AP enablement by 3.97 s, 40 MHz on channel 44 and a cleared guard. The stock radio driver and internet sharing configuration stayed in place. Sharing was not load-tested.

The final player was reloaded during reboot. Chrome saw STARTED at 23.484 s after reload, video at 24.244 s and a draw at 24.254 s. A prior warm reconnect took 17.264 s. An earlier trial on +5933d955d663 lost all three connections after startup and logged a later z-link exit 141. The cause is unresolved. These measurements cannot attribute all remaining delay to either endpoint.

**Rollback** — Install the archived full +ff740d3a5a45 package and reboot to return to the earlier startup and player policy. Its launcher lacks the marker that enables the shorter wait in any remaining gocsdk.sh. The Wi-Fi configuration stays the same. A browser-only update cannot undo the native changes.

`tools/bt_start.sh` · `tools/receiver_ready.sh` · `tools/trace_startup.sh` · `tools/test_carplay_boot.py`

## 3. Find where motion becomes uneven

[OCBM's timing meter](https://github.com/lvalen91/ocbm/blob/1173ebb120cb43f18ea95da441861da005d323aa/host/MacHost/AirPlayTestHost/Sources/Core/VideoTiming.swift#L48-L65) compares changes in stream timestamps with changes in receiver arrival time. The T3 screen callback forwards a ticks value, but the browser assigns a sequence number as the WebCodecs timestamp. The preview already showed 50.6 fps at both input and draw, with nearly identical long gaps. Its rolling sample excludes gaps above 250 ms.

**Change** — The low-latency HEVC worker draws a first frame immediately and spaces closely arriving pictures toward 16 ms. It holds at most one decoded picture and requests a timer of at most 12 ms. A new decoded frame flushes the old one. No compressed reference picture is skipped. The optional Smooth mode retains its own buffering policy.

**Verification** — On 360 synthetic frames alternating 12 ms early and on time, mean absolute spacing error fell from 12 to 0.67 ms with a mean hold of 5.67 ms. Regular 60 Hz input incurred no wait. On +68507592bbfe, a sample of 102 intervals showed a median screen callback delta of 16,666,749 ticks and p95 of 16,704,335 ticks. Browser input gaps were 17.2/34.6 ms and draw gaps 16.6/34.7 ms. The ticks are consistent with a nanosecond time base, but their origin is unverified. They do not isolate network or encoding delay.

On +88dcb2ed5936, synthetic 1080p playback reached 60 in and 60 drawn with queue zero. The two live fullscreen transitions took 400 and 389 ms. Returning to the confirmed side size took 1605 ms. The page retained one session with zero sampled black runs, zero resyncs and about 2 ms decode. The three resize animations averaged 47.6, 44.6 and 48.5 canvas draws/s within each measured burst. On the last expansion, p95 spacing improved from 48.1 ms at input to 38.2 ms at draw. A short 11-interval home-page sample drew 60.3 fps. This USB run did not establish sustained 60 fps. See the direct Wi-Fi measurements below.

**Repeat** — Run `node tools/test_hevc_pacing.mjs` and `node tools/test_view_areas.cjs <zip> --fps60 --dark`. Use the [USB preview](../tools/guest/README.md#compare-connection-timing) for the physical adapter. The first `--frame-timing` probe added a 41-byte suffix. The current paired receiver and worker use a 49-byte suffix with an additional monotonic timestamp, removed before decoding. The normal build omits that suffix.

### Direct Wi-Fi and adapter CPU on BOX_1189B

A paired iPhone streamed HEVC to the adapter on 5 GHz channel 44 at 40 MHz. Chrome on the Mac used the local preview with the adapter's TLS sockets, first over the USB relay and then directly over Wi-Fi. The test alternated home screen pages in a 1920×1080 viewport. The rate is canvas draws per second during motion. Samples exclude pauses above 250 ms, end at the last observed picture and cover at most 360 intervals. The pace of input and phone sessions differed between runs, so a USB throughput limit is plausible but unproven.

| Path and oc28 build | Intervals | Receiver fps | Input fps | Draw fps | Draw p95 |
|---|---:|---:|---:|---:|---:|
| USB +9312a0df07fc | 242 | — | 52.0 | 51.9 | 31.2 ms |
| Wi-Fi +ee4b7af6803d | 357 | 59.8 | 59.8 | 59.8 | 19.7 ms |
| Wi-Fi +ee4b7af6803d after resize | 360 | 59.6 | 59.6 | 59.7 | 20.6 ms |
| Wi-Fi +cb3c1df9425c without probes | 360 | — | 59.6 | 59.6 | 19.8 ms |

The diagnostic build sampled the monotonic clock just before the converted picture callback. During continuous motion one rolling window reached 59.9 fps at the receiver and 60.0 at input and draw. During a fullscreen transition the receiver itself measured 50.3 fps across 54 intervals and Chrome drew 50.2. The origin of the slower resize cadence remains uncertain.

The second direct Wi-Fi motion run included 18 samples from uptime 104.45 to 114.75 seconds. Average busy time was 57.6% on core 0 and 45.9% on core 1. The z-link and z-tesla processes used about 23.7% and 20.5% of one core respectively. The wlan0 counters averaged 17.4 Mbit/s in each direction, including non-video traffic. The largest sampled video TCP transmit queue was 50,527 bytes, with repeated returns to zero. Sampling roughly every 0.6 s cannot rule out short stalls. No sustained CPU saturation or queue growth was apparent. The board did not report CPU frequency. No CPU clock, scheduler, driver or encryption changes were needed.

Use `--trace-cpu` with the complete build in the README for a bounded test. The sampler exports aggregate counters to `/zq-cpu.txt` for 360 samples per boot. CPU total and idle fields are cumulative per core. Subtract consecutive readings and count iowait as idle. Process and busiest-thread fields are tick deltas over the last sample, with -1 for an unavailable baseline. Compare with the mean of the two core total deltas for a percentage of one core. Radio bytes are cumulative. TCP transmit queue size is an instantaneous sample for port 5002. Old reports can survive removal of the probe. Run `python3 -I tools/test_cpu_trace.py` before use.

**Installed build** — +cb3c1df9425c was flashed and rebooted over USB and its four player files matched the archive. Both temporary probes are disabled. The final Wi-Fi window had one draw interval above 33.34 ms. A preceding overlapping window measured 59.9 fps with zero such gaps. Neither measurement establishes Tesla display presentation or fps in other apps.

**Remaining startup risk** — When the first phone state is already STARTED, two failed keyframe requests and five seconds of no input trigger one video-only retry. In local Chrome the socket-only fixture drew after 5.305 s with no phone restart. A completely silent fixture restarted after 8.029 s, about 2.5 s later than before. The live post-reboot session started in state 3, took the separate reconnect path and stalled. The 1078-line recovery INIT still requires a restart. Reloading while the session was down restored 1080p, with a picture 8.407 s after that reload. Two z-link exits with status 141 were logged, cause unknown. The socket-only case still needs live confirmation. Reinstall the archived full +88dcb2ed5936 package and reboot to undo this retry.

## 4. Check the full input path before adding pinch gestures

[LIVI](https://github.com/f-io/LIVI/blob/2dc684519052b91a3c7ab5c5306ce81def8d9538/native/crates/livi-cp/src/hid.rs#L10-L14) defines two touch slots and [packs both contacts](https://github.com/f-io/LIVI/blob/2dc684519052b91a3c7ab5c5306ce81def8d9538/native/crates/livi-cp/src/hid.rs#L121-L131) into an input report. [CatPlay](https://github.com/catplay-labs/catplay/blob/e1cf6b04bc2ffba7033274e017ecca68106352ae/carplay/catplay_carplay/src/carplay_rx/sink/session_handle.rs#L113-L132) adds a touch timestamp when its clocks are synchronized. The T3 player accepts only the primary pointer. The existing one-contact messages do not establish support for two simultaneous contacts.

**Result** — The available browser sender carries only one x/y/down tuple. The pointer tests now check that a second finger cannot move or release a primary drag, including during a resize. The receiver's two-contact HID support remains unverified, so pinch is disabled.

**Verification** — If supported, test pinch, cancellation, and lifting one finger during a resize. Recheck the bottom-left launcher and slider in both layouts.

`player/zq-settings.js:195–204,224–271` · `tools/player_patches.py:163–179`

## 5. Verify map night mode before adding controls

[LIVI](https://github.com/f-io/LIVI/blob/2dc684519052b91a3c7ab5c5306ce81def8d9538/native/crates/livi-cp/src/stack/events.rs#L110-L139) sends separate commands for map night mode and interface appearance. Stock 2.9.11 contains `setNightMode` strings in `libAirPlay.so` and `libzlink-main.so`, and `night_mode` in `z-tesla`. These markers alone cannot establish whether the adapter already switches automatically or whether a browser control exists.

**Result** — The project player and receiver hooks expose no verified map appearance control or headlight signal. The Video panel now follows the browser's dark preference and passed a forced-dark Chrome test. Map and CarPlay appearance remain under phone control.

**Verification** — Check map colors and the surrounding CarPlay UI independently across day, night and reconnect. The browser's color preference alone cannot establish the state of the vehicle lights.

`player/zq-settings.js:742–790` · `tools/native/carplay_hevc.c:20–56`

## Existing coverage

[DiPlay's view areas](https://github.com/shihabal3amri/DiPlay/blob/1586afea15f2bf2ee49c5e53e5bcf3747ce707a7/docs/VIEW_AREAS.md#L3-L14) match the general approach already used here. The T3 keeps a 1920×1080 stream, confirms a 1168×1080 side rectangle and maps touch to the selected area. The separate [CarlinKit T2C fix](https://github.com/randolfrias/carlinkit-t2c-tesla-fix/blob/1434826d601bcda5efb24eec903bd9d951efe301/README.md#L5-L20) targets a 1024 px CSS minimum and an immediately invoked resize timer. Neither exact pattern appeared in the inspected T3 stock stylesheet or stock and packaged player bundles. The local Chrome fixture passed seven view transitions, including failure cases, with one 1920×1080/60 INIT and zero restart requests. Physical Tesla viewport behavior still needs confirmation.

`player/view-areas.js:16–93` · `tools/test_view_areas.cjs:29–52,81–104` · `docs/HEVC_VIDEO_DIAGNOSTICS.md:1133–1144`

## Recovery and layouts on oc28+21d3c70a3bc7

BOX_1189B was updated over USB and rebooted. The build ID and four served
player files matched the package. Wi-Fi reported channel 44 at 40 MHz.
All three player sockets negotiated TLS 1.3 ChaCha20-Poly1305 and passed
certificate verification. The receiver executable and Wi-Fi scripts match
the previous package.

- **Live recovery** — Mac Chrome over Wi-Fi initially received no video.
  One video-socket retry was followed by a session restart. The first HEVC
  draw arrived 22.8 seconds after the first preview sample, 13.8 seconds
  after the first END sample. The watchdog recorded one early z-link exit
  with status 141. Its relationship to the delay is unknown.
- **Live layout** — A temporary Chrome profile initialized with the recovered
  1920×1078 session size confirmed a 1168×1078 side view and returned to
  1920×1078. The reported canvas and touch bounds agreed after each switch.
  Reloading that same page kept the 1078-line INIT and showed HEVC by the
  first one-second video sample. No further recovery was requested.
- **Local checks** — Run `node tools/test_view_areas.cjs <zip> --recover`
  for a silent first session and `node tools/test_view_areas.cjs <zip> --fps60 --dark`
  for the normal 1080-line stream. Both passed seven transitions and the
  slider and DPI checks. `node tools/test_view_areas.mjs` covers interrupted
  status polling. The 60 fps test uses synthetic video. Physical Tesla
  touchscreen behavior and non-CarPlay projection still need device testing.

To revert, reinstall the archived full `2.9.11-oc28+4a7bc9412755` package
over USB and reboot. This restores both the matching native and browser files.

### Browser source trial against +21d3c70a3bc7

The local paired player can send the intended view request after the first
focus retry, even while waiting for UPDATE_INFO on the paired display. A matching
submission report allows the existing-session video socket retry at 3 s.
A side crop needs both supported UPDATE_INFO dimensions and VideoConfig confirmation. The player still gives
the stream at least 5 s before requesting a session restart.

- In the [local Chrome tests](../tools/guest/README.md#preview-the-paired-browser-source-without-packaging),
  the source waiting for a layout request sent video at 1.00 s. The
  completely silent fixture reopened video at 3.207 s and requested the
  size change at 5.207 s. That fixture returns video immediately after INIT.
  It excludes the real phone's reconnection time.
- Mac Chrome on Wi-Fi drew a warm picture at 534 ms. In a separate test,
  the local preview suppressed 37 initial video messages until the layout
  reply. HEVC drew at 1.753 s without a restart. This simulated a missed
  start. The original 22.8 s live silence has yet to be retested from boot.
- With concurrent previews, the visible tab reported Side confirmed but
  retained a 1920-wide canvas with no incoming frames. The new player
  aligns the visible crop with touch immediately. A stale canvas with no
  recent input gets one video-only retry after 1.5 s. The stalled fixture
  recovered at 2.573 s without restarting the phone.
- With one live Chrome tab, the lower-left control switched between the
  app grid and dashboard in the side window, fullscreen and back in the
  side window. The canvas expanded in 50 ms and returned in 1468 ms.
  The overlay recorded zero black runs and zero resyncs. These measurements
  apply to the Mac preview. No new package was installed for this trial.
- A cold start that reports STARTING before STARTED used to skip the
  video-only retry. When the receiver acknowledges the layout and two
  picture requests yield no input, the player now tries one replacement
  video socket after five seconds. The `--cold-socket` fixture sent its
  first video at 5.211 s from the initial video connection, with one INIT.
  If the new connection also stays silent, this adds at least 1.25 s
  before a phone restart. A slow socket handshake can extend that delay.
- The worker now tells the page about the first draw after each reset,
  then at most once every 250 ms. In the virtual 60 Hz test, the first
  second produced four render notifications and 60 draws. Chrome's
  `--fps60` fixture sampled 59–60 draws/s, zero queued frames and zero
  resyncs. These tests measure canvas submissions, not panel refresh.
- In the scaled Chrome preview a manual drag began at x=582 and the
  first raw move mapped to x=883. Using iframe-relative pointer moves
  fixed the jump in the owner's retest. The direct player retains raw
  input. Both layouts have simulated slider and launcher checks.
- A later live reload began in STARTED and took 22.619 s to show video,
  including 14.760 s from END to draw. No layout status reads appeared
  in the preview log until video returned. A separate warm reload drew
  at 417 ms. Neither run isolated the cause. The player can now ask for
  the intended view before UPDATE_INFO. The delayed-info fixture withheld
  both that message and video until the request, then sent video at 1.100 s
  without a phone restart. Real silent-session recovery remains unverified.

### Reload before the first session report

During a Mac Chrome missed-frame test on the paired oc28 adapter, the
player sent a 1920×1080 INIT before the adapter reported 1920×1078.
The first STARTED report arrived at 1.024 s and END at 1.406 s. Video
returned at 16.344 s and the first draw at 16.356 s. The observed restart
preceded the first picture retry. This run included a local video filter.
It does not establish the cause of every silent session.

For a same-tab reload, the paired player now remembers an active 1078-line
CarPlay session for ten seconds after pagehide. The 500 ms fallback can
reuse that height while waiting for the first state report. A fresh size
report takes precedence. A known cold start still requests 1080 lines.
With storage unavailable the player can only use information on the new page.

In the local Chrome `--slow-state` fixture, 75b7267 sent 1078 then 1080.
The change kept both INITs at 1078 with the same one-second report delay.
The test checks the requests sent to a simulated receiver. Avoiding the
15-second reconnect on a real 1078-line session still needs confirmation.

### Wi-Fi frame spacing during home screen swipes

On BOX_1189B with oc28+21d3c70a3bc7, Mac Chrome ran the local source
preview over 5 GHz 802.11n on channel 44, 40 MHz. The Mac reported
150 Mbit/s transmit rate and −63 dBm signal. This rate describes the
Mac transmitting to the adapter. It does not measure capacity in the
video direction or on the phone link.

- A live 1080p sample of 360 intervals measured 58.5 fps at input and
  58.6 fps at draw. Input p95 was 37.5 ms with 25 intervals above
  33.34 ms. Draw p95 was 29.0 ms with eight such intervals.
- During 45 one-second intervals with at least 10 Mbit/s received on
  TCP port 5002, median incoming throughput was 17.23 Mbit/s and peak
  was 18.97 Mbit/s. Mac nettop showed no duplicate or out-of-order bytes
  on that connection. The Mac received all 320 small ping replies.
  The 177 probes during those busy intervals had a median round trip of
  4.14 ms and p95 of 9.14 ms. These probes cannot exclude brief wireless
  retries, delayed writes on the adapter or stalls on the phone link.
- In three earlier 30.6 s scripted trials with a swipe every 450 ms,
  270 of 353 input intervals between 33.34 and 100 ms began 50–100 or
  250–300 ms after a scheduled press. A frame followed within 12 ms
  in 122 of the 140 later cases and only seven of the 130 earlier cases.
  The repeatable timing suggests some gaps depend on animation or input.
  One separate 1.91 s pause coincided with very little traffic in either
  direction and zero queued video bytes at the sampled instants.

The +21d3c70a3bc7 build lacks frame timing. A diagnostic receiver can send
the per-picture callback time so the browser can compare the same gap
at both ends. Run `node tools/test_hevc_pacing.mjs` for the synthetic
check. This comparison cannot distinguish the phone encoder from the
inbound radio link. No radio setting or driver change was made.

## Phone-first video and paired layouts on oc28

On BOX_1189B the adapter previously started CarPlay with video released
when no browser was connected. In the pinned stock ARM binary, the STARTED
handler reads the cached video focus at `0x2fee6` and calls
`libzlink_video_focus(1)` at `0x2ff1c` when the video socket is absent.
The optional `--prewarm-carplay` hooks request video on a 3 → 4 transition
for wireless CarPlay in mode 2 with no control or video client. They keep
the cached focus for the next viewer and suppress the redundant release.
They leave both connection flags and explicit browser commands intact.
Starting the encoder before a viewer arrives may cost phone battery and
airtime. This experiment does not establish why the older session went silent.

USB reboot trials used the full two-layout HEVC build with ARM ChaCha20
and Poly1305, `--wifi-boot-ht40 --wifi-fast-boot --fast-carplay --frame-timing`.
Only the last three trials added `--prewarm-carplay`. The first column of
times includes shutdown and USB polling. The second starts at a later
Mac Chrome preview load over Wi-Fi. Do not add the two columns.

| Build | Phone callback after reboot request | First picture after opening Chrome |
|---|---:|---:|
| +3162ae24e866 | None observed by 37 s | 21.125 s including a 14.834 s reconnect |
| +7386cdb49f45, after a 1078-line recovery | 29.296 s | STARTED took 26.812 s, exact picture time unavailable |
| +7386cdb49f45, after a 1080-line session | 28.174 s | 616 ms |
| +c7d7b7372975 | 25.542 s | 5.508 s, then 351 ms on reload |

The first +7386cdb49f45 run included a clean z-link stop and exit 141.
The reason for that exit remains unknown. With +c7d7b7372975 the radio
reported AP enablement at 3.91 s uptime on channel 44 at 40 MHz. The first
1920×1080/60 report appeared 23.135 s after the reboot request. Chrome
reported STARTED 4.325 s after page load, then video at 5.489 s and draw at
5.501 s. A later reload saw STARTED at 303 ms, video at 338 ms and draw
at 346 ms. Fullscreen took 1034 ms and 367 ms in two trials. The side
canvas returned to 1168×1080 in 1369 ms.

The paired receiver now publishes the full CarPlay display width, height
and max FPS as three hex words in `/zq-video-size.txt`. The launcher clears
the file on startup. A read during page load can correct another browser's
older 1078 or 1080 height before INIT. A live UPDATE_INFO wins. A late,
missing or malformed report leaves the fallback behavior unchanged.
The local `--other-browser` fixture sent a single 1078-line INIT with a
1080-line preference. A cross-browser recovery on Tesla remains unverified.

### Intervals and input

During two expansions on +3162ae24e866 the receiver measured 49.2 and
50.9 fps and Chrome drew 49.2 and 50.5 fps. Seven of eight input intervals
over 33.34 ms were already long at the receiver. On +c7d7b7372975 a
65-interval side transition had five such gaps, all present at the receiver.
Chrome drew 48.7 fps against 49.1 at the receiver. A separate 14-interval
burst had two long gaps appearing only downstream. Neither phone generation,
inbound radio delay nor receiver processing can be isolated by these counts.
The preview's nine idle touch samples averaged 134 ms to the next frame.
This excludes decode and display. The single-contact player still ignores
secondary pointers. The owner confirmed native night mode works.

The adapter reported +c7d7b7372975 after reboot. Four served player files
matched the archive. The ARM suite passed 38 tests, the installer suite
passed 21 and the crypto release suite passed five. To remove prewarming,
reinstall the archived full +3162ae24e866 over USB and reboot. This also
restores the previous settings panel and removes the display report reader.

### Automatic HEVC pacing after +c7d7b7372975 (source only)

The native HEVC player ignores old Smooth preferences. It spaces early
pictures toward 60 Hz, holds at most two decoded pictures and budgets
24 ms from arrival including decode. Three regular input intervals start
draining the delay by 1 ms per frame. The first picture after idle draws
immediately. A decoder backlog also bypasses the wait. A busy browser
can wake a timer late. Reference frames still go through the decoder.

Replaying 5,152 arrivals from three BOX_1189B swipe trials in the virtual
worker clock reduced draw gaps over 33.34 ms from 143 to 68. Mean hold
increased from 6.0 to 11.4 ms. Both runs drew all 5,152 pictures. This
model assumes immediate decode and on-time timers.

In headless Mac Chrome, `tools/test_view_areas.cjs --burst` sent three
1080p HEVC pictures every 50 ms on loopback. The +c7d7b7372975 default
and two source runs averaged 60 fps over their last 360 intervals. The
installed code had 120 long draw intervals. Both source runs had zero.
These are canvas submissions. Serving the previous player restores its
former pacing and picker without changing native components.

The source preview then connected to the paired iPhone through BOX_1189B
over Wi-Fi, with +c7d7b7372975 still installed. Mac Chrome showed the
first picture 565 ms after a warm reload and expanded from 1168×1078 to
1920×1078 in 356 ms. No black runs or resyncs were reported. A 180-interval
home-screen animation measured 58.8 fps at all three stages, with two
input gaps above 33.34 ms and none at draw. A separate 360-interval
sample measured 57.1 fps at receiver and input, 57.3 at draw. Of 14 long
input gaps, 12 were already long at the receiver. Six long gaps remained
at draw. The receiver timestamp cannot separate iPhone generation,
inbound radio or native processing. Tesla presentation remains unverified.

### Sustained drag timing (source only)

Chrome dispatched the sampled taps to the control socket within 0.2 ms.
Several first-frame samples after idle took 99 to 180 ms. A later sample
showed 371 ms.
Those frames can be unrelated to a tap and exclude decode and display.
The worker draws the first frame after idle immediately.

During native HEVC drags, a changed coordinate after 200 ms also sends
a local worker hint at most once every 80 ms. For 160 ms the worker can
reduce the delay on arrivals at least 12 ms apart, with a 12 ms minimum
step when shortening a deadline. The usual 24 ms arrival budget still
applies. The control socket write happens first.

Replaying the same 5,152 timestamps with continuous drag hints after
200 ms reduced mean hold from 11.4 to 8.3 ms. Gaps over 33.34 ms rose
from 68 to 87. This models a held gesture, not actual finger-to-screen
latency. The headless Chrome burst test with timing enabled verified
one hint during a 220 ms drag and none during six short gestures. All
seven wire-level gesture sequences retained their coordinates and release.
The live Chrome preview loaded the new worker against +c7d7b7372975.
Its 1078-line session was silent on reload. The existing recovery switched
to 1080 lines after six seconds and the first picture appeared at 20.964 s.
No drag had occurred before recovery. This run verifies playback only.

### Input timing and steady frame delivery (source only)

After 12 intervals within 4 ms of 60 Hz, the worker drains an early
picture buffer at up to 3 ms per frame. This addresses a sequence that
kept its original burst delay when arrival jitter repeatedly exceeded
2 ms. In virtual time, three initial pictures at 0, 1 and 2 ms followed
by 60 pictures with alternating 3 ms jitter reduced mean hold from
22.1 to 5.7 ms. The 95th percentile draw gap increased from 16.7 to
19.7 ms. Two recorded Wi-Fi replays with sustained drag hints saw
less than 0.01 ms difference in mean hold and unchanged long-gap counts.

The Mac Chrome source preview used the same paired iPhone and BOX_1189B
on +c7d7b7372975 at 1920×1080 for both paths. Eight automated home-page
dot presses per path measured the first drawn frame arriving after a
quiet period. It may be unrelated to the press. On Wi-Fi, event dispatch
delay was 0.6–8.4 ms, handler through WebSocket send took 0–0.1 ms and
the socket had zero queued bytes at each press. Median release-send to
arrival was 54 ms and arrival to canvas submission was 2.7 ms. Median
release-send to submission was about 57 ms on Wi-Fi and 52 ms on USB.
This excludes physical display refresh. The phone remained wireless.

Each motion trial alternated between two page dots 20 times. The final
360-interval windows include the end of the animation.

| Mac path | Receiver fps | Draw fps | Input gaps over 33 ms | Long draw gaps | Transit change |
|---|---:|---:|---:|---:|---:|
| Wi-Fi | 57.7 | 57.6 | 24 | 24 | +14 ms |
| USB preview | 58.9 | 51.6 | 7 | 6 | +842 ms |
| Wi-Fi repeat | 59.1 | 59.1 | 7 | 2 | −1 ms |

The USB path includes a local TLS bridge and ADB forwarding. It built
up delay during sustained motion. The first Wi-Fi run had 23 input gaps
appearing only downstream, versus three on repeat. Separate Wi-Fi ping
samples had a median of 3.56 ms and a maximum of 80.15 ms with 100/100
replies. These observations do not identify a specific network fault or
establish how a Tesla browser will perform. No adapter update was used.

### Shared receiver dependencies

The ARM guest booted with +c7d7b7372975. At two and ten seconds, the
`z-link` process mapped `libAirPlay.so`, `libhicar.so`, `libzjcarlife.so`
and `libzlink-main.so`. The last library directly requires all three
protocol libraries through ELF `DT_NEEDED` and contains Android Auto
callbacks. Deleting HiCar would put CarPlay startup at risk. No separate
Android Auto or HiCar service was identified in the T3 launch scripts.
The guest lacks a paired phone and the device sampler reports aggregate
process CPU. Neither measurement attributes CPU time to a particular
protocol inside the receiver.
