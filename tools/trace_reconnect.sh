# The launcher calls this only after a clean receiver exit. Keep the observer
# out of the restart path and the report free of addresses and device IDs.
zq_trials=0
zq_trace_file=/usr/z-loader/zjinnova/web/zq-reconnect.txt
echo "receiver restarts" > "$zq_trace_file" || zq_trials=4
zq_trace_reconnect() {
    [ "$zq_trials" -lt 4 ] || return 0
    zq_trials=$((zq_trials+1))
    (
        command -v usleep >/dev/null 2>&1 || exit 0
        read -r now _ < /proc/uptime || exit 0
        echo "$now exit=$zq_trials delay=$delay" >> "$zq_trace_file" || exit 0
        previous=
        count=0
        while [ "$count" -lt 100 ]; do
            # 50888 is the loopback receiver control socket. Ignore the
            # browser's HTTP, control, video and audio connections.
            state=$(awk '
                $2 ~ /:C6C8$/ {
                    if ($4 == "0A") listen=1
                    if ($4 == "01" && $3 ~ /^0100007F:/) localctrl=1
                }
                $2 !~ /:(0050|01BB|232A|2398|138A|13F8|1B5A|1BC8)$/ {
                    if ($4=="01" && $3 ~ /^..030303:/) ap++
                    if ($3 ~ /^....80FE/) {
                        if ($4=="01") ll++
                        if ($4=="02") syn++
                    }
                }
                END {printf "listen=%d local=%d ap4=%d ll6=%d syn6=%d",listen,localctrl,ap,ll,syn}
            ' /proc/net/tcp /proc/net/tcp6 2>/dev/null) || break
            stations=$(hostapd_cli -i wlan0 all_sta 2>/dev/null | grep -c '\[ASSOC\]')
            link=0
            pidof z-link >/dev/null 2>&1 && link=1
            state="link=$link sta=$stations $state"
            if [ "$state" != "$previous" ]; then
                read -r now _ < /proc/uptime || break
                echo "$now trial=$zq_trials $state" >> "$zq_trace_file" || break
                previous=$state
            fi
            count=$((count+1))
            usleep 200000 || break
        done
    ) </dev/null >/dev/null 2>&1 &
}
