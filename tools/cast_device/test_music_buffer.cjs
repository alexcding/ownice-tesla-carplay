// Run the processor embedded in the actual player against a controlled renderer clock.
const assert=require("node:assert/strict"), fs=require("node:fs");
let source=fs.readFileSync(__dirname+"/music-buffer.js","utf8");
const reader=fs.readFileSync(__dirname+"/carplay-audio.js","utf8");
const main=process.argv[2]?fs.readFileSync(process.argv[2],"utf8"):source+reader;
const continuity=main.includes(source+reader);
let bounded=continuity;
let fast=bounded;
if(!bounded){
  source=main.slice(main.indexOf("// BOX_1189B delivers packed"),main.indexOf(reader));
  assert.ok(main.includes(source+reader));
  const hash=require("node:crypto").createHash("sha256").update(source).digest("hex");
  bounded=hash==="1c4c1bc5b22f274e23ee076c4c583e65173dc45f695a0e7a161d20b1973552c6";
  fast=bounded || hash==="df620668f1aa478725bbe901945bd7cfd0628f313824345ae310c299e664ec0d";
  if(!fast)assert.equal(hash,"b2cc13ebeead5b4cc54061905021c1c2345e1c41174eaad49a536b5d76fec608");
}
const {createStereoQueue,createPlayoutTarget}=Function(source+reader+";return {createStereoQueue,createPlayoutTarget}")();
const target=createPlayoutTarget();
for(let n=0;n<600;n++)target.observe(1024*n);
assert.equal(target.ms,64);
target.boundary();
for(let n=0;n<100;n++)target.observe(1024*(n-n%9));
assert.ok(target.ms>160);
for(let n=0;n<20;n++)target.gap();
assert.equal(target.ms,250);
for(let n=0;n<2000;n++)target.observe(1024*n);
assert.equal(target.ms,64);

let reports=[],processor,registered,frame=0;
class Base {
  port={postMessage:data=>reports.push(data)};
}
global.AudioWorkletNode=class {
  constructor(ctx,name,options){
    assert.deepEqual(options.outputChannelCount,[2]);
    assert.equal(name,"ownice-s24-v1");
    processor=new registered(options);
    this.port={postMessage:data=>processor.port.onmessage({data}),close(){}};
    processor.port.postMessage=data=>{reports.push(data);this.port.onmessage?.({data})};
  }
  connect(){} disconnect(){}
};
function write(value){
  const data=new ArrayBuffer(6160),v=new DataView(data);
  for(let j=16;j<data.byteLength;j+=6){
    v.setUint16(j,value,true);v.setInt8(j+2,value>>16);
    v.setUint16(j+3,-value,true);v.setInt8(j+5,-value>>16);
  }
  return data;
}
const a=write(1),b=write(8388607);
async function run(){
  const ctx={sampleRate:48000,audioWorklet:{async addModule(url){
    const code=await (await fetch(url)).text();
    global.currentFrame=0;
    Function("AudioWorkletProcessor","registerProcessor",code)(Base,(name,ctor)=>registered=ctor);
  }}};
  const stats={},queue=createStereoQueue(ctx,stats);
  assert.equal(queue.push(a,0),false);
  await ctx.owniceStereoV1;
  function check(value){
    const out=[new Float32Array(128),new Float32Array(128)];
    assert.ok(processor.process([], [out]));
    for(let j=0;j<128;j++){
      assert.equal(out[0][j],value/8388608);
      assert.equal(out[1][j],(-value||0)/8388608);
    }
    global.currentFrame=frame+=128;
  }
  // Thirty seconds of uninterrupted stereo across ring wraps with ~85ms batches.
  for(let i=0;i<11264;i++){
    if(i%32===0)for(let p=0;p<4;p++)assert.ok(queue.push(a,0));
    check(i<(fast?32:36)?0:1);
  }
  assert.equal(reports.at(-1).underruns,0);
  assert.equal(reports.at(-1).resets,0);
  assert.equal(reports.at(-1).targetMs,88);
  // Skip with old music still queued. Only the new 24-bit values may emerge.
  queue.clear();
  queue.push(b,0);
  for(let i=0;i<33;i++)check(0);
  for(let i=0;i<8;i++)check(8388607);
  check(0);
  queue.push(a,0);
  assert.equal(processor.gaps,1);
  assert.equal(processor.target.ms,128);
  for(let i=0;i<48;i++)check(0);
  check(1);
  queue.clear();
  queue.push(b,(frame+256)/48000);
  check(0);check(0);check(8388607);
  for(let i=0;i<66;i++)queue.push(a,0);
  assert.equal(processor.overflows,1);
  if(bounded){
    // Even a long burst must leave exactly the newest preroll, with
    // correct stereo values across a ring wrap. Do not trim normal batches.
    const keep=Math.ceil(processor.target.ms*48/1024);
    for(let i=0;i<keep;i++)queue.push(b,0);
    assert.equal(processor.write-processor.read,keep*1024);
    for(let i=0;i<keep*8;i++)check(8388607);
    queue.clear();
    for(let i=0;i<18;i++)queue.push(a,0);
    assert.equal(processor.write-processor.read,18*1024);
    assert.equal(processor.overflows,1);
    for(let i=0;i<18*8;i++)check(1);
  }
  queue.close();
  assert.equal(processor.process([],[]),false);
  if(continuity){
    // No clear or track switch between the two batches. At 64 ms the
    // original recovery timer would discard 15 of the next 18 blocks.
    const backlog=createStereoQueue(ctx,{});
    await ctx.owniceStereoV1;
    backlog.push(a,0);
    processor.target=createPlayoutTarget(64);
    for(let i=1;i<64;i++)backlog.push(a,0);
    assert.equal(processor.overflows,1);
    for(let i=0;i<24;i++)check(1);
    for(let i=0;i<18;i++)backlog.push(b,0);
    assert.equal(processor.write-processor.read,18*1024);
    for(let i=0;i<144;i++)check(8388607);
    backlog.push(a,0);
    assert.equal(processor.gaps,0);
    backlog.close();
  }
  if(fast){
    // A short app/track gap preserves the last measured target even
    // though the silent processor has been disconnected.
    const learned=stats.targetMs;
    assert.equal(learned,128);
    queue.push(a,0);
    assert.equal(processor.target.ms,learned);
    for(let i=0;i<5;i++)queue.push(a,0);
    check(1);
    queue.clear();
    for(let i=0;i<7;i++)queue.push(b,(frame+256)/48000);
    check(0);check(0);check(8388607);
    queue.close();
    const now=performance;
    try{
      global.performance={now:()=>now.now()+16000};
      queue.push(b,0);
      assert.equal(processor.target.ms,96);
      for(let i=0;i<4;i++)queue.push(b,0);
      check(8388607);
    }finally{global.performance=now;queue.close()}
  }
  assert.equal(createStereoQueue({...ctx,sampleRate:44100},{}),undefined);
  assert.equal(createStereoQueue({sampleRate:48000},{}),undefined);
  const blocked={sampleRate:48000,audioWorklet:{async addModule(){throw Error("blocked")}}};
  const fallback=createStereoQueue(blocked,stats);
  await blocked.owniceStereoV1.catch(()=>{});
  assert.equal(fallback.push(a,0),false);
  assert.equal(stats.workletErrors,1);
  console.log("24-bit stereo, bursts, adaptive delays, skip, shortage, handoff, overflow and fallback passed");
}
run().catch(e=>{console.error(e);process.exitCode=1});
