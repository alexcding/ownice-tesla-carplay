"""Native TV ID length and connection diagnostics for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('dash-cast.zip', '150fb1434cdcb80356d113d6c4fadc4353030efb4dc2fe2a52e84f3b0988e156')


def receiver(data):
    check(sha(data) == 'a493564887260077b38a1fd17d24f2c7be10b9c2d0e479b1ec99aa48a8fa311c')
    arm = (WORK.parent/'nva/id-dlna').read_bytes()
    check(sha(arm) == 'f793dfbb1c2a9ef5a8e3af4c7943adb54d10ff91f1d7c26f60cb7950872e425d')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+3d1407bd88ce', 'id-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
