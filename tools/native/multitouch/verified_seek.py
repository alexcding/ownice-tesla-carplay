"""Web-only cast seek verification for the pinned DLNA slider installation."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def playback(data):
    check(sha(data) == 'dfa2eb5b25539a15c426d7194e7d0ee2995dcacc187c72fbb5192c31220bfdd6')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '113d8292a9af538507d8860c1b94666b0d9de136a50578a97e24c819eb039b2a')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    panel = between((web/'receivers.html').read_bytes(), b'        <details id="cast-seeks"', b'        </section>')
    anchor = b'        </section>\n        <h3>Wireless projection</h3>'
    data = once(data, anchor, panel+anchor)
    WORK.mkdir(exist_ok=True)
    out = WORK/'seek-frames.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('verified-seek.zip',
                  '7f2b1d62e2a183b580b9ef027cea4cd4b521b4e981180c704106cfff28a84a0a',
                  b'2.9.11-oc28+158677c682e0', 'seek-frames', CAST, playback)
