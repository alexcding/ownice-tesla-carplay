"""Exercise Chrome's real AAC-LC decoder with the same generated access units as the board test."""
import base64, json, struct, subprocess, sys, tempfile, zipfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from historical import reader
source=reader("shared").decode()
archive=Path(sys.argv[1])
report=archive.with_name(archive.name.replace("probe-", "test-")).with_suffix(".txt").read_text()
assert '50 byte-matched AAC units' in report and report.endswith("complete\n")
with zipfile.ZipFile(archive) as z:
    data=z.read("aac.bin")
packets=[]
while data:
    n=struct.unpack_from('<H',data)[0]
    assert 0<n<=1536 and n<=len(data)-2
    packets.append(base64.b64encode(data[2:2+n]).decode())
    data=data[2+n:]
assert len(packets)>=5
packets=packets[:5]  # Same five units consumed by bridge_test.inc.
test="""
(async()=>{
const check=x=>{if(!x)throw Error("assertion "+JSON.stringify(p.status))};
const p=createCarAudio(()=>true);
p.prime();
const chunks=packets.map(raw=>Uint8Array.from(atob(raw),c=>c.charCodeAt(0)));
function emit(i,gen,bytes=chunks[i%5]){
  const wire=new Uint8Array(16+bytes.byteLength),v=new DataView(wire.buffer);
  wire.set([67,80,53,49,3,2,0,48]);
  v.setUint32(8,gen,true);v.setUint32(12,i*1024,true);
  wire.set(bytes,16);
  check(p.push(wire.buffer));
}
for(let i=0;i<5;i++)emit(i,1);
for(let i=0;i<100 && p.status.frames<5;i++)await new Promise(r=>setTimeout(r,20));
check(p.status.frames===5 && p.status.codec==="AAC-LC");
emit(5,1);
const pcm=new Uint8Array(6160);
pcm.set([67,80,53,49,2,2,24,48,2]);
check(p.push(pcm.buffer));
await new Promise(r=>setTimeout(r,50));
check(p.status.frames===6 && p.status.codec==="PCM");
for(let i=0;i<5;i++)emit(i,3);
for(let i=0;i<100 && p.status.frames<11;i++)await new Promise(r=>setTimeout(r,20));
check(p.status.frames===11);
p.stop();
document.body.textContent="PASS: AAC to PCM to AAC, 11 frames, stale callback suppressed";
})().catch(e=>document.body.textContent="ERROR "+e.stack);
"""
with tempfile.TemporaryDirectory() as d:
    page=Path(d)/'test.html'
    page.write_text('<body><script>'+source+'\nconst packets='+json.dumps(packets)+';\n'+test+'</script>')
    result=subprocess.run(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '--headless','--no-first-run','--user-data-dir='+d+'/profile','--disable-background-networking',
        '--autoplay-policy=no-user-gesture-required','--mute-audio','--virtual-time-budget=5000',
        '--dump-dom',page.as_uri()],capture_output=True,text=True,timeout=20,check=True)
    print(result.stdout[-490:])
    assert '<body>PASS:' in result.stdout
