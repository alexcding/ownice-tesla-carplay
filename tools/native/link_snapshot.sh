    # Aggregate only. No addresses, phone names or traffic contents.
    usb=0
    for state_file in /sys/class/udc/*/state /sys/class/android_usb/android0/state; do
      [ -r "$state_file" ] || continue
      read -r value < "$state_file" || continue
      case "$value" in
        CONFIGURED|configured) usb=2; break ;;
        suspended|SUSPENDED) usb=3 ;;
        DISCONNECTED|"not attached"|attached|powered|default|addressed|CONNECTED) usb=1 ;;
      esac
    done
    # Observe a transport, never infer a paired phone from the Wi-Fi count.
    # Low RAM is bucketed with hysteresis to limit writes during playback.
    set -- $(awk -v low="$low" '
      FILENAME=="/proc/meminfo" && $1=="MemAvailable:" {
        if($2<13000)low=1; else if($2>=15500)low=0
      }
      FILENAME=="/proc/net/tcp6" && $4=="01" && $3 ~ /^....80FE/ {ll=1}
      FILENAME ~ /\/tcp6?$/ && $4=="01" && $2 ~ /:232A$/ {display=1}
      END{print low+0,ll+0,display+0}' /proc/meminfo /proc/net/tcp /proc/net/tcp6)
    low=${1:-0}
    trial=0
    [ -e /run/zq-bt/verified ] && trial=1
    state="$state $usb $low ${2:-0} ${3:-0} $trial"
