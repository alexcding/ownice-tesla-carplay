"""Update only Home's cast controls and network media playback on the touch-only build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def cast_controls(data):
    check(sha(data) == '8ce67dcd8c4b2dddbbd394bf8a89c522109d8fa2512e803fc2e0284a6d264a06')
    web = HERE.parents[1]/'cast_device'
    html = data.decode()
    start, end = 'function revealOverlay(){', 'selection.onblur='
    html = once(html, between(html, start, end), between((web/'device.js').read_text(), start, end))
    css = between(html, 'main{--inset:clamp', 'main{inset:0;border-radius:0}')
    html = once(html, css, (web/'switch.css').read_text())
    network = between(html, '// Do not contact the local service', '// Only the fixed event names')
    html = once(html, network, (web/'network.js').read_text()+'\n')
    WORK.mkdir(exist_ok=True)
    out = WORK/'cast-audio.html'
    out.write_text(html)
    for test in ('test_receivers.cjs', 'test_media_controls.cjs', 'test_audio_check.cjs', 'test_media_check.cjs'):
        run(['node', web/test, out], check=True)
    print('Home SHA256', sha(html.encode()))
    return html.encode()


if __name__ == '__main__':
    player_update('touch-only.zip',
                  '520cfd7da3c853858f0b0ac9a4d17dc50bb93d5f53544df8ca6673906c3fd416',
                  b'2.9.11-oc28+631fce1519c8', 'cast-audio', CAST, cast_controls)
