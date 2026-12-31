"""Pair the Bilibili DLNA media fallback and Home on the seek-frames build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between


def receiver(data):
    check(sha(data) == 'fa4c05a826d11cb7097c1d9e24834f288a3a09d5f51bcbad873af76d0e7d758f')
    arm = (WORK.parent/'nva/media-dlna').read_bytes()
    check(sha(arm) == 'd40efff1c221715986a8d386bd11e8875994f64119e9f1f9e9dd634f9899ba44')
    return arm


def home(data):
    check(sha(data) == '2a1991596d14d6fb14e125943696aded2ca37979a813fe8952878979458f100e')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '320b98b783543b8a1af67229ffa2b50a574bc5338e53c6c628f840b4f01c2c40')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    end = b'        </section>'
    old = between(data, b'        <details id="cast-seeks"', end)
    panel = between((web/'receivers.html').read_bytes(), b'        <p id="cast-error"', end)
    data = once(data, old, panel)
    WORK.mkdir(exist_ok=True)
    out = WORK/'dlna-media.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('seek-frames.zip',
                  '45059da1e1f4fb46bf35d503cca597bdef45995ceb1168fd062cba982917f901',
                  b'2.9.11-oc28+bb7ff7960afb', 'dlna-media', CAST_SERVICE, receiver, home=home,
                  installed_cast=('dlna-slider.zip','7785b9617c2b86336d3e043c496e9150523dee8e826d0a8e11a334b44fc8d65b'))
