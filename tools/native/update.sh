#!/bin/sh
# Installer for packages that replace native (receiver) files. The box unzips the
# package to /misc/update-file and runs this script from there as root.
#
# Before the first native install it saves the current files, verified against the
# stock 2.9.11 MD5s, to /misc/zq-native/stock/. restore.sh (installed before any
# native file changes, and run automatically by z-link.sh if the receiver keeps
# crashing) puts them back. Any failure after that point restores them at once.
#
# ZQ_ROOT / ZQ_MISC exist only for local testing against a scratch tree.

ROOT="${ZQ_ROOT:-}"
ZQ="${ZQ_MISC:-/misc}/zq-native"
META=misc/zq-native # in the package; copied to /misc/zq-native
LIST="$META/native.list" # "<stock md5> <path>" per native file, relative to /
STATUS="$ROOT/usr/z-loader/zjinnova/web/zq-native.txt"

log() {
  echo "$(date '+%Y-%m-%d %H:%M:%S') install: $*" >> "$STATUS"
}

md5() {
  if command -v md5sum >/dev/null 2>&1; then md5sum "$1" | cut -d' ' -f1; else echo none; fi
}

fail_restore() {
  log "$1; restoring stock native files"
  sh "$ZQ/restore.sh"
  exit 1
}

[ -f "$LIST" ] && [ -f "$META/restore.sh" ] || { log "package lacks $META files, aborted; nothing changed"; exit 1; }
command -v md5sum >/dev/null 2>&1 || { log "md5sum missing, aborted; nothing changed"; exit 1; }

# Fast touch changes both ends of the control connection. An ordinary HEVC
# install supplies a reader only. Check the live sender even if an earlier
# installation already dropped it from the installed manifest.
SENDER=usr/z-loader/lib/libzlink.so
READER=usr/z-loader/lib/libzlink-main.so
STOCK_SENDER=c88cfb03339a565e3972585c7945600d
restore_sender=0
has_reader=0
has_sender=0
while read -r sum path; do
  case "$path" in
    "$READER") has_reader=1 ;;
    "$SENDER") has_sender=1 ;;
  esac
done < "$LIST"
# A full HEVC update carries only the receiver edits. Stage from a verified
# original, never from the previous patched version. Do this before changing
# the live files, backup inventory or active generation.
stage_reader() {
    [ "$has_reader" = 1 ] && [ ! -e "./$READER" ] || return 1
    base="$ROOT/$READER"
    if [ -f "$ZQ/stock/COMPLETE" ] && [ -f "$ZQ/stock/$READER" ]; then
        base="$ZQ/stock/$READER"
    fi
    stage="./$READER.zq-stage"
    [ ! -e "$stage" ] && [ ! -L "$stage" ] || return 1
    cp -p "$base" "$stage" || return 1
    digest=$(sha256sum "$stage") || return 1
    [ "${digest%% *}" = "@READER_STOCK@" ] || return 1
    # @READER_WRITES@
    cat "./$READER.append" >> "$stage" || return 1
    digest=$(sha256sum "$stage") || return 1
    [ "${digest%% *}" = "@READER_OUTPUT@" ] || return 1
    rm -f "./$READER.append" && mv "$stage" "./$READER"
}
if [ -f "./$READER.append" ]; then
    stage_reader || { log "receiver verification failed, aborted; nothing changed"; exit 1; }
fi
if [ "$has_reader" = 1 ] || [ "$has_sender" = 1 ] || [ -e "./$READER" ] || [ -e "./$SENDER" ]; then
  if [ "$has_reader" != 1 ] || [ ! -f "./$READER" ] ||
     { [ "$has_sender" = 1 ] && [ ! -f "./$SENDER" ]; } ||
     { [ "$has_sender" = 0 ] && [ -e "./$SENDER" ]; }; then
    log "incomplete touch transport in package, aborted; nothing changed"
    exit 1
  fi
  if [ "$has_sender" = 0 ] && [ "$(md5 "$ROOT/$SENDER")" != "$STOCK_SENDER" ]; then
    if [ ! -f "$ZQ/stock/COMPLETE" ] || [ ! -f "$ZQ/stock/$SENDER" ] ||
       [ "$(md5 "$ZQ/stock/$SENDER")" != "$STOCK_SENDER" ]; then
      log "stock touch sender unavailable, aborted; nothing changed"
      exit 1
    fi
    restore_sender=1
  fi
fi

# 1. Back up the stock files once. A file that is not the stock build means an
#    earlier native install is still active without a backup: refuse.
if [ ! -f "$ZQ/stock/COMPLETE" ]; then
  rm -rf "$ZQ/stock"
  while read -r sum path; do
    [ -n "$path" ] || continue
    got="$(md5 "$ROOT/$path")"
    if [ "$got" != none ] && [ "$got" != "$sum" ]; then
      log "$path is not stock (md5 $got, expected $sum), aborted; nothing changed"
      rm -rf "$ZQ/stock"
      exit 1
    fi
    mkdir -p "$ZQ/stock/$(dirname "$path")"
    cp -p "$ROOT/$path" "$ZQ/stock/$path" || { log "backup of $path failed, aborted; nothing changed"; rm -rf "$ZQ/stock"; exit 1; }
  done < "$LIST"
  cp "$LIST" "$ZQ/stock/native.list" || { log "backup failed, aborted; nothing changed"; rm -rf "$ZQ/stock"; exit 1; }
  sync
  touch "$ZQ/stock/COMPLETE"
  sync
  log "saved stock native files to $ZQ/stock"
fi

# A prior --native-test backup contains fewer files than an HEVC package.
# Verify old backups and add each newly touched stock file BEFORE swapping any
# native file. Retain the union so rollback covers every installed generation.
PENDING="$ZQ/stock/native.list.zq-new"
cp "$ZQ/stock/native.list" "$PENDING" || { log "could not stage backup list, aborted"; exit 1; }
while read -r sum path; do
  [ -n "$path" ] || continue
  if [ -f "$ZQ/stock/$path" ]; then
    got="$(md5 "$ZQ/stock/$path")"
    [ "$got" = "$sum" ] || { log "backup of $path is not stock, aborted; nothing changed"; rm -f "$PENDING"; exit 1; }
  else
    got="$(md5 "$ROOT/$path")"
    [ "$got" = "$sum" ] || { log "$path is not stock, aborted; nothing changed"; rm -f "$PENDING"; exit 1; }
    mkdir -p "$ZQ/stock/$(dirname "$path")" || exit 1
    cp -p "$ROOT/$path" "$ZQ/stock/$path" || { log "backup of $path failed, aborted"; rm -f "$PENDING"; exit 1; }
  fi
  # Paths are repository-defined and contain no whitespace; compare the path
  # field exactly, not a substring or regular expression.
  found=0
  while read -r saved_sum saved_path; do
    [ "$saved_path" = "$path" ] && found=1
  done < "$PENDING"
  [ "$found" = 1 ] || echo "$sum $path" >> "$PENDING" || exit 1
done < "$LIST"
mv -f "$PENDING" "$ZQ/stock/native.list" || { log "could not finalize backup list, aborted"; exit 1; }
sync

# 2. The way back goes in before anything changes.
cp -p "$META/restore.sh" "$ZQ/restore.sh" || { log "could not install restore.sh, aborted; nothing changed"; exit 1; }
sync

# 3. Swap native files in with copy + rename, so a running process keeps its
#    old mapping instead of reading a half-written library. Remove them from the
#    package afterwards so the copy below does not overwrite them in place.
touch "$ZQ/active"
if [ "$restore_sender" = 1 ]; then
  cp -p "$ZQ/stock/$SENDER" "$ROOT/$SENDER.zq-new" &&
    [ "$(md5 "$ROOT/$SENDER.zq-new")" = "$STOCK_SENDER" ] &&
    mv -f "$ROOT/$SENDER.zq-new" "$ROOT/$SENDER" ||
    fail_restore "restoring the stock touch sender failed"
  log "restored stock touch sender for the standard reader"
fi
while read -r sum path; do
  [ -n "$path" ] || continue
  [ -f "./$path" ] || continue
  cp -p "./$path" "$ROOT/$path.zq-new" && mv -f "$ROOT/$path.zq-new" "$ROOT/$path" ||
    fail_restore "install of $path failed"
  rm -f "./$path"
done < "$LIST"

# 4. Everything else (web files, version, metadata), as the vendor installer does.
cp -fr ./* "$ROOT/" || fail_restore "copying package files failed"
sync
log "installed $(cat "$ROOT/usr/z-loader/webversion" 2>/dev/null)"

# 5. Activation requires an owner-triggered reboot: z-tesla and z-link run
# under separate supervisors, and the existing shell does not reload z-link.sh.
# Do not activate just one part of this native generation with a partial restart.
log "REBOOT REQUIRED: reboot the adapter before using this native package"
exit 0
