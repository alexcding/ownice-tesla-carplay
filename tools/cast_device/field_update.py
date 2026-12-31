"""Pair the recorder's exact boot pin with Home. Preserve the existing trial and event file."""
from pathlib import Path
import hashlib, os, subprocess, sys, tempfile
sys.path.insert(0,str(Path(__file__).resolve().parent))
from diagnostic_update import BASE, HOME, HOME_PIN, OUT as AUDIO
from log_space import OUT
from trial import archive
from routes import once, checked
from probe_status import script as inspect, clear as cleanup, prefix

NEW="2.9.11-oc28+fff86a3e0f51"
NEW_PIN="14f620fc92798a1f792692c5d5c12222eb8466fb115835523ac51c72d7a180f7"
PIN="6de337f675b59787818220dd274bacad5ad60376b3014f57885f4b809ba30938"
BOOT="cd1b90422a16cc71906ada69456cf4ecf0438fe13aad36b20ef966fc495f0e42"
ROOT=Path(__file__).resolve().parents[2]
def sha(data):
    return hashlib.sha256(data).hexdigest()

def home(version,digest):
    with checked(AUDIO/f'home-{version}.zip',digest) as z:
        files={n:z.read('payload/'+n) for n in ('cast.html','cast-build.txt')}
    assert files['cast-build.txt']==f'{version}\nbase {BASE}\n'.encode()
    return files

def create(name,src,dst):
    # The boot pin fails closed if power is interrupted between file renames.
    names=" ".join(["start",*sorted(set(dst)-{"start","cast-build.txt"}),"cast-build.txt"])
    assert set(src)==set(dst) and set(dst)<={"start","cast-main.js","cast-player.html","cast.html","cast-build.txt"}
    code='''#!/bin/sh
set -eu
root="${ZQ_ROOT:-}"
web="$root/usr/z-loader/zjinnova/web"
init="$root/etc/init.d/S99zq-audio-log"
dir="$root/usr/z-loader/ownice-audio-log"
[ "$(cat "$root/usr/z-loader/zj_hardware")" = BOX_1189B ]
[ "$(head -1 "$web/zq-build.txt")" = '@BASE@' ]
digest() { sha256sum "$1" | awk '{print $1}'; }
[ "$(digest "$dir/logger")" = "78e891c1c5555de2666945a8ecc0f7e2bb43bcdca67b32b9c2a88b9c51b6ff71" ]
[ -f "$dir/events" ] && [ ! -L "$dir/events" ] || exit 1
dest() {
  case "$1" in
    start) path="$init"; mode=755;;
    cast.html|cast-build.txt) path="$web/$1"; mode=644;;
    *) exit 1;;
  esac
}
moved=''
cleanup() {
  for name in $moved; do dest "$name"; mv -f "$path.prev.$$" "$path" || return 1; done
  for name in start cast.html cast-build.txt; do
    dest "$name"
    rm -f "$path.prev.$$" "$path.next.$$"
  done
}
for name in start cast.html cast-build.txt; do
  dest "$name"
  [ -f "$path" ] && [ ! -L "$path" ] || exit 1
  for temp in "$path.prev.$$" "$path.next.$$"; do
    [ ! -e "$temp" ] && [ ! -L "$temp" ] || exit 1
  done
done
trap cleanup EXIT
stage() {
  dest "$1"
  [ "$(digest "$path")" = "$2" ]
  cp -p "$path" "$path.prev.$$"
  [ "$(digest "$path.prev.$$")" = "$2" ]
  cp "payload/$1" "$path.next.$$"
  chmod "$mode" "$path.next.$$"
  [ "$(digest "$path.next.$$")" = "$3" ]
}
'''.replace('@BASE@',BASE)
    for n in dst:
        code+=f'stage {n} {sha(src[n])} {sha(dst[n])}\n'
    code+='''
for name in start cast.html cast-build.txt; do
  dest "$name"
  [ "$(digest "$path")" = "$(digest "$path.prev.$$")" ]
  mv -f "$path.next.$$" "$path"
  moved="$name $moved"
  [ "$(digest "$path")" = "$(digest "payload/$name")" ]
done
moved=''
'''
    if 'cast-main.js' in dst:
        code=code.replace('start cast.html cast-build.txt',names)
        code=once(code,'cast.html|cast-build.txt)','cast-main.js|cast-player.html|cast.html|cast-build.txt)')
    return archive(name,code,{'payload/'+n:b for n,b in dst.items()},header='',folder=OUT)

def test(old,new,paths,logger):
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        base=root/'usr/z-loader'
        web=base/'zjinnova/web'
        log=base/'ownice-audio-log'
        init=root/'etc/init.d/S99zq-audio-log'
        for d in (web,init.parent,log):d.mkdir(parents=True)
        (base/'zj_hardware').write_text('BOX_1189B')
        (web/'zq-build.txt').write_text(BASE)
        (log/'logger').write_bytes(logger)
        (log/'events').write_text('keep')
        (log/'starts').write_text('3')
        def target(n):return init if n=='start' else web/n
        for n,data in old.items():target(n).write_bytes(data)
        import zipfile
        for p in paths:
            with zipfile.ZipFile(p) as z:z.extractall(root/p.stem)
        def run(i,expected,ok=True):
            ret=subprocess.run(['sh','update.sh'],cwd=root/paths[i].stem,env=dict(os.environ,ZQ_ROOT=tmp))
            assert (ret.returncode==0)==ok
            assert all(target(n).read_bytes()==data for n,data in expected.items())
            assert (log/'events').read_text()=='keep' and (log/'starts').read_text()=='3'
        init.write_bytes(b'conflict')
        run(0,dict(old,start=b'conflict'),False)
        init.write_bytes(old['start'])
        run(0,new)
        run(0,new,False)
        run(1,old)
        print('Recorder pin checks, update, exact rollback, event and counter preservation passed')

if __name__=='__main__':
    old=home(HOME,HOME_PIN)
    new=home(NEW,NEW_PIN)
    with checked(OUT/'install.zip',PIN) as z:
        old['start']=z.read('payload/start')
        logger=z.read('payload/logger')
    assert sha(old['start'])==BOOT
    boot=(ROOT/'tools/native/probelog/field_start.sh').read_text()
    for token,value in [('@BASE@',BASE),('@HOME@',NEW),('@EPOCH@','1798591232')]:
        boot=once(boot,token,value)
    new['start']=boot.encode()
    subprocess.run(['sh','-n'],input=new['start'],check=True)
    paths=[create('field',old,new),create('restore-field',new,old)]
    test(old,new,paths,logger)
    for n,h in [('export','c7b92637b38f0190f41cadb0a88cb3c5b7806b9a60c939b2026dc69db61bac7c'),
                ('clear-export','5d04d1bb943a64be85ecb44482a86f243ae1f2a97f9f52d213474d43067a869e')]:
        with checked(OUT/(n+'.zip'),h) as z:
            code=once(once(z.read('update.sh').decode(),HOME,NEW),BOOT,sha(new['start']))
            archive('field-'+n,code,header='',folder=OUT)
    for name,body in [('field-status',inspect),('field-clear-status',cleanup)]:
        if name=='field-status':
            body=once(body,'  echo "complete"',"""  sha256sum /etc/init.d/S99zq-audio-log
  echo "complete" """.rstrip())
        archive(name,once(body,HOME.split('+')[1],NEW.split('+')[1]),header=once(prefix,HOME,NEW),folder=OUT)
