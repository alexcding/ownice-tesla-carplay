"""Offline, opt-in AP startup experiments for the owner's 2.9.11 T3."""
import hashlib
from pathlib import Path

EARLY_PATH = "etc/init.d/S41zq-wifi"


def early_launcher():
    return Path(__file__).with_name("wifi_early.sh").read_text()


def watchdog(stock):
    if hashlib.sha256(stock.encode()).hexdigest() != "4bd7f8f8b92eccb1880f48d4c32ae86484be56145a7468b32d9f6ab2f64d555c":
        raise ValueError("unknown Wi-Fi watchdog")
    return [("monitor hostapd without changing owner settings", stock,
             "#!/bin/sh\n" + Path(__file__).with_name("wifi_watch.sh").read_text(), 1)]


# The normal rcS invocation is a barrier. Do not run a second copy over
# an early worker, even if it is slow. USB and the receiver can still start.
JOIN = '''# zq-early-ap-v1
zq_stage=normal
zq_dir=/dev/zq-ap-start
if [ "$1" = --zq-early ]; then
    zq_stage=early
    : > "$zq_dir/started" || exit 1
    trap ': > "$zq_dir/done"' EXIT
elif [ -f "$zq_dir/pid" ]; then
    read -r zq_pid < "$zq_dir/pid"
    read -r zq_join _ < /proc/uptime
    echo "$zq_join" > "$zq_dir/join"
    zq_n=0
    while [ ! -e "$zq_dir/done" ] && kill -0 "$zq_pid" 2>/dev/null; do
        [ "$zq_n" -lt 200 ] || exit 1
        if usleep 50000 2>/dev/null; then
            zq_n=$((zq_n+1))
        else
            sleep 1
            zq_n=$((zq_n+20))
        fi
    done
    [ ! -f "$zq_dir/started" ] || exit 0
fi
'''

# Use only the stock RTL8821CS module. Its initial channel defaults to 1.
# Only seed the module with the exact settings already chosen by the owner.
LOAD = '\tinsmod /lib/modules/5.4.61/8821cs.ko ifname=wlan0 if2name=p2p0\n'
EARLY_LOAD = '''    if [ "$country_code" != CA ]; then
        zq_seed=region
    elif [ "$(cat /usr/z-loader/wifi-channel)" != 44 ] ||
         [ "$(cat /usr/z-loader/wifi-channel-mode)" != 44 ]; then
        zq_seed=channel
    elif [ -e "$zq_guard" ]; then
        zq_seed=guard
    elif ! mkdir "$zq_guard" || ! sync; then
        zq_seed=storage
    elif insmod /lib/modules/5.4.61/8821cs.ko ifname=wlan0 if2name=p2p0 rtw_country_code=CA rtw_channel=44; then
        zq_seed=44
    else
        zq_seed=rejected
    fi
    if [ "$zq_seed" != 44 ]; then
''' + LOAD + '''    fi
'''

# Linux 5.4 nl80211 accepts a preset on an AP interface, not a station.
# Do this while wlan0 is still down, before the vendor brings it up.
AP_MODE = '''if [ "$zq_seed" = 44 ]; then
    iw dev wlan0 set type __ap >/dev/null 2>&1
    zq_type=$?
fi
'''

# A power cycle after a failed trial must use the normal startup sequence.
# A successful trial may be repeated. Never reconfigure the running AP.
CONFIRM = '''    if [ "$zq_seed" = 44 ]; then
        zq_n=0
        while [ "$zq_n" -lt 60 ]; do
            zq_n=$((zq_n+1))
            zq_state=$(hostapd_cli -i wlan0 status 2>/dev/null)
            if echo "$zq_state" | grep -q '^state=ENABLED$'; then
                echo "$zq_state" | grep -q '^channel=44$' || break
                echo "$zq_state" | grep -q '^secondary_channel=1$' || break
                if hostapd_cli -i wlan0 all_sta 2>/dev/null | grep -q '\\[ASSOC\\]'; then
                    if rmdir "$zq_guard"; then
                        echo 'associated=1 guard=clear' >> "$zq_report"
                        zq_capture >> "$zq_report"
                    fi
                    break
                fi
            fi
            sleep 2
        done
    fi
'''
PRESET = '''if [ "$zq_type" = 0 ] && [ "$wifi_channel" = 44 ] && [ "$ht40_mode" = HT40+ ]; then
    iw dev wlan0 set channel 44 HT40+ >/dev/null 2>&1
    zq_preset=$?
fi
'''
# No extra delay when ready. Limit fast polling to the first second of
# each wait and use the vendor interval if BusyBox lacks usleep.
WAIT = '''zq_pause() {
    if [ "$1" -gt 15 ]; then
        echo "timeout=$2" > /usr/z-loader/zjinnova/web/zq-wifi-boot.txt
        exit 1
    fi
    if [ "$1" -le 10 ] && command -v usleep >/dev/null 2>&1 && usleep 100000; then
        return 0
    fi
    sleep 1
}
'''
IP = '    ip=`ifconfig wlan0 | grep "inet addr" | cut -f 2 -d ":" | cut -f 1 -d " "`\n\n    echo $ip\n\n    if [[ $ip == "3."* ]]'
FAST = [
    ("poll the radio readiness file", "    if [ ! -f $country_path ]; then\n        sleep 1",
     "    if [ ! -f $country_path ]; then\n        zq_radio_waits=$((zq_radio_waits+1))\n        zq_pause $zq_radio_waits radio", 1),
    ("check the assigned address without a grep and two cut processes", IP,
     '''    case "$(ifconfig wlan0)" in
        *"inet addr:3."*|*"inet 3.3.3.3"*) zq_ok=1 ;;
        *) zq_ok=0 ;;
    esac
    if [ "$zq_ok" = 1 ]''', 1),
    ("retry address assignment promptly", "        sleep 1\n\tifconfig wlan0",
     "        zq_addr_waits=$((zq_addr_waits+1))\n        zq_pause $zq_addr_waits address\n\tifconfig wlan0", 1),
    # Keep cp and in-place editing so the runtime config retains stock permissions.
    ("prepare 5 GHz config", 'sed -i "s/channel=149/channel=${wifi_channel}/g" /dev/hostapd.conf',
     'zq_band=a', 1),
    ("select 2.4 GHz", 'sed -i "s/hw_mode=a/hw_mode=g/g" /dev/hostapd.conf', 'zq_band=g', 1),
    ("defer HT direction", 'sed -i "s/HT40+/${ht40_mode}/g" /dev/hostapd.conf', '', 1),
    ("edit the runtime AP config in one pass", 'sed -i "s/SNTron_5G/${MODEL}-${SERIAL}/g" /dev/hostapd.conf',
     'sed -i "s/channel=149/channel=${wifi_channel}/g;s/hw_mode=a/hw_mode=$zq_band/g;'
     's/HT40+/${ht40_mode}/g;s/SNTron_5G/${MODEL}-${SERIAL}/g" /dev/hostapd.conf', 1),
]

# Capture only boot timings and channel facts. Sample off the
# rcS critical path. The first sample can predate hostapd becoming ready.
REPORT = '''read -r zq_dhcp _ < /proc/uptime
(
    zq_capture() {
        read -r zq_now _ < /proc/uptime
        echo "sample=$zq_now"
        hostapd_cli -i wlan0 status 2>/dev/null | grep -E '^(state=[A-Z_]+|channel=[0-9]+|secondary_channel=-?[0-9]+)$'
        iw dev wlan0 info 2>/dev/null | grep -E '^[[:space:]]*channel [0-9]+ .*width:'
    }
    zq_initial=$(zq_capture)
    zq_enabled=unknown
    zq_n=0
    while [ "$zq_n" -lt 16 ]; do
        if hostapd_cli -i wlan0 status 2>/dev/null | grep -q '^state=ENABLED$'; then
            read -r zq_enabled _ < /proc/uptime
            break
        fi
        zq_n=$((zq_n+1))
        usleep 150000 2>/dev/null || break
    done
    case "$(cat /usr/z-loader/first_boot)" in
        0) zq_first=0 ;;
        1) zq_first=1 ;;
        *) zq_first=unknown ;;
    esac
    sleep 1
    zq_report=/usr/z-loader/zjinnova/web/zq-wifi-boot.txt
    {
        echo "stage=${zq_stage:-normal} join=$(cat /dev/zq-ap-start/join 2>/dev/null) enabled=$zq_enabled dhcp_rc=$zq_dhcp_rc"
        echo "seed=$zq_seed type_rc=$zq_type preset_rc=$zq_preset first_boot=$zq_first"
        echo "start=$zq_start driver_return=$zq_module radio=$zq_radio address=$zq_address hostapd_start=$zq_host hostapd_return=$zq_ap dhcp_return=$zq_dhcp"
        echo "radio_waits=$zq_radio_waits address_waits=$zq_addr_waits"
        echo "$zq_initial"
        zq_capture
    } > "$zq_report"
    sleep 15
    zq_capture >> "$zq_report"
'''


def patches(fast, ht40):
    init = 'zq_seed=stock\nzq_type=skip\nzq_preset=skip\nzq_radio_waits=0\nzq_addr_waits=0\nread -r zq_start _ < /proc/uptime\n'
    if ht40:
        init += 'zq_guard=/usr/z-loader/zq-boot-ht40-pending\n'
    if fast and ht40:
        init += JOIN
    result = [("track AP boot", "#!/bin/sh\n", "#!/bin/sh\n" + init + (WAIT if fast else ""), 1)]
    if ht40:
        result.append(("seed the stock module before wlan0 comes up", LOAD, EARLY_LOAD, 1))
        country = 'echo $country_code>$country_path\n'
        result.append(("prepare AP mode before ifconfig", country, country + AP_MODE, 1))
        result.append(("request HT40+ only before starting hostapd", "#start hostapd", PRESET + "#start hostapd", 1))
        # A normal (first_boot=0) startup sleeps and disables the AP just
        # after its scan. Avoid that cycle only on the fixed-channel trial.
        result.append(("keep the initial AP running for the fixed-channel trial",
                       'if [ $first_boot == "0" ]; then',
                       'if [ "$first_boot" = 0 ] && [ "$zq_seed" != 44 ]; then', 1))
    if fast:
        result.extend(FAST)
    for anchor, label in [("#wait for wlan ready", "module"), ("echo $country_code>$country_path", "radio"),
                          ("source /etc/model", "address"), ("#start hostapd", "host"), ("#start udhcpd", "ap")]:
        result.append(("time " + label, anchor, "read -r zq_" + label + " _ < /proc/uptime\n" + anchor, 1))
    dhcp = "udhcpd /etc/udhcpd.conf\n"
    report = REPORT + (CONFIRM if ht40 else "") + ") &\n"
    result.append(("publish boot sample", dhcp, dhcp + "zq_dhcp_rc=$?\n" + report, 1))
    return result
