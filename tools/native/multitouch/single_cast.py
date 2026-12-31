"""Remove the optional NVA endpoint and preserve DLNA public video lookup."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_INIT, HERE, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between


BASE = ('dlna-referrer.zip', '1c1d9277b2a0b9d5321f4085475a7af2a1bd32ccd3a63a214f9a54ca5ae72b42')


def receiver(data):
    check(sha(data) == '9f90e5978818b8dcf70ad09aebe42d79c495f647fba6b87d52cecf2abacda57a')
    arm = (WORK.parent/'nva/single-dlna').read_bytes()
    check(sha(arm) == '915cb181f04a6a4561babfdc4be719f75cc611cdf5ffc9a22c82e2715e970a9c')
    return arm


def disable_nva(old, new, current):
    new[CAST_INIT] = once(new[CAST_INIT], b' OWNICE_CAST_NVA=1', b'')
    check(current in new[CAST_INIT] and b'OWNICE_CAST_NVA' not in new[CAST_INIT])


def home(data):
    check(sha(data) == 'e02e6ea55d06d08eafec9d043a9be6bdfa392711339395a88d1e33fd6ff75984')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '3f0be1498ef9ca0b434cf697f37afa7172c108b7c157bb07588dd26012bacd29')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    check("必连".encode() not in data and b"pin.dlnaClock" in data)
    WORK.mkdir(exist_ok=True)
    out = WORK/'single-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+f672e5fdb541', 'single-cast', CAST_SERVICE,
                  receiver, home=home, receiver=disable_nva, remove_option='nva-c28aa4fa8425',
                  installed_cast=('dlna-next.zip', '7fef67a33030dcf76933104a645f201a531594b87bf468d02b1221bb4884f70c'))
