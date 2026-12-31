# Buffered CarPlay audio on BOX_1189B

### Guidance and seek recovery on 2.9.11-oc28+d9c1627e3f3e

The original display binary (`5191a44d1677`) imports
`libzlink_main_data_cb_init`. The paired `libzlink.so` (`e161f6110013`)
also exports a separate alternate data callback. In `libzlink-main.so`
(`46659ea83116`), the call at 0x3800a registers
`north_alt_audio_data_send` as the CarPlay alternate sender. The receiver
keeps this sender and copies supported alternate PCM into tagged CPNA
packets for the existing browser socket while the buffered owner is active.
The browser schedules speech independently of music. It duplicates mono
onto the front pair. Check `guide-bound`, `guide-rate`, `guide-layout`
(100 × channels + bits) and `guide-send` in `zq-audio103.txt`. A zero
send result does not establish audible playback or even display attachment.

Generated-marker test `77f6cce6e996` passed the vendor callback with 24 kHz
mono, both full queue cases, AAC pause/resume, six-channel playback and
the AAC/5.1 transition on the adapter. At a seek, the receiver can inspect
an anchor match or the first three units following a marker beyond the
normal queue limits. The test covered 5,625 packets and 4 MiB separately,
including a 700-second obsolete prefix. The first long runs exceeded the
test alarm. The final test used TCP_NODELAY, a 45-second wall-clock limit
and the original six-second CPU limit.

USB installation and post-reboot readback matched both markers and all
three player files. Home includes the zero-seek fallback for old Cast
services and keeps sender mute separate from autoplay. The optional Go
service is built separately. This package does not replace that service.
After reboot the live CarPlay session logged `guide-bound 1`, then
`guide-rate 48000`, `guide-layout 116` (mono S16) and `guide-send 0`
with no buffered music playing. Home and bundle `b00f689b130e` matched on
Wi-Fi. The events identify an alternate audio packet, not the originating
app or a speaker measurement. Audible directions still need confirmation.

Build the active update from the pinned handoff archive with
`python3 -I tools/native/carplay_audio/priming.py --guidance` after
`receiver.sh`. Its reverse is `build/carplay-audio/restore-guidance103.zip`
for `a256d3af0db8`. Reboot after either native change and reload Home.
The historical builders use checked reader deltas in `history/` and refuse
to replace a different existing package. Run
`python3 -I tools/native/carplay_audio/test_history.py` to reproduce
AAC through handoff in an empty temporary output tree. It requires the
archived native inputs, original installer, resume and recorder packages.

### Double-skip recovery on 2.9.11-oc28+a57f2b0ce912

On `b67212ce716f`, two quick skips at blocks 851 and 903 left 2,350 units
queued and no outgoing audio. The wait estimate reached its 600,000 ms
reporting ceiling. This proves a scheduling stall but does not identify
which timestamp was wrong. The new receiver checks for queued packets
matching the latest seek before it waits on a future packet. It also
guards against a post-flush clock more than the full two-minute buffer
ahead. Replacing a distant media origin requires a post-flush marker
and three consecutive units. The receiver logs which recovery was used.

The isolated test `0bd534a4aabb` used generated data, including a
2,350-unit queue, 700-second offsets and a valid one-second delay.
The adapter passed these checks, ten pause cycles, AAC byte comparisons
and a 5.1 → AAC → 5.1 switch. After USB installation and reboot the
player and identifiers matched and Chrome reconnected over Wi-Fi.
On the subsequent live YouTube run, two flushes at blocks 3,700 and
3,769 were followed by `seek-stale-prefix 1` at 3,770. Playback advanced
to 3,981 and a replacement AAC session sent through 4,097. Chrome's audio
socket received data in all seven one-second intervals sampled after the
replacement, averaging 155 kbps. No queue stall was logged. An earlier
video started with small AAC packets at two sample points. These logs
cannot establish the cause or length of the reported delay in audible sound.
`priming.py --queue` builds from the pinned `seek103.zip` and corresponding
ARM artifacts in `build/carplay-audio/queue`. The matching reverse is
`restore-queue103.zip`.

### Stereo passthrough and mid-packet seeks

`2.9.11-oc28+7594793923f5` removed the timed AAC gate. The adapter
forwards supported AAC-LC stereo units as CP51 v3 and still decodes APAC
to six-channel 24-bit PCM. The player recognizes a return from CP51 to
4,096-byte legacy stereo on the same socket. The old format notification
could otherwise leave it expecting 24-bit data. This is independent of
DLNA playback. Browser AAC requires a working WebCodecs AAC decoder.
There is no automatic receiver-side fallback on a browser decode failure.

During a live skip, output stopped after a flush and SETRATE at block
1,218. Chrome stayed connected but received no audio bytes in two checks.
The worker previously returned Invalid when a seek landed inside a queued
unit, causing the server to close the bridge. `2.9.11-oc28+b67212ce716f`
discards that partial unit and schedules the next complete one against
the original anchor. This omits less than 21.34 ms at 48 kHz. The prior
log lacked offsets so the exact trigger for that stall is unconfirmed.

On BOX_1189B, isolated test `2a21d16d3530` passed AAC offsets of 1, 313
and 1,023 samples with timestamp wrap, byte comparisons, ten pause cycles
and a decoded 5.1 → direct AAC → decoded 5.1 transition. USB verified the
build and web files after reboot. The first real iPhone stream logged
`seek-tail-samples 153` at startup and subsequently sent AAC through
block 513. The Chrome audio socket averaged 168 kbps over five seconds.
These checks establish delivery, not audible playback in the car.
The matching reverse package is `restore-seek103.zip`. The pinned builders
are `priming.py --passthrough` and `priming.py --seek`, with corresponding
ARM artifacts in the `passthrough` and `seek` build subdirectories.

### Pause diagnostics and empty APAP headers

The isolated priming change was subsequently installed as
`2.9.11-oc28+928667d0fe8b`. Stereo also stalled after a flush at block
136. Diagnostic build `2.9.11-oc28+2d51b83c6d79` localized the failure to
the payload length check after authentication and header parsing. The
iPhone paused at block 1,337. The first rejection followed the flush,
the second preceded the first playable packet of the replacement stream.
The adjacent value in the log was the queue depth, not the payload length.
That build grouped zero remaining bytes and lengths above 8,192 together.

On `2.9.11-oc28+7316d29c07ec`, a complete authenticated extended header
with no audio is consumed without advancing the sample clock, selecting a
codec or mutating queued audio. The log counts these as `empty-apap`.
Oversized data remains an error, now reported separately. No keys, media
bytes or configuration data are recorded. Isolated ARM probe `475f6ae0565b`
passed on the box with generated empty records before and during playback,
ten flush cycles, ten stereo pause cycles, six-channel output, and rejection
of invalid tags and oversized input. The release suite and local install and
reverse checks passed. USB confirmed both build IDs and the three unchanged
player files after reboot. The first iPhone session selected format 23 and
sent 24-bit stereo to a single Chrome player over Wi-Fi.

On the same live iPhone session, the log showed six flushes and six
`empty-apap` markers. The block counter advanced from 21,993 through
22,044 and 22,409 to a confirmed 24-bit send at 22,529. One media setup
remained active, with no `media-retired`, `TEARDOWN` or `stream-error`
in that interval. This verifies continued stereo delivery through the
observed pauses. The log does not identify songs or verify live 5.1
transitions, Tesla speaker output or the earlier USB and Wi-Fi outage.

The pinned sequence in `priming.py` uses the prior local archives and the
matching ARM artifacts in `build/carplay-audio/{next-song,trace,empty}`.
Use `--trace` for the diagnostic delta and `--empty-apap` for the final one.
`restore-empty103.zip` returns to the diagnostic build. Each package
checks its exact predecessor. Preserve the audio log before any install.

### Track change on a1cc6e176fb1 and isolated check facdc7bb18fc

After power cycling, one direct Wi-Fi player received 361 six-channel
blocks before a flush. Three subsequent format 65 setups ended with
`media-retired` and teardown without a logged `SETRATE` or another block.
The owner saw the iPhone playback timer stall too. During the first two
failed starts, all 75 Mac-to-adapter pings returned (mean 6.644 ms), the
three player TCP connections stayed established and USB stayed available.
That measures the display link only. The earlier simultaneous loss of
Wi-Fi reachability and ADB remains unexplained.

Previously the session tests omitted the generated vector's first unit,
which the production record parser would reject. The candidate consumes
one leading `80 00 00` unit on an authenticated, configured APAC stream,
retaining sequence and configuration without enqueuing audio. On BOX_1189B
the isolated USB test (`probe.py --session --compact --installed-aac`)
processed all 73 subsequent blocks, rejected repeated and altered markers,
and passed the 10 AAC pause cycles and APAC → AAC → APAC transition.
The test used generated data and a separate process. The local report
was saved and the temporary report on the adapter was removed.
Both installed IDs remained `2.9.11-oc28+a1cc6e176fb1`. The live logs
provide no packet rejection reason. They cannot establish that the phone
sent that marker or that this candidate resolves the observed stall.

### Direct AAC trial on the physical adapter

Native and Home `2.9.11-oc28+a1cc6e176fb1` were verified over USB after
reboot. All four deployed web files matched. Wi-Fi returned on channel 44.
The Type 103 stereo stream selected format 23. During the timed trial
the receiver forwarded raw AAC-LC starting with block 2,695. The browser
reported 234–236 kbps and its scheduled buffer counter advanced from 0
to 389 once the audio context started. It initially received data with a
suspended context. This verifies browser decoding and scheduling on Mac
Chrome and leaves audible output and Tesla playback to be confirmed.
On the same control connection the iPhone paused and flushed at block
4,908, then resumed with SETRATE. The adapter logged further AAC sends
at blocks 5,121 and 5,633 before a flush at 5,692. No stream-error or
new proposal occurred during that pause and resume. Before this update
the adapter was once visible on channel 44 but neither Wi-Fi association
nor ADB worked until a power cycle. That failure recurred on the new
build at 21:31:57 local time, around the end of the trial. The updater
reported success for the cleanup but USB disconnected before readback.
The Mac retained its USB device enumeration and Wi-Fi address, yet ADB
was empty, three pings failed and the local HTTP and HTTPS checks timed
out. Two Chrome control and video connections were present with a
single audio connection. The cause remains undetermined. Treat this
as an experimental build pending a sustained single-player test.

CP51 v3 is a 16-byte header (version 3, channels 2, depth 0, rate 48,
generation and RTP time) plus one validated, unmodified AAC access unit.
The browser configures WebCodecs for 48 kHz AAC-LC stereo using ASC
`11 90`. No ADTS, RTP, keys or session metadata are forwarded. The
adapter still handles the original stream clock and flushes. APAC and
normal stereo PCM retain the version 2 format. Expiry switches the next
stereo output back to PCM. This does not make AAC lossless.

Build the ARM receiver with `sh tools/native/carplay_audio/receiver.sh`.
On the previous `eee312229381` build, the isolated check produced by
`python3 -I tools/native/carplay_audio/probe.py --session --compact --installed-resume`
passed 50 byte comparisons across ten pause cycles, a subsequent PCM
cycle after expiry and the six-channel checks. The kernel returned ENOSYS
for inotify, so the trial uses an explicit boot-clock deadline. Run
`test_aac_player.py` with the probe zip and matching completed report
in its directory to exercise Chrome's actual decoder on the same units.

`python3 -I tools/native/carplay_audio/direct_aac.py` builds and verifies
`aac103.zip` and `restore-aac103.zip` without uploading. Rollback restores
the previous native `eee312229381` and Home `b765834c8e9d` pair, then
requires a reboot. After installing the trial build, load the matching
player and enable direct AAC only for a capable display. The separate
`start-aac103.zip` creates a three-minute deadline in /run. The
`stop-aac103.zip` cleanup removes it even after expiry, before a repeat.
Power loss clears the deadline. Neither trial command changes boot
settings. Use the paired aac-export and aac-clear-export recorder tools.

### Earlier PCM tests
Native build `2.9.11-oc28+47d2226d7c4a` matched over USB after reboot.
Home `2.9.11-oc28+f9a18d39143c` adds [24-bit diagnostics](../../../docs/TESLA_BROWSER_AUDIO.md#in-car-24-bit-tests) to the adaptive player `43a2fce7c958`. Restore the diagnostics update first before rolling back the player. The phone proposed mainBuffered over IPv6 (family 10), selected
Type 103 APAC (format 65), then sent SETMAGICCOOKIE and SETRATE. The
display socket was absent during setup. The adapter decoded six channels.

A metadata-only reader connected over USB to the real audio WebSocket on
port 7002. It observed 96 consecutive CP51 v2 blocks, disconnected and
reconnected in the same CarPlay session. Another 512 blocks arrived in
10.915 s with no gaps in the 1,024-frame timestamps. Each block was
18,448 bytes, six channels, 48 kHz, S24LE. Of 3,145,728 samples, 3,125,400
had nonzero low bytes. The reader retained no audio. This measures decoded
PCM precision. Source mastering depth, lossless delivery, Atmos rendering
and Tesla speaker routing remain unverified.

### Pause and resume on the current Home build

With native `47d2226d7c4a` and Home `b765834c8e9d`, Chrome over USB
kept its three player sockets during a pause failure. The native log
recorded SETRATEANCHORTIME, FLUSHBUFFERED and then stream-error at
blocks 2819, 262 and 541. The second sequence contained two flushes
and the third included SETMAGICCOOKIE. New sessions negotiated AAC
format 23. These logs cannot identify which worker error preceded
the close. A phone track's lossless badge does not specify the
CarPlay transport. See [the hardware measurements](bench/README.md).

The earlier isolated check covered a short read following a flush.
`resume.py` pairs the tested media-retirement library with this Home
build and its recorder. It requires exact hashes and leaves the HEVC
receiver, the worker and player content unchanged. It moves the base
version in the recorder start script and Home marker together.
The matching packages are resume103.zip and restore-resume103.zip.
A native change requires reboot and new USB forwards. Preserve the
native audio log before installation because the installer rewrites its
verification line. The candidate passed local integrity rejection and
rollback. For this revision use `resume-export.zip` and
`resume-clear-export.zip` in build/probe-log for the diagnostic recorder.
The earlier sound packages remain pinned to the previous native build.

On BOX_1189B, isolated ARM probe `a61314295a77` passed all ten cycles,
AAC to APAC transitions, timing, teardown and malformed input checks.
The matching cleanup removed its temporary report. After installing
`2.9.11-oc28+eee312229381` over Wi-Fi and rebooting, USB confirmed the
new native marker and the matching base in Home `b765834c8e9d`.
The first iPhone audio setup had no display yet, selected format 23,
then logged media-retired and TEARDOWN. The three Chrome connections
and HEVC output returned. This alone does not demonstrate live music
resuming. Ignore old block counts before the first post-boot setup,
as the previous receiver can still write between installation and reboot.

The expanded bridge test requests ten AAC sessions on one control
connection. Each must emit five 24-bit blocks with nonzero signal,
pause, flush once or twice, then close with a partial record. The next
setup must work without restarting the owner. The test also checks a
subsequent APAC stream. Build with `sh tools/native/carplay_audio/build_session.sh`
and `python3 -I tools/native/carplay_audio/probe.py --session --compact --installed-rejoin`.
Run this probe before upgrading the receiver. Its startup guard requires
the previous build. A live test must separately verify uninterrupted
CarPlay video and successful audio resume after repeated pauses.

### Trial and recovery

The first IPv6 build `3a6227c9aeae` skipped negotiation without a display.
Build `b362f05e62b7` negotiated APAC but expired after 704 detached blocks.
The current plug-in follows the authenticated session clock while detached,
discarding due blocks until the display connects. A missing display does
not accumulate a backlog or kill the phone's stream. The decoder still uses
CPU while the phone plays. Teardown and clock finalization release the route.

The vendor pass-through trial `a353bb136739` used the original handlers.
It returned 160 non-silent 4,096-byte blocks, consistent with the measured
vendor S16 stereo path. `restore-apac.zip` restored `47d2226d7c4a`, then
a reboot confirmed IPv6, APAC and six-channel 24-bit output. A new USB
sample of 512 blocks showed zero timestamp gaps, 21.50 ms median arrival
spacing, 26.31 ms p99 and a 96.28 ms maximum. Audio stutter was reported
on the display. USB timing cannot establish what Wi-Fi delivered.

The old player started with 35 ms and used 65 ms on underrun. Home
`43a2fce7c958` targets 130 ms for framed music only and adds 40 ms after
each underrun up to 250 ms. Gaps counts missed scheduling deadlines, not
network losses. The update keeps the unframed path unchanged. USB readback
matched all four files. A subsequent USB check measured 768 consecutive
six-channel S24 blocks, zero timestamp gaps and 34.72 ms maximum spacing
on the same native receiver. The USB measurement does not exercise the new
browser scheduler. Listening and in-car output width need independent
verification. Run `python3 -I tools/cast_device/music_update.py` to reproduce
the Home pair from the pinned archives. Roll back Home with
`restore-home-2.9.11-oc28+43a2fce7c958.zip` before changing the native
generation. The original `direct-restore16.zip` then returns the native
and Home set to the first trial. Reboot after native changes.

[Startup recovery](startup.py) reproduces the last incremental step from
archived inputs. [Vendor audio](vendor.py) builds the reversible stereo
comparison for that same native and Home pair. All generated packages
stay in ignored `build/carplay-audio/`. [Upgrade](upgrade.py) now builds
a separate recovery candidate based on the original `79dbd76e49ab`
trial. Build the worker and extension first with `receiver.sh`. This
candidate was not deployed. Hardware probe `0930eedbbb66` verified that
a truncated media disconnect following a flush rejects the incomplete
packet while allowing a fresh SETUP on the same control connection.
The installed trial previously logged stream errors after several flushes,
as well as successful teardown and re-setup. The original errors lack the
detail needed to attribute them to a partial record.

### Original Type 103 trial

[receiver.py](receiver.py) accepts only the pinned oc28 package and paired
library. It adds one named ELF dependency and six Thumb call sites to the
existing read-only extension. Original pairing, transport security and
the session setup call stay in the host. [receiver.c](receiver.c) uses
the host's verified connection flag, display socket presence, synchronized
clock and sender. It handles the initial proposal and media SETUP replies
at 0x1305c, /info at 0xb108, feedback at 0x137ee and additional controls
after the normal checks at 0x11f94. Both clock finalization paths retire
the owner before the session clock is released. All offsets are for this
library build only.

USB preflight `f80159294fe6` loaded the new library set on the adapter.
The generated-marker session ran in a separate process. It delivered 73
blocks in 1,541 ms for 72 intervals, with AAC fallback and a return to APAC.
The diagnostic report was removed. The isolated test neither established a
CarPlay session nor exercised the six modified call sites with an iPhone.
The release suite passed five checks. The installer rejected a truncated
worker on disposable files and the paired restore reinstated all six originals.

The device installer verified hashes of all six native files, the new
library and the worker before writing `verified` to `/zq-audio103.txt`.
That first line only establishes installation. After a full power cycle,
check `/zq-native.txt` for subsequent watchdog events. Select Receiver
audio and connect through CarPlay. Look for `proposal 1`, `info 1`,
`media 1`, a rate command and increasing `sent-bits` block counts in the audio
report. The reported channel count measures decoded audio handed to
z-link. Check actual audibility and output width at the display separately.
The log contains fixed labels, return codes and counts, capped near 16 KiB.
No phone identifiers, media or request payloads are written.

The matching stock-native rollback is
`build/carplay-audio/rollback-103.zip` (`2.9.11-oc28+c44901835c97`).
It checks and restores the saved native files, removes the matching
worker and extension, and preserves Home. Power-cycle after restore.
The child launcher ignores SIGPIPE so closed socket writes can return
an error. The five-exit watchdog remains active. The previous status 141
is consistent with SIGPIPE, though the source of those exits is unknown.

## Receiver boundary

**Rollback observed on BOX_1189B.** The original USB test verified paired
`libAirPlay.so` (`25f0c19c6de9`) with build marker `2.9.11-oc28+c39a2bc95188`.
The later device log recorded five failed z-link exits within 120 seconds,
last status 141, followed by a watchdog restore. The web marker survived.
The restored library then matched stock 2.9.11 (`963f33856cb9`) on disk.
That log required an owner power cycle to finish activation. A running
process may still have older files mapped. No reboot was issued. The
cause of the exits is unknown. Inspect `zq-native.txt` and the library
hash before relying on the web marker.

In both verified versions of the library,
`AirPlayReceiverSessionSetup` subtracts 100 from the stream type at 0x1aa6c.
The Thumb halfword table at 0x1aa7c routes 100 and 101 to 0x1b814, 102 to
0x1aa92 and 110 to 0x1c1e6. Type 103 reaches the default at 0x1c5cc,
logs the unsupported stream type (format string at 0x2c8f8) and advances
to the next entry. The normal audio callback never sees its packets.

The ARM request handler calls session setup at ELF address 0x12daa and
sends the response at 0x13f2c. The two archives have identical bytes in
the dispatch range 0x11bcc–0x13f2e. Its unknown-method branch selects
501 before the public session control delegate receives any such method.
The output-only HEVC edits run after method selection. REA inspection
of the paired image used a Ghidra image base of 0x10000 and returned
evidence `ev_b4affb3ace806ecaf9b81028db5740628f755b9747c3329e3b04f86dded541f0`.

[Apple's CarPlay session](https://developer.apple.com/videos/play/wwdc2023/10150/?time=814)
describes enhanced buffering. [DiPlay](https://github.com/wrightwells/diplay/blob/main/docs/BUFFERED_AUDIO.md)
documents AAC and [MHI2](https://github.com/maxim-smirnov/mhi2-carplay-cluster/blob/ac6817a38d68e34a8e8d38f08e84f2a08644af89/docs/audio/BUFFERED_AUDIO_PATH.md)
reports APAC index 65 on another head unit. The reports do not establish
support on this T3. A CarPlay integration must own the authenticated
type-103 media transport, support the sender's mainBuffered negotiation
and mainBufferedInfo together, supply the session clock and decoder
configuration, handle rate, seek and teardown, and retain AAC fallback.
Do not advertise 5.1 until the session and the display route support it.
Adding only a feature flag can disconnect the phone.

## Type 103 session

The [host interface](bridge.h) takes CoreUtils dictionaries from an already
authenticated CarPlay session. Use one serialized owner per connection.
The glibc [bridge](bridge.c) and the static ARM [worker](worker.cpp) exchange
binary property lists and PCM over a private socket pair. The worker runs
as UID and GID 65534. Only media SETUP opens a TCP listener on the supplied
local IPv4 or IPv6 address. The accept path checks the peer address and
link-local interface index. IPv4-mapped pairs use IPv4. Session keys
belong to the active stream and must never be persisted or logged.

The [session owner](server.c) serializes requests with playout. The
[z-link adapter](zlink.c) resolves the sender and clock from the host's
existing library handles. The owner is compiled into the bridge library.
It has no process-wide registration or independent network control port.

1. Call `zlink103_open` once the authenticated host has a synchronized
   clock and a bounded output route with explicit display tracking. Supply the
   measured channel count, maximum supported packet, media type and
   session timeline. Keep the route, handles and clock alive. The owner
   takes local and peer addresses from the connected IP control socket.
   A route smaller than 6,160 bytes is unusable. Six-channel output needs
   at least 18,448 bytes. Use `server103_open` for another bounded sink.
2. Call `server103_request` on parsed, authorized requests. Preserve the
   successful host response for existing routes and release any replacement
   CF object after serialization. The initial SETUP must include the phone's
   feature proposal. Only a subsequent /info may carry mainBufferedInfo
   and the Type 103 formats. AAC index 23 is available on either route.
   APAC index 65 needs a six-channel sink.
3. Forward media SETUP and its existing reply, SETMAGICCOOKIE, SETRATE,
   SETRATEANCHORTIME, /rateandanchortime, GETANCHOR, FLUSHBUFFERED,
   /feedback and TEARDOWN. The worker reports whether a Type 103 transport
   is active. Only then does the render thread ingest TCP while checking
   the host's synchronized clock every 3 ms plus processing time. A pause
   stops delivery while allowing further buffering.
4. Close on loss of focus, route change or control disconnect. Check
   `server103_failed` and retire failed sessions. Stop dispatch and call
   `server103_close` before releasing the host clock. A vendor send can
   return success without a connected display. The owner must track the
   display independently and confirm a bounded send time before enabling
   this path. The stock sender's blocking behavior under load is unverified.

The native trial supplies a single owner for the verified session and
uses the first accepted sender timeline ID when the T3 clock supplies
none. On this paired build, z-tesla initializes a 512 KiB packet queue
at 0x22268 and allocates 0x80010 bytes for readout at 0x22288.
An 18,448-byte CP51 packet fits. Port 7002 being connected does not
establish browser audio focus or speaker count. Test display disconnect,
focus changes and transitions from 5.1 to stereo before wider use.

The queue limit is deliberately 4 MiB on this memory-constrained board.
The [MHI2 implementation](https://github.com/maxim-smirnov/mhi2-carplay-cluster/blob/ac6817a38d68e34a8e8d38f08e84f2a08644af89/docs/audio/BUFFERED_AUDIO_PATH.md)
uses a larger APAC buffer. iPhone acceptance of this limit is unverified.
The worker handles frame-aligned anchors, sequence and media-time flushes and
48 kHz audio. Partial-frame edits, scene metadata, height channels, negative
media times and sustained playback under video load remain unverified or
unsupported. Six output channels alone do not establish Dolby Atmos playback.

## Media component

The [ChairPlay manifest](https://github.com/NumberOneBot/ChairPlay/blob/427859f8f82ca377f401c336e50fd448346cca49/native/apac/sources.json)
matches all 40 decoder headers and sources pinned in `decoder.lock`.
The ARM worker uses the existing MHI2 sources. The
[ChairPlay control logic](https://github.com/NumberOneBot/ChairPlay/blob/427859f8f82ca377f401c336e50fd448346cca49/src/main/kotlin/io/github/numberonebot/chairplay/media/apac/SpatialControls.kt)
and [configuration handling](https://github.com/NumberOneBot/ChairPlay/blob/427859f8f82ca377f401c336e50fd448346cca49/src/main/kotlin/io/github/numberonebot/chairplay/media/apac/ApapSource.kt)
informed the following changes.

- Accept bare or wrapped APAC atoms and 48 kHz stereo AAC-LC ES descriptors.
  Resolve inline configuration and IDs before enqueueing. Retain the first
  registration per ID and limit storage to 16 configurations of 1 KiB each.
  Keep a pending packet for up to 500 ms when a control message is late.
- Use the configuration for the actual track even if the index still
  describes the previous track. Keep AAC and APAC packets in playback order.
- Respond with the first available RTP time. Treat the last sequence number
  in a flush as inclusive and a media-time upper bound as exclusive.

The optional dependency is the [MHI2 decoder by LuKa](https://github.com/maxim-smirnov/mhi2-carplay-cluster/tree/ac6817a38d68e34a8e8d38f08e84f2a08644af89/apac_decoder).
The upstream project uses GPLv3 and documents a port derived from a
Pioneer implementation. Keep the dependency and generated binaries in
ignored build space. No upstream reference binaries, recordings or
decompiler files are needed. Review provenance before redistribution.

Use a single serialized owner for `buffer.h`. Supply a channel-only dapa
atom with MPEG 5.1 D layout, 48 kHz and 1,024 frames per unit. Only complete
type-1 units are accepted. A short read, stale timestamp, discontinuity or
partial-frame seek requires upstream handling. Apply backpressure on Wait
from enqueue. The bounds are 4 MiB compressed and 5,625 packets, whichever
comes first. Pause retains undelivered units. Flush resets decoder overlap
and empties the queue. Anchor and render use the same clock. Poll in time
to allow for decode and display latency. The caller must discard delayed
callbacks from replaced sessions.

CP51 v2 uses magic CP51, byte version 2, channel count (2 or 6), bit
depth 24 and rate 48 in kHz. The generation and RTP timestamp follow as
little-endian 32-bit words. The payload contains 1,024 interleaved frames
of packed S24LE. The decoder rounds directly from float and saturates.
Stereo uses FL FR and surround uses FL FR FC LFE LS RS.

Each legacy CP51 v1 message contains the eight bytes 43 50 35 31 01 06 10 30,
a little-endian generation and RTP timestamp (32 bits each), then 12,288
bytes of interleaved S16LE in FL FR FC LFE LS RS order. The player clears
the queue on generation or timestamp discontinuities. It requests six
discrete channels and folds down to stereo if the destination refuses.
The old untagged format remains stereo.

## Test record

USB diagnostic `adf8b5ce7f7d` passed on BOX_1189B, web marker
`2.9.11-oc28+c39a2bc95188`, Home `8d901368033b`, restored 2.9.11
native libraries. The diagnostic verified the hashes of libAirPlay,
CoreUtils, libzlink-main (`9cba83a92972`) and libzlink (`980f51e20bc7`).
The owner resolved `AirTunesClock_GetSynchronizedNTPTime` and
`north_main_audio_data_send`, passed through OPTIONS and closed. It did
not call the live display sender. The media test used a separate owner
with a private AirTunes clock and a connected loopback TCP control pair.
The output callback used the actual `north_message_send`, `south_head_recv`
and `south_body_recv` functions with message 0x2002 over a private stream
socket pair. All 73 generated CP51 blocks matched byte for byte. The 72
intervals took 1,539 ms for a 1,536 ms target. Pause, media flush, re-anchor,
AAC stereo, return to APAC and TEARDOWN passed. No PCM left the box.

On the restored firmware, the sender at libzlink-main ELF 0x51c5c emits
audio metadata (0x2001) and data (0x2002) under one mutex. libzlink ELF
0x1931e allocates the received size and dispatches through 0x19290.
Stock z-tesla ELF 0x2fa78 forwards the data with its length. Verification
of the secure display queue capacity, the one-time audio metadata on
codec changes and real speaker output is still required.

USB status check `497f27b9e223` observed one z-link and one z-tesla
matching the on-disk executables, a loaded libAirPlay mapping without
a deleted-file marker, and established display sockets on 5002, 7002
and 9002. That does not identify an iPhone stream. The earlier watchdog
message alone cannot establish whether a reboot has occurred since.
The reports for this check and diagnostics `16a315799d7d`, `fea663ac932e`
and `adf8b5ce7f7d` were removed and verified absent over USB.

USB RAM test `bb547bc69ea7` completed on BOX_1189B with stock
`libAirPlay.so` and CoreUtils `454c697fd9ec`. It loaded the actual library
as an unprivileged process, created a private AirTunes clock and paced
73 CP51 blocks over 72 intervals in 1,538 ms against 1,536 ms expected.
The preceding clock run `858c1ae3c9a7` took 1,539 ms. These durations
measure aggregate pacing of generated markers. They do not measure
end-to-end audio latency, iPhone clock synchronization or speaker output.

The earlier run passed the RTSP route checks with CoreUtils dictionaries,
retention of HEVC and viewAreas in a supplied response, delayed and
duplicate decoder configurations, APAC → AAC → APAC changes on one TCP
connection with stale hints, a media-time flush, and a new anchor with
a distinct RTP timestamp. The test process supplied the parsed requests.
It did not register a handler in the running CarPlay server. The compact
test uses the worker entry point in a separate process with the same
executable file as the test. No stock or custom library was replaced.

USB session probe `a9c479f68f5c` completed on `2.9.11-oc28+c39a2bc95188`
with 15,024 KiB available after staging. It used generated markers, a
temporary key and a supplied test clock. The device ran the standalone
`cp103-worker` with its own installed `libCoreUtils.so`. The report confirmed
all of the following.

- HEVC retention, pre-negotiation /info, unrelated stream pass-through,
  invalid replacement protection, dynamic stream IDs and stale teardown.
- 73 authenticated APAP units, 73 CP51 blocks, signal in each of the six
  channels, fragmented TCP, early end of upload, timestamp wrap, pause and
  resume.
- AAC-LC stereo output at 48 kHz, bounded flush, rejection of a damaged
  authentication tag, fresh session setup and teardown.

The matching cleanup package removed the report. USB returned the box's
`404 page not found` body and both original build IDs. No reboot was needed.

The first fixture contained unsupported scene metadata. Only the diagnostic
generator converts its known header to channel-only. The early decoder
checks skipped the silent type-2 priming packet. The session and bridge
checks now include it. The runtime rejects unsupported configurations.
No signal is sent to the speakers. These tests do not measure full-load
music, bit accuracy, a real iPhone session or Tesla speaker separation.

| RAM test | Result on BOX_1189B |
| --- | --- |
| b1d2e3ccaba5 | Original file header rejected |
| afebbbb8fc71 | 74,752 frames in 244,496 µs, six distinct peaks, pause, resume, RTP wrap and restart |
| 3ae6c7aa76bb | 74,752 frames in 94,818 µs, plus duration limit and packet output |

These are short wall-clock runs of sparse generated markers. Both runs
processed 1.56 seconds of samples. No sustained throughput claim follows.
The last test exported one block assembled from the six test intervals.
The player parser checked this block for channel order and stereo fallback.
The scripts deleted the test programs on exit. All three report files were
removed with their matching cleanup packages.

Home `2.9.11-oc28+8d901368033b` matched all nine web files over USB.
Rollback with `build/hardware-check/restore-home-2.9.11-oc28+8d901368033b.zip`
restores Home `424604af4cb3`. No reboot or native installation was made.

## Reproduction

The native-only trial also requires the pinned local archive
`build/airplay-rea/receiver-audio.zip` and its matching CoreUtils library
in `build/hardware-check/`. Generated binaries and firmware stay outside Git.
After preparing the session probe dependencies below, use the following
commands from the repository root with the stock zip and crypto environment.

```sh
sh tools/native/carplay_audio/receiver.sh
python3 -I tools/native/carplay_audio/probe.py --receiver --session --compact --stock-rollback
"$CRYPTO_PYTHON" -I tools/test_crypto_release.py --firmware "$STOCK"
python3 -I tools/native/carplay_audio/install.py --firmware "$STOCK"
python3 -I tools/native/carplay_audio/check_install.py "$STOCK"
```

The installer targets the specific stock rollback state and Home revision.
Do not run it over a previously activated native package.
Fresh binaries and the matching install and rollback packages are under
`build/carplay-audio/current/`. The plugin launches the worker installed at
`/usr/z-loader/lib/ownice-cp103-s24`. The earlier top-level
`install-103.zip` remains a pinned input for historical delta builds.
The native-only installer preserves the existing browser. Use the paired
player with CP51 v3 and CPNA support for AAC and spoken directions.

For the full **session** probe, install Zig, ffmpeg and the macOS APAC
encoder. Build the ARM dependencies once if the AP2 sysroot is absent.
The worker links libplist, libsodium and FFmpeg from that sysroot.

```sh
sh tools/native/carplay_audio/deps/dependencies.sh
python3 -I tools/native/carplay_audio/vector.py
sh tools/native/carplay_audio/build_session.sh
python3 -I tools/native/carplay_audio/probe.py --session
```

For the stock rollback state verified above, use
`python3 -I tools/native/carplay_audio/probe.py --session --compact --stock-rollback`
instead of the last command. This requires the exact stock library digest
and the original oc28 web marker. It never initiates a rollback.

On the authorized USB target, apply the printed `probe-<tag>.zip` using
`sh tools/flash.sh --usb update`. Wait for `complete` in the forwarded
HTTPS report `/cp51-<tag>.txt`. Apply `clean-<tag>.zip` and verify the missing
report by body, since the box can return HTTP 200 for missing files.
The session probe exports no PCM and requires no browser.

### Decoder-only probe

From the repository root on macOS with the APAC encoder and Zig installed,
run these commands to generate the packages locally.

```sh
python3 -I tools/native/carplay_audio/vector.py
sh tools/native/carplay_audio/build.sh
python3 -I tools/native/carplay_audio/probe.py
```

For an authorized physical test use the printed probe package, save
`/cp51-<tag>.txt` over forwarded USB HTTPS as `build/carplay-audio/board.txt`,
then apply the matching cleanup package. Verify the report is gone.
Run `node tools/cast_device/test_carplay_packet.cjs build/carplay-audio/board.txt`
to validate the exported packet. To check the exact installed code, pass
the downloaded cast-main.js as the final argument.
