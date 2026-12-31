"""Read storage headroom before staging the bounded browser log."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from trial import archive,ROOT
OUT=ROOT/'build/probe-log'
BASE='2.9.11-oc28+47d2226d7c4a'
HOME='2.9.11-oc28+afe47addb218'
header='''#!/bin/sh
set -eu
web=/usr/z-loader/zjinnova/web
[ "$(cat /usr/z-loader/zj_hardware)" = BOX_1189B ]
[ "$(head -1 "$web/zq-build.txt")" = '@BASE@' ]
[ "$(head -1 "$web/cast-build.txt")" = '@HOME@' ]
file="$web/zq-audio-space.txt"
[ ! -L "$file" ]
'''.replace('@BASE@',BASE).replace('@HOME@',HOME)
if __name__=='__main__':
    archive('space','''[ ! -e "$file" ]
(set -C; echo "audio space @HOME@" > "$file")
{
  awk '$1=="MemAvailable:" || $1=="MemTotal:" {print $1,$2}' /proc/meminfo
  for path in /run /misc /etc/init.d "$web";do
    df -k "$path" | awk -v site="$path" 'END {print site,"available KiB",$(NF-2)}'
  done
  ls /etc/init.d | grep '^S[0-9]' |tail -10
  echo complete
} >> "$file"
'''.replace('@HOME@',HOME),header=header,folder=OUT)
    archive('remove-space','''[ "$(head -1 "$file")" = "audio space @HOME@" ]
rm -f "$file"
'''.replace('@HOME@',HOME),header=header,folder=OUT)
