const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync(__dirname + "/carplay-audio.js", "utf8");
const clock = new Function(source + "\nreturn createMusicFormat()")();
const stereo = {sample:48000, channel:2, bits:16};
assert.equal(clock.observe(0),44100);
clock.report(stereo);
assert.equal(clock.observe(0),48000);
assert.equal(clock.origin,"reported");
for (const bad of [{channel:1},{bits:32},{sample:32000}]) {
  clock.report({...stereo,...bad});
  assert.equal(clock.valid,false);
}
clock.reset();
clock.report({});
assert.equal(clock.valid,true);
assert.equal(clock.origin,"requested");
assert.equal(clock.accepts(4096),true);
assert.equal(clock.accepts(6144),false);
clock.report({...stereo,bits:24});
assert.equal(clock.bits,24);
assert.equal(clock.accepts(4096),false);
assert.equal(clock.accepts(6144),true);
assert.equal(clock.accepts(8192),false);
clock.noteFramed();
assert.equal(clock.accepts(4095),false);
assert.equal(clock.bits,24);
assert.equal(clock.accepts(4096),true);
assert.equal(clock.bits,16);
assert.equal(clock.observe(0),44100);
// Control can lag the first burst on the audio socket, even after idle.
for(let i=0;i<17;i++)assert.equal(clock.accepts(4096),true);
clock.report({...stereo,bits:24});
assert.equal(clock.accepts(4096),true);
assert.equal(clock.bits,16);
clock.reset();
clock.report({...stereo,bits:24});
assert.equal(clock.accepts(4096),false);
clock.noteFramed();
clock.report({...stereo,bits:24});
assert.equal(clock.accepts(4096),true);
clock.noteFramed();
clock.report({...stereo,channel:1});
assert.equal(clock.accepts(4096),false);
clock.report({...stereo,bits:24});
assert.equal(clock.accepts(6144),true);
assert.equal(clock.accepts(4096),false);
clock.report({channel:2});
assert.equal(clock.bits,24);
clock.reset();
const unpack = new Function(source + "\nreturn unpackMusicPCM")();
for(const bits of [16,24]){
  const scale=2**(bits-1);
  const values=[-scale,scale-1,-1,1,0,257,-257,0x1234];
  const data=Buffer.alloc(1024*2*bits/8);
  for(let i=0;i<2048;i++)data.writeIntLE(values[i%values.length],i*bits/8,bits/8);
  const l=new Float32Array(1024),r=new Float32Array(1024);
  unpack(data.buffer,bits,l,r);
  for(let i=0;i<1024;i++){
    assert.equal(l[i],values[2*i%values.length]/scale);
    assert.equal(r[i],values[(2*i+1)%values.length]/scale);
  }
}
let now=0;
function bursts(count,intervals){
  let rate;
  for(const ms of intervals){
    for(let i=0;i<count;i++)rate=clock.observe(now+i/10);
    now+=ms;
  }
  return rate;
}
// Coarse arrival intervals from the two live BOX_1189B counter captures.
assert.equal(bursts(18,[389,392,468,309,393,382,316]),48000);
assert.equal(clock.origin,"estimated");
assert.equal(bursts(17,[387,395,312,321,466,465,312]),44100);
assert.equal(clock.origin,"estimated");
clock.report(stereo);
assert.equal(bursts(17,Array(10).fill(363)),48000);
assert.equal(bursts(17,[395,395,395,395,395,1500,395]),48000);
assert.equal(bursts(34,Array(8).fill(790)),48000);
assert.equal(clock.origin,"reported");
clock.reset();
assert.equal(clock.observe(now),44100);
console.log("PCM metadata, rate changes, gap, merged bursts and reset passed");

assert.doesNotMatch(source,/createCarMeter|meter\.add/);
console.log("CarPlay format, PCM conversion and timing passed");
