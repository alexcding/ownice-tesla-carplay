"""Install shared NVA discovery and browser DASH playback."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between
from cast_device.dash_fixture import fixture


BASE = ('tv-cast.zip', 'b0dafd9de6b947ad29e71c9480c44d83d3e6f492ef768510aed6ed912f132319')


def receiver(data):
    check(sha(data) == '5066dfcf475ca060d70be0550e6ff5517fe52ce6f629e07987e26508982616a9')
    arm = (WORK.parent/'nva/dash-dlna').read_bytes()
    check(sha(arm) == 'a493564887260077b38a1fd17d24f2c7be10b9c2d0e479b1ec99aa48a8fa311c')
    return arm


def home(data):
    check(sha(data) == 'bbe53f850b65234d5fa492ab4bdc113c6af503dfd2cac93481441fc7bebcf6db')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '5a7a752eb1cacf4c596fa911f1439f49a1e7458b5c63f8d35b94a53fdb329180')
    script = b'window.owniceDashFixture='+fixture()+b';\n'+(web/'network.js').read_bytes()
    data = once(data, old, script+b'\n')
    WORK.mkdir(exist_ok=True)
    out = WORK/'dash-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+6bb8fc4e1756', 'dash-cast', CAST_SERVICE,
                  receiver, home=home, installed_cast=BASE)
