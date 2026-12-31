"""Update DLNA position metadata on the pinned BOX_1189B progress service."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('dlna-progress.zip', '70971d2952c263f78e5c72e4af7480dd59bb4226bf4b0f112a4828191512cdf2')


def slider(old):
    check(sha(old) == '347bf3bfd83c1106e2b691cd466cb976302f77a9387e70a9f13d0ba259957735')
    binary = (WORK.parent/'nva/slider-dlna').read_bytes()
    check(sha(binary) == 'fa4c05a826d11cb7097c1d9e24834f288a3a09d5f51bcbad873af76d0e7d758f')
    return binary


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+4898c7273022', 'dlna-slider', CAST_SERVICE, slider,
                  installed_cast=BASE)
