"""Build the two-contact delta only for the pinned T3 touch103 installation."""
from pathlib import Path
import struct
import sys
from subprocess import run

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'carplay_audio'))
from direct_aac import checked
from upgrade import (OUT, MAIN, PAGE, CAST, PLUGIN, S24, MARKER, LOGGER, RESTORE,
                     BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION, WORKER, ZLINK,
                     NATIVE_META, build_identity, make, verify, check, sha, once,
                     VIDEO_JS, SETTINGS_JS)
from native_hevc import ELF, getter, branch, tool

WORK = OUT.parent/'multitouch'
SOURCE = '46659ea831160fd48d6db053d258dc990ffbade245f118e4181b010672812dbd'
TARGET = '838ef7d61bd243f71e42279688bc5480c50fd32bf925c511c7e96a8a115b5240'


def native(original):
    extended = sha(original) == "18fb5c30331035ca262c40e0f5159e4a8e885f13dcd6b9848f61e620f5bc4f91"
    check(extended or sha(original) == SOURCE)
    size = 2100 if extended else 0x72b
    elf = ELF(original)
    rx, rw = elf.ph[4], elf.ph[2]
    check(rx == [1,0xf0000,0x100000,0x100000,size,size,5,65536])
    check(rw[2]+rw[5] == 0xf2f74 and rw[6] == 6)
    # cp_touch references this same HID handle before and after report packing.
    for load,pc in ((0x5b23c,0x5b208),(0x5b240,0x5b226)):
        check(struct.unpack_from('<I', original, load)[0] + pc == 0xf127c)
    asm = '.syntax unified\n.thumb\n.text\n'
    asm += getter('touch_device','device_slot',True) + getter('touch_seen','seen_slot')
    defs = 'device_slot = 0xf127c; seen_slot = 0xf2f74;\n'
    imports = elf.imports()
    for name in ('malloc','HIDDevicePostReport','fopen','fwrite','fclose'):
        defs += f'addr_{name} = {imports[name]};\n'
        asm += f"""
.balign 4
.global {name}
.hidden {name}
.type {name},%function
.thumb_func
{name}:
    ldr.w r12, 1f
0:  add r12, pc
    bx r12
.balign 4
1:  .word addr_{name} - (0b + 4)
"""
    (WORK/'imports.S').write_text(asm)
    (WORK/'input.ld').write_text(defs + """
SECTIONS {
    . = @START@;
    .input : { *(.text*) *(.rodata*) }
    .invalid : { *(.data*) *(.bss*) *(.got*) *(.init_array*) *(.fini_array*) }
    /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.comment*) *(.note*) }
    ASSERT(SIZEOF(.invalid) == 0, "unexpected writable data")
}
""".replace("@START@",hex(rx[2]+((size+3)&~3))))
    for src in [WORK/'imports.S', HERE/'touch.c']:
        run([tool('clang','ZQ_CLANG'),'--target=armv7-linux-gnueabihf','-mthumb','-mcpu=cortex-a7',
             '-mfpu=vfpv3-d16','-mfloat-abi=hard','-Oz','-ffreestanding','-fPIC','-fno-builtin',
             '-fno-stack-protector','-fvisibility=hidden','-Wall','-Wextra','-Werror','-c',src,
             '-o',WORK/(src.stem+'.o')],check=True)
    run([tool('ld.lld','ZQ_LLD'),'-T','input.ld','--no-undefined','--fatal-warnings',
         '--pic-veneer','-e','dual_descriptor','imports.o','touch.o','-o','input.elf'],cwd=WORK,check=True)
    payload = ELF((WORK/'input.elf').read_bytes())
    check(not any(s[1] in (4,9) and s[5] for s in payload.sh))
    symbols = {s[0]:s[1] for s in payload.symbols()}
    # Existing executable segment ends before the section table. Insert
    # there, moving only the non-loaded string table and section headers.
    end = rx[1]+rx[4]
    code = bytes(-size%4)+payload.section('.input')
    code += bytes(-len(code)%4)
    check(elf.e[6] >= end and len(code) < 0x1000)
    image = bytearray(original[:end]+code+original[end:])
    rx[4] += len(code)
    rx[5] += len(code)
    rw[5] += 4
    for i in (2,4):
        struct.pack_into('<8I',image,elf.e[5]+32*i,*elf.ph[i])
    table = elf.e[6]+len(code)
    struct.pack_into('<I',image,32,table)
    for i,section in enumerate(elf.sh):
        if section[4] >= end:
            check(not (section[2]&2))
            struct.pack_into('<I',image,table+i*40+16,section[4]+len(code))
    for site,prior,name in [(0x673c4,'b0b59cb0','dual_descriptor'), (0x5b1f6,'80b586b0','dual_touch')]:
        check(image[site:site+4].hex()==prior)
        image[site:site+4] = branch(site,symbols[name])
    check(ELF(image).imports() == imports)
    return bytes(image)


def player(settings):
    body = (HERE.parents[2]/'player/multitouch.js').read_bytes()
    first,last = b'  function onPointerDown(e)',b'  function onWorkerNote(e)'
    check(settings.count(first)==settings.count(last)==1)
    settings = once(settings,settings[settings.index(first):settings.index(last)],body)
    settings = once(settings,b'One pointer owns the entire gesture.',b'Two slots for wireless CarPlay.')
    settings = once(settings,b'if (m.session_state !== ctrl.state) {',
        b'if (ended || changedProjection) gesture = null;\n            if (m.session_state !== ctrl.state) {')
    settings = once(settings,b'this.addEventListener("message", e => {',
        b'this.addEventListener("close", () => { gesture = null; });\n        this.addEventListener("message", e => {')
    run(['node','--check'],input=settings,check=True)
    return settings


def build():
    WORK.mkdir(exist_ok=True)
    with checked(OUT/'touch103.zip','48b15c200595f0b59916c6495cbf8000149516d35bb23c03fcd483db4e27b70d') as z:
        old = {p:z.read(p) for p in (PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,
                                     BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER)}
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native_files = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p:sha(z.read(p)) for p in native_files+[WORKER] if p != ZLINK}
        old[ZLINK] = z.read(ZLINK)
    previous = old[BUILD_ID_PATH].strip()
    check(previous == b'2.9.11-oc28+93d3b91f8b45')
    new = dict(old)
    new[ZLINK] = native(old[ZLINK])
    new[SETTINGS_JS] = player(old[SETTINGS_JS])
    (WORK/'candidate.so').write_bytes(new[ZLINK])
    (WORK/'settings.js').write_bytes(new[SETTINGS_JS])
    print('Native SHA256',sha(new[ZLINK]))
    check(sha(new[ZLINK]) == TARGET)
    def tag(b):
        return sha(b)[:12].encode()
    prefix = b'cast-settings.js?v='
    new[PAGE] = once(old[PAGE],prefix+tag(old[SETTINGS_JS]),prefix+tag(new[SETTINGS_JS]))
    # The iframe query must also change when only the settings script changes.
    label = b'"audioBuild","'
    new[CAST] = once(old[CAST],label+tag(old[MAIN])+b'"',label+tag(new[PAGE])+b'"')
    files = (PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,ZLINK)
    options = old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+',multitouch'
    identity = build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in files},options)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    for p in (MARKER,LOGGER):
        check(old[p].count(previous)==2)
        new[p] = old[p].replace(previous,current)
    check({p for p in old if new[p] != old[p]} ==
          {ZLINK,SETTINGS_JS,PAGE,CAST,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER})
    forward = make('multitouch',old,new,guards)
    reverse = make('restore-multitouch',new,old,guards)
    verify(old,new,forward,reverse)


if __name__=='__main__':
    build()
