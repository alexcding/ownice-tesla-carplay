// Exercise the exact reader included in the package or USB readback.
const fs=require("node:fs"),assert=require("node:assert/strict");
const {main,reader:source,legacy}=require("./packaged_reader.cjs");
const scheduled=[];
const ctx={
  currentTime:.01,state:"running",sampleRate:48000,destination:{maxChannelCount:6},
  createBuffer(numberOfChannels,n,sampleRate){
    const data=Array.from({length:numberOfChannels},()=>new Float32Array(n));
    return {numberOfChannels,sampleRate,duration:n/sampleRate,getChannelData:i=>data[i]};
  },
  createBufferSource(){
    return {connect(){},start(time){scheduled.push({time,node:this})},stop(){this.stopped=true},disconnect(){}};
  },
  async suspend(){this.state="suspended"}
};
const doc={body:{append(){}},addEventListener(){},createElement:()=>({style:{}})};
const win={addEventListener(){},dispatchEvent(){}};
const sender=main.slice(main.indexOf("function He(_){"),main.indexOf("function ru(){",main.indexOf("function He(_){")));
const socket={readyState:1,send(){}};
const send=Function("window","e","const lt={OPEN:1},me={INIT:2};"+sender+";return He")(win,socket);
const init=phone=>send({message_id:2,apple_wireless:16,is_use_phone_audio:phone?1:0});
const storage={route:"phone",getItem(){return this.route}};
const player=Function("document","window","localStorage","AudioContext","setTimeout",
  source+"\nreturn createCarAudio(()=>true)")(doc,win,storage,function(){return ctx},()=>1);
const packet=Uint8Array.of(67,80,78,65,1,1,16,0,192,93,0,0,0,64,0,128);
init(true);
player.push(packet.buffer);
assert.equal(scheduled.length,0);
storage.route="receiver";
player.push(packet.buffer);
assert.equal(scheduled.length,0);
init(false);
player.push(packet.buffer);
const speech=scheduled[0].node;
assert.equal(speech.buffer.sampleRate,24000);
for(let c=0;c<2;c++)assert.deepEqual([...speech.buffer.getChannelData(c)],[.5,-1]);
for(let i of [4,5,6,7,9]){
  const bad=packet.slice();bad[i]=255;
  assert.ok(player.push(bad.buffer));
}
assert.ok(player.push(packet.slice(0,-1).buffer));
assert.equal(scheduled.length,1);
const channels=legacy?6:2;
const surround=new Uint8Array(16+1024*channels*3);
surround.set([67,80,53,49,2,channels,24,48]);
assert.ok(player.push(surround.buffer));
assert.equal(ctx.destination.channelCount,channels);
storage.route="phone";
socket.readyState=3;
init(true); // An unsent INIT must not change the active route.
socket.readyState=1;
player.push(packet.buffer);
assert.ok(!speech.stopped && !scheduled[1].node.stopped);
assert.ok(scheduled[2].time<scheduled[1].time);
assert.equal(player.status.guidePackets,2);
assert.equal(player.status.channels,channels);
// Live alternate stream observed on BOX_1189B after the guidance update.
new DataView(packet.buffer).setUint32(8,48000,true);
player.push(packet.buffer);
assert.equal(scheduled[3].node.buffer.sampleRate,48000);
assert.equal(scheduled[3].node.buffer.getChannelData(1)[1],-1);
assert.equal(player.status.guideRate,48000);
init(true);
player.push(packet.buffer);
assert.equal(scheduled.length,4);
player.stop();
assert.ok(scheduled.every(x=>x.node.stopped));
console.log("Navigation mono to both fronts, simultaneous music, phone routing, malformed data and stop passed");
