"""Update only the player on the gesture overlay build, preserving native playback."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha
from historical import active_reader, reader
from cast_device.continuity import track_route


def active_route(main):
    web = HERE.parents[1]/'cast_device'
    main = track_route(main.decode()).encode()
    main = once(main, reader('guidance'), active_reader())
    start = main.index(b'// Only retry an unexpected close.')
    previous = main[start:main.index(b'function Zo(){',start)]
    check(sha(previous)=='42f6cbe65127ca51e220cd3c3f8f3d5d685f59cb0ecaf5156cf22b53b2b3a570')
    main = once(main, previous, (web/'recover_audio.js').read_bytes())
    check(sha(main)=='73459d985f0c0a15b10de47d9fd248bdbb369528f3ffe20c6d21f4ff79f1a0c7')
    run(['node','--input-type=module','--check'],input=main,check=True)
    WORK.mkdir(exist_ok=True)
    output = WORK/'active-route.js'
    output.write_bytes(main)
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs'):
        run(['node', web/test, output],check=True)
    return main


if __name__ == '__main__':
    player_update('gesture-overlay.zip','58aae9ca9cab32690ea471516cb17e5913bc7c660d82d19fe55822e3b989c7fb',
                  b'2.9.11-oc28+6e7e68a06775','active-route',MAIN,active_route)
