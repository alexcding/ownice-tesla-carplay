"""Strict 79dbd76e49ab -> IPv6/S24 delta for BOX_1189B and its reverse."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from subprocess import run
import os
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from install import PLUGIN, LEGACY_WORKER as WORKER, HOME, LEGACY_PINS as PINS, LOG, once, WORKER as S24
from receiver import HERE, OUT, AIR, sha, check
from build_patch import WEB, NATIVE_META, WEBVERSION_PATH, BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION, build_identity

RESTORE=NATIVE_META+'/restore.sh'
ZLINK='usr/z-loader/lib/libzlink-main.so'
MAIN=WEB+'/cast-main.js'
VIDEO_JS=WEB+'/cast-worker.js'
SETTINGS_JS=WEB+'/cast-settings.js'
PAGE=WEB+'/cast-player.html'
MARKER=WEB+'/cast-build.txt'
PRIOR='2.9.11-oc28+79dbd76e49ab'
PLUGIN_HASH='ab13a73b85e020af55b48e1d1dff7d20f58bf05d6fdf6399b36340d67bb5fba6'
LIVE_PLUGIN_HASH='31f939badbaab3a3beb9694073a43feb3f410d1b9010ffebc820412bfe61f6f0'
FIRST_PLUGIN_HASH='41f4b1c84986c7632ad6c645715919f8526978f1486c0a1de00d5a965b71a87c'
WORKER_HASH='24056b3799e0c33c1648c1cd230b91927880f1281722252f78717628aca90d76'

def revisions():
    prev=OUT/'install-103.zip'
    home=OUT.parent/'hardware-check'/('home-'+HOME+'.zip')
    check(sha(prev.read_bytes())=='71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4')
    check(sha(home.read_bytes())=='871350441640c7dc5dc6fb71d59f20037a8fc13eb8045ec74ea3069e7ae4b648')
    with ZipFile(prev) as z,ZipFile(home) as h:
        old={p:z.read(p) for p in (PLUGIN,RESTORE,BUILD_ID_PATH,BUILD_INFO_PATH)}
        old.update({p:h.read("payload/"+Path(p).name) for p in (MAIN,PAGE,MARKER)})
        guards={p:sha(z.read(p)) for p in [line.split()[1] for line in
                z.read(NATIVE_META+'/native.list').decode().splitlines()]+[WORKER]}
    check(old[BUILD_ID_PATH].decode().strip()==PRIOR and guards[AIR]==PINS[AIR])
    new={S24:(OUT/'cp103-worker').read_bytes(),PLUGIN:(OUT/'libownice103.so').read_bytes()}
    check(sha(new[S24])==WORKER_HASH and sha(new[PLUGIN])==PLUGIN_HASH)
    # Keep the previous worker available to running processes until reboot.
    restore=once(old[RESTORE].decode(),PINS[PLUGIN],PLUGIN_HASH)
    remove=f'  if [ "$(digest "$ROOT/{S24}")" = "{WORKER_HASH}" ]; then rm -f "$ROOT/{S24}"; fi\n'
    new[RESTORE]=once(restore,'  rm -f "$ZQ/active"',remove+'  rm -f "$ZQ/active"').encode()
    bundle=old[MAIN].decode()
    before=bundle[bundle.index('// BOX_1189B currently'):bundle.index('\nconst carPCM=createCarAudio')]
    after=(HERE.parents[1]/'cast_device/carplay-audio.js').read_text()
    new[MAIN]=once(bundle,before,after).encode()
    new[PAGE]=once(old[PAGE],b'cast-main.js?v='+sha(old[MAIN])[:12].encode(),
                   b'cast-main.js?v='+sha(new[MAIN])[:12].encode())
    # The host, video path, network scripts and crypto implementation stay unchanged.
    ident=build_identity(CUSTOM_VERSION,{p:(b,0o644) for p,b in new.items()},
                         'native-hevc,arm-poly1305,carplay-audio103,ipv6,pcm24')
    new.update({p:b.encode() for p,(b,_) in ident.items()})
    new[MARKER]=new[BUILD_ID_PATH]+b'base '+new[BUILD_ID_PATH]
    return old,new,guards

BT="etc/gocsdk.sh"
WIFI=("etc/wlan-softap.sh","etc/init.d/S41zq-wifi")
LOGGER="etc/init.d/S99zq-audio-log"
CAST=WEB+'/cast.html'
CAST_SERVICE='usr/z-loader/ownice-cast/dlna'
CAST_ROOTS='usr/z-loader/ownice-cast/roots.pem'
CAST_INIT='etc/init.d/S99ownice-cast'

def make(name,src,dst,guards, *, startup_pair=None, delta_only=False):
    paths=list(dict.fromkeys([S24,RESTORE,MAIN,PAGE,PLUGIN,MARKER,BUILD_ID_PATH,BUILD_INFO_PATH]))
    if set(WIFI).intersection(src):
        for path in WIFI:
            paths.append(path)
            run(["sh","-n"],input=dst[path],check=True)
    if BT in src:
        paths.append(BT)
        run(["sh","-n"],input=dst[BT],check=True)
    if LOGGER in src and LOGGER in dst:
        paths.insert(0,LOGGER)
        run(["sh","-n"],input=dst[LOGGER],check=True)
    if CAST_SERVICE in src:
        paths.extend((CAST_SERVICE,CAST_INIT,CAST_ROOTS))
        check(src[CAST_ROOTS]==dst[CAST_ROOTS])
    elif CAST_INIT in src:
        # A player-only delta can retarget the startup guard, nothing else.
        prior=src[BUILD_ID_PATH].strip()
        check(src[CAST_INIT].count(prior)==1)
        if startup_pair is None:
            check(dst[CAST_INIT]==src[CAST_INIT].replace(prior,dst[BUILD_ID_PATH].strip()))
        else:
            check(startup_pair == (sha(src[CAST_INIT]), sha(dst[CAST_INIT])))
            check(dst[CAST_INIT].count(dst[BUILD_ID_PATH].strip())==1)
        paths.append(CAST_INIT)
    if CAST_INIT in src:
        run(["sh","-n"],input=dst[CAST_INIT],check=True)
    for p in (CAST, VIDEO_JS, SETTINGS_JS, ZLINK, AIR):
        if p in src and p in dst: paths.append(p)
    check(set(paths)==set(src)|set(dst))
    paths=[p for p in paths if src.get(p)!=dst.get(p)]
    checks={**guards,**{p:sha(b) for p,b in src.items()}}
    script="""#!/bin/sh
set -eu
root=${ZQ_ROOT:-}
cd "$(dirname "$0")"
digest() { sha256sum "$1" | awk '{print $1}'; }
[ "$(cat "$root/usr/z-loader/zj_hardware")" = BOX_1189B ]
[ -f "$root/misc/zq-native/active" ]
[ -f "$root/misc/zq-native/stock/COMPLETE" ]
[ -f "$root/usr/z-loader/zjinnova/web/zq-audio103.txt" ]
[ ! -L "$root/usr/z-loader/zjinnova/web/zq-audio103.txt" ]
"""
    for p,h in checks.items():
        script+=f'[ ! -L "$root/{p}" ] && [ "$(digest "$root/{p}")" = "{h}" ] || exit 1\n'
    if S24 not in src:
        script+=f'[ ! -e "$root/{S24}" ] && [ ! -L "$root/{S24}" ] || exit 1\n'
    for p in paths:
        for ext in ('.new24','.bak24'):
            script+=f'[ ! -e "$root/{p}{ext}" ] && [ ! -L "$root/{p}{ext}" ] || exit 1\n'
    script+='''done24=0
swapping=0
cleanup(){
  trap - EXIT HUP INT TERM
  set +e
  for file in '''+' '.join(paths)+'''; do
    f="$root/$file"
    if [ "$done24" != 1 ] && [ "$swapping" = 1 ]; then
      if [ -f "$f.bak24" ]; then mv -f "$f.bak24" "$f"
'''
    if S24 not in src:script+=f'      elif [ "$file" = "{S24}" ]; then rm -f "$f"\n'
    script+='''      fi
    else
      rm -f "$f.bak24"
    fi
    rm -f "$f.new24"
  done
  sync
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
'''
    for p in paths:
        if p in src:
            script+=f'cp -p "$root/{p}" "$root/{p}.bak24"\n[ "$(digest "$root/{p}.bak24")" = "{sha(src[p])}" ]\n'
        if p in dst:
            mode='755' if p in (S24,RESTORE,LOGGER,CAST_SERVICE,CAST_INIT,BT,*WIFI) else '644'
            script+=f'cp "./{p}" "$root/{p}.new24"\nchmod {mode} "$root/{p}.new24"\n[ "$(digest "$root/{p}.new24")" = "{sha(dst[p])}" ]\n'
    script+='sync\nswapping=1\n'
    for p in paths:
        if p in dst:script+=f'mv -f "$root/{p}.new24" "$root/{p}"\n'
    if S24 not in dst:script+=f'rm -f "$root/{S24}"\n'
    for p,b in dst.items():
        script+=f'[ "$(digest "$root/{p}")" = "{sha(b)}" ]\n'
    web_only=not {PLUGIN,S24,RESTORE,ZLINK,AIR,BT,*WIFI}.intersection(paths)
    script+=f'''sync
id=$(cat "$root/{BUILD_ID_PATH}")
'''
    if CAST_SERVICE in paths and web_only:
        script+=f'''echo "$(date '+%Y-%m-%d %H:%M:%S') network receiver: $id verified, reboot required" >> "$root/{WEB}/zq-native.txt"
'''
    elif web_only:
        script+=f'''echo "$(date '+%Y-%m-%d %H:%M:%S') player: $id verified, reload required" >> "$root/{WEB}/zq-native.txt"
'''
    else:
        script+=f'''\
echo "verified $id" > "$root/{LOG}"
echo "$(date '+%Y-%m-%d %H:%M:%S') install: $id verified, reboot required" >> "$root/{WEB}/zq-native.txt"
'''
    script+='done24=1\n'
    run(['sh','-n'],input=script.encode(),check=True)
    run(['sh','-n'],input=dst[RESTORE],check=True)
    if delta_only:
        check(not {ZLINK,AIR}.intersection(paths))
        dst={p:dst[p] for p in paths if p in dst}
    entries={'update.sh':script.encode(),**dst,WEBVERSION_PATH:(CUSTOM_VERSION+'\n').encode()}
    archive=OUT/(name+'.zip')
    with TemporaryDirectory(dir=OUT) as td:
        candidate=Path(td)/archive.name
        with ZipFile(candidate,'w') as z:
            for p,b in entries.items():
                info=ZipInfo(p)
                info.external_attr=(0o755 if p in ('update.sh',S24,RESTORE,LOGGER,CAST_SERVICE,CAST_INIT,BT,*WIFI) else 0o644)<<16
                z.writestr(info,b,compress_type=ZIP_DEFLATED)
        with ZipFile(candidate) as z:
            check({p:z.read(p) for p in z.namelist()}==entries and z.testzip() is None)
        # Publish atomically and never overwrite an existing archive.
        try:
            os.link(candidate,archive)
        except FileExistsError:
            if candidate.read_bytes()!=archive.read_bytes():
                raise ValueError(f"Refusing to overwrite a different build: {archive}")
    print(name,dst[BUILD_ID_PATH].decode().strip(),sha(archive.read_bytes()))
    return archive

def verify(old,new,forward,reverse):
    with TemporaryDirectory(dir=OUT) as td:
        root=Path(td)/"root"
        def put(path,b):
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(b)
        with ZipFile(OUT/'install-103.zip') as z:
            for p in z.namelist():
                if p.startswith(('usr/','misc/')):put(root/p,z.read(p))
        for p,b in old.items():
            put(root/p,b)
            if p in (BT,LOGGER,CAST_INIT,CAST_SERVICE,S24,RESTORE,*WIFI):
                (root/p).chmod(0o755)
        for p in [LOG,NATIVE_META+'/active',NATIVE_META+'/stock/COMPLETE']:put(root/p,b'')
        put(root/'usr/z-loader/zj_hardware',b'BOX_1189B')
        for archive,expected in [(forward,new),(reverse,old)]:
            wd=Path(td)/archive.stem
            with ZipFile(archive) as z:
                for p in z.namelist():put(wd/p,z.read(p))
            env=dict(os.environ,ZQ_ROOT=str(root))
            if archive==forward:
                damaged = next(p for p in (PLUGIN,S24,MAIN,ZLINK,SETTINGS_JS,CAST,CAST_SERVICE,BT,*WIFI) if p in new and new[p] != old.get(p))
                put(wd/damaged,b'bad')
                check(run(['sh','update.sh'],cwd=wd,env=env).returncode!=0)
                check(all((root/p).read_bytes()==b for p,b in old.items()))
                put(wd/damaged,new[damaged])
            run(['sh','update.sh'],cwd=wd,env=env,check=True)
            check(all((root/p).read_bytes()==b for p,b in expected.items()))
            check((root/S24).exists()==(S24 in expected))
            for path in WIFI:
                if path in expected:
                    check(os.access(root/path,os.X_OK))
            if BT in expected:
                check(os.access(root/BT,os.X_OK))
            if CAST_SERVICE in expected:
                check(all(os.access(root/p,os.X_OK) for p in (CAST_SERVICE,CAST_INIT)))
            elif CAST_INIT in expected:
                check(os.access(root/CAST_INIT,os.X_OK))
            check(not list(root.rglob('*.bak24')) and not list(root.rglob('*.new24')))
    print("Integrity rejection, install and reverse checks passed")

if __name__=="__main__":
    old,new,guards=revisions()
    forward=make("recovery24",old,new,guards)
    reverse=make("recovery-restore16",new,old,guards)
    verify(old,new,forward,reverse)
    (OUT/"cast24.mjs").write_bytes(new[MAIN])
