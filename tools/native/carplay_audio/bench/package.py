"""A short-lived unprivileged benchmark on BOX_1189B. Never uploads."""
from pathlib import Path
import hashlib,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[3]/'cast_device'))
from trial import archive,ROOT
from routes import once
from log_space import header,HOME
out=ROOT/'build/carplay-audio/bench'
files={n:(out/n).read_bytes() for n in ['run','fixture.bin']}
assert files['run'][:6]==b'\x7fELF\x01\x01' and files['run'][18:20]==b'\x28\0'
guards=''.join(f'[ "$(sha256sum {n} | cut -d" " -f1)" = "{hashlib.sha256(b).hexdigest()}" ]\n' for n,b in files.items())
tag=hashlib.sha256(guards.encode()).hexdigest()[:12]
prefix=once(header,HOME,"2.9.11-oc28+b765834c8e9d")+f'''
result="$web/audio-bench-{tag}.txt"
dir=/run/ownice-bench-{tag}
[ ! -L "$result" ] && [ ! -L "$dir" ] || exit 1
'''
test='''
[ ! -e "$result" ] && [ ! -e "$dir" ] || exit 1
[ -f run ] && [ -f fixture.bin ] && [ ! -L run ] && [ ! -L fixture.bin ] || exit 1
'''+guards+'''
mkdir "$dir"
cleanup(){ rm -f "$dir/run" "$dir/fixture.bin"; rmdir "$dir"; }
trap cleanup EXIT
chmod 755 "$dir"
mv run fixture.bin "$dir/"
cd "$dir"
chmod 755 run
chmod 644 fixture.bin
'''+guards+'''
(set -C; echo 'benchmark @TAG@' > "$result")
(
 trap '' HUP
 trap cleanup EXIT
 sleep 2
 available=$(awk '$1=="MemAvailable:" {print $2}' /proc/meminfo)
 echo "available-kib $available" >> "$result"
 [ "$available" -gt 13000 ] || { echo low-memory >> "$result"; exit 1; }
 ulimit -c 0
 ulimit -t 12
 ./run >> "$result" 2>&1 && echo complete >> "$result" || echo failed >> "$result"
) </dev/null >/dev/null 2>&1 &
trap - EXIT
'''.replace('@TAG@',tag)
remove='''
[ -f "$result" ] && [ "$(head -1 "$result")" = 'benchmark @TAG@' ] && [ ! -e "$dir" ] || exit 1
rm -f "$result"
'''.replace('@TAG@',tag)
for name,body,data in [('bench',test,files),('clean',remove,{})]:
    archive(name+'-'+tag,body,data,header=prefix,folder=out)
