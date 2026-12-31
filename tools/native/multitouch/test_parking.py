"""Exercise the timer arithmetic only, stopping at both scheduler calls."""
import struct
import sys
from pathlib import Path
from zipfile import ZipFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_PC

sys.path.insert(0, str(Path(__file__).resolve().parent))
from parking import gate, LIMITS, PARK, sha, check


def exercise(image, limit):
    cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    cpu.mem_map(0x10000, 4096)
    cpu.mem_write(0x1017a, bytes(image[0x1017a:0x10230]))
    cpu.mem_map(0xaa000, 4096)
    for start in range(256):
        cpu.mem_write(0xaa778, struct.pack('<I', start))
        # A normal or saturated branch reaches one of two BL instructions.
        call = 0x10186 if start < limit else 0x1019e
        cpu.emu_start(0x1017b, call, count=10)
        check(cpu.reg_read(UC_ARM_REG_PC) == call)
        check(cpu.reg_read(UC_ARM_REG_R0) == min(start, limit))
        cpu.emu_start((call + 4) | 1, 0x101c6, count=24)
        check(cpu.reg_read(UC_ARM_REG_PC) == 0x101c6)
        check(struct.unpack('<I', cpu.mem_read(0xaa778, 4))[0] == min(start + 5, limit))


if __name__ == '__main__':
    with ZipFile(sys.argv[1]) as z:
        image = bytearray(z.read('usr/bin/gocsdk'))
    gate(bytes(image))
    exercise(image, 60)
    image[0x17714] = 1
    for site, _, value in LIMITS:
        image[site] = value
    check(sha(image) == PARK)
    exercise(image, 15)
    print('All 512 timer cases passed')
