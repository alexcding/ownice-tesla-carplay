"""Share the browser output across the CarPlay iframe and direct casts."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha
from cast_device.build import between
from historical import active_reader, reader, shared_network

WEB = HERE.parents[1]/'cast_device'


def carplay(main):
    check(sha(main) == '73459d985f0c0a15b10de47d9fd248bdbb369528f3ffe20c6d21f4ff79f1a0c7')
    main = once(main, active_reader(), reader('shared'))
    check(sha(main) == '55c5f2e5bc33f5345e4d3822a8b38fce5a8b0fe1b4d21f681e04d8137693ed47')
    run(['node', '--input-type=module', '--check'], input=main, check=True)
    WORK.mkdir(exist_ok=True)
    out = WORK/'shared-output.js'
    out.write_bytes(main)
    for test in ('test_guidance.cjs', 'test_recover_audio.cjs'):
        run(['node', WEB/test, out], check=True)
    return main


def home(data):
    check(sha(data) == '89bc01f0eed3c4981c7e997e5cf7196f7e9e5fe606d6127b97a83ceac40bb2d8')
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    data = once(data, old, shared_network(old[:-1])+b'\n')
    # Before overlay.player_update refreshes audioBuild. The modern picker
    # and frame/seek controls were added after this archived Home.
    check(sha(data)=='8859bb6407dcc63758824a3f9bb3396e2a8f3c2d4a7e51e3bdc77d918e273660')
    out = WORK/'shared-output.html'
    out.write_bytes(data)
    run(['node', WEB/'test_audio_handoff.cjs', WORK/'shared-output.js', out], check=True)
    for test in ('test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', WEB/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('cast-audio.zip',
                  '272e2408f04b8cd06669ffbd53a42a88e1a27777ef24c21de6f6e635ebc28be8',
                  b'2.9.11-oc28+89aca55b972a', 'shared-output', MAIN, carplay, home=home)
