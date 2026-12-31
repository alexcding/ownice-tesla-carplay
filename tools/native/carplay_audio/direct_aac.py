"""Pinned BOX_1189B AAC trial. Build and check only, never upload."""
import sys
from pathlib import Path
from zipfile import ZipFile
from subprocess import run
sys.path.insert(0,str(Path(__file__).resolve().parent))
from upgrade import (OUT,MAIN,PAGE,PLUGIN,S24,MARKER,LOGGER,RESTORE,BUILD_ID_PATH,BUILD_INFO_PATH,
                     CUSTOM_VERSION,WORKER,NATIVE_META,CAST,PLUGIN_HASH,WORKER_HASH,
                     build_identity,make,verify,check,sha,once)
here=Path(__file__).resolve().parents[2]/'cast_device'
sys.path.insert(0,str(here))
from trial import archive
from historical import reader, AAC_LABEL, PASSTHROUGH_LABEL

def checked(path,pin):
    check(sha(path.read_bytes())==pin)
    return ZipFile(path)

def build():
    with checked(OUT/'resume103.zip','a89ea5ad201ff1d4518cd7669b1dc14d56508a75e16dd29d9fdac060ef37b2b8') as z:
        old={p:z.read(p) for p in (MAIN,PAGE,PLUGIN,S24,MARKER,LOGGER,RESTORE,BUILD_ID_PATH,BUILD_INFO_PATH)}
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        guards={p:sha(z.read(p)) for p in [line.split()[1] for line in
                z.read(NATIVE_META+'/native.list').decode().splitlines()]+[WORKER]}
    logs=OUT.parent/'probe-log'
    with checked(logs/'sound.zip','1b4b9bea2633fab20542dacb395eeef7c37d53bff99294dc7b6b13071d4715b7') as z:
        old[CAST]=z.read('payload/cast.html')
    check(old[MARKER]==b'2.9.11-oc28+b765834c8e9d\nbase 2.9.11-oc28+eee312229381\n')
    check(sha(old[PLUGIN])==PLUGIN_HASH and sha(old[S24])==WORKER_HASH)
    new={PLUGIN:(OUT/'libownice103.so').read_bytes(), S24:(OUT/'cp103-worker').read_bytes()}
    check(sha(new[PLUGIN])=='ff2757e901bdf7fa8b4fd6d8cddb72ace9f80a4bb5852cc0d176debe2f159ba7')
    check(sha(new[S24])=='8e2406be6d421bc59273710549cbdb7d6638ee2588d7e3501b1ff4c3157dfe0a')
    new[RESTORE]=once(once(old[RESTORE].decode(),PLUGIN_HASH,sha(new[PLUGIN])),WORKER_HASH,sha(new[S24])).encode()
    bundle=old[MAIN]
    start=bundle.index(b'// The legacy BOX_1189B stream')
    end=bundle.index(b'\nconst carPCM=createCarAudio',start)
    original=bundle[start:end]
    check(sha(original)=='48c8e90ae840144f3dbbb5468bb2ca8f0b2f3bddb3ad9c1d8d944a09e8bf51f0')
    new[MAIN]=once(bundle,original,reader('aac'))
    run(['node','--input-type=module','--check'],input=new[MAIN],check=True)
    new[PAGE]=once(old[PAGE],b'cast-main.js?v='+sha(old[MAIN])[:12].encode(),
                   b'cast-main.js?v='+sha(new[MAIN])[:12].encode())
    def description(code):
        first=code.index('      const description=',code.index('function monitorAudioRate()'))
        return code[first:code.index('      if(input.textContent',first)]
    home=old[CAST].decode()
    new[CAST]=once(home,description(home),once(description((here/'device.js').read_text()),PASSTHROUGH_LABEL,AAC_LABEL)).encode()
    new[CAST]=once(new[CAST],b'frame.src="/cast-player.html"+url.search;',
        b'url.searchParams.set("audioBuild","'+sha(new[MAIN])[:12].encode()+b'");frame.src="/cast-player.html"+url.search;')
    identity=build_identity(CUSTOM_VERSION,{p:(b,0o644) for p,b in new.items()},
                            'native-hevc,arm-poly1305,carplay-audio103,ipv6,pcm24,aac-trial')
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    ident=new[BUILD_ID_PATH].strip()
    new[MARKER]=ident+b'\nbase '+new[BUILD_ID_PATH]
    def update(text):
        for before in old[MARKER].splitlines():
            text=once(text,before.removeprefix(b'base '),ident)
        return text
    new[LOGGER]=update(old[LOGGER])
    f=make('aac103',old,new,guards)
    r=make('restore-aac103',new,old,guards)
    verify(old,new,f,r)
    for n,pin in [('export','6e43c5362a4d55d803c877bc89f0263a0588c2a40e3a16ec17fc0ed385e64f87'),
                  ('clear-export','32b3d76956cb3945cb8db24d0b5bcb1514287e84c538855a518507f1bd11932b')]:
        with checked(logs/('resume-'+n+'.zip'),pin) as z:
            code=once(update(z.read('update.sh')).decode(),sha(old[LOGGER]),sha(new[LOGGER]))
            archive('aac-'+n,code,header='',folder=logs)
    header="""#!/bin/sh
set -eu
web=/usr/z-loader/zjinnova/web
[ "$(cat /usr/z-loader/zj_hardware)" = BOX_1189B ]
[ "$(head -1 "$web/zq-build.txt")" = "@BUILD@" ]
[ "$(head -1 "$web/cast-build.txt")" = "@BUILD@" ]
[ "$(sha256sum "$web/cast-main.js"|cut -d' ' -f1)" = "@PLAYER@" ]
flag=/run/ownice-cp103-aac
[ ! -L "$flag" ]
""".replace('@BUILD@',ident.decode()).replace('@PLAYER@',sha(new[MAIN]))
    archive('start-aac103',"""[ ! -e "$flag" ] || exit 1
(set -C; awk '{print int($1)+180}' /proc/uptime > "$flag")
""",header=header,folder=OUT)
    archive('stop-aac103',"""[ -f "$flag" ] && grep -Eq '^[0-9]{1,10}$' "$flag" || exit 1
rm -f "$flag"
""",header=header,folder=OUT)
if __name__=='__main__':build()
