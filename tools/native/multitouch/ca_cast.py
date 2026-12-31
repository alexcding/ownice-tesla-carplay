"""Bilibili API trust root for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('diag-cast.zip', 'dc058ebbd46d6263cb3140b37e6491c247854d5384ae1749de183a81b77a8afa')


def receiver(data):
    check(sha(data) == '5569341778b3d3f10851049f5477c8c2610ff9630af55876a2ee9535938adce9')
    arm = (WORK.parent/'nva/ca-dlna').read_bytes()
    check(sha(arm) == '152591395cc6fd4f13e25a556fa365378dbdfa36bfc711ad5d59b5758346708a')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+25603b8ed13a', 'ca-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
