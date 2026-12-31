"""Check packaged scripts in scratch space. Execute only the isolated reason branches."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run,check_output
from zipfile import ZipFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB
from unicorn.arm_const import UC_ARM_REG_R1, UC_ARM_REG_R5, UC_ARM_REG_PC

sys.path.insert(0,str(Path(__file__).resolve().parent))
from stability import OUT, BT, CAST_INIT, CAST, RAM, sha, check


def branches(image):
    cpu=Uc(UC_ARCH_ARM,UC_MODE_THUMB)
    cpu.mem_map(0x13000,4096)
    cpu.mem_write(0x13b88,image[0x13b88:0x13bfc])
    cpu.mem_write(0x13008,b'x')
    for address in (0,0x13004,0x13008):
        for reason in (*range(256),-1,-7):
            cpu.reg_write(UC_ARM_REG_R1,address)
            cpu.reg_write(UC_ARM_REG_R5,reason)
            expected=0x13bba if reason==-7 else 0x13bca if reason in (8,-1) else 0x13bf8
            if address==0x13008:
                expected=0x13b90  # normal delivery still precedes the decision
            cpu.emu_start(0x13b89,expected,count=15)
            check(cpu.reg_read(UC_ARM_REG_PC)==expected)


def check_bt(root,image,script):
    f=root/'gocsdk'
    f.write_bytes(image)
    f.chmod(0o755)
    # Run only the file preparation function with fixtures for board and mount.
    start=script.index('    zq_hash=')
    stop=script.index('\n}',start)
    shell='EXE_PATH=.\nprepare(){\n'+script[start:stop].replace('/run/zq-bt','./ram')+'\n}\nprepare'
    run(['sh','-c',shell],cwd=root,check=True)
    patched=(root/'ram/gocsdk').read_bytes()
    check(sha(patched)==RAM and f.read_bytes()==image)
    branches(patched)
    print("774 Bluetooth branch cases and RAM image passed")


def check_cast(root,script):
    loop=script[script.index('  delay=8'):script.index(') </dev/null')]
    loop=loop.replace('/misc/zq-native/active','active').replace('/proc/uptime','uptime')
    for name in ('active','cast-build.txt','uptime'):
        (root/name).write_text('1\n')
    daemon=root/'dlna'
    daemon.write_text('#!/bin/sh\necho launched > ran\ntouch stop\n')
    daemon.chmod(0o755)
    harness="""app=.; web=.; home=1; count=0
memory(){ if [ "$count" -lt 5 ]; then echo 8000; else echo 16000; fi; }
sleep(){ echo "$1"; count=$((count+1)); }
verify(){ return 0; }
"""
    delays=check_output(['sh','-c',harness+loop],cwd=root,timeout=3).split()
    check(delays==[b'8',b'16',b'32',b'64',b'64',b'3'] and (root/'ran').exists())
    (root/'ran').unlink()
    run(['sh','-c',harness+loop],cwd=root,timeout=3,check=True)
    check(not (root/'ran').exists())
    print('Cast recovered after five low-memory intervals and respected stop')


def check_ui(html):
    fn=html[html.index('  function parse(text){',html.index('function createConnectionHistory')):]
    fn=fn[:fn.index('  async function refresh()')]
    run(['node'],input=fn+"""
const assert=require("node:assert/strict");
const row="abcd1234 7 2 1 1 1 44 2 0 0 00000490";
const data=parse(row+" -\\n"+row+" 2 1 1 1 1 -");
assert.equal(data.length,2);
assert.match(data[0][1],/USB configured.*IPv6 link active.*Display connected.*Low memory/);
assert.doesNotMatch(data[1][1],/Side|USB/);
assert.match(parse(row.replace(" 0 0 "," 780 438 ")+" -")[0][1],/1920×1080.*Side 1168/);
console.log("Current and historical log rendering passed");
""",text=True,check=True)


with TemporaryDirectory() as tmp, ZipFile(OUT/'stability.zip') as package, ZipFile(sys.argv[1]) as firmware:
    check_bt(Path(tmp),firmware.read('usr/bin/gocsdk'),package.read(BT).decode())
    check_cast(Path(tmp),package.read(CAST_INIT).decode())
    check_ui(package.read(CAST).decode())
