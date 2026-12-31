// Run against the actual diagnostic packet returned over USB by BOX_1189B.
const fs=require("node:fs"),assert=require("node:assert/strict");
const report=fs.readFileSync(process.argv[2],"utf8");
assert.match(report,/APAC 5\.1 order pause wrap restart passed\ncomplete/);
const data=Uint8Array.from(Buffer.from(report.match(/^packet ([0-9a-f]+)$/m)[1],"hex"));
// This archived APAC test uses the pinned pre-stereo reader only.
const src=require("node:child_process").execFileSync("python3",["-I","-c",
  'import sys;sys.path.insert(0,sys.argv[1]);from historical import reader;sys.stdout.buffer.write(reader("shared"))',
  __dirname+"/../native/carplay_audio"],{encoding:"utf8"});
if(process.argv[3]){
  const installed=fs.readFileSync(process.argv[3],"utf8");
  const offset=installed.indexOf(src);
  assert.ok(offset>=0,"Unexpected installed CarPlay reader");

}
const {readCar51,unpackCar51,setCarChannels}=new Function(src+
  "\nreturn {readCar51,unpackCar51,setCarChannels}")();
const frame=readCar51(data.buffer);
assert.equal(frame.generation,27);
assert.equal(frame.timestamp,0xffffc000);
assert.equal(readCar51(data.slice(1).buffer),null);
for(const pos of [0,4,5,6,7]){
  const bad=data.slice();bad[pos]^=1;
  assert.equal(readCar51(bad.buffer),null);
}
for(const maxChannelCount of [2,4,6,8]){
  const dst={maxChannelCount};
  const width=setCarChannels(dst,6);
  assert.equal(width,maxChannelCount>=6?6:2);
  const planes=Array.from({length:width},()=>new Float32Array(1024));
  unpackCar51(frame,{getChannelData:i=>planes[i]},width);
  for(let c=0;c<6;c++){
    const peaks=planes.map(p=>Math.max(...Array.from(p.subarray(c*128,(c+1)*128),Math.abs)));
    if(width===6){
      assert.equal(peaks.indexOf(Math.max(...peaks)),c);
      assert.ok(peaks[c]>.001);
    }else if(c===2)assert.ok(peaks.every(v=>v>.001));
    else if(c!==3)assert.ok(peaks[c%2]>.001 && peaks[c%2]>peaks[1-c%2]);
  }
  assert.equal(setCarChannels(dst,2),2);
  assert.equal(dst.channelInterpretation,"speakers");
}
assert.equal(setCarChannels({maxChannelCount:8,get channelCount(){return 2},
  set channelCount(n){if(n>2)throw Error("denied")}},6),2);
console.log("BOX_1189B APAC packet metadata, mapping, width limits and stereo fold-down passed");

// Both output layouts are self-describing and independent of AUDIO_INFO.
for(const channels of [2,6]){
  const bytes=new ArrayBuffer(16+1024*channels*3);
  const dst=new DataView(bytes);
  dst.setUint32(0,0x43503531);
  dst.setUint32(4,0x02001830|(channels<<16));
  const levels=[-8388608,-8388607,-257,-1,0,1,257,8388607];
  for(let i=0;i<1024*channels;i++){
    const x=levels[i%levels.length];
    dst.setUint16(16+3*i,x,true);
    dst.setInt8(18+3*i,x>>16);
  }
  const block=readCar51(bytes);
  assert.equal(block.channels,channels);
  assert.equal(block.bits,24);
  const planes=Array.from({length:channels},()=>new Float32Array(1024));
  unpackCar51(block,{getChannelData:i=>planes[i]},channels);
  for(let i=0;i<1024*channels;i++)
    assert.equal(planes[i%channels][Math.floor(i/channels)],levels[i%levels.length]/8388608);
  dst.setUint8(5,channels===6?2:6);
  assert.equal(readCar51(bytes),null);
}
console.log("24-bit stereo and surround, sign, precision and frame size passed");

// Live USB jitter on BOX_1189B reached 96.28 ms between consecutive blocks.
// Cover that arrival gap without changing prompts or accumulating latency.
const lead=new Function(src+"\nreturn createMusicLead()")();
assert.equal(lead.seconds(false,false),.035);
assert.equal(lead.seconds(false,true),.065);
assert.ok(lead.seconds(true,false)>0.09628+.003);
assert.equal(lead.seconds(true,false),.13);
assert.equal(lead.seconds(true,true),.17);
for(let i=0;i<10;i++)lead.seconds(true,true);
assert.equal(lead.seconds(true,true),.25);
lead.reset();
assert.equal(lead.seconds(true,false),.13);
console.log("CP51 music lead, recovery ceiling, reset and independent stereo timing passed");
