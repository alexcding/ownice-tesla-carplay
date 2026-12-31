"""Install a web-only startup seek fix on the pinned DLNA replacement build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def home(data):
    check(sha(data) == 'f55b26a07a4c20eb7b758fd7503d6b46e18f42a3e81ad973ca4877ceb87aeef5')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '1543dc62557b3b020c5f51b55a4a476004ebdaa4399bac236390a2bda40cf33d')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    WORK.mkdir(exist_ok=True)
    out = WORK/'dlna-startup.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('dlna-next.zip',
                  '7fef67a33030dcf76933104a645f201a531594b87bf468d02b1221bb4884f70c',
                  b'2.9.11-oc28+56592a42df7b', 'dlna-startup', CAST, home)
