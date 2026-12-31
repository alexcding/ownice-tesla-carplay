"""Bounded read-only inspection of the recorder's startup and event file."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from log_space import header,OUT,HOME
from trial import archive
from routes import once

prefix=once(header,HOME,'2.9.11-oc28+77ffb907d4f7')+'''
dir=/usr/z-loader/ownice-audio-log
report="$web/zq-audio-inspect.txt"
[ ! -L "$dir" ] && [ ! -L "$report" ] || exit 1
[ "$(head -1 "$web/zq-audio-log-status.txt")" = "trial 78e891c1c5555de2666945a8ecc0f7e2bb43bcdca67b32b9c2a88b9c51b6ff71" ]
'''
script='''
[ ! -e "$report" ]
[ -f "$dir/events" ] && [ ! -L "$dir/events" ] || exit 1
(set -C; echo "audio recorder status 77ffb907d4f7" > "$report")
{
  echo "starts remaining $(cat "$dir/starts")"
  echo "event bytes $(wc -c < "$dir/events")"
  echo "event lines $(wc -l < "$dir/events")"
  echo "uptime $(cut -d' ' -f1 /proc/uptime)"
  pid=$(cat /run/ownice-audio-log.pid 2>/dev/null || true)
  case "$pid" in ''|*[!0-9]*) echo "no pid";;
    *) if [ "$(readlink "/proc/$pid/exe")" = "$dir/logger" ]; then
         echo "recorder running"
         awk '/^VmRSS:|^Uid:/{print $1,$2}' "/proc/$pid/status"
       else echo "recorder stopped"; fi ;;
  esac
  awk '$2=="03030303:4BF9"{print "UDP bound"}' /proc/net/udp
  echo "complete"
} >> "$report"
'''
clear='''
[ -f "$report" ]
[ "$(head -1 "$report")" = "audio recorder status 77ffb907d4f7" ]
rm -f "$report"
'''
if __name__=="__main__":
    archive('status',script,header=prefix,folder=OUT)
    archive('clear-status',clear,header=prefix,folder=OUT)
