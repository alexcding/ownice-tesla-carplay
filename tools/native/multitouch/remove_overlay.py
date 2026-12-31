"""Remove the mouse gesture palette while preserving the two-contact player."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, WORK, SETTINGS_JS, check, once, player_update, sha


def remove_overlay(settings):
    check(sha(settings) == 'ab5fb9221a355ab231b376ee923ee9872fcc37cc161b7b019b11c0778da9d8fd')
    palette = (HERE.parents[2]/'player/gesture-overlay.js').read_bytes()
    for part in (palette+b'\n', b'\n    if (rawTouch) syncGestures = mountGestureOverlay();',
                 b'  let syncGestures;\n', b'\n    syncGestures?.();'):
        settings = once(settings, part, b'')
    # Exactly the original multitouch settings, before the optional overlay.
    check(sha(settings) == '3a13dd83172e07e8e274c5d15913254a4942d04709611576d3ef8fcb49dbc3bc')
    run(['node', '--check'], input=settings, check=True)
    WORK.mkdir(exist_ok=True)
    (WORK/'touch-only.js').write_bytes(settings)
    return settings


if __name__ == '__main__':
    player_update('nva-c28aa4fa8425.zip',
                  '7d25275776be6f0279eb43e597d9fdb99b1592c3585137ebcf3d0ad384d87183',
                  b'2.9.11-oc28+4066c04807d4', 'touch-only', SETTINGS_JS,
                  remove_overlay, remove_option='gesture-overlay')
