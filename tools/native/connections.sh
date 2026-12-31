#!/bin/sh
# Independent of projection. Only public, bounded numeric status fields.
[ "${1:-start}" = start ] || exit 0
web=/usr/z-loader/zjinnova/web
[ "$(head -1 "$web/zq-build.txt")" = "@BUILD@" ] || exit 0
[ "$(head -1 "$web/cast-build.txt")" = "@BUILD@" ] || exit 0
mkdir /run/zq-connections || exit 0
(
  trap '' HUP
  cd /run/zq-connections || exit 0
  umask 022
  : > clear
  chown 65534:65534 clear || exit 1
  file=$web/connection-history.txt
  [ ! -L "$file" ] && [ ! -L "$file.tmp" ] || exit 1
  read -r boot < /proc/sys/kernel/random/boot_id || exit 1
  boot=${boot%%-*}
  previous=
  last_exit=$(wc -l < "$web/zq-native.txt")
  code=-
  sleep 6
  while :; do
    read -r now rest < /proc/uptime || break
    bt=0; pidof gocsdk >/dev/null && bt=1
    if [ "$bt" = 1 ] && [ -c /dev/goc_serial ]; then bt=2; fi
    link=0; pidof z-link >/dev/null && link=1
    sender=0; pidof z-tesla >/dev/null && sender=1
    ap=$(hostapd_cli -i wlan0 status | awk -F= '
      $1=="state"{state=($2=="ENABLED"?1:0)}
      $1=="channel"{ch=$2+0}
      $1=="num_sta[0]"{n=$2+0}
      END{printf "%d %d %d",state==""?-1:state,ch,n==""?-1:n}')
    size=$(awk 'NR==1 && NF==3 && $1$2 !~ /[^0-9a-f]/ {print $1,$2}' "$web/zq-video-size.txt")
    area=$(awk 'NR==1 && NF==3 && $3 !~ /[^0-9a-f]/ {print $3}' "$web/zq-video-area.txt")
    count=$(wc -l < "$web/zq-native.txt")
    code=-
    if [ "$count" -gt "$last_exit" ]; then
      code=$(awk -v start="$last_exit" 'NR>start && /watchdog: z-link status=[0-9]+ / {sub(/^.*status=/,"");exitcode=$1}
        END {print exitcode==""?"-":exitcode}' "$web/zq-native.txt")
      last_exit=$count
    fi
    state="$bt $link $sender $ap ${size:-0 0} ${area:-0}"
    if [ -s clear ]; then
      : > "$file.tmp" && mv -f "$file.tmp" "$file" && sync && : > clear
      previous=$state
    elif [ "$previous" != "$state" ] || [ "$code" != - ]; then
      { if [ -f "$file" ]; then tail -n 63 "$file" || exit 1; fi
        echo "$boot ${now%%.*} $state $code"
      } > "$file.tmp" && mv -f "$file.tmp" "$file" && sync && previous=$state
    fi
    sleep 8
  done
) </dev/null >/dev/null 2>&1 &
exit 0
