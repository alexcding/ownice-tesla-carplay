"""Reversible bounded field trial. No change to the projection receiver."""
import hashlib, subprocess, sys, time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from log_space import BASE,HOME as PRIOR,OUT,ROOT,header
from trial import archive
from routes import once

HOME="2.9.11-oc28+77ffb907d4f7"
def sha(b):
    return hashlib.sha256(b).hexdigest()
logger=(OUT/'logger').read_bytes()
if sha(logger)!='78e891c1c5555de2666945a8ecc0f7e2bb43bcdca67b32b9c2a88b9c51b6ff71':
    raise ValueError('Unexpected ARM build')
epoch=int(sys.argv[1]) if len(sys.argv)>1 else int(time.time())
boot=(ROOT/'tools/native/probelog/start.sh').read_text()
for token,value in [('@BASE@',BASE),('@HOME@',HOME),('@EPOCH@',str(epoch))]:
    boot=once(boot,token,value)
subprocess.run(['sh','-n'],input=boot.encode(),check=True)
head=once(header,PRIOR,HOME)+'''
dir=/usr/z-loader/ownice-audio-log
init=/etc/init.d/S99zq-audio-log
pin="$web/zq-audio-log.json"
state="$web/zq-audio-log-status.txt"
[ ! -L "$dir" ] && [ ! -L "$init" ] && [ ! -L "$state" ] || exit 1
digest() { sha256sum "$1" | awk '{print $1}'; }
'''
check='''
[ "$(digest "$dir/logger")" = "@BIN@" ]
[ "$(digest "$init")" = "@SCRIPT@" ]
[ "$(readlink "$pin")" = "/run/ownice-audio-log.json" ]
[ -f "$dir/events" ] && [ ! -L "$dir/events" ] || exit 1
'''
install='''
for f in "$dir" "$init" "$pin" "$state" /run/ownice-audio-log.pid /run/ownice-audio-log.json; do
  [ ! -e "$f" ] && [ ! -L "$f" ] || exit 1
done
[ "$(head -1 "$file")" = "audio space @PRIOR@" ]
[ "$(digest payload/logger)" = "@BIN@" ]
[ "$(digest payload/start)" = "@SCRIPT@" ]
[ "$(df -k "$web" | awk 'END{print $(NF-2)}')" -ge 24000 ]
[ "$(awk '$1=="MemAvailable:"{print $2}' /proc/meminfo)" -ge 14000 ]
mkdir "$dir"
chmod 755 "$dir"
cp payload/logger "$dir/logger"
chmod 755 "$dir/logger"
echo 6 > "$dir/starts"
: > "$dir/events"
chmod 600 "$dir/events"
chown 65534:65534 "$dir/events"
ln -s /run/ownice-audio-log.json "$pin"
cp payload/start "$init"
chmod 755 "$init"
'''+check+'''
echo "trial @BIN@" > "$state"
"$init" trial
sleep 3
pid=$(cat /run/ownice-audio-log.pid)
if [ -s "$pin" ] && [ "$(readlink "/proc/$pid/exe")" = "$dir/logger" ]; then
  echo ready >> "$state"
  awk '/^VmRSS:|^Uid:/{print $1,$2}' "/proc/$pid/status" >> "$state"
  awk '/^MemAvailable:/{print $1,$2}' /proc/meminfo >> "$state"
  rm -f "$file"
else
  echo "start failed" >> "$state"
  exit 1
fi
'''
# Export only the fixed bounded log on an owner-initiated USB collection.
export='''
[ ! -e "$web/zq-audio-snapshot.txt" ] && [ ! -L "$web/zq-audio-snapshot.txt" ] || exit 1
head -c 196608 "$dir/events" > "$web/zq-audio-snapshot.txt"
'''
clear='''
[ -f "$web/zq-audio-snapshot.txt" ] && [ ! -L "$web/zq-audio-snapshot.txt" ] || exit 1
rm -f "$web/zq-audio-snapshot.txt"
'''
remove='''
if [ -s /run/ownice-audio-log.pid ]; then
  pid=$(cat /run/ownice-audio-log.pid)
  case "$pid" in ''|*[!0-9]*) exit 1;; esac
  if [ "$(readlink "/proc/$pid/exe")" = "$dir/logger" ]; then
    kill "$pid"
    sleep 1
  fi
fi
[ ! -e "$dir/events.saved" ]
rm -f "$init" "$pin" "$dir/logger" "$dir/starts" "$state" /run/ownice-audio-log.pid /run/ownice-audio-log.json
# Preserve the owner's diagnostic data privately.
chown 0:0 "$dir/events"
mv "$dir/events" "$dir/events.saved"
'''
for name,script in [('install',install),('export',check+export),('clear-export',check+clear),('remove',check+remove)]:
    script=script.replace('@BIN@',sha(logger)).replace('@SCRIPT@',sha(boot.encode())).replace('@PRIOR@',PRIOR)
    files={'payload/start':boot.encode(),'payload/logger':logger} if name=='install' else {}
    archive(name,script,files,header=head,folder=OUT)
print('epoch',epoch)
