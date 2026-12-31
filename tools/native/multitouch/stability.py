"""Bounded BOX_1189B recovery and link diagnostics, with exact parking rollback."""
import argparse
from pathlib import Path
from subprocess import run
import sys
from zipfile import ZipFile
sys.path.insert(0,str(Path(__file__).resolve().parent))
from parking import gate, PARK
from overlay import (HERE,OUT,WORK,MAIN,PAGE,PLUGIN,S24,RESTORE,MARKER,LOGGER,BT,CAST_INIT,
                     CAST,VIDEO_JS,SETTINGS_JS,ZLINK,BUILD_INFO_PATH,BUILD_ID_PATH,CUSTOM_VERSION,
                     NATIVE_META,WORKER,checked,sha,once,make,verify,check,build_identity)

WEB=HERE.parents[1]/'cast_device'
BASE='3a71f73fe9f703daba4632e4bba673b683aa0ef3b1a015747418cc51b88bb5a2'
PREV=b'2.9.11-oc28+d54550133caa'
RAM='0f3c027c9a9429498e07f93f8c715e4b59af009c2369c0dd0ac8b1eb0a5316f5'
# Both empty notification cases should still run the existing reason switch.
# BEQ and CBZ now target 0x13bb4 instead of the return at 0x13bfc.
BRANCHES=((0x13b8a, b'\x13'),(0x13b8e, b'\x8b\xb1'))


def bluetooth(stock, launcher):
    _, prior=gate(stock)
    check(launcher.count(prior)==1)
    from parking import LIMITS
    ram=bytearray(stock)
    ram[0x17714]=1
    for pos,_,v in LIMITS:
        ram[pos]=v
    check(sha(ram)==PARK and ram[0x13b88:0x13b90].hex()=='002937d00b78abb3')
    writes=''
    for pos,data in BRANCHES:
        ram[pos:pos+len(data)]=data
        seq=''.join(f'\\{x:03o}' for x in data)
        writes+=f"    printf '{seq}' | dd of=/run/zq-bt/gocsdk bs=1 seek={pos} conv=notrunc 2>/dev/null || return 1\n"
    check(sha(ram)==RAM)
    anchor=b'    zq_hash=$(sha256sum /run/zq-bt/gocsdk)'
    result=once(launcher,anchor,writes.encode()+anchor)
    result=once(result,PARK.encode(),RAM.encode())
    result=once(result,b'    EXE_PATH=/run/zq-bt',b'    EXE_PATH=/run/zq-bt\n    : > /run/zq-bt/verified')
    # S80 runs before the receiver. Avoid racing a new layout in S99.
    return once(result,b'#!/bin/sh\n',b'#!/bin/sh\nrm -f /usr/z-loader/zjinnova/web/zq-video-area.txt\n')


def logger(data):
    check(data==(HERE.parent/'connections.sh').read_bytes().replace(b'@BUILD@',PREV))
    s=data.decode().replace(PREV.decode(),'@BUILD@')
    s=once(s,'  sleep 6','  low=0\n  sleep 6')
    s=once(s,'    if [ -s clear ]; then',(HERE.parent/'link_snapshot.sh').read_text()+'    if [ -s clear ]; then')
    s=once(s,'    sleep 8','    sleep 3')
    s=once(s,'    state="$bt', '    [ -n "$size" ] || area=0\n    state="$bt')
    return s.encode()


def home(data):
    src=(WEB/'connections.js').read_text()
    s=once(src,'{3} (-|[0-9]{1,3})$', '{3}( [0-3] [01] [01] [01] [01])? (-|[0-9]{1,3})$')
    s=once(s,'const [id,t,bt,link,sender,ap,ch,n,w,h,a,exit]=line.split(" ");',
           'const fields=line.split(" "),exit=fields.pop();\n      const [id,t,bt,link,sender,ap,ch,n,w,h,a,usb,low,ll,display,trial]=fields;')
    s=once(s,'"Bluetooth "+','"Bluetooth service "+')
    s=once(s,'if(area>=320','if(parseInt(w,16)&&area>=320')
    s=once(s,'      if(exit!==',(WEB/'link_details.js').read_text()+'      if(exit!==')
    s=once(s,'bt!=="2"||','low==="1"||bt!=="2"||')
    return once(data,src.encode(),s.encode())


def cast_init():
    s=(WEB/'cast_start.sh').read_bytes()
    for key,value in {
        b'@ARM@':b'5b61edc705dd6c78dffd102d362acc94da8411b1ab587aeeb9ecce863e83b205',
        b'@ROOTS@':b'fafd72bc11392b26e7eae068084ae94890b078acb0fd69433bd0e689bbf86984',
        b'@EPOCH@':b'1798588800',b'@HOME@':b'@BUILD@'}.items():
        check(s.count(key)==(2 if key==b'@ARM@' else 1))
        s=s.replace(key,value)
    return s


def build(firmware):
    files=(PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,ZLINK,BT,LOGGER,CAST_INIT)
    with checked(OUT/'parking.zip',BASE) as z:
        old={p:z.read(p) for p in (*files,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER)}
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native=[line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards={p:sha(z.read(p)) for p in native+[WORKER] if p!=ZLINK}
    check(old[BUILD_ID_PATH].strip()==PREV)
    new=dict(old)
    with ZipFile(firmware) as z:
        new[BT]=bluetooth(z.read('usr/bin/gocsdk'),old[BT])
    new[CAST]=home(old[CAST])
    new[LOGGER]=logger(old[LOGGER])
    new[CAST_INIT]=cast_init()
    options=old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+',stability'
    identity=build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in files},options)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current=new[BUILD_ID_PATH].strip()
    for p,n in ((LOGGER,2),(CAST_INIT,1)):
        check(new[p].count(b'@BUILD@')==n)
        new[p]=new[p].replace(b'@BUILD@',current)
    new[MARKER]=old[MARKER].replace(PREV,current)
    check(new[MARKER].count(current)==2)
    for p in (BT,LOGGER,CAST_INIT):
        run(['sh','-n'],input=new[p],check=True)
    run(['node','--check'],input=new[CAST].split(b'<script>')[1].split(b'</script>')[0],check=True)
    WORK.mkdir(exist_ok=True)
    page=WORK/'stability.html'
    page.write_bytes(new[CAST])
    for test in ('test_receivers','test_media_controls','test_discovery_wake'):
        run(['node',WEB/(test+'.cjs'),page],check=True)
    pair=(sha(old[CAST_INIT]),sha(new[CAST_INIT]))
    forward=make('stability',old,new,guards,startup_pair=pair)
    reverse=make('restore-stability',new,old,guards,startup_pair=pair[::-1])
    verify(old,new,forward,reverse)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--firmware',type=Path,required=True)
    build(parser.parse_args().firmware)
