#!/bin/sh
# rcS runs S41 after network setup. Only the paired script can accept this
# argument. Reverting wlan-softap.sh leaves this launcher inert.
[ "$1" = start ] || exit 0
ap=/etc/wlan-softap.sh
[ -x "$ap" ] && grep -q '^# zq-early-ap-v1$' "$ap" || exit 0
[ -r /sys/bus/sdio/devices/mmc1:0001:1/device ] || exit 0
[ -r /etc/model ] && [ -d /var/run ] && [ -d /dev ] || exit 0
[ "$(cat /usr/z-loader/zj_hardware 2>/dev/null)" = BOX_1189B ] || exit 0
[ "$(cat /usr/z-loader/country 2>/dev/null)" = CA ] || exit 0
[ "$(cat /usr/z-loader/wifi-channel 2>/dev/null)" = 44 ] || exit 0
[ "$(cat /usr/z-loader/wifi-channel-mode 2>/dev/null)" = 44 ] || exit 0
[ ! -e /usr/z-loader/zq-boot-ht40-pending ] || exit 0
# /dev is per boot. If the job cannot be launched, let rcS run it normally.
mkdir /dev/zq-ap-start 2>/dev/null || exit 0
"$ap" --zq-early &
echo "$!" > /dev/zq-ap-start/pid
exit 0
