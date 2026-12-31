"""Build a reversible receiver-only correction for the intermediate startup trial."""
from pathlib import Path
import sys
from zipfile import ZipFile
sys.path.insert(0, str(Path(__file__).resolve().parent))
from upgrade import (OUT, S24, PLUGIN, FIRST_PLUGIN_HASH, LIVE_PLUGIN_HASH, WORKER_HASH, RESTORE, MAIN,
                     PAGE, MARKER, BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION,
                     NATIVE_META, WORKER, build_identity, check, sha, once, make, verify)

def update():
    previous=OUT/'upgrade24.zip'
    check(sha(previous.read_bytes())=='71efe70ce5e9106748d2ef694385acf92397a39817618df12eddcfe98a83c9f2')
    with ZipFile(previous) as z:
        old={p:z.read(p) for p in (S24,PLUGIN,RESTORE,MAIN,PAGE,MARKER,BUILD_ID_PATH,BUILD_INFO_PATH)}
    native=OUT/'install-103.zip'
    check(sha(native.read_bytes())=='71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4')
    with ZipFile(native) as z:
        guards={p:sha(z.read(p)) for p in [line.split()[1] for line in
                z.read(NATIVE_META+'/native.list').decode().splitlines()]+[WORKER]}
    check(old[BUILD_ID_PATH].strip()==b'2.9.11-oc28+3a6227c9aeae')
    check(sha(old[PLUGIN])==FIRST_PLUGIN_HASH and sha(old[S24])==WORKER_HASH)
    startup=OUT/'startup24.zip'
    check(sha(startup.read_bytes())=='e857249a0948d8d11d52d2b6b184c16e240b0bc11023c6032d366cb41c1d6e7b')
    with ZipFile(startup) as z:
        old.update({p:z.read(p) for p in (PLUGIN,RESTORE,MARKER,BUILD_ID_PATH,BUILD_INFO_PATH)})
    before=sha(old[PLUGIN])
    check(before=='2e835e767df72654ebe2cd3f28407d314c684ad0c1aa37c828451e99447a9c3a')
    check(old[BUILD_ID_PATH].strip()==b'2.9.11-oc28+b362f05e62b7')
    new={p:old[p] for p in (S24,MAIN,PAGE)}
    # Reproduce the exact pre-recovery receiver from its pinned archive.
    archive=OUT/'direct24.zip'
    check(sha(archive.read_bytes())=='c36af77e9696d03281e360d98c8495e673b35f8ae40b6fb3dbc3d3521c1bad98')
    with ZipFile(archive) as z:
        new[PLUGIN]=z.read(PLUGIN)
    digest=sha(new[PLUGIN])
    check(digest==LIVE_PLUGIN_HASH)
    new[RESTORE]=once(old[RESTORE].decode(),before,digest).encode()
    ident=build_identity(CUSTOM_VERSION,{p:(b,0o644) for p,b in new.items()},
                         'native-hevc,arm-poly1305,carplay-audio103,ipv6,pcm24')
    new.update({p:b.encode() for p,(b,_) in ident.items()})
    new[MARKER]=new[BUILD_ID_PATH]+b'base '+new[BUILD_ID_PATH]
    forward=make("rejoin24",old,new,guards)
    reverse=make("restore-startup24",new,old,guards)
    verify(old,new,forward,reverse)

if __name__=="__main__":
    update()
