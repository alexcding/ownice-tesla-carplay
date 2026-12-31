"""Try public 1080p playback on the single receiver."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between


BASE = ('single-cast.zip', '2719ef4a26e6ef03705316bc2d7eec4c58b28e44eb17faf009dd4341cbcbc920')


def receiver(data):
    check(sha(data) == '915cb181f04a6a4561babfdc4be719f75cc611cdf5ffc9a22c82e2715e970a9c')
    arm = (WORK.parent/'nva/hd-dlna').read_bytes()
    check(sha(arm) == 'f807ed3c12c7c7681c530de45bd87a55b7e72718ea4e233674e43e5c47ccbb1a')
    return arm


def home(data):
    check(sha(data) == 'c7704fb298796de9ef153c68d7d4863086624c3a04ed9c52695439a69391d898')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == 'fa0ec44d14e93a692216d0fe7176a36c7b400f9cbfabef85811c74ed2cdcb4bd')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    check("必连".encode() not in data and b"pin.dlnaClock" in data)
    cast = b'        <section id="cast-settings">'
    wireless = b'        <h3>Wireless projection</h3>'
    anchor = b'        <small>Based on LIVI'
    data = once(data, between(data, cast, wireless), b'')
    panel = between((web/'receivers.html').read_bytes(), cast, anchor)
    data = once(data, anchor, panel+anchor)
    WORK.mkdir(exist_ok=True)
    out = WORK/'hd-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+549836103686', 'hd-cast', CAST_SERVICE,
                  receiver, home=home, installed_cast=BASE)
