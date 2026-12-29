#!/usr/bin/env python3
"""Build a patched update_tesla.zip for the Ownice T3 (zjinnova "tesla-linux" channel).

The default package replaces web files, the reported web version and the player
TLS launcher/configuration (ChaCha20 first; opt out with --no-tls-chacha).
Optional Wi-Fi patches add soft-AP improvements and diagnostics. Native packages
also replace receiver files and back up stock files before installation
(see docs/NATIVE_ROLLBACK.md). No keys or certificates are modified or
redistributed: the official firmware is downloaded from the vendor CDN, verified
by MD5, and patches are applied at build time.

Every native HEVC build applies the pinned ChaCha20 NEON patch after HEVC and
ships its build metadata/license. Browser-only builds retain installed NEON by
not replacing z-tesla. See docs/CRYPTO_RELEASES.md before changing native code.

Usage:
    python3 -I tools/build_patch.py                     # download + build
    python3 -I tools/build_patch.py --firmware path.zip # use a local copy
    python3 -I tools/build_patch.py --native-test       # + rollback machinery, receiver unchanged
    python3 -I tools/build_patch.py --native-hevc       # experimental CarPlay HEVC + native rollback
    python3 -I tools/build_patch.py --restore-native --out build/restore_native.zip
    python3 -I tools/build_patch.py --wifi-ac           # + 802.11ac soft AP
    python3 -I tools/build_patch.py --wifi-diag         # + Wi-Fi diagnostics
    python3 -I tools/build_patch.py --wifi-ht40         # + 40 MHz soft AP
    python3 -I tools/build_patch.py --no-tls-chacha     # stock AES-GCM player TLS

Every variant reports the plain CUSTOM_VERSION (2.9.11-ocN). Each package also
carries usr/z-loader/zq-build (`<version>+<content hash>`) and, on the web root,
zq-build.txt with that identity and the build options: tools/flash.sh waits for
it, and the 40 MHz retry counter is keyed on it.
"""

import argparse
import hashlib
import io
import re
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import player_patches  # noqa: E402
import tls_patches  # noqa: E402
import wifi_patches  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent

BASE_URL = "https://cdn.zjinnova.com/tesla/en/update_tesla0817.zip"
BASE_MD5 = "3a743be56b60df524825cffcf45238cd"
BASE_WEBVERSION = "2.9.11"

# Custom build identity. Keep the "-oc<N>" suffix so our version never equals a
# vendor version string: the box's "Check for updates" re-offers stock whenever
# current != the CDN's webver, so an always-distinct tag keeps stock rollback
# working from the box's own UI as well as from tools/flash.sh. Increment oc only for a release.
# Development builds share this version and use build_identity() to distinguish content.
# Project attribution shown in the player lives in player/zq-settings.js.
CUSTOM_VERSION = "2.9.11-oc28"

WEB = "usr/z-loader/zjinnova/web"
INDEX_PATH = f"{WEB}/index.html"
PLAYER_PATH = f"{WEB}/player.html"
BUNDLE_PATH = f"{WEB}/assets/index.0917c25d.js"  # the bundle player.html loads
# Our own files, copied into the web root.
LOCAL_FILES = {
    f"{WEB}/worker.js": ROOT / "player" / "worker.js",
    f"{WEB}{player_patches.SETTINGS_SCRIPT}": ROOT / "player" / "zq-settings.js",
}
WEBVERSION_PATH = "usr/z-loader/webversion"
UPDATE_SH_PATH = "update.sh"

# Native (receiver) packages. Any package that replaces a native file ships
# tools/native/update.sh instead of the vendor installer: it backs up the stock
# files to /misc/zq-native/stock first, and the patched z-link.sh restores them
# automatically if the receiver keeps crashing. See docs/NATIVE_ROLLBACK.md.
NATIVE_DIR = ROOT / "tools" / "native"
NATIVE_META = "misc/zq-native"  # copied to /misc/zq-native by the installer
ZLINK_SH_PATH = "usr/z-loader/bin/z-link.sh"
# Restore mode 2 and its advertisement flag before the first control
# listener opens. Restore leaves this TLS launcher but removes active.
HEVC_DEFAULT_PATCHES = [
    ("select HEVC on every active native boot before the phone connects",
     'process_sender="z-tesla"',
     '''# HEVC startup policy
if [ -f /misc/zq-native/active ]; then
    (
        cd /data/local/tmp || exit 1
        # A previous native rollback removes the flag but can leave mode 2.
        # Keep existing good files untouched. Replace the mode atomically.
        if [ "$(cat local_is_h264 2>/dev/null)" != 2 ]; then
            temp=".zq-mode.$$"
            (set -C; printf 2 > "$temp") && mv -f "$temp" local_is_h264 || exit 1
        fi
        [ -f zq_hevc ] || (set -C; : > zq_hevc)
    ) || echo "$(date '+%Y-%m-%d %H:%M:%S') startup: HEVC setup failed" >> /usr/z-loader/zjinnova/web/zq-native.txt
fi
process_sender="z-tesla"''', 1),
]
# Before the first second, require mDNS (5353) and both z-tesla listeners
# (9112 and 5002). Fall back to oc20 timings without usleep or mDNS evidence.
ZLINK_BOOT_PATCHES = [
    ("start the receiver when discovery and player sockets are listening",
     "/usr/bin/mdnsd -debug&\nsleep 3\n",
     """/usr/bin/mdnsd -debug&
zq_listening() {
    awk '$4 == "0A" && $2 ~ /:2398$/ {ctrl=1}
         $4 == "0A" && $2 ~ /:138A$/ {video=1}
         END {exit !(ctrl && video)}' /proc/net/tcp 2>/dev/null
}
zq_wait_receiver() {
    if command -v usleep >/dev/null 2>&1; then
        for zq_tick in 1 2 3 4; do
            usleep 250000 || { sleep 1; break; }
            if awk '$2 ~ /:14E9$/ && $4 == "07" {found=1}
                    END {exit !found}' /proc/net/udp 2>/dev/null && zq_listening; then
                return
            fi
        done
    else
        sleep 1
    fi
    zq_listening && return
    sleep 1
    zq_listening || sleep 1
}
zq_wait_receiver
zq_fast_restart=1
""", 1),
]
# Stock libzlink-main.so zlink_stop deliberately exits with status 0.
# A successful session stop must not spend the crash recovery budget.
ZLINK_WATCHDOG_PATCHES = [
    (
        "restore stock after five failed receiver exits within 120 seconds",
        "while true;do\n"
        "    $EXE_PATH/bin/z-link \n"
        "    sleep 1 \n"
        "done",
        '''ZQ=/misc/zq-native
status=/usr/z-loader/zjinnova/web/zq-native.txt
recent=
clean_logged=0
fail_logged=0
while true;do
    started=
    if [ "${zq_fast_restart:-0}" = 1 ] && read -r up rest < /proc/uptime; then
        started=${up%%.*}
    fi
    "$EXE_PATH/bin/z-link"
    rc=$?
    if [ ! -f "$ZQ/active" ]; then
        recent=
    elif [ "$rc" -eq 0 ]; then
        # zlink_stop already waits twice during teardown. Skip the extra
        # second only for a stable receiver with the player still listening.
        delay=1
        if [ -n "$started" ] && read -r up rest < /proc/uptime &&
           [ $((${up%%.*} - started)) -ge 5 ] && zq_listening; then
            delay=0
        fi
        # Log the first clean stop per boot, without erasing any real failures.
        if [ "$clean_logged" -eq 0 ]; then
            echo "$(date '+%Y-%m-%d %H:%M:%S') watchdog: z-link status=0 clean stop delay=${delay}s" >> "$status"
            clean_logged=1
        fi
        if [ "$delay" -eq 0 ]; then continue; fi
    else
        # The wall clock may change as the phone connects. Keep only failures
        # from the last 120 seconds, at most four before the current one.
        if read -r uptime rest < /proc/uptime; then now=${uptime%%.*}; else now=$(date +%s); fi
        fails=1
        keep=$now
        for t in $recent; do
            if [ "$now" -ge "$t" ] && [ $((now - t)) -le 120 ]; then
                keep="$keep $t"
                fails=$((fails + 1))
            fi
        done
        recent=$keep
        if [ "$fail_logged" -lt 5 ]; then
            echo "$(date '+%Y-%m-%d %H:%M:%S') watchdog: z-link status=$rc failures=$fails at=$now" >> "$status"
            fail_logged=$((fail_logged + 1))
        fi
        if [ "$fails" -ge 5 ]; then
            echo "$(date '+%Y-%m-%d %H:%M:%S') watchdog: 5 failed exits in 120 s, last status=$rc" >> "$status"
            sh "$ZQ/restore.sh"
            recent=
        fi
    fi
    sleep 1
done''',
        1,
    ),
]
# Native files a test package ships unchanged, to exercise install and restore
# on a box without changing receiver behaviour.
NATIVE_TEST_FILES = ["usr/z-loader/lib/libScreenStream.so"]

RESTORE_UPDATE_SH = """#!/bin/sh
# Restore package: put back the stock native files saved by a native install.
ROOT="${ZQ_ROOT:-}"
ZQ="${ZQ_MISC:-/misc}/zq-native"
# Use this package's validator, including when the installed helper is older.
if [ -f "./misc/zq-native/restore.sh" ]; then
  sh ./misc/zq-native/restore.sh || exit 1
else
  echo "$(date '+%Y-%m-%d %H:%M:%S') restore: package lacks restore.sh" \\
    >> "$ROOT/usr/z-loader/zjinnova/web/zq-native.txt"
  exit 1
fi
cp ./usr/z-loader/webversion "$ROOT/usr/z-loader/webversion" || exit 1
cp ./usr/z-loader/zq-build "$ROOT/usr/z-loader/zq-build" || exit 1
cp ./usr/z-loader/zjinnova/web/zq-build.txt "$ROOT/usr/z-loader/zjinnova/web/zq-build.txt" || exit 1
sync
"""

CANONICAL_HOST = "www.zbox.link"  # the only name the box's TLS cert covers

# (description, original, replacement). Each original must occur exactly once.
INDEX_PATCHES = [
    (
        "probe HTTPS on the certificate's hostname, not on whatever host the car used (e.g. 3.3.3.3)",
        "document.getElementById(\"innerChecker\").src = `https://${window.location.host}/checker.html?t=${new Date().getTime()}`;",
        f"document.getElementById(\"innerChecker\").src = `https://{CANONICAL_HOST}/checker.html?t=${{new Date().getTime()}}`;",
    ),
    (
        "redirect to the certificate's hostname and drop the screen-height (< 1300px) restriction",
        'if (evtData.id === "redirect" && evtData.forceHttps && ch < 1300) {\n'
        "        window.location.replace(`https://${window.location.host}`);",
        'if (evtData.id === "redirect" && evtData.forceHttps) {\n'
        f"        window.location.replace(`https://{CANONICAL_HOST}`);",
    ),
]


def fetch_base(path):
    if path:
        data = Path(path).read_bytes()
    else:
        print(f"downloading {BASE_URL}", file=sys.stderr)
        with urllib.request.urlopen(BASE_URL, timeout=300) as resp:
            data = resp.read()
    digest = hashlib.md5(data).hexdigest()
    if digest != BASE_MD5:
        sys.exit(f"base firmware MD5 mismatch: got {digest}, expected {BASE_MD5}")
    return zipfile.ZipFile(io.BytesIO(data))


def patch_index(html):
    for desc, old, new in INDEX_PATCHES:
        count = html.count(old)
        if count != 1:
            sys.exit(f"patch '{desc}' expected 1 match, found {count}")
        html = html.replace(old, new)
    return html


def bt_reconnect_gate(original):
    """Match the 2.9.11 AU handler and its two calls before generating the RAM-copy gate."""
    stock = "afb2db0ddf26578ae394d7fab6ce7a012c2975b29d3234d90eae03ec3d59caf6"
    patched = "e26b46f411ce488be2596dd119d8c213f858cf86cfff870ff6bdaf83daef6655"
    if hashlib.sha256(original).hexdigest() != stock:
        raise ValueError("unexpected gocsdk base")
    site = 0x17714
    expected = bytes.fromhex("0520f8f7f5fbf8f7d1fc")
    if original[site:site + len(expected)] != expected or original.count(expected) != 1:
        raise ValueError("unexpected Bluetooth auto-connect handler")
    trial = original[:site] + bytes([1]) + original[site + 1:]
    if hashlib.sha256(trial).hexdigest() != patched:
        raise ValueError("unexpected Bluetooth trial hash")
    gate = (ROOT / "tools/bt_reconnect.sh").read_text()
    return player_patches.apply(gate, [
        ("stock Bluetooth binary", "@STOCK@", stock, 1),
        ("trial Bluetooth binary", "@PATCHED@", patched, 1),
    ])


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--firmware", help="local copy of the official update zip")
    ap.add_argument("--version",
                    help=f"web version to report (default {CUSTOM_VERSION} for every variant; "
                         "options are recorded in zq-build.txt); keep a non-vendor suffix")
    ap.add_argument("--wifi-ac", action="store_true",
                    help="also patch the soft-AP boot scripts for 802.11ac 80 MHz")
    ap.add_argument("--wifi-diag", action="store_true",
                    help="also write read-only Wi-Fi diagnostics to /zq-wifi.txt after boot")
    ap.add_argument("--wifi-ht40", action="store_true",
                    help="run the soft AP at 40 MHz (re-requested from the driver after start-up, with fallback)")
    ap.add_argument("--wifi-fast-boot", action="store_true",
                    help="poll Wi-Fi readiness at 100 ms during startup and report boot timings")
    ap.add_argument("--wifi-boot-ht40", action="store_true",
                    help="request 40 MHz before hostapd with the stock RTL8821CS on fixed CA channel 44")
    ap.add_argument("--wifi-bw40-test", action="store_true",
                    help="one-time experiment: ask the AP driver for 40 MHz at runtime (implies --wifi-diag)")
    ap.add_argument("--tls-chacha", action=argparse.BooleanOptionalAction, default=True,
                    help="z-tesla's player sockets prefer ChaCha20 over AES-GCM (cheaper on the T113; default on, "
                         "--no-tls-chacha ships the stock z-tesla-sh.sh)")
    ap.add_argument("--out", default="build/update_tesla.zip")
    native = ap.add_mutually_exclusive_group()
    native.add_argument("--native-test", action="store_true",
                        help="also install the native rollback machinery with unchanged receiver files")
    native.add_argument("--native-hevc", action="store_true",
                        help="native CarPlay HEVC passthrough plus mandatory tested ChaCha20 NEON optimization")
    ap.add_argument("--arm-poly1305", action=argparse.BooleanOptionalAction, default=None,
                    help="use the pinned OpenSSL ARM Poly1305 module (default for view-area builds only)")
    ap.add_argument("--crypto-source", type=Path,
                    help="pinned OpenSSL sources for HEVC builds (default: verified download/cache in build/crypto-source)")
    ap.add_argument("--native-video-diag", action="store_true",
                    help="with --native-hevc, expose temporary native video checkpoints and in-band converter reports")
    ap.add_argument("--native-view-areas", action="store_true",
                    help="CarPlay fast view switching at 1080p, 1296p or 1440p and a 60 fps boot target")
    ap.add_argument("--trace-startup", action="store_true",
                    help="sample boot and the first four clean receiver restarts without device identifiers")
    ap.add_argument("--trace-cpu", action="store_true",
                    help="temporary BOX_1189B CPU and Wi-Fi counters, 360 samples per boot")
    ap.add_argument("--frame-timing", action="store_true",
                    help="append the ScreenStream callback timestamp to each HEVC picture for diagnostics")
    ap.add_argument("--fast-carplay", action="store_true",
                    help="BOX_1189B trial: overlap Bluetooth and receiver startup with browser services")
    ap.add_argument("--trace-controller", action="store_true",
                    help="diagnostic: report wireless controller state on receiver restart")
    ap.add_argument("--fast-wifi-info", action="store_true",
                    help="trial: resume wireless CarPlay when the first Wi-Fi settings reply arrives")
    ap.add_argument("--fast-bt-reconnect", action="store_true",
                    help="BOX_1189B trial: start Bluetooth auto-connect after one second using a RAM copy")
    ap.add_argument("--prewarm-carplay", action="store_true",
                    help="trial: request wireless HEVC video at session start even before a browser connects")
    ap.add_argument("--fast-touch", action="store_true",
                    help="trial: send single-contact input in one write on the local control socket")
    ap.add_argument("--keep-compressed-video-focus", "--hevc-keep-video-focus",
                    dest="hevc_keep_video_focus", action="store_true",
                    help="experimental: retain compressed video focus across browser disconnect")
    ap.add_argument("--native-only", action="store_true",
                    help="with --native-hevc/--native-test, preserve installed player and TLS/Wi-Fi files")
    native.add_argument("--restore-native", action="store_true",
                        help="build a package that only restores the stock native files")
    args = ap.parse_args()
    if args.arm_poly1305 is None:
        args.arm_poly1305 = args.native_view_areas
    if args.arm_poly1305 and not args.native_view_areas:
        ap.error("--arm-poly1305 requires --native-view-areas")
    if args.trace_controller and not (args.fast_wifi_info and args.native_video_diag):
        ap.error("--trace-controller requires --fast-wifi-info and --native-video-diag")
    if args.frame_timing and not args.native_video_diag:
        ap.error("--frame-timing requires --native-video-diag")
    if args.fast_bt_reconnect and not args.fast_carplay:
        ap.error("--fast-bt-reconnect requires --fast-carplay")
    if args.prewarm_carplay and not args.native_view_areas:
        ap.error("--prewarm-carplay requires --native-view-areas")
    if args.fast_touch and (not args.native_hevc or args.native_only):
        ap.error("--fast-touch requires a complete --native-hevc build")
    if (args.trace_startup or args.fast_carplay or args.trace_cpu or args.fast_wifi_info) and (not args.native_hevc or args.native_only):
        ap.error("CarPlay startup experiments require a complete HEVC build")
    boot_test = args.wifi_fast_boot or args.wifi_boot_ht40
    if boot_test and (not args.native_hevc or args.native_only or args.wifi_bw40_test
                      or args.wifi_ht40 or args.wifi_ac or args.wifi_diag):
        ap.error("Wi-Fi startup experiments require a full --native-hevc build without other Wi-Fi patches")
    if args.native_view_areas and not (args.native_hevc and args.native_video_diag
                                       and args.hevc_keep_video_focus and not args.native_only):
        ap.error("--native-view-areas requires full --native-hevc --native-video-diag --keep-compressed-video-focus")
    if args.native_video_diag and not args.native_hevc:
        ap.error("--native-video-diag requires --native-hevc")
    if args.hevc_keep_video_focus and not args.native_hevc:
        ap.error("--hevc-keep-video-focus requires --native-hevc")
    if args.native_only and not (args.native_hevc or args.native_test):
        ap.error("--native-only requires --native-hevc or --native-test")
    if args.native_only and args.native_video_diag:
        # The in-band converter reports need this build's worker.js; an older
        # preserved player would feed them to its decoder and resync on each.
        ap.error("--native-video-diag needs a complete build (its reports need the matching player); drop --native-only")
    if args.wifi_bw40_test:
        args.wifi_diag = True  # the experiment reports through the diagnostics file
    if args.version is None:
        # Plain 2.9.11-ocN; build options are recorded in the package metadata, not the name.
        args.version = CUSTOM_VERSION

    base = fetch_base(args.firmware)
    if base.read(WEBVERSION_PATH).decode().strip() != BASE_WEBVERSION:
        sys.exit(f"base firmware is not webversion {BASE_WEBVERSION}")

    if args.restore_native:
        write_zip(Path(args.out), args.version, {
            UPDATE_SH_PATH: (RESTORE_UPDATE_SH, 0o755),
            WEBVERSION_PATH: (args.version + "\n", 0o644),
            f"{NATIVE_META}/restore.sh": ((NATIVE_DIR / "restore.sh").read_text(), 0o755),
        }, "restore-native")
        return

    files = {
        INDEX_PATH: patch_index(base.read(INDEX_PATH).decode()),
        PLAYER_PATH: player_patches.apply(base.read(PLAYER_PATH).decode(), player_patches.PLAYER_HTML_PATCHES),
        BUNDLE_PATH: player_patches.apply(base.read(BUNDLE_PATH).decode(), player_patches.BUNDLE_PATCHES
                                          + (player_patches.HEVC_BUNDLE_PATCHES if args.native_hevc else [])
                                          + (player_patches.view_area_patches() if args.native_view_areas else [])),
        WEBVERSION_PATH: args.version + "\n",
    }
    for dest, src in LOCAL_FILES.items():
        files[dest] = src.read_text(encoding="utf-8")
        if args.native_hevc and src.name == "zq-settings.js":
            files[dest] = player_patches.apply(files[dest], [
                ("enable codec selection in native HEVC builds",
                 "const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;", 1),
            ])
            if args.native_view_areas:
                files[dest] = player_patches.apply(files[dest], player_patches.VIEW_SETTINGS_PATCHES)
    player_patches.version_scripts(files, WEB)
    scripts = {}  # boot scripts, installed executable
    # Omitting the AP scripts leaves earlier width workarounds installed.
    # A complete HEVC build restores stock unless Wi-Fi was explicitly selected.
    if args.native_hevc and not (args.native_only or args.wifi_ac or args.wifi_ht40
                                 or args.wifi_bw40_test or args.wifi_diag):
        for path in (wifi_patches.SOFTAP_PATH, wifi_patches.CHECK_HOSTAP_PATH):
            scripts[path] = base.read(path)
    for path, patches in wifi_patches.patches(ac=args.wifi_ac, diag=args.wifi_diag,
                                              bw40=args.wifi_bw40_test, ht40=args.wifi_ht40).items():
        scripts[path] = player_patches.apply(base.read(path).decode(), patches)
    # z-tesla-sh.sh is always shipped: patched, or stock to undo an earlier ChaCha20 build.
    for path, patches in tls_patches.SCRIPT_PATCHES.items():
        stock = base.read(path).decode()
        scripts[path] = player_patches.apply(stock, patches) if args.tls_chacha else stock
    if args.native_hevc and not args.native_only:
        launcher = tls_patches.Z_TESLA_SH_PATH
        scripts[launcher] = player_patches.apply(scripts[launcher], HEVC_DEFAULT_PATCHES)
        if args.native_view_areas:
            scripts[launcher] = player_patches.apply(scripts[launcher], [
                ("clear the previous display report before receiver startup", "# HEVC startup policy",
                 "# HEVC startup policy\nrm -f /usr/z-loader/zjinnova/web/zq-video-size.txt", 1),
            ])
    if args.tls_chacha:
        files[tls_patches.CONF_PATH] = tls_patches.CONF
    entries = {dest: (content, 0o644) for dest, content in files.items()}
    entries.update({dest: (content, 0o755) for dest, content in scripts.items()})
    if boot_test:
        import wifi_boot
        path = wifi_patches.SOFTAP_PATH
        changes = wifi_boot.patches(args.wifi_fast_boot, args.wifi_boot_ht40)
        entries[path] = (player_patches.apply(base.read(path).decode(), changes), 0o755)
        if args.wifi_fast_boot and args.wifi_boot_ht40:
            if wifi_boot.EARLY_PATH in base.namelist():
                raise ValueError("Wi-Fi launcher path is already in use")
            entries[wifi_boot.EARLY_PATH] = (wifi_boot.early_launcher(), 0o755)
            path = wifi_patches.CHECK_HOSTAP_PATH
            original = base.read(path).decode()
            entries[path] = (player_patches.apply(original, wifi_boot.watchdog(original)), 0o755)

    if args.native_test or args.native_hevc:
        # Native files: patched z-link.sh (watchdog) plus receiver files as shipped.
        launcher_patches = ZLINK_WATCHDOG_PATCHES + (ZLINK_BOOT_PATCHES if args.native_hevc else [])
        if args.fast_carplay:
            # The old z-link.sh lacks this marker, so installing an earlier
            # package also disables the early path in a leftover gocsdk.sh.
            bt = "etc/gocsdk.sh"
            gate = (ROOT / "tools/bt_start.sh").read_text()
            if args.fast_bt_reconnect:
                gate += bt_reconnect_gate(base.read("usr/bin/gocsdk"))
            entries[bt] = (player_patches.apply(base.read(bt).decode(), [
                ("wait for the serial controller", "sleep 2\n", gate, 1),
            ]), 0o755)
            anchor = "\nzq_wait_receiver\nzq_fast_restart=1"
            launcher_patches.append(("overlap receiver and browser startup", anchor,
                "\n" + (ROOT / "tools/receiver_ready.sh").read_text() + "zq_fast_restart=1", 1))
            if args.fast_bt_reconnect:
                marker = "# zq-early-bt-v1"
                launcher_patches.append(("pair Bluetooth retry with the launcher", marker,
                                         marker + "\n# zq-bt-reconnect-v1", 1))
        elif args.trace_startup:
            entries["etc/gocsdk.sh"] = (base.read("etc/gocsdk.sh"), 0o755)
        if args.trace_startup:
            trace = (ROOT / "tools/trace_startup.sh").read_text()
            anchor = "/usr/bin/mdnsd -debug&\n"
            launcher_patches.append(("observe connection stages", anchor, anchor + trace, 1))
            reconnect = (ROOT / "tools/trace_reconnect.sh").read_text()
            launcher_patches.append(("define the bounded restart observer", "clean_logged=0\n",
                                     reconnect + "\nclean_logged=0\n", 1))
            anchor = "        if [ \"$delay\" -eq 0 ]; then continue; fi"
            launcher_patches.append(("trace clean receiver exits", anchor,
                                     "        zq_trace_reconnect\n" + anchor, 1))
        if args.trace_cpu:
            trace = (ROOT / "tools/trace_cpu.sh").read_text()
            anchor = "/usr/bin/mdnsd -debug&\n"
            launcher_patches.append(("measure CPU during motion", anchor, anchor + trace, 1))
        natives = {ZLINK_SH_PATH: (player_patches.apply(base.read(ZLINK_SH_PATH).decode(), launcher_patches), 0o755)}
        if args.native_hevc:
            import json
            import native_hevc
            import build_crypto_neon
            import build_poly1305
            crypto_sources = build_crypto_neon.resolve_sources(
                args.crypto_source, additional=build_poly1305.EXTRA_SOURCES if args.arm_poly1305 else None)
            crypto_payload = build_crypto_neon.compile_payload(crypto_sources, native_hevc.tool("clang", "ZQ_CLANG"))
            reports = []
            build_dir = ROOT / "build"
            build_dir.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(prefix="hevc-", dir=build_dir) as directory:
                for name in native_hevc.native_components(args.fast_touch):
                    path = f"usr/z-loader/{'bin' if name == 'z-tesla' else 'lib'}/{name}"
                    content, report = native_hevc.patch_native(
                        name, base.read(path), Path(directory) / (name + ".build"),
                        diagnostics=args.native_video_diag,
                        keep_video_focus=args.hevc_keep_video_focus, view_areas=args.native_view_areas,
                        frame_timing=args.frame_timing, prewarm_carplay=args.prewarm_carplay,
                        fast_touch=args.fast_touch, fast_wifi_info=args.fast_wifi_info,
                        trace_controller=args.trace_controller)
                    if name == 'z-tesla':
                        content, crypto_report = build_crypto_neon.patch_binary(content, *crypto_payload)
                        if args.arm_poly1305:
                            module = build_poly1305.compile_module(
                                crypto_sources, native_hevc.tool("clang", "ZQ_CLANG"), native_hevc.tool("ld.lld", "ZQ_LLD"))
                            content, poly_report = build_poly1305.patch_binary(content, *module)
                            # Preserve exact intermediate hashes in the two-stage manifest.
                            crypto_report = dict(prototype="chacha20-poly1305-arm-v1",
                                                 deployment_validated=False, chacha20=crypto_report,
                                                 poly1305=poly_report, patched_sha256=poly_report["patched_sha256"])
                        report['hevc_only_sha256'] = report['patched_sha256']
                        report['patched_sha256'] = hashlib.sha256(content).hexdigest()
                        report['crypto_neon'] = crypto_report
                        entries[f"{NATIVE_META}/crypto-build.json"] = (json.dumps(crypto_report, indent=2)+'\n', 0o644)
                        entries[f"{NATIVE_META}/OPENSSL-LICENSE"] = ((crypto_sources/'LICENSE').read_text(), 0o644)
                    natives[path] = (content, 0o755)
                    reports.append(report)
            entries[f"{NATIVE_META}/hevc-build.json"] = (json.dumps(reports, indent=2) + "\n", 0o644)
        else:
            for path in NATIVE_TEST_FILES:
                natives[path] = (base.read(path), 0o755)
        listing = "".join(f"{hashlib.md5(base.read(p)).hexdigest()} {p}\n" for p in natives)
        entries.update(natives)
        entries[f"{NATIVE_META}/native.list"] = (listing, 0o644)
        entries[f"{NATIVE_META}/restore.sh"] = ((NATIVE_DIR / "restore.sh").read_text(), 0o755)
        entries[UPDATE_SH_PATH] = ((NATIVE_DIR / "update.sh").read_text(), 0o755)
    else:
        # update.sh is the vendor's own installer (`cp ./* / -fr`); keep it executable.
        entries[UPDATE_SH_PATH] = (base.read(UPDATE_SH_PATH), 0o755)

    if args.native_only:
        allowed = set(natives) | {UPDATE_SH_PATH, WEBVERSION_PATH, BUILD_ID_PATH, BUILD_INFO_PATH,
                                  f"{NATIVE_META}/hevc-build.json",
                                  f"{NATIVE_META}/crypto-build.json", f"{NATIVE_META}/OPENSSL-LICENSE",
                                  f"{NATIVE_META}/native.list", f"{NATIVE_META}/restore.sh"}
        entries = {path: value for path, value in entries.items() if path in allowed}
    if args.native_hevc:
        package_receiver_delta(entries, base.read(READER_PATH))
    options = ",".join(sorted(k.replace("_", "-") for k, v in vars(args).items() if v is True))
    write_zip(Path(args.out), args.version, entries, options)


BUILD_ID_PATH = "usr/z-loader/zq-build"
BUILD_INFO_PATH = "usr/z-loader/zjinnova/web/zq-build.txt"
READER_PATH = "usr/z-loader/lib/libzlink-main.so"


def package_receiver_delta(entries, original):
    """Keep the stock receiver's embedded credentials on the adapter.

    Only changed instruction/header bytes and the appended payload travel
    in the ZIP. The native manifest still describes the installed library.
    """
    import native_hevc
    patched, _ = entries.pop(READER_PATH)
    stock_hash = native_hevc.STOCK_HASHES["libzlink-main.so"]
    if hashlib.sha256(original).hexdigest() != stock_hash or len(patched) <= len(original):
        raise ValueError("unexpected receiver base or layout")
    writes = []
    changed = 0
    i = 0
    while i < len(original):
        if original[i] == patched[i]:
            i += 1
            continue
        start = i
        while i < len(original) and original[i] != patched[i]:
            i += 1
        changed += i - start
        # The pinned ELF changes only headers and short instruction sites.
        if changed > 256 or i - start > 32:
            raise ValueError("unexpected receiver rewrite")
        octets = "".join(f"\\{byte:03o}" for byte in patched[start:i])
        writes.append(f"    printf '{octets}' | dd of=\"$stage\" bs=1 seek={start} conv=notrunc 2>/dev/null || return 1")
    if not writes:
        raise ValueError("missing receiver edits")
    entries[READER_PATH + ".append"] = (patched[len(original):], 0o644)
    installer, mode = entries[UPDATE_SH_PATH]
    entries[UPDATE_SH_PATH] = (player_patches.apply(installer, [
        ("pin local receiver", "@READER_STOCK@", stock_hash, 1),
        ("apply exact receiver changes", "    # @READER_WRITES@", "\n".join(writes), 1),
        ("verify staged receiver", "@READER_OUTPUT@", hashlib.sha256(patched).hexdigest(), 1),
    ]), mode)


def build_identity(version, entries, options):
    """Versions are plain 2.9.11-ocN for every variant, so each package also
    carries `<version>+<content hash>` (boot scripts key retries on it;
    flash.sh waits for it) and, on the web root, its build options."""
    h = hashlib.sha256()
    for dest in sorted(entries):
        content = entries[dest][0]
        h.update(dest.encode() + b"\0" + (content.encode() if isinstance(content, str) else content) + b"\0")
    ident = f"{version}+{h.hexdigest()[:12]}"
    return {BUILD_ID_PATH: (ident + "\n", 0o644),
            BUILD_INFO_PATH: (f"{ident}\noptions: {options or 'default'}\n", 0o644)}


def write_zip(out, version, entries, options=""):
    for name, (data, _) in entries.items():
        blob = data.encode() if isinstance(data, str) else data
        if (name == READER_PATH or name.lower().endswith((".key", ".crt", ".pem", ".p12")) or
                re.search(rb"-----BEGIN [^\r\n]{0,32}(PRIVATE KEY|CERTIFICATE)-----", blob)):
            raise ValueError("refusing sensitive package member: " + name)
    entries = {**entries, **build_identity(version, entries, options)}

    def entry(name, mode):
        info = zipfile.ZipInfo(name)
        info.external_attr = mode << 16  # unix permissions; default writestr leaves 0
        info.compress_type = zipfile.ZIP_DEFLATED
        return info

    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        # update.sh first, as in the vendor package
        for dest in sorted(entries, key=lambda d: d != UPDATE_SH_PATH):
            content, mode = entries[dest]
            z.writestr(entry(dest, mode), content)

    # Verify the actual archive bytes/modes rather than trusting staged inputs.
    # Never leave an apparently usable package after a failed archive check.
    try:
        with zipfile.ZipFile(out) as verified:
            if len(verified.infolist()) != len(entries) or set(verified.namelist()) != set(entries):
                raise ValueError('package inventory differs from build inputs')
            for dest, (content, mode) in entries.items():
                expected = content.encode('utf-8') if isinstance(content, str) else content
                if verified.read(dest) != expected or verified.getinfo(dest).external_attr >> 16 != mode:
                    raise ValueError('package contents or permissions differ: '+dest)
    except Exception:
        out.unlink(missing_ok=True)
        raise

    digest = hashlib.md5(out.read_bytes()).hexdigest()
    print(f"wrote {out} ({out.stat().st_size} bytes, md5 {digest}, version {version})")


if __name__ == "__main__":
    main()
