"""Offline link of one CarPlay audio extension into the verified oc28 library."""
import hashlib
from pathlib import Path
import struct
import subprocess
import sys
from zipfile import ZipFile
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from native_hevc import ELF, branch, tool

OUT = HERE.parents[2]/"build/carplay-audio"
BASE = OUT.parent/"airplay-rea/receiver-audio.zip"
AIR = "usr/z-loader/lib/libAirPlay.so"
CORE = OUT.parent/"hardware-check/libCoreUtils.so"
SITES = {
    0x1305c: ("fcf7bcf9", "setup103"),
    0xb108: ("04f066f9", "info103"),
    0x137ee: ("fbf7f3fd", "feedback103"),
    0x11f94: ("f7f7e2ee", "controls103"),
    0x189ca: ("f2f790ea", "end103"),
    0x16cd2: ("f4f70ce9", "free103"),
}

def sha(data):
    return hashlib.sha256(data).hexdigest()

def check(ok):
    if not ok:
        raise ValueError("Unexpected BOX_1189B CarPlay library or build layout")

def build(extended=None, output=OUT):
    check(sha(BASE.read_bytes())=="d978a99d2d23589ca11393032c99cbe3c5fa6e2c4a94994f5b27cb717b082a7d")
    check(sha(CORE.read_bytes())=="454c697fd9ec9142babc310044807c64bbca496a66ad3676036e54b1676f1c30")
    with ZipFile(BASE) as z:
        orig=z.read(AIR)
    check(sha(orig)=="25f0c19c6de90890146f05b7323c88d7279b05469f75c8d945cdb71bf61a4f11")
    if extended is not None:
        check(sha(extended)=="5ee7c9ad12278b4e9649a0aeaa2ba319e007e23b380b3eb90862d0e1d8632737")
        orig=extended
    size=3732 if extended is not None else 3304
    e=ELF(orig)
    rw,rx=e.ph[2],e.ph[4]
    check(rx==[1,262144,393216,393216,size,size,5,65536])
    check(rw==[1,203116,268652,268652,4012,98760,6,65536])
    # One 32-bit data relocation for the new DSO's public audio entry.
    # Leave every original import, PLT entry and relocation in place.
    slot=rw[2]+rw[5]
    rw[5]+=4
    image=bytearray(orig[:rx[1]+rx[4]])
    def put(data):
        image.extend(bytes((-len(image))%4))
        pos=len(image)
        image.extend(data)
        return pos+0x20000
    def table(name,data):
        va=put(data)
        e.sections[name][3:6]=[va,va-0x20000,len(data)]
        return va
    base=0x60000+size
    config=f"""audio_import = {slot};
serializer = 0xf3d9;
serialize_call = 0xf3d9;
compare_options = 0x9d5c;
clock_finalize = 0xaeec;
setup_next = 0x13061;
info_next = 0xb10d;
feedback_next = 0x137f3;
control_next = 0x11f99;
send_status = 0x128f1;
end_next = 0x189cf;
free_next = 0x16cd7;
SECTIONS {{
 . = {base};
 .audio103 : {{ *(.text*) }}
 /DISCARD/ : {{ *(.ARM.exidx*) *(.comment*) *(.note*) }}
}}
"""
    (OUT/"receiver.ld").write_text(config)
    subprocess.run([tool("clang","ZQ_CLANG"),"--target=armv7-linux-gnueabihf","-mthumb",
        "-mcpu=cortex-a7","-c",HERE/"receiver.S","-o",OUT/"receiver.o"],check=True)
    subprocess.run([tool("ld.lld","ZQ_LLD"),"-T",OUT/"receiver.ld","-e","setup103","--no-undefined",
        "--fatal-warnings","--pic-veneer",OUT/"receiver.o","-o",OUT/"receiver.elf"],check=True)
    code=ELF((OUT/"receiver.elf").read_bytes())
    check(put(code.section(".audio103"))==base)
    labels={s[0]:s[1] for s in code.symbols()}
    for address,(signature,name) in SITES.items():
        check(image[address:address+4]==bytes.fromhex(signature))
        image[address:address+4]=branch(address,labels[name])
    e.sections[".zqhevc"][5]+=len(code.section(".audio103"))
    # Rebuild the ELF dynamic metadata in the existing read-only extension.
    # The new undefined reference uses the global unversioned symbol class.
    strings=e.section(".dynstr")
    symbol=b"ownice_carplay_audio103\0"
    needed=len(strings)+len(symbol)
    names=strings+symbol+b"libownice103.so\0"
    syms=e.section(".dynsym")
    index=len(syms)//16
    hashtab=bytearray(e.section(".hash"))
    check(struct.unpack_from("<I",hashtab,4)[0]==index==659)
    struct.pack_into("<I",hashtab,4,index+1)
    hashtab+=bytes(4)
    symbols=syms+struct.pack("<IIIBBH",len(strings),0,0,0x12,0,0)
    rel=e.section(".rel.dyn")+struct.pack("<II",slot,(index<<8)|21)
    fields={4:table(".hash",hashtab),5:table(".dynstr",names),6:table(".dynsym",symbols),
            10:len(names),17:table(".rel.dyn",rel),18:len(rel),
            0x6ffffff0:table(".gnu.version",e.section(".gnu.version")+b"\1\0")}
    entries=list(struct.iter_unpack("<II",e.section(".dynamic")))
    check(entries[-5:]==[(0,0)]*5)
    for tag in fields:
        check(sum(k==tag for k,_ in entries)==1)
    entries[-5]=(1,needed)
    for i,(tag,v) in enumerate(entries):
        struct.pack_into("<II",image,e.sections[".dynamic"][4]+i*8,tag,fields.get(tag,v))
    rx[4]=rx[5]=len(image)-rx[1]
    # Keep non-allocated metadata and the section name table.
    for section in e.sh:
        if section[1]!=8 and section[5] and not section[2]&2:
            data=orig[section[4]:section[4]+section[5]]
            section[4]=put(data)-0x20000
    image.extend(bytes((-len(image))%4))
    e.e[6]=len(image)
    for section in e.sh:
        image.extend(struct.pack("<10I",*section))
    struct.pack_into("<16sHHIIIIIHHHHHH",image,0,*e.e)
    for i,p in enumerate(e.ph):
        struct.pack_into("<8I",image,e.e[5]+i*32,*p)
    result=ELF(image)
    check(result.imports()==ELF(orig).imports())
    check(result.symbols(".dynsym")[-1][0]=="ownice_carplay_audio103")
    check(result.section(".rel.dyn")[:-8]==ELF(orig).section(".rel.dyn"))
    check(not any(p[0]==1 and p[6]&3==3 for p in result.ph))
    (output/"libAirPlay.so").write_bytes(image)
    return bytes(image)


if __name__=="__main__":
    print("oc28 audio receiver",sha(build()))
