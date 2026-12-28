# Native package rollback

Version naming: current releases use `2.9.11-oc8-hevc`, with `2.9.11-oc8`
as the default build base. Earlier `3.0-...` strings below identify historical
builds or the installed preview, not a different supported stock-firmware base.
See [README](../README.md) for current package names and installation commands.

Packages that replace receiver files (`libAirPlay.so`, `libScreenStream.so`, …) carry
their own way back. Web-only packages keep the vendor installer and are unaffected.

Native HEVC builds now compose the ChaCha20 NEON patch into `z-tesla` by default,
while retaining the original stock checksum in `native.list`. The existing stock
backup therefore covers NEON too. A full `--restore-native` intentionally restores
stock scalar crypto and removes HEVC. The owner's separate crypto-only rollback
restores the exact previous HEVC executable instead; see
[crypto release/recovery instructions](CRYPTO_RELEASES.md).

## How the box installs a package

`/usr/z-loader/update.sh` (stock, not replaced) unzips the upload to `/misc/update-file`
and runs the package's `update.sh` there as root. `/misc` is its own partition
(`/dev/mmcblk0p8`), which updates do not overwrite. Uploads are served by `z-connman`, a
statically linked program that does not load any receiver library, so a broken receiver
does not block the next upload. The box's Wi-Fi AP is started at boot by
`etc/wlan-softap.sh`, independently of the receiver.

Native install and restore now log **REBOOT REQUIRED**. Reboot explicitly after
either operation, before relying on the installed generation: `z-tesla` and
`z-link` have independent supervisors, and a running shell does not reload a
changed `z-link.sh`. Packages do not initiate a reboot or partial live restart.
The crash watchdog can put stock files back on disk, but full activation still
requires that reboot.

## Three layers

| Layer | Trigger | Action |
|---|---|---|
| Automatic | `z-link` (the receiver) exits with a nonzero status 5 times within 120 s while a native install is active (oc27+) | The patched `z-link.sh` runs `/misc/zq-native/restore.sh`; the loop relaunches `z-link` with the stock files |
| Restore package | Receiver runs but misbehaves | `build_patch.py --restore-native --out build/restore_native.zip`, then `tools/flash.sh update build/restore_native.zip` |
| Full stock | Anything else | `tools/flash.sh rollback` reinstalls stock 2.9.11, which overwrites every native file and `z-link.sh` |

## What the installer (`tools/native/update.sh`) guarantees

1. On the first native install it checks every listed file against the stock MD5 from
   `native.list` and copies it to `/misc/zq-native/stock/`. If any file is not stock it
   aborts before changing anything. Later installs keep that original backup and
   verify/extend it before touching additional native files (for example, moving
   from `--native-test` to `--native-hevc`). A missing `md5sum` aborts the install.
2. It installs `restore.sh` before any native file changes.
3. Native files are swapped with copy + rename, so the running receiver keeps its old
   mapping instead of reading a half-written library. Any failure from here on runs
   `restore.sh` immediately.
4. Events are appended to `/usr/z-loader/zjinnova/web/zq-native.txt`, readable in a
   browser at `https://www.zbox.link/zq-native.txt` (the box has no shell).

Before replacing any live file, `restore.sh` requires a readable, nonempty manifest
with valid checksum/path entries and verifies every listed backup against its
recorded stock MD5. The saved list must cover every installed native entry and
every file in the backup inventory; duplicate entries are rejected. Installation
metadata is taken from the live metadata directory, or from the staged package
when a first installation has not yet finished. Backups retained from older,
larger generations remain covered even if the current package is smaller.
Missing manifests, empty/invalid entries, missing backups,
checksum failures or a missing `md5sum` abort before replacement. The active
recovery marker, codec flag and diagnostics remain intact on these failures.
The restore ZIP includes and runs its own validator, so this protection applies
even when the installed `/misc/zq-native/restore.sh` is an older version.

After successful preflight, `restore.sh` skips files already identical to the backup and clears
`/misc/zq-native/active` only when every file is stock again. Since 3.0-oc7,
successful restore also removes `/data/local/tmp/zq_hevc` (the codec-selection flag)
and the codec diagnostic `/zq-codec.txt`. Current restore also clears the four
`/zq-video-{request,phone,sender,output}.txt` delivery checkpoints.

## Receiver exit handling in oc27

The oc25 supervisor counted every exit, including status 0. On the owner's
adapter the log recorded five exits at 00:01:38 and a completed restore at
00:01:39. The web build remained `2.9.11-oc25+b9fd3a9db71a`. Chrome later
requested HEVC (mode 2) but decoded H.264. No per-exit codes were recorded,
so the cause of those five exits is unknown.

In stock 2.9.11, `libzlink-main.so` has an explicit `exit(0)` in `zlink_stop`
at 0x37464–0x37466. The Bluetooth disconnect handler can call this routine
at 0x3cd50. Counting every return as a crash can roll back working firmware.
The oc27 supervisor inspects the receiver status immediately, logs the
first clean stop and first five failures per supervisor run, and counts only
nonzero statuses in a sliding 120-second window using Linux uptime. The
one-second relaunch delay and backup verification are unchanged. A clean
exit doesn't cancel earlier failures. A persistent fault that always exits
with status 0 still needs manual intervention.

The oc28 HEVC build `+effc0c354d14` skips that one-second sleep only
after status 0 on an active install, with at least five ticks of whole-second
uptime since launch and both player ports (9112 and 5002) listening.
The first clean stop records `delay=0s` or `delay=1s` in the log. Rapid exits,
missing readiness data, nonzero status and inactive installs retain the
one-second wait. The failure window and restore trigger are unchanged.
The packaged loop passed local simulated exits and restore tests. After
USB installation and a power cycle, the owner's adapter logged its first
clean stop with `delay=0s`. End-to-end reconnect time remains unmeasured
for this revision.

`tools/flash.sh --usb status` checks the last install/restore outcome in
`zq-native.txt`. A build ID identifies web files. Confirm the actual stream
codec separately after a power cycle.

## Validation status

- Local shell tests run the packaged supervisor against a scripted receiver.
  Ten clean exits keep the installation active. Five failures separated by
  clean stops within 120 seconds run the real restore in a scratch tree.
  BusyBox and the patched supervisor still need hardware verification.
- Twenty-one reproducible package tests (`tools/test_native_packages.py`)
  cover HEVC install/restore, backup expansion, changed native files, corrupted
  backups, reinstall and package contents, including removal of the codec flag.
  Restore regressions cover missing/empty/malformed manifests, missing/corrupt
  first and last backups, preserving live files/recovery state on failure, old
  installed helpers and valid manifests without a trailing newline.
  The restore package propagates restore errors.
- Limits: the watchdog counts failed exits. A receiver that hangs or that the iPhone
  rejects needs the restore package. A change that broke boot, the kernel or Wi-Fi
  would need FEL recovery; native packages here change none of those.

Since 3.0-oc8, the HEVC package also backs up and replaces `libzlink-main.so`
for reconnect keyframe requests. Backup expansion and native restore cover
all five affected native files. See [HEVC_RECONNECT_FIX.md](HEVC_RECONNECT_FIX.md).
