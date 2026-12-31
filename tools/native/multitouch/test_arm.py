"""Check the exact two installed branch sites, ABI, descriptor and sender."""
from pathlib import Path
import sys, struct
from zipfile import ZipFile
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from test_native_hevc import Machine
from test_touch_transport import TouchMachine

class Reader(Machine):
    def api(self,name,a,sp):
        if name == 'fopen':
            path = self.cstring(a[0])
            assert path == '/usr/z-loader/zjinnova/web/zq-touch-hid.txt'
            self.handles[15] = path
            self.files[path] = b''
            return 15
        if name == 'HIDDevicePostReport':
            assert a[0] == 1234 and a[2] == 12
            self.reports.append(bytes(self.uc.mem_read(a[1],a[2])))
            return 0
        return super().api(name,a,sp)

def varint(data):
    v = 0
    for shift in range(0,35,7):
        b = next(data)
        v |= (b&127)<<shift
        if b<128: return v
    raise AssertionError('oversize varint')

def test():
    work = Path(__file__).resolve().parents[3]/'build'
    image = (Path(sys.argv[1]) if len(sys.argv)>1 else work/'multitouch/candidate.so').read_bytes()
    with ZipFile(work/'carplay-audio/install-103.zip') as z:
        client = z.read('usr/z-loader/lib/libzlink.so')
    for base in (0,0x31000000):
        tx = TouchMachine(client,base)
        rx = Reader('libzlink-main.so',base,image=image)
        ptr = rx.allocate(bytes(8))
        rx.run(0x5b1f6,(0,0,1))
        assert not rx.reports
        rx.put32(base+0xf127c,1234)
        for w,h in ((1920,1080),(848,782)):
            assert rx.run(0x673c4,(ptr,ptr+4,w,h)) == 0
            buf,n = rx.get32(ptr,2)
            desc = bytes(rx.uc.mem_read(buf,n))
            assert n == 109 and desc[:6]==bytes.fromhex('050d0904a101') and desc[-1]==192
            assert desc[6:57]==desc[57:108]
            assert desc[6:57].hex() == ('050d0922a102093875089501810215002501093375019501810295078103050126'
                +struct.pack('<H',w).hex()+'093075109501810226'+struct.pack('<H',h).hex()+'09318102c0')
            assert list(rx.files.values())==[f'{n:08x} {w:08x} {h:08x}\n'.encode()]
            for a,b in [(1,0),(1,1),(0,1),(1,1),(1,0),(0,0)]:
                x,y = 424,301
                x2,y2 = (757,599) if b else (0,0)
                event=(x+(x2<<16)+(b<<30),y+(y2<<16)+(b<<30),a)
                raw=tx.touch(event)
                data=iter(raw[12:])
                pairs=[(varint(data),varint(data)) for _ in range(4)]
                assert [v for k,v in pairs]==[8,*event],pairs
                rx.run(0x5b1f6,[v for k,v in pairs[1:]])
                assert rx.reports[-1]==struct.pack('<BBHHBBHH',0,a,x,y,1,b,x2,y2)
            assert list(rx.files.values())==[b'0000000c 00000002 00000000\n']
            assert not rx.handles
        rx.fail_malloc=True
        assert rx.run(0x673c4,(ptr,ptr+4,800,480)) == ((-6728)&0xffffffff)
    print('ARM descriptor, flags, dual packing, protobuf, HID delivery boundary and allocation failure passed')

if __name__=='__main__':
    test()
