"""Generate deterministic multichannel test sweeps, no recordings or music."""
import math,struct,subprocess,wave
from pathlib import Path
out=Path(__file__).resolve().parents[4]/'build/carplay-audio/bench'
out.mkdir(parents=True,exist_ok=True)
N=1024*72
noise=1
pcm=bytearray()
for i in range(N):
    t=i/48000
    for ch in range(6):
        noise=(noise*1664525+1013904223)&0xffffffff
        f=32 if ch==3 else 220+ch*171
        sweep=math.sin(2*math.pi*t*(f+(16 if ch==3 else 637+ch*37)*t))
        a=0.31*math.sin(2*math.pi*t*(3+ch))**2
        x=round(8388607*(a*sweep+(noise/2**32-.5)*(.018 if i%12100<1800 else .00011)))
        pcm.extend(x.to_bytes(3,"little",signed=True))
with wave.open(str(out/'bench.wav'),'wb') as w:
    w.setparams((6,3,48000,0,'NONE',''))
    w.writeframes(pcm)
def run(*args):return subprocess.check_output(args,cwd=out)
run('afconvert','bench.wav','bench.caf','-f','caff','-d','LEI24','-l','MPEG_5_1_A')
run('afconvert','bench.caf','bench.mp4','-f','mp4f','-d','apac','-l','MPEG_5_1_D','-u','csrc','36','-u','cdrc','0','-u','aspf','75')
mp4=(out/'bench.mp4').read_bytes()
def atom(name):
    i=mp4.index(name)-4
    n=struct.unpack_from('>I',mp4,i)[0]
    assert n>=8 and i+n<=len(mp4)
    return mp4[i:i+n]
cookie=atom(b'dapa')
# Only this generated 5.1 fixture uses the channel-only cookie of vector.py.
if len(cookie)==53 and cookie[12:26].hex()=='08007c41800c042000404b007c00':
    cookie=struct.pack('>I',27)+cookie[4:26]+b'\0'
assert len(cookie)==27,cookie.hex()
sizes=atom(b'stsz')
fixed,count=struct.unpack_from('>II',sizes,12)
assert not fixed and 72<=count<=80
lengths=struct.unpack_from(f'>{count}I',sizes,20)
media=atom(b'mdat')[8:]
assert len(media)==sum(lengths)
apac=[]
for n in lengths:
    if media[0]>>6==1:apac.append(media[:n])
    media=media[n:]
aac=[]
stream=run("ffmpeg","-v","error","-i","bench.wav","-af","pan=stereo|c0=c0|c1=c1","-c:a","aac","-b:a","256k","-f","adts","pipe:1")
while stream:
    assert stream[:2]==b'\xff\xf1'
    n=(int.from_bytes(stream[3:6],'big')>>5)&8191
    assert 7<n<=len(stream)
    aac.append(stream[7:n])
    stream=stream[n:]
assert len(aac)==73 and len(apac)>=72
with (out/'fixture.bin').open('wb') as f:
    f.write(cookie)
    for packets in [aac,apac[:72]]:
        for p in packets:
            assert 0<len(p)<=8192
            f.write(struct.pack('<H',len(p))+p)
        print(len(packets),sum(map(len,packets)))
