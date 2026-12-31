"""One Ownice T3 renderer for DLNA and Bilibili NVA."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('hd-cast.zip', 'f5cee651f70ed580abeb0d0adecaea653ee19fbb3589a1bd8f44f3ad83c251f4')


def receiver(data):
    check(sha(data) == 'f807ed3c12c7c7681c530de45bd87a55b7e72718ea4e233674e43e5c47ccbb1a')
    arm = (WORK.parent/'nva/shared-dlna').read_bytes()
    check(sha(arm) == '26f89a3fbdd49b00849d50b37c7d0caf92274359c128b38f57ed4aec68872108')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+92f48f280128', 'shared-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
