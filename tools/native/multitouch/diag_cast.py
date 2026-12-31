"""Playback diagnostics and optional NVA fields for the shared Ownice T3 renderer."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import CAST_SERVICE, WORK, check, player_update, sha

BASE = ('name-cast.zip', '4c26df4bf702ee5ed952ea970b65aeb1df793597d8755d3b19f75e7293fa4702')


def receiver(data):
    check(sha(data) == '17282bb264b2482c505261ab0c4824e4313eb1a66f769f4ff487742b189ccbd6')
    arm = (WORK.parent/'nva/diag-dlna').read_bytes()
    check(sha(arm) == '5569341778b3d3f10851049f5477c8c2610ff9630af55876a2ee9535938adce9')
    return arm


if __name__ == '__main__':
    player_update(*BASE, b'2.9.11-oc28+2fe484379622', 'diag-cast', CAST_SERVICE,
                  receiver, installed_cast=BASE)
