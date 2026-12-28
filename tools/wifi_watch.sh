# The receiver intentionally disables an idle AP. An alive hostapd can
# legitimately be DISABLED or scanning. Never restart it in either state.
zq_misses=0
zq_delay=1
while true; do
    if hostapd_cli -i wlan0 ping 2>/dev/null | grep -q '^PONG$' ||
       pidof hostapd >/dev/null 2>&1 || pidof hostapd-airplay >/dev/null 2>&1; then
        zq_misses=0
        zq_delay=1
        sleep 2
        continue
    fi
    # If pidof is missing, retain a process check before starting any daemon.
    if ! command -v pidof >/dev/null 2>&1 &&
       ps -ef | grep -E '[h]ostapd(-airplay)? .*hostapd.conf' >/dev/null; then
        sleep 2
        continue
    fi
    zq_misses=$((zq_misses+1))
    if [ "$zq_misses" -ge 2 ] && [ -s /dev/hostapd.conf ]; then
        if [ "$(cat /data/local/tmp/local_apple 2>/dev/null)" = 32 ]; then
            hostapd-airplay -B /dev/hostapd.conf
        else
            hostapd -B /dev/hostapd.conf
        fi
        zq_misses=0
        if [ "$zq_delay" -lt 8 ]; then zq_delay=$((zq_delay*2)); fi
    fi
    sleep "$zq_delay"
done
