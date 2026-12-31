"""Install paired browser and Bilibili second-load changes on the media build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between


BASE = ('dlna-media.zip', '17b6bd63570d866942fb1554c4b75624de892b65107e5b2199b5d4a7b6771a29')


def receiver(data):
    check(sha(data) == 'd40efff1c221715986a8d386bd11e8875994f64119e9f1f9e9dd634f9899ba44')
    arm = (WORK.parent/'nva/next-dlna').read_bytes()
    check(sha(arm) == '9f90e5978818b8dcf70ad09aebe42d79c495f647fba6b87d52cecf2abacda57a')
    return arm


def home(data):
    check(sha(data) == '479f24c1cb5a058ba1bf072e7cad924a6dacda7aeb6498b351ddd2a38a7ec366')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '97eb352a8a9b61eb7487dd95ae06ae30f5f46563fcd60905183e171dc5346435')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    WORK.mkdir(exist_ok=True)
    out = WORK/'dlna-next.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+96a04278009b', 'dlna-next', CAST_SERVICE,
                  receiver, home=home, installed_cast=BASE)
