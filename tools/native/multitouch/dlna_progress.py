"""DLNA progress responses on the shared Web Audio Home, BOX_1189B only."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha


def progress(old):
    check(sha(old) == 'c28aa4fa8425b2efc218a7a52bb6d0e51253f55e91188500dadb2efd58254c6f')
    binary = (WORK.parent/'nva/progress-dlna').read_bytes()
    check(sha(binary) == '347bf3bfd83c1106e2b691cd466cb976302f77a9387e70a9f13d0ba259957735')
    return binary


if __name__ == '__main__':
    player_update('shared-output.zip',
                  'df1bc49acce98fad42b4f7591717678da237b9f85c8c6d581096fbc1acb83b7d',
                  b'2.9.11-oc28+391edf7a166b', 'dlna-progress', CAST_SERVICE, progress,
                  installed_cast=('nva-c28aa4fa8425.zip',
                                  '7d25275776be6f0279eb43e597d9fdb99b1592c3585137ebcf3d0ad384d87183'))
