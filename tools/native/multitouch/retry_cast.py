"""Retry transient Bilibili lookups and report network phases for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('qr-cast.zip', 'a8125343c35375d3faa40b5fe2ca038b3e12d3fe592e8f4fbd7665d1beeeb8f5')


def receiver(data):
    check(sha(data) == '8f2051997c42d08b638d253f8fdb84daaecb3129fe48efbe3e280c16da1a9969')
    arm = (WORK.parent/'nva/retry-dlna').read_bytes()
    check(sha(arm) == '800ef938099da9225ff7817e210728f55a008f95507216221b24899fffd71f4c')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+66383fcafa4c', 'retry-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
