#!/bin/sh
set -eu
root=${ZQ_ROOT:-}
app="$root/usr/z-loader/ownice-cast"
web="$root/usr/z-loader/zjinnova/web"
run="$root/run/ownice-cast-trial"
init="$root/etc/init.d/S99ownice-cast"
status="$web/ownice-cast.txt"
verify() { [ -f "$1" ] && [ ! -L "$1" ] && [ "$(sha256sum "$1" | awk '{print $1}')" = "$2" ]; }
absent() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
[ "$(cat "$root/usr/z-loader/zj_hardware")" = BOX_1189B ]
[ "$(readlink "$web/cast-dlna.json")" = /run/ownice-cast-trial/dlna.json ]
if [ @ACTION@ = remove ]; then
  verify "$app/dlna" @ARM@
  verify "$app/roots.pem" @ROOTS@
  verify "$init" @INIT@
  [ "$(readlink "$status")" = /run/ownice-cast-trial/status ]
  [ ! -L "$run" ] && [ ! -L "$app" ] || exit 1
  if [ -d "$run" ]; then
    : > "$run/stop"
    if [ -s "$run/pid" ]; then
      pid=$(cat "$run/pid")
      case "$pid" in ''|*[!0-9]*) exit 1;; esac
      [ "$pid" -gt 1 ]
      if [ "$(readlink "$root/proc/$pid/exe" || true)" = "$app/dlna" ]; then
        kill -TERM "$pid"
        sleep 1
        [ "$(readlink "$root/proc/$pid/exe" || true)" != "$app/dlna" ]
      fi
    fi
  fi
  rm "$init" "$status" "$app/dlna" "$app/roots.pem"
  rmdir "$app"
  sync
  exit 0
fi
[ -f "$root/misc/zq-native/active" ]
[ "$(head -1 "$web/zq-build.txt")" = @HOME@ ]
[ "$(head -1 "$web/cast-build.txt")" = @HOME@ ]
verify "$web/cast.html" @PAGE@
verify payload/dlna @ARM@
verify payload/roots.pem @ROOTS@
verify payload/start @INIT@
for p in "$app" "$run" "$init" "$init.new" "$status"; do absent "$p"; done
[ "$(df -k "$web" | awk 'END {print $(NF-2)}')" -ge 24000 ]
[ "$(awk '$1=="MemAvailable:" {print $2}' "$root/proc/meminfo")" -ge 13000 ]
mkdir "$app"
cleanup() {
  rm -f "$init.new" "$init" "$status" "$app/dlna" "$app/roots.pem"
  rmdir "$app"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
cp payload/dlna "$app/dlna"
cp payload/roots.pem "$app/roots.pem"
cp payload/start "$init.new"
chmod 755 "$app" "$app/dlna" "$init.new"
chmod 644 "$app/roots.pem"
verify "$app/dlna" @ARM@
verify "$app/roots.pem" @ROOTS@
verify "$init.new" @INIT@
ln -s /run/ownice-cast-trial/status "$status"
sync
mv "$init.new" "$init"
trap - EXIT INT TERM HUP
sync
if [ -z "$root" ]; then "$init" trial; fi
