"""Recover Bilibili QR requests after transient network failures."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha

BASE = ('save-cast.zip', '6e1b4e1edd11f798a6c5f3d7e9c07458dd097ab5480dd96724d21202327aa3e5')


def receiver(data):
    check(sha(data) == '2137f3b76e71ee2da5c84abfd6332f23da5e288b955ed8a8971f82cc741020ec')
    arm = (WORK.parent/'nva/qnet-dlna').read_bytes()
    check(sha(arm) == 'b9d094f38cd1ef98c117608dd957909365c3cad30a395ade7089027b1ed6775a')
    return arm


def home(data):
    check(sha(data) == '21f01f6313c73de5580af5944190ee826604187952f9b9b716694740d4a3a045')
    web = HERE.parents[1]/'cast_device'
    previous = (web/'bili_saved.js').read_bytes()
    check(sha(previous) == '51a98bd85f2a90c91743cdd00994ec8858e977a3781449f1ffe7d982320ca0df')
    script = (web/'bili_retry.js').read_bytes()
    run(['node','--check'],input=script,check=True)
    data = once(data,previous,script)
    out = WORK/'qnet-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs','test_media_controls.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+9c73a0dea53e', 'qnet-cast', CAST_SERVICE,
                  receiver, home=home, installed_cast=BASE)
