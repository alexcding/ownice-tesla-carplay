#!/bin/sh
# Independent of projection startup. Everything writable by the receiver lives in RAM.
case "${1:-start}" in start|trial) ;; *) exit 0;; esac
app=/usr/z-loader/ownice-cast
web=/usr/z-loader/zjinnova/web
home=@HOME@
run=/run/ownice-cast-trial
[ "$(cat /usr/z-loader/zj_hardware)" = BOX_1189B ] || exit 0
[ -f /misc/zq-native/active ] || exit 0
[ "$(head -1 "$web/cast-build.txt")" = "$home" ] || exit 0
[ "$(readlink "$web/cast-dlna.json")" = "$run/dlna.json" ] || exit 0
[ -x "$app/dlna" ] && [ ! -L "$app/dlna" ] || exit 0
mkdir "$run" || exit 0
chmod 755 "$run" || exit 0
cd "$run" || exit 0
(
  trap '' HUP
  umask 022
  echo "starting @ARM@" > status
  if [ "${1:-start}" = start ]; then sleep 9; fi
  verify() { [ "$(sha256sum "$1" | awk '{print $1}')" = "$2" ]; }
  : > dlna.json || exit 1
  chown 65534:65534 dlna.json || exit 1
  chmod 644 dlna.json || exit 1
  export GOMAXPROCS=1 GOMEMLIMIT=6MiB GOGC=50 OWNICE_CAST_TRIAL=1 OWNICE_CAST_BOOT=1
  export SSL_CERT_FILE="$app/roots.pem" CAST_BUILD_TIME=@EPOCH@
  memory() { awk '$1=="MemAvailable:" {print $2}' /proc/meminfo; }
  delay=8
  while :; do
    [ -x "$app/dlna" ] && [ ! -f stop ] || exit 0
    [ -f /misc/zq-native/active ] || exit 0
    [ "$(head -1 "$web/cast-build.txt")" = "$home" ] || exit 0
    available=$(memory)
    if [ "${available:-0}" -ge 13000 ]; then
      # A delayed retry can outlive a receiver update.
      verify "$app/dlna" @ARM@ && verify "$app/roots.pem" @ROOTS@ || exit 1
      echo "starting available KiB $available" > status
      read -r started rest < /proc/uptime
      "$app/dlna" -live -unified -youtube -multicast -bind 3.3.3.3 -peer box-wifi </dev/null >/dev/null 2>&1 &
      pid=$!
      echo "$pid" > pid
      sleep 3
      if [ -s dlna.json ] && kill -0 "$pid" 2>/dev/null; then
        echo "ready available KiB $(memory)" >> status
      fi
      wait "$pid"
      read -r ended rest < /proc/uptime
      if [ $((${ended%%.*} - ${started%%.*})) -ge 60 ]; then delay=8; fi
      : > dlna.json
      echo "stopped" >> status
    else
      echo "low memory" > status
    fi
    [ ! -f stop ] || exit 0
    echo "retry in ${delay}s" >> status
    sleep "$delay"
    if [ "$delay" -lt 64 ]; then delay=$((delay * 2)); fi
  done
) </dev/null >/dev/null 2>&1 &
exit 0
