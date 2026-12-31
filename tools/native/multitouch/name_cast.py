"""TV name compatibility trial for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('id-cast.zip', '23f413ba4bb815ab362dfabc9d9f121e02f59571d1a7496aa35f5f566d444d11')


def receiver(data):
    check(sha(data) == 'f793dfbb1c2a9ef5a8e3af4c7943adb54d10ff91f1d7c26f60cb7950872e425d')
    arm = (WORK.parent/'nva/name-dlna').read_bytes()
    check(sha(arm) == '17282bb264b2482c505261ab0c4824e4313eb1a66f769f4ff487742b189ccbd6')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+8029b9fba1ee', 'name-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
