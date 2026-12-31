// Compare PCM conversion only. No wall-clock sleeps, network or Web Audio.
const assert=require("node:assert/strict"),fs=require("node:fs");
const main=fs.readFileSync(process.argv[2],"utf8");
const old=main.slice(main.indexOf("// The legacy BOX_1189B"),main.indexOf("\nconst carPCM=createCarAudio("));
const current=fs.readFileSync(__dirname+"/carplay-audio.js","utf8");
const before=Function(old+";return (data,pcm)=>unpackCar51(readCar51(data),pcm,2)")();
const after=Function(current+";return (data,pcm)=>{const v=new DataView(data);if(readCar51(v))unpackMusicPCM(v,24,pcm.getChannelData(0),pcm.getChannelData(1),16)}")();
const packet=new Uint8Array(6160);
packet.set([67,80,53,49,2,2,24,48]);
for(let i=16;i<packet.length;i++)packet[i]=(i*173+i*i*13)&255;
const planes=[new Float32Array(1024),new Float32Array(1024)];
const pcm={getChannelData:i=>planes[i]};
before(packet.buffer,pcm);
const expected=planes.map(p=>p.slice());
planes.forEach(p=>p.fill(NaN));
after(packet.buffer,pcm);
assert.deepEqual(planes,expected);
function bench(fn){
  const start=process.cpuUsage();
  for(let i=0;i<20000;i++)fn(packet.buffer,pcm);
  const cpu=process.cpuUsage(start);
  return (cpu.user+cpu.system)/20000;
}
const results=[[],[]];
for(let i=0;i<8;i++)for(const k of [i%2,1-i%2])results[k].push(bench([before,after][k]));
console.log("Median CPU microseconds per 1024 stereo frames, old/new",results.map(r=>r.slice(1).sort((a,b)=>a-b)[3]));
