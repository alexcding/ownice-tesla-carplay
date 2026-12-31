#!/bin/sh
# Six starts after installation, no change to the projection process.
case "${1:-start}" in start|trial) ;; *) exit 0;; esac
dir=/usr/z-loader/ownice-audio-log
web=/usr/z-loader/zjinnova/web
[ "$(head -1 "$web/zq-build.txt")" = "@BASE@" ] || exit 0
[ "$(head -1 "$web/cast-build.txt")" = "@HOME@" ] || exit 0
cd "$dir" || exit 0
[ -f events ] && [ ! -L events ] || exit 0
[ -x logger ] && [ ! -L logger ] || exit 0
if [ -s /run/ownice-audio-log.pid ]; then
  pid=$(cat /run/ownice-audio-log.pid)
  [ "$(readlink "/proc/$pid/exe")" != "$dir/logger" ] || exit 0
fi
if [ "${1:-start}" = start ]; then
  left=$(cat starts)
  case "$left" in 1|2|3|4|5|6) ;; *) exit 0;; esac
  echo $((left-1)) > starts || exit 0
  state="$web/zq-audio-log-status.txt"
  [ -f "$state" ] && [ ! -L "$state" ] || exit 0
  echo "boot $left prior event bytes $(wc -c < events)" >> "$state"
fi
(
  trap '' HUP
  # Defer work until Wi-Fi comes up and foreground services are loaded.
  if [ "${1:-start}" = start ]; then sleep 8; fi
  [ "$(awk '$1=="MemAvailable:" {print $2}' /proc/meminfo)" -ge 11000 ] || {
    [ -z "${state:-}" ] || echo "boot $left low memory" >> "$state"
    exit 0
  }
  pin=/run/ownice-audio-log.json
  [ ! -L "$pin" ] || exit 0
  : > "$pin" || exit 0
  chown 65534:65534 "$pin" || exit 0
  chmod 644 "$pin" || exit 0
  export GOMAXPROCS=1 GOMEMLIMIT=5MiB GOGC=50
  exec "$dir/logger" @EPOCH@
) </dev/null >/dev/null 2>&1 &
pid=$!
echo "$pid" >/run/ownice-audio-log.pid
if [ "${1:-start}" = start ]; then
  (
    trap '' HUP
    sleep 12
    for n in 1 2 3 4 5 6 7 8 9 10; do
      [ "$(readlink "/proc/$pid/exe")" = "$dir/logger" ] || break
      if [ -s /run/ownice-audio-log.json ]; then
        echo "boot $left recorder ready" >> "$state"
        exit 0
      fi
      sleep 10
    done
    echo "boot $left recorder unavailable" >> "$state"
  ) </dev/null >/dev/null 2>&1 &
fi
exit 0
