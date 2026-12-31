"""Player-only delta for the verified HT40 startup build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, check, once, player_update, sha
PLAYER = HERE.parents[2]/"player"

def settings(data):
    start = b'  function closestArea('
    end = b'  for (const profile of DISPLAYS)'
    source = (PLAYER/'zq-settings.js').read_bytes()
    result = once(data, data[data.index(start):data.index(end)],
                  source[source.index(start):source.index(end)])
    run(['node','--check'],input=result,check=True)
    return result

BASE = ('wifi-startup.zip','6b000401226091db4442fcc357efa36d85f42a2457562595d2745ace80f9c292')


def player(data):
    old = data[data.index(b'// Included only in the experimental'):data.index(b'const zqAreas=')]
    check(sha(old)=='e6de527ae94d8ed649152233ce9f2927950db06505ab4beb225885b6c5b24ace')
    # Recreate the hash-pinned three-view input for expanded.py.
    controller=(HERE.parents[2]/"player/view-areas.js").read_text()
    controller=once(controller,'      // Extended receivers use bits 19..21 of operation 2 for the area.\n      // Keep a separate ten-bit sequence number for matching late replies.\n      const operation = index < 2 ? index << 8 : 0x800000 | ((index-2) << 19);\n      let word = 0x5a000000 + ((++counter & 1023) << 9) + operation;\n',
                    '      let word = 0x5a000000 + ((++counter & 16383) << 9) + (index === 2 ? 0x800000 : index << 8);\n')
    controller=once(controller,'      const expected = index > 2 ? 0x4000+index : index === 2 ? profile.wide.w : profile.side;\n',
                    '      const expected = index === 2 ? profile.wide.w : profile.side;\n')
    controller=once(controller,'            const pending = code === 0 || (code >= 0x4003 && code <= 0x4008) || code === 1 || code === profile.side || code === profile.wide?.w;\n',
                    '            const pending = code === 1 || code === profile.side || code === profile.wide?.w;\n')
    controller=once(controller,'      if (profile.areas) return profile.areas[current][0];\n',
                    '')
    controller=once(controller,'      if (profile.areas) return Math.min(h,profile.areas[current][1]);\n',
                    '')
    data = once(data,old,controller.encode())
    run(['node','--input-type=module','--check'],input=data,check=True)
    return data


if __name__ == '__main__':
    player_update(*BASE,b'2.9.11-oc28+28fc3ea5118c','view-areas',MAIN,player,settings=settings)
