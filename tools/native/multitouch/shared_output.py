"""Share the browser output across the CarPlay iframe and direct casts."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha
from cast_device.build import between

WEB = HERE.parents[1]/'cast_device'


def carplay(main):
    check(sha(main) == '73459d985f0c0a15b10de47d9fd248bdbb369528f3ffe20c6d21f4ff79f1a0c7')
    old = between(main, b'// The legacy BOX_1189B', b'\nconst carPCM=createCarAudio(')
    check(sha(old) == 'b4cd3b78a79169e3fbd6074bd679e4248ebd97922ab842901a4ee7f49a7772c5')
    main = once(main, old, (WEB/'carplay-audio.js').read_bytes())
    run(['node', '--input-type=module', '--check'], input=main, check=True)
    WORK.mkdir(exist_ok=True)
    out = WORK/'shared-output.js'
    out.write_bytes(main)
    for test in ('test_guidance.cjs', 'test_recover_audio.cjs', 'test_audio_handoff.cjs'):
        run(['node', WEB/test, out], check=True)
    return main


def home(data):
    check(sha(data) == '89bc01f0eed3c4981c7e997e5cf7196f7e9e5fe606d6127b97a83ceac40bb2d8')
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '85b5010b7ee37e32c08f6eb0f11f7cfe345af6c614c9605d2cf860ab21cf79b0')
    data = once(data, old, (WEB/'network.js').read_bytes()+b'\n')
    out = WORK/'shared-output.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', WEB/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('cast-audio.zip',
                  '272e2408f04b8cd06669ffbd53a42a88e1a27777ef24c21de6f6e635ebc28be8',
                  b'2.9.11-oc28+89aca55b972a', 'shared-output', MAIN, carplay, home=home)
