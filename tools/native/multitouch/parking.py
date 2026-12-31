"""Bound existing Bluetooth retry timers on BOX_1189B. No new retry sources."""
import argparse
from pathlib import Path
import sys
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import BT, check, once, player_update, sha
from build_patch import bt_reconnect_gate

BASE = ('recovery.zip','af428cec2e382f48dd97d2b239676fdb0faa553e8729bfd1c84b7a01be86f5c8')
FAST = 'e26b46f411ce488be2596dd119d8c213f858cf86cfff870ff6bdaf83daef6655'
PARK = 'c972e1dde0414ac45536eb318f6d0d4e74c3400f001d11a21cdd9e005a1f20e1'
# Thumb: threshold for the normal branch, saturated delay, post-addition
# comparison and clamp. Keep both calls to the vendor's guarded timer intact.
LIMITS = ((0x10180, 59, 14), (0x10196, 60, 15), (0x101a8, 60, 15), (0x101ac, 60, 15))


def gate(stock):
    original = bt_reconnect_gate(stock)
    ram = bytearray(stock)
    ram[0x17714] = 1
    check(sha(ram) == FAST)
    writes = ''
    for site, previous, value in LIMITS:
        check(ram[site] == previous)
        ram[site] = value
        writes += f"    printf '\\{value:03o}' | dd of=/run/zq-bt/gocsdk bs=1 seek={site} conv=notrunc 2>/dev/null || return 1\n"
    check(sha(ram) == PARK)
    anchor = '    zq_hash=$(sha256sum /run/zq-bt/gocsdk)'
    updated = once(original, anchor, writes + anchor)
    return original.encode(), once(updated, FAST, PARK).encode()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--firmware', type=Path, required=True)
    with ZipFile(parser.parse_args().firmware) as z:
        before, after = gate(z.read('usr/bin/gocsdk'))
    player_update(*BASE, b'2.9.11-oc28+91acf30a11fe', 'parking', BT,
                  lambda launcher: once(launcher, before, after))
