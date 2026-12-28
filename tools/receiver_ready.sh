# zq-early-bt-v1
# z-tesla may only open its browser sockets *after* z-link starts.
# On the tested board require the local services and mDNS, not a browser.
zq_start_projection() {
    if [ "$(cat /usr/z-loader/zj_hardware 2>/dev/null)" != BOX_1189B ] ||
       ! command -v usleep >/dev/null 2>&1; then
        zq_wait_receiver
        return
    fi
    zq_ticks=0
    while [ "$zq_ticks" -lt 12 ]; do
        usleep 250000 || { zq_wait_receiver; return; }
        zq_ticks=$((zq_ticks+1))
        if [ -c /dev/goc_serial ] && pidof z-tesla >/dev/null 2>&1 &&
           awk '$2 ~ /:14E9$/ && $4 == "07" {ok=1} END {exit !ok}' /proc/net/udp 2>/dev/null; then
            return
        fi
        if [ "$zq_ticks" -ge 4 ] && zq_listening; then return; fi
    done
}
zq_start_projection
