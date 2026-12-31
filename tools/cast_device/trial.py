"""Reversible, RAM-only receiver trial for BOX_1189B. Never uploads."""
import hashlib
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'build/live-cast/trial'
ARM=ROOT/'build/live-cast/arm'
BASE='2.9.11-oc28+048238780642'
HOME='2.9.11-oc28+65e66840b221'
CURRENT='2.9.11-oc28+8c0f738131eb'
HEADER='''#!/bin/sh
set -eu
root="${ZQ_ROOT:-}"
web="$root/usr/z-loader/zjinnova/web"
status="$web/cast-trial.txt"
clip="$web/cast-trial.mp4"
dir="$root/run/ownice-cast-trial"
[ "$(cat "$root/usr/z-loader/zj_hardware")" = BOX_1189B ]
[ "$(head -n 1 "$web/zq-build.txt")" = @BASE@ ]
[ "$(head -n 1 "$web/cast-build.txt")" = @HOME@ ]
[ ! -L "$status" ] && [ ! -L "$clip" ] && [ ! -L "$dir" ] || exit 1
'''.replace('@BASE@',BASE).replace('@HOME@',HOME)
CHECK='''[ ! -e "$status" ] && [ ! -e "$dir" ] && [ ! -e "$clip" ] || exit 1
(set -C; echo "Ownice cast preflight @HOME@" > "$status")
{
  awk '$1=="MemAvailable:" || $1=="MemTotal:" {print $1,$2}' "$root/proc/meminfo"
  awk '$2=="/run" || $2=="/tmp" {print $2,$3,$4}' "$root/proc/mounts"
  for path in /run /misc /tmp /usr/z-loader/zjinnova/web; do
    df -k "$root$path" | awk -v site="$path" 'END {print site,"available KiB",$(NF-2)}'
  done
  for tool in sha256sum readlink chmod sleep awk head; do
    command -v "$tool" >/dev/null 2>&1 || echo "missing $tool"
  done
  echo complete
} >> "$status"
'''.replace('@HOME@',HOME)
UNCHECK='''[ "$(head -n 1 "$status")" = "Ownice cast preflight @HOME@" ] || exit 1
rm -f "$status"
'''.replace('@HOME@',HOME)

def archive(name,script,files=None,header=HEADER,folder=OUT):
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/(name+'.zip')
    blobs={'update.sh':(header+script).encode(),**(files or {})}
    with zipfile.ZipFile(path,'w') as z:
        for n,b in blobs.items():
            item=zipfile.ZipInfo(n)
            item.external_attr=(0o755 if n=='update.sh' else 0o644)<<16
            z.writestr(item,b,compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(path) as z:
        assert z.namelist()==list(blobs) and all(z.read(k)==v for k,v in blobs.items())
    subprocess.run(['sh','-n'],input=blobs['update.sh'],check=True)
    print(path.name, path.stat().st_size, hashlib.sha256(path.read_bytes()).hexdigest()[:12])
    return path

def preflight():
    import os
    with tempfile.TemporaryDirectory() as t:
        root=Path(t)
        web=root/'usr/z-loader/zjinnova/web'
        for d in (web, root/'misc',root/'run',root/'tmp',root/'proc'):
            d.mkdir(parents=True)
        (root/'usr/z-loader/zj_hardware').write_text('BOX_1189B')
        (root/'proc/meminfo').write_text('MemAvailable: 51200 kB')
        (root/'proc/mounts').write_text('tmpfs /run tmpfs rw 0 0')
        (web/'zq-build.txt').write_text(BASE)
        (web/'cast-build.txt').write_text(HOME)
        def run(script,ok=True):
            result=subprocess.run(['sh','-c',HEADER+script],env=dict(os.environ,ZQ_ROOT=t))
            assert (result.returncode==0)==ok
        run(CHECK)
        run(CHECK,False)
        assert 'complete' in (web/'cast-trial.txt').read_text()
        run(UNCHECK)
        assert not (web/'cast-trial.txt').exists()
        (web/'cast-build.txt').write_text('other')
        run(CHECK,False)
    archive('preflight',CHECK)
    archive('remove-preflight',UNCHECK)


# Keep the receiver in tmpfs. Only the test clip, public certificate pin
# link and status file live next to the reversible Home update.
SHARED='''pin="$web/cast-dlna.json"
digest() { sha256sum "$1" | awk '{print $1}'; }
memory() { awk '$1=="MemAvailable:" {print $2}' "$root/proc/meminfo"; }
'''
INSTALL='''[ "$(head -n 1 "$status")" = "Ownice cast preflight @HOME@" ]
[ ! -e "$dir" ] && [ ! -e "$clip" ] && [ ! -e "$pin" ] && [ ! -L "$pin" ] || exit 1
[ "$(digest payload/dlna)" = @ARM@ ]
[ "$(digest payload/cast-trial.mp4)" = @CLIP@ ]
[ "$(memory)" -ge 21000 ] || { echo "insufficient memory" >> "$status"; exit 1; }
mkdir "$dir"
chmod 755 "$dir"
echo "Ownice DLNA @ARM@" > "$status"
echo "staging" >> "$status"
cp payload/dlna "$dir/dlna"
chmod 755 "$dir/dlna"
[ "$(digest "$dir/dlna")" = @ARM@ ]
cp payload/cast-trial.mp4 "$clip"
[ "$(digest "$clip")" = @CLIP@ ]
: > "$dir/dlna.json"
chown 65534:65534 "$dir/dlna.json"
chmod 644 "$dir/dlna.json"
echo "starting" >> "$status"
(
  cd "$dir"
  trap '' HUP
  export OWNICE_CAST_TRIAL=1 CAST_BUILD_TIME=@TIME@ GOMEMLIMIT=6MiB GOGC=50 GOMAXPROCS=1
  exec "$dir/dlna" -live -bilibili -multicast -bind 3.3.3.3 -peer box-wifi
) </dev/null >"$dir/log" 2>&1 &
pid=$!
echo "$pid" > "$dir/pid"
sleep 2
if ! kill -0 "$pid" 2>/dev/null || [ ! -s "$dir/dlna.json" ]; then
  echo "start failed" >> "$status"
  head -n 3 "$dir/log" | cut -c1-150 >> "$status"
  exit 1
fi
ln -s "$dir/dlna.json" "$pin"
echo "ready" >> "$status"
echo "available KiB $(memory)" >> "$status"
'''
REMOVE='''[ "$(head -n 1 "$status")" = "Ownice DLNA @ARM@" ]
if [ -e "$pin" ] || [ -L "$pin" ]; then
  [ "$(readlink "$pin")" = "$dir/dlna.json" ]
fi
if [ -e "$clip" ]; then [ "$(digest "$clip")" = @CLIP@ ]; fi
if [ -d "$dir" ]; then
  if [ -e "$dir/dlna" ]; then [ "$(digest "$dir/dlna")" = @ARM@ ]; fi
  if [ -f "$dir/pid" ]; then
    pid=$(cat "$dir/pid")
    case "$pid" in ''|*[!0-9]*) exit 1;; esac
    [ "$pid" -gt 1 ]
    if kill -0 "$pid" 2>/dev/null; then
      [ "$(readlink "/proc/$pid/exe")" = "$dir/dlna" ]
      kill -TERM "$pid"
      sleep 1
      [ ! -e "/proc/$pid/exe" ]
    fi
  fi
  rm -f "$dir/dlna" "$dir/pid" "$dir/dlna.json" "$dir/log"
  rmdir "$dir"
fi
rm -f "$pin" "$clip"
echo "Ownice cast preflight @HOME@" > "$status"
'''

def dlna(unified=False):
    import os, time
    arm=(ARM/'dlna').read_bytes()
    assert arm.startswith(b'\x7fELF\x01\x01') and arm[18:20]==b'\x28\0'
    clip=(OUT/'cast-trial.mp4').read_bytes()
    def render(text):
        return (SHARED+text).replace('@HOME@',HOME).replace('@ARM@',hashlib.sha256(arm).hexdigest()).replace(
            '@CLIP@',hashlib.sha256(clip).hexdigest()).replace('@TIME@',str(int(time.time())))
    header=HEADER
    folder=OUT
    install=render(INSTALL)
    if unified:
        assert HEADER.count(HOME)==1
        header=HEADER.replace(HOME,CURRENT)
        folder=OUT.parent/'unified'
        assert install.count("-live -bilibili ")==1
        install=install.replace("-live -bilibili ","-live -unified ")
    remove=render(REMOVE)
    files={'payload/dlna':arm,'payload/cast-trial.mp4':clip}
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        web=root/'usr/z-loader/zjinnova/web'
        for d in (web,root/'proc',root/'payload',root/'run'):
            d.mkdir(parents=True)
        (root/'usr/z-loader/zj_hardware').write_text('BOX_1189B')
        (web/'zq-build.txt').write_text(BASE)
        (web/'cast-build.txt').write_text(CURRENT if unified else HOME)
        status=web/'cast-trial.txt'
        status.write_text('Ownice cast preflight '+HOME+'\n')
        for path,body in files.items():
            (root/path).write_bytes(body)
        def check(body,ok):
            result=subprocess.run(['sh','-c',header+body],cwd=root,env=dict(os.environ,ZQ_ROOT=tmp))
            assert (result.returncode==0)==ok
        # Substitute only the privileged launch block for scratch validation.
        stage=install[:install.index('chown 65534')]+install[install.index('ln -s '):]
        (root/'proc/meminfo').write_text('MemAvailable: 11000 kB')
        check(stage,False)
        (root/'proc/meminfo').write_text('MemAvailable: 24000 kB')
        check(stage,True)
        check(stage,False)
        (web/'cast-trial.mp4').write_bytes(b'other')
        check(remove,False)
        (web/'cast-trial.mp4').write_bytes(clip)
        check(remove,True)
        assert not (root/'run/ownice-cast-trial').exists()
        assert not (web/'cast-dlna.json').is_symlink()
        assert not (web/'cast-trial.mp4').exists()
    name='unified' if unified else 'dlna'
    archive(name,install,files,header,folder)
    archive('remove-'+name,remove,header=header,folder=folder)
    if unified:
        # Reuse the verified original receiver and all its rollback checks.
        # Change only the guard for the newer installed Home files.
        prior=OUT.parent/'verified-8c0f738131eb'
        for name,pin in (
            ('dlna','2d4c55f0d0a94d209741e1202bbc2d6f56073a13f0a281610d3b446e4d7f7917'),
            ('remove-dlna','e76845af3162f3a1c28dc9231b258a900f2bb04127b1426af615b8359d7e8fd4')):
            path=prior/(name+'.zip')
            if not path.exists():
                print('Previous trial archive missing. No transition package for',name)
                continue
            if hashlib.sha256(path.read_bytes()).hexdigest()!=pin:
                raise ValueError('Unverified previous trial archive')
            with zipfile.ZipFile(path) as z:
                payload={n:z.read(n) for n in z.namelist()}
            script=payload.pop('update.sh').decode()
            if not script.startswith(HEADER):
                raise ValueError('Unexpected original installer guard')
            archive('previous-'+name,script[len(HEADER):],payload,header,folder)

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unified",action="store_true")
    args=parser.parse_args()
    if not args.unified:
        preflight()
    dlna(args.unified)
