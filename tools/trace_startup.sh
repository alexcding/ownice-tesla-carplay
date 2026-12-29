# One bounded, asynchronous sample per boot. Record elapsed time and counts
# only. Never export a station address, peer address or phone identifier.
(
    trace=/usr/z-loader/zjinnova/web/zq-startup.txt
    read -r now _ < /proc/uptime || exit 0
    early=0; [ -f /dev/zq-bt-early ] && early=1
    retry=stock
    for pid in $(pidof gocsdk 2>/dev/null); do
        if [ "$(readlink /proc/"$pid"/exe 2>/dev/null)" = /run/zq-bt/gocsdk ]; then retry=1; fi
    done
    echo "$now launcher early_bt=$early bt_retry=$retry" > "$trace" || exit 0
    previous=
    count=0
    while [ "$count" -lt 120 ]; do
        bt=waiting
        if [ -c /dev/goc_serial ]; then bt=serial
        elif pidof gocsdk >/dev/null 2>&1; then bt=process
        fi
        link=0
        pidof z-link >/dev/null 2>&1 && link=1
        sta=0
        hostapd_cli -i wlan0 all_sta 2>/dev/null | grep -q '\[ASSOC\]' && sta=1
        # A browser may also be on the AP. Count non-web connections to
        # local services separately. USB forwards use the loopback address.
        sockets=$(awk '
            $4 == "0A" && $2 ~ /:2398$/ {ctrl=1}
            $4 == "01" && $2 ~ /:232A$/ {page=1}
            $4 == "01" && $2 ~ /:138A$/ {video=1}
            $4 == "01" && $2 !~ /:(0050|01BB|232A|2398|138A|13F8|1B5A|1BC8)$/ {
                if ($3 ~ /^..030303:/) v4++
                if ($3 ~ /^....80FE/) v6++
            }
            END {printf "ctrl=%d page=%d video=%d ap4=%d ll6=%d", ctrl,page,video,v4,v6}
        ' /proc/net/tcp /proc/net/tcp6 2>/dev/null)
        sender=0
        pidof z-tesla >/dev/null 2>&1 && sender=1
        mdns=0
        grep -q ":14E9 " /proc/net/udp && mdns=1
        state="bt=$bt sender=$sender mdns=$mdns link=$link sta=$sta $sockets"
        if [ "$state" != "$previous" ]; then
            read -r now _ < /proc/uptime || break
            echo "$now $state" >> "$trace"
            previous=$state
        fi
        count=$((count+1))
        usleep 250000 2>/dev/null || break
    done
) </dev/null >/dev/null 2>&1 &
