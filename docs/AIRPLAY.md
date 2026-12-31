# AirPlay screen mirroring on the Ownice T3

The experimental T3 Music speaker has been retired. The AirPlay mode on Home
continues to support screen mirroring with audio.

The T3 supports H.265 (HEVC) in wireless CarPlay. The separate **AirPlay**
selection for iPhone and Mac Screen Mirroring uses a different receiver.
Keep the oc28 HEVC configuration and check the actual stream while mirroring.
Screen Mirroring's codec, throughput, latency, sound and reconnect behavior
on the owner's Tesla remain unverified.

## Keeping CarPlay visible between casts

The [oc28 simulator](../tools/cast_sim/README.md) keeps an HEVC CarPlay
session rendering while a second worker presents a synthetic H.264 mirror.
The mirror takes over after its first picture and releases the display
on disconnect. A sender that never delivers a frame leaves CarPlay visible.
This tests the browser handoff. It assumes an independent receiver feed.

The stock selector sends either 16 or 32 in the same INIT field and the
vendor scripts can take the access point down. The simulator does not
combine these flags or run those scripts. Simultaneous iPhone sessions
on this board are unverified. Apple's [AirPlay video in the car](https://developer.apple.com/carplay/)
describes integrated video for supported vehicles while parked. It does
not establish that the T3 implements this capability.

## HEVC evidence from oc28

Live testing with an iPhone and Mac Chrome recorded 1920×1080 HEVC at
56.1 fps in a Wi-Fi motion sample. A separate USB preview on
oc28+8b3380387062 recorded 301 frames in and 301 drawn over six seconds.
These measurements cover CarPlay, which itself uses AirPlay negotiation.

The archived oc28+88dcb2ed5936 package forces mode 2 and hides the codec
picker. It patches `libAirPlay.so` and `libScreenStream.so` for CarPlay.
It leaves `libzjAirPlay.so` in place and preserves the Screen Mirroring
startup code in `libzlink-main.so` at the addresses below. The worker
recognizes AVC and HEVC. An INIT request for mode 2 alone cannot identify
what the phone sent.

## Using the existing receiver

1. With the car parked, connect the Tesla to the adapter and open
   [the player](https://www.zbox.link). Leave the current settings in place.
2. Select **AirPlay** in the player's connection selector alongside **LINK**.
   Let Wi-Fi settle. If the browser disconnects, rejoin the adapter's
   network and reopen the player. Check that AirPlay is still selected.
3. Join the iPhone or Mac to the adapter's Wi-Fi. Open Control Center →
   Screen Mirroring and select the adapter if it appears. Use a local,
   unprotected clip with sound to separate mirroring from internet access
   and app-specific playback restrictions.
4. With the mirrored screen moving, check **Video → Decoder → running**
   or the debug overlay. Capture phone type 6 and the live codec together.
   `hvc1` or `hev1` identifies HEVC and `avc1` identifies H.264.
   Ignore the browser support list and the requested mode for this check.
5. Stop mirroring and return to **LINK**. The Wi-Fi connection can cycle
   again. No flash is required for this test on a box with the custom player.

## Offline checks on stock and the earlier player

The input was the project's pinned 2.9.11 archive (MD5
`3a743be56b60df524825cffcf45238cd`) and player source at `8f2bb97`.
These are local checks, independent of the version currently installed.

- **Selection.** The active stock bundle `index.0917c25d.js` stores
  `connection_type=airPlay`. Its AirPlay INIT uses `apple_wireless=32`
  versus 16 for LINK. It identifies wireless AirPlay as phone type 6.
  Running the patched INIT function with a simulated 1920×1100 window
  produced 1920×1100 at 60 fps and preserved each selected mode (0/1/2).
- **Native video settings.** In `libzlink-main.so`, the configuration
  copy at `0x4d804` fills the width, height and frame rate fields read by
  both AirPlay startup branches at `0x383a4` and `0x383c8`.
  `start_airplay` passes them to `libzjAirPlay.so`'s `zj_airplay_start`.
  Offline ARM emulation of these code blocks and the receiver's property
  setters preserved 1280×720 at 30, 1920×1080 at 60 and 1920×1100 at 60
  on both branches. Both `refreshRate` and `maxFPS` received the supplied
  rate. The emulation supplied the configuration fields directly and
  stubbed external services and receiver allocation. It did not test the
  intervening control transport, sender negotiation or delivered frames.
- **Video format.** The mirroring library includes H.264 SPS/PPS handling,
  AirPlay discovery and audio/video callbacks. The project's HEVC changes
  target CarPlay. The codec negotiated during Screen Mirroring is unknown.
- **Wi-Fi.** The stock `etc/change_airplay_hostapd.sh` takes `wlan0`
  down when switching to `hostapd-airplay`. The reverse script switches
  back for CarPlay. Receiver messages also indicate the hotspot client may
  be disabled. Do not assume internet sharing survives the switch.
- **Recovery.** In a simulation using the settings test harness with
  `phone_type=6`, state 4, an open worker socket and zero video messages
  for nine seconds, the HEVC watchdog requested 1920×1098 in place of
  1920×1100. H.264 and JPEG made no such request. The
  [watchdog](../player/zq-settings.js#L436-L458) checks the selected mode
  without checking the phone type. This could interrupt a slow startup.
  This simulation used the earlier player. The oc28 recovery logic differs.
  A real AirPlay disconnect from this request has not been observed.

## How the adapter advertises Screen Mirroring

REA / Ghidra analysis of stock 2.9.11 `usr/z-loader/lib/libzjAirPlay.so`
(SHA-256 `d88c7f2d465ac0ccfbe2b80a92ae3ab737b8534ec7c2e9317701f83e60087688`).
Addresses below are ELF virtual addresses. This Ghidra import added 0x10000.

1. `zj_airplay_start` (0x814d4) calls the startup routine at 0x8119c.
   It configures the receiver, calls `raop_start` and records the port.
2. After successful `dnssd_init`, the routine attaches DNS-SD to the receiver.
   Calls at 0x813e0 and 0x8141c register `_raop._tcp` and `_airplay._tcp`
   respectively. AirPlay uses the configured port or normally the next port
   after RAOP. These calls establish intent. A live browse is needed to
   verify which records reach the phone.
3. The stock boot script `etc/wlan-softap.sh` selects `hostapd-airplay`
   for mode 32 and `hostapd` otherwise. Both paths start DHCP. The separate
   first_boot=0 branch can disable the AP. Switching daemon can interrupt
   Wi-Fi while the new daemon starts.

In [Home](../tools/cast_device/device.js), choosing DLNA replaces the Apple
player frame with the preview and selects the local receiver. This branch
does not explicitly switch the native Wi-Fi mode. The [DLNA service](../tools/native/cast/discovery.go)
uses SSDP on 239.255.255.250 UDP 1900. Its search counter runs after the
sender filter and exact request-line check. The allowed address range matches
stock DHCP (3.3.3.10 through 3.3.3.30). A successful HTTP fetch of
`/device.xml` alone cannot establish multicast delivery or app compatibility.

## What to measure on the adapter

Record the installed version and Wi-Fi channel. Check discovery, first
picture time, audio route and sync, actual resolution, moving fps, decoder
queue, gaps and resyncs. Compare the same motion at 60 and 30 fps. Repeat
after portrait/landscape changes, a browser reload, five minutes idle,
and three stop/start cycles. Check that LINK reconnects afterward.
If video stalls, distinguish loss of the access point from a connected
socket waiting for its first frame before changing decoder settings.
