"""Install a web-only media request fix on the pinned startup build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def home(data):
    check(sha(data) == '419d52a9d392711f2771addfa24cf2ff77e640357ef7531686af995e94a13123')
    web = HERE.parents[1]/'cast_device'
    old = between(data, b'// Do not contact the local service', b'// Only the fixed event names')
    check(sha(old[:-1]) == '4f2a5c3e9ffb1c5975659c8877e8638bcd92177c7bb47b2456db68b9c498bec2')
    data = once(data, old, (web/'network.js').read_bytes()+b'\n')
    charset = b'<meta charset="utf-8">'
    data = once(data, charset, charset+b'\n<meta name="referrer" content="no-referrer">')
    check(data.count(b'<meta name="referrer"') == 1)
    check(b'frame.referrerPolicy="strict-origin-when-cross-origin"' in data)
    WORK.mkdir(exist_ok=True)
    out = WORK/'dlna-referrer.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    return data


if __name__ == '__main__':
    player_update('dlna-startup.zip',
                  '888fd0ff04d106337f15c9f6ebc083c2b7e5605c9ea7033d32908c05cbcd8324',
                  b'2.9.11-oc28+c02018eb6752', 'dlna-referrer', CAST, home)
