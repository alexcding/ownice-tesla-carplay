"""Persist a display-bound Bilibili session outside the web root."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, CAST_INIT, WORK, check, once, player_update, sha

BASE = ('retry-cast.zip', '51deede7b1632a4a517fa9462a570f96ff4253f754f953d9ec174c99b50e9b7c')


def receiver(data):
    check(sha(data) == '800ef938099da9225ff7817e210728f55a008f95507216221b24899fffd71f4c')
    arm = (WORK.parent/'nva/save-dlna').read_bytes()
    check(sha(arm) == '2137f3b76e71ee2da5c84abfd6332f23da5e288b955ed8a8971f82cc741020ec')
    return arm


def startup(old, new, current):
    src = once(new[CAST_INIT], b'Everything writable by the receiver lives in RAM.',
               b'Only encrypted Bilibili session data persists.')
    marker = b'  : > dlna.json || exit 1'
    # The receiver runs as 65534. A read-only filesystem must not block DLNA.
    new[CAST_INIT] = once(src, marker, b'''  if [ ! -e "$app/.login" ] && [ ! -L "$app/.login" ]; then
    mkdir -m 700 "$app/.login" && chown 65534:65534 "$app/.login"
  fi
'''+marker)
    run(['sh','-n'], input=new[CAST_INIT], check=True)


def home(data):
    check(sha(data) == '95cd2a62d2712a197788aabac8dd25a1d22dc6e76f1221a87764fe466f501a2c')
    web = HERE.parents[1]/'cast_device'
    previous = (web/'bili_login.js').read_bytes()
    check(sha(previous) == '85f9d13da2badca77069d0788196025ae58833d44a719fcd220784077c4e8a09')
    script = (web/'bili_saved.js').read_bytes()
    run(['node','--check'],input=script,check=True)
    data = once(data,previous,script)
    out = WORK/'save-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs','test_media_controls.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+aeca46f25995', 'save-cast', CAST_SERVICE,
                  receiver, home=home, receiver=startup, installed_cast=BASE)
