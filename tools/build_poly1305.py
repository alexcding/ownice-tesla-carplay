"""Optional OpenSSL 1.1.1w ARM Poly1305 for the pinned oc28 HEVC/NEON receiver."""
import io
from pathlib import Path
import struct
import subprocess
import tempfile
from elftools.elf.elffile import ELFFile

from build_crypto_neon import digest, require, SOURCES

# Only accept the already verified HEVC + ChaCha20 NEON output. The entire
# executable, including all original call sites, is covered by this check.
INPUT_SHA = 'a97b58e02d2f3158272255c5531692fc1dc83f98cd917b026fbd999455e679c1'
OUTPUT_SHA = '15ded63b38f50c6dce4cd8803ebb2bffa04772eec6f683a5729cfa5e38a27009'
PINNED_OUTPUTS = {
    INPUT_SHA: OUTPUT_SHA,
    # Same ARM code and entry sites with the opt-in CarPlay startup focus policy.
    '61089b6a599b48acc2da094dd0cb71a36d9840a5a91547eb648b7093420683c7':
        '0cf3f2b62d2574468f8ccaf68618d2298010f1ac96c0def4640dbf1e3ab98129',
}
CODE_SHA = '423345ae4ad90cf3d17f36d647edc66fa322a9bb08562061961590ec4aaddc2c'
ADDRESS = 0x2a1e00
EXTRA_SOURCES = {
    'crypto/poly1305/asm/poly1305-armv4.pl': 'd0ff864669d1706928b27aec378665cb0e3b307eee5b482ebf29abf1ca5bc067',
    'crypto/poly1305/poly1305.c': '33660bdb9e65ea21d5b76b846b79e717085fd45213b490787b48b8cceefe10f7',
    'crypto/poly1305/poly1305_local.h': '9ade03dbc325f7e454abbc1657c7a737a6204fd2ee158302bf8cb2b7ce64215b',
    'include/crypto/poly1305.h': '16e9d65921e61f0be7c160522c5505d261b17fab81f6cedc93184e8d23f0e30a',
}
# File offsets, lengths and hashes of the three embedded Thumb routines.
ORIGINAL = {
    'Poly1305_Init': (0xd567c, 234, '9f9ddbb0e8a07ee2f019e6c90aa7897d02506ca49e74d8baa57eaed28278a7dc'),
    'Poly1305_Update': (0xd5768, 2362, '83f5860976497b76e508b7a4fa24f0d4d874e7de5da6d60a04a73405cd11f18d'),
    'Poly1305_Final': (0xd60a4, 1520, '1d9ba16335680eedeba2a9cb0a924b3b23063c11d9a879106e6e20d0ca9d5b28'),
}


def compile_module(source, clang, linker):
    """Link the upstream public API and assembly together with no libc dependencies."""
    with tempfile.TemporaryDirectory(prefix='ownice-poly-') as folder:
        work = Path(folder)
        for path, expected in {**EXTRA_SOURCES, 'arm_arch.h': SOURCES['arm_arch.h']}.items():
            data = (source / Path(path).name).read_bytes()
            require(digest(data) == expected, 'OpenSSL source mismatch: ' + path)
            dest = work / path.removeprefix('include/')
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        # Freestanding declarations for the only two external dependencies.
        # The upstream C module copies partial blocks of at most 15 bytes.
        (work/'stdlib.h').write_text('#include <stddef.h>\n')
        (work/'string.h').write_text('#include <stddef.h>\nvoid *memcpy(void *,const void *,size_t);\n')
        (work/'openssl').mkdir()
        (work/'openssl/crypto.h').write_text('void OPENSSL_cleanse(void *, size_t);\n')
        (work/'module.c').write_text('''#include "crypto/poly1305/poly1305.c"
_Static_assert(sizeof(POLY1305) == 240 && _Alignof(POLY1305) == 8, "unexpected ABI");
_Static_assert(offsetof(POLY1305, num) == 224, "unexpected layout");
const unsigned int OPENSSL_armcap_P = 1;
void *memcpy(void *out, const void *in, size_t n) {
    unsigned char *d = out;
    const unsigned char *s = in;
    while (n--) *d++ = *s++;
    return out;
}
void OPENSSL_cleanse(void *buf, size_t n) {
    volatile unsigned char *p = buf;
    while (n--) *p++ = 0;
}
''')
        subprocess.run(['perl', 'crypto/poly1305/asm/poly1305-armv4.pl', 'void', 'poly.S'],
                       cwd=work, check=True)
        flags = [clang, '--target=armv7-linux-gnueabihf', '-mcpu=cortex-a7', '-mfpu=neon-vfpv4',
                 '-mfloat-abi=hard', '-marm', '-ffreestanding', '-fno-pic', '-fno-pie', '-fno-stack-protector',
                 '-O3', '-DPOLY1305_ASM', '-I.', '-c']
        subprocess.run([*flags, 'module.c', 'poly.S'], cwd=work, check=True)
        (work/'module.ld').write_text('''SECTIONS {
            .text 0x2a1e00 : { *(.text*) *(.rodata*) }
            /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.comment*) }
        }''')
        subprocess.run([linker, '--no-undefined', '--fatal-warnings', '-T', 'module.ld',
                        '-e', 'Poly1305_Init', 'module.o', 'poly.o', '-o', 'module.elf'],
                       cwd=work, check=True)
        elf = ELFFile(io.BytesIO((work/'module.elf').read_bytes()))
        text = elf.get_section_by_name('.text')
        require(elf['e_machine'] == 'EM_ARM' and elf.little_endian and elf.elfclass == 32 and
                text['sh_addr'] == ADDRESS and text['sh_flags'] == 6, 'invalid ARM module')
        for s in elf.iter_sections():
            if s['sh_size']:
                require(s['sh_type'] not in ('SHT_REL', 'SHT_RELA') and
                        (not s['sh_flags'] & 2 or s.name == '.text'), 'unexpected section '+s.name)
        symbols = elf.get_section_by_name('.symtab')
        entries = {}
        for name in (*ORIGINAL, 'poly1305_blocks_neon', 'poly1305_emit_neon', 'OPENSSL_armcap_P'):
            sym, = symbols.get_symbol_by_name(name)
            addr = sym['st_value']
            require(ADDRESS <= addr < ADDRESS + text['sh_size'] and addr % 4 == 0, 'invalid '+name)
            entries[name] = addr
        code = text.data()
        require(struct.unpack_from('<I', code, entries['OPENSSL_armcap_P']-ADDRESS)[0] == 1,
                'unexpected NEON capability')
        require(digest(code) == CODE_SHA, 'unreviewed Poly1305 code: '+digest(code))
        return code, entries


def patch_binary(neon, code, entries):
    input_sha = digest(neon)
    require(input_sha in PINNED_OUTPUTS, 'unsupported Poly1305 input')
    output_sha = PINNED_OUTPUTS[input_sha]
    require(digest(code) == CODE_SHA, 'Poly1305 payload mismatch')
    elf = ELFFile(io.BytesIO(neon))
    last = elf.num_segments()-1
    seg = elf.get_segment(last)
    require(seg['p_type'] == 'PT_LOAD' and seg['p_flags'] == 5 and
            seg['p_filesz'] == seg['p_memsz'] and seg['p_vaddr'] + seg['p_memsz'] == ADDRESS
            and seg['p_offset'] + seg['p_filesz'] == len(neon), 'unexpected NEON mapping')
    require(neon[0xd5678:0xd567c] == bytes.fromhex('f0207047'), 'unexpected context size')
    output = bytearray(neon)
    # Extend only the last RX segment. Existing headers and ChaCha20 keep their addresses.
    size = seg['p_filesz'] + len(code)
    struct.pack_into('<II', output, elf['e_phoff'] + last*elf['e_phentsize'] + 16, size, size)
    for name, (off, length, expected) in ORIGINAL.items():
        require(digest(neon[off:off+length]) == expected, name+' original code changed')
        output[off:off+8] = bytes.fromhex('dff800f0') + struct.pack('<I', entries[name])
    output.extend(code)
    require(digest(output) == output_sha, 'unreviewed receiver: '+digest(output))
    return bytes(output), dict(input_sha256=input_sha, patched_sha256=output_sha,
                               upstream_sources_sha256=EXTRA_SOURCES, payload_sha256=CODE_SHA,
                               address=ADDRESS, entries=entries, deployment_validated=False)
