"""Offline OpenSSL interoperability and ABI checks for the exact packaged receiver."""
import argparse
import io
import json
from pathlib import Path
import random
import struct
import subprocess
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_PROT_READ, UC_PROT_WRITE, UC_PROT_EXEC
from unicorn.arm_const import (UC_CPU_ARM_CORTEX_A7, UC_ARM_REG_FPEXC, UC_ARM_REG_SP,
                               UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_D8, UC_ARM_REG_R0)
from build_crypto_neon import align, digest, require
import build_poly1305 as poly
from test_crypto_neon import STACK, STACK_BYTES, SP, INPUT, OUTPUT, KEY, STOP, SAVED_REGS, execute, callsites
from build_record_bench import EXPECTED

CTX = KEY + 128
SITES = {'Init': 0xca536, 'Update': 0xca568, 'Final': 0xca650}


class Authenticator:
    def __init__(self, binary, entries):
        m = self.machine = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        m.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_A7)
        m.reg_write(UC_ARM_REG_FPEXC, 1 << 30)
        elf = ELFFile(io.BytesIO(binary))
        seg = elf.get_segment(elf.num_segments()-1)
        require(seg['p_flags'] == 5 and seg['p_filesz'] == seg['p_memsz'] and
                seg['p_offset'] + seg['p_filesz'] == len(binary), 'module mapping')
        for s in elf.iter_segments():
            if s['p_type'] != 'PT_LOAD' or not s['p_flags'] & 1:
                continue
            start = s['p_vaddr'] & -4096
            m.mem_map(start, align(s['p_vaddr'] + s['p_memsz'] - start, 4096), UC_PROT_READ | UC_PROT_EXEC)
            m.mem_write(s['p_vaddr'], s.data())
        for addr, size in [(STACK, STACK_BYTES), (INPUT, 32768), (KEY, 4096), (OUTPUT, 4096)]:
            m.mem_map(addr, size, UC_PROT_READ | UC_PROT_WRITE)
        self.visited = set()
        for name, addr in entries.items():
            m.hook_add(UC_HOOK_CODE, lambda uc, a, size, label: self.visited.add(label),
                       name, begin=addr, end=addr)

    def call(self, name, *args):
        m = self.machine
        for i, value in enumerate(args):
            m.reg_write(UC_ARM_REG_R0 + i, value)
        saved = {reg: 0x12345678 + reg for reg in SAVED_REGS}
        saved.update({UC_ARM_REG_D8 + i: 0x1234567812345678 + i for i in range(8)})
        for reg, value in saved.items():
            m.reg_write(reg, value)
        m.reg_write(UC_ARM_REG_SP, SP)
        m.reg_write(UC_ARM_REG_LR, STOP | 1)
        site = SITES[name]
        m.emu_start(site | 1, site+4, timeout=2_000_000, count=1_000_000)
        require(m.reg_read(UC_ARM_REG_PC) == site+4 and m.reg_read(UC_ARM_REG_SP) == SP,
                name+' did not return normally')
        require(all(m.reg_read(r) == v for r,v in saved.items()), name+' changed preserved registers')

    def tag(self, key, chunks):
        m = self.machine
        m.mem_write(KEY, key)
        m.mem_write(CTX-16, b'\xa5'*272)
        m.mem_write(OUTPUT, b'\xa5'*48)
        self.call('Init', CTX, KEY)
        for chunk in chunks:
            ptr = INPUT + 32768 - len(chunk)
            if chunk:
                m.mem_write(ptr, chunk)
            self.call('Update', CTX, ptr, len(chunk))
            if chunk:
                require(m.mem_read(ptr, len(chunk)) == chunk, 'input changed')
        self.call('Final', CTX, OUTPUT+16)
        require(m.mem_read(KEY,32) == key, 'key changed')
        require(m.mem_read(CTX-16,272) == b'\xa5'*16 + bytes(240) + b'\xa5'*16, 'context bounds or clearing')
        require(m.mem_read(OUTPUT,16) == m.mem_read(OUTPUT+32,16) == b'\xa5'*16, 'tag bounds')
        return bytes(m.mem_read(OUTPUT+16,16))


def check(package):
    with zipfile.ZipFile(package) as z:
        binary = z.read('usr/z-loader/bin/z-tesla')
        meta = json.loads(z.read('misc/zq-native/crypto-build.json'))
    require(digest(binary) == poly.OUTPUT_SHA == meta['patched_sha256'], 'unrecognized receiver')
    require(meta['chacha20']['patched_sha256'] == poly.INPUT_SHA, 'unexpected intermediate')
    auth = Authenticator(binary, meta['poly1305']['entries'])
    rng = random.Random(1305)
    lengths = [*range(66), 95,96,97,127,128,129,191,192,193,255,256,257,511,512,513,1024,4095,4096,4097,16384]
    for length in lengths:
        key, msg = rng.randbytes(32), rng.randbytes(length)
        expected = subprocess.run(['openssl','mac','-binary','-macopt','hexkey:'+key.hex(),'POLY1305'],
                                  input=msg, stdout=subprocess.PIPE, check=True).stdout
        require(len(expected) == 16, 'missing OpenSSL reference')
        for pieces in ([msg], [msg[:1], msg[1:16], b'', msg[16:21], msg[21:]]):
            require(auth.tag(key, pieces) == expected, 'Poly1305 mismatch for '+str(length))
    require({'Poly1305_Init','Poly1305_Update','Poly1305_Final','poly1305_blocks_neon',
             'poly1305_emit_neon'} <= auth.visited, 'missing ARM dispatch')
    # Repeat the public synthetic EVP benchmark vector using the installed
    # machine-code interfaces. The digest also has an independent Node reference.
    key = bytes(range(1,33))
    msg = bytes((i*13+9) & 255 for i in range(16384))
    sites = callsites(binary)
    first, _ = execute(binary, bytes(64), key, bytes(16), meta['chacha20'], callsite=sites[3])
    encrypted, _ = execute(binary, msg, key, b'\1'+bytes(15), meta['chacha20'], callsite=sites[4])
    tag = auth.tag(first[:32], [bytes([23,3,3,64,16]), bytes(11), encrypted, struct.pack('<QQ',5,len(msg))])
    require(digest(encrypted + tag) == EXPECTED['chacha20-poly1305'], 'authenticated record mismatch')
    print(2*len(lengths), 'ARM authentication tests and 16 KiB authenticated record passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    check(parser.parse_args().package)
