"""TV discovery metadata for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('shared-cast.zip', 'ae52cc58aae1137c528eb89e2b47daf1adbf6ce22124c1cd175bb2fbdaa95ccf')


def receiver(data):
    check(sha(data) == '26f89a3fbdd49b00849d50b37c7d0caf92274359c128b38f57ed4aec68872108')
    arm = (WORK.parent/'nva/tv-dlna').read_bytes()
    check(sha(arm) == '5066dfcf475ca060d70be0550e6ff5517fe52ce6f629e07987e26508982616a9')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+55f083b27506', 'tv-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
