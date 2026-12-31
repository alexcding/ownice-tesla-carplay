"""Verify registered geometry, command indices and exact confirmation on ARM."""
import struct
import sys
from pathlib import Path
from zipfile import ZipFile
HERE=Path(__file__).resolve().parent
sys.path[:0]=[str(HERE),str(HERE.parents[1])]
from layouts import layouts
from test_native_hevc import Machine, FLAG, UC_ARM_REG_FPEXC

with ZipFile(HERE.parents[2]/'build/carplay-audio/expanded-views.zip') as z:
    air,link=[z.read('usr/z-loader/lib/'+p) for p in ['libAirPlay.so','libzlink-main.so']]

for profile in layouts():
    for delta in (0,2):
        base=0x18000000 if delta else 0
        w,h=profile['w'],profile['h']-delta
        m=Machine('libAirPlay.so',base,{FLAG:b''},image=air)
        m.uc.reg_write(UC_ARM_REG_FPEXC,1<<30)
        boolean=m.object('bool',True)
        m.put32(base+m.elf.got('kCFLBooleanTrue'),0x700ff030)
        m.put32(0x700ff030,boolean)
        display=Machine('libzlink-main.so',base,m.files,image=link)
        display.uc.reg_write(UC_ARM_REG_FPEXC,1<<30)
        frame=display.allocate(bytes(0x40))
        display.put32(frame+4,60,h,w)
        display.run(0x59038,(0,0,0,0,0,0,0,frame),boundary=base+0x59080)
        assert '/dev/zq-paired-display' in m.files
        fields={'widthPixels':m.object('int',w),'heightPixels':m.object('int',h)}
        info=m.object('dict',{'displays':m.object('array',[m.object('dict',fields)])})
        m.put32(m.top+0x10ec,*range(8),m.stop|1)
        assert m.run(0xf944,(0,0,0,0,info))==info
        def value(o):return m.objects[o][1]
        areas=value(fields['viewAreas'])
        assert len(areas)==9
        hdr=m.allocate(bytes(256))
        for index,(x,y) in enumerate(profile['areas']):
            y=min(y,h)
            a=value(areas[index])
            assert (value(a['widthPixels']),value(a['heightPixels']))==(x,y)
            op=index<<8 if index<2 else 0x800000|((index-2)<<19)
            word=0x5a000000|(775<<9)|op
            assert m.run(0x1dd50,(1234,0,word))==0
            cmd=m.commands.pop()[1]['params']
            assert cmd['viewAreaIndex']==index and cmd['adjacentViewAreas']==[k for k in range(9) if k!=index]
            for origin in (1,0):
                m.uc.mem_write(hdr+0x58,struct.pack('<8f',w,h,0,0,origin,0,x,y))
                m.run(0x20f78,(0,0,0,123,hdr),boundary=base+0x20f7c)
                expect=1 if origin else 0 if index==0 else x if index<3 else 0x4000+index
                assert m.run(0x1dd50,(1234,0,word|0x800100))==expect
        print(w,h,'passed')
