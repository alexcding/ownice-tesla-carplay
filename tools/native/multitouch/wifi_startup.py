"""Remove persistent Wi-Fi lockouts on the verified BOX_1189B stability build."""
import argparse
from pathlib import Path
import sys
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import (OUT, MAIN, PAGE, PLUGIN, S24, RESTORE, MARKER, LOGGER, BT, CAST_INIT,
                     CAST, VIDEO_JS, SETTINGS_JS, ZLINK, BUILD_INFO_PATH, BUILD_ID_PATH,
                     CUSTOM_VERSION, NATIVE_META, WORKER, checked, sha, make, verify, check,
                     build_identity)
from upgrade import WIFI
import build_patch
import player_patches
import wifi_boot
import wifi_patches

BASE = '1d0e01067cb6e4db28f011e62dab3802772572a292f1d6487ea3f79ee6409648'
PREV = b'2.9.11-oc28+ba6f4c507cc0'
PRIOR_WIFI = ('a52a6aed34550e6d120167097be7803a38f48b051765a3d334fa2b3eb3e31396',
              '107e90e01711fae8f2fdaac2ccd5bb7ee574741464a81e8e17070cae1c537122')


def build(firmware):
    files = (PLUGIN, S24, RESTORE, MAIN, PAGE, CAST, VIDEO_JS, SETTINGS_JS, ZLINK, BT)
    with checked(OUT/'stability.zip', BASE) as z:
        old = {p:z.read(p) for p in (*files, LOGGER, CAST_INIT, BUILD_ID_PATH, BUILD_INFO_PATH, MARKER)}
    check(old[BUILD_ID_PATH].strip() == PREV)
    with ZipFile(OUT.parent/'airplay-rea/baseline.zip') as z:
        for path, digest in zip(WIFI, PRIOR_WIFI):
            old[path] = z.read(path)
            check(sha(old[path]) == digest)
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p:sha(z.read(p)) for p in native+[WORKER] if p!=ZLINK}
    new = dict(old)
    check(WIFI == (wifi_patches.SOFTAP_PATH, wifi_boot.EARLY_PATH))
    with build_patch.fetch_base(firmware) as stock:
        src = stock.read(WIFI[0]).decode()
        new[WIFI[0]] = player_patches.apply(src, wifi_boot.patches(True, True)).encode()
        new[WIFI[1]] = wifi_boot.early_launcher().encode()
    for path in WIFI:
        check(b'zq-boot-ht40-pending' not in new[path] and b'zq_guard' not in new[path])
    options = old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+',wifi-fast-boot,wifi-boot-ht40'
    identity = build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in (*files,*WIFI)},options)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    for p,n in ((LOGGER,2),(CAST_INIT,1),(MARKER,2)):
        check(old[p].count(PREV)==n)
        new[p]=old[p].replace(PREV,current)
    forward=make('wifi-startup',old,new,guards)
    reverse=make('restore-wifi-startup',new,old,guards)
    verify(old,new,forward,reverse)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--firmware',type=Path,required=True)
    build(parser.parse_args().firmware)
