"""Session-only Bilibili web sign-in on the connected display."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST_SERVICE, WORK, check, once, player_update, sha

BASE = ('ca-cast.zip', 'afd4a10b07f72aa170cf93cbfb43fdd25ff4fce9da0aa30ff0e455f0d3159efa')


def receiver(data):
    check(sha(data) == '152591395cc6fd4f13e25a556fa365378dbdfa36bfc711ad5d59b5758346708a')
    arm = (WORK.parent/'nva/qr-dlna').read_bytes()
    check(sha(arm) == '8f2051997c42d08b638d253f8fdb84daaecb3129fe48efbe3e280c16da1a9969')
    return arm


def home(data):
    check(sha(data) == 'ace076fcb0d5412f0464633c89b35db4ae8eecd5f522257d32bd65af5425217b')
    web = HERE.parents[1]/'cast_device'
    # Reconstruct this generation from its pinned predecessor, independent
    # of the current Home player and connection-history transport.
    start = data.index(b'// Do not contact the local service')
    original = data[start:data.index(b'\n// Only the fixed event names', start)]
    anchor = b'      if(await receive()!=="ready") throw Error("DLNA unavailable");'
    script = once(original, anchor, anchor +
                  b'\n      if(clock && pin.nva && mode!=="youtube")window.installBiliLogin?.(link,signal,status);')
    check(sha(original) == 'a6ed4488330b696718aa09a7f1bf503d3200d16800155d66fa39713804b8a83f')
    data = once(data, original, (web/'bili_login.js').read_bytes()+script)
    out = WORK/'qr-cast.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs','test_media_controls.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+a95409e0567d', 'qr-cast', CAST_SERVICE,
                  receiver, home=home, installed_cast=BASE)
