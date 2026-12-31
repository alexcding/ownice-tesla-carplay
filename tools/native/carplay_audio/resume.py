"""Install the tested media-retirement handler over the current receiver and Home pair."""
import sys
from pathlib import Path
from zipfile import ZipFile
sys.path.insert(0,str(Path(__file__).resolve().parent))
from upgrade import (OUT,MAIN,PAGE,PLUGIN,S24,MARKER,LOGGER,RESTORE,BUILD_ID_PATH,BUILD_INFO_PATH,
                     CUSTOM_VERSION,WORKER,WORKER_HASH,NATIVE_META,LIVE_PLUGIN_HASH,PLUGIN_HASH,
                     build_identity,make,verify,check,sha,once)

def recorder_exports(old,new):
    """Keep the earlier recorder tools usable for rollback to the previous build."""
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'cast_device'))
    from trial import archive
    folder=OUT.parent/'probe-log'
    for name,pin in [
        ('export','dbfcf77840e4e909f0867711f1a43804330fc583b5ca19db21d6893aac261703'),
        ('clear-export','932b0e7752c8fa29ac511fb6cfde3ebf02db62a082683af552b46cdf78930138'),
    ]:
        source=folder/f'sound-{name}.zip'
        check(sha(source.read_bytes())==pin)
        with ZipFile(source) as z:
            code=once(z.read('update.sh'),old[BUILD_ID_PATH].strip(),new[BUILD_ID_PATH].strip())
        code=once(code.decode(),sha(old[LOGGER]),sha(new[LOGGER]))
        archive('resume-'+name,code,header='',folder=folder)

def build():
    base=OUT/'direct24.zip'
    check(sha(base.read_bytes())=='c36af77e9696d03281e360d98c8495e673b35f8ae40b6fb3dbc3d3521c1bad98')
    with ZipFile(base) as z:
        old={p:z.read(p) for p in (PLUGIN,S24,RESTORE,BUILD_ID_PATH,BUILD_INFO_PATH)}
    check(sha(old[PLUGIN])==LIVE_PLUGIN_HASH and sha(old[S24])==WORKER_HASH)
    check(old[BUILD_ID_PATH].strip()==b'2.9.11-oc28+47d2226d7c4a')
    native=OUT/'install-103.zip'
    check(sha(native.read_bytes())=='71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4')
    with ZipFile(native) as z:
        guards={p:sha(z.read(p)) for p in [line.split()[1] for line in
                z.read(NATIVE_META+'/native.list').decode().splitlines()]+[WORKER]}
    home=OUT.parent/'probe-log/sound.zip'
    check(sha(home.read_bytes())=='1b4b9bea2633fab20542dacb395eeef7c37d53bff99294dc7b6b13071d4715b7')
    with ZipFile(home) as z:
        old.update({p:z.read('payload/'+Path(p).name) for p in (MAIN,PAGE,MARKER)})
        old[LOGGER]=z.read('payload/start')
    check(old[MARKER]==b'2.9.11-oc28+b765834c8e9d\nbase '+old[BUILD_ID_PATH])
    new={p:old[p] for p in (MAIN,PAGE,S24)}
    new[PLUGIN]=(OUT/'libownice103.so').read_bytes()
    check(sha(new[PLUGIN])==PLUGIN_HASH)
    new[RESTORE]=once(old[RESTORE].decode(),LIVE_PLUGIN_HASH,PLUGIN_HASH).encode()
    identity=build_identity(CUSTOM_VERSION,{p:(b,0o644) for p,b in new.items()},
                            'native-hevc,arm-poly1305,carplay-audio103,ipv6,pcm24')
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    new[MARKER]=once(old[MARKER],old[BUILD_ID_PATH],new[BUILD_ID_PATH])
    new[LOGGER]=once(old[LOGGER],old[BUILD_ID_PATH].strip(),new[BUILD_ID_PATH].strip())
    f=make('resume103',old,new,guards)
    r=make('restore-resume103',new,old,guards)
    verify(old,new,f,r)
    recorder_exports(old,new)
    return old,new
if __name__=='__main__':build()
