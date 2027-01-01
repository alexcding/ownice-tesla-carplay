// Exercise the exact installed reader with both socket orderings. No media playback.
const fs=require("node:fs"),assert=require("node:assert/strict");
const {reader,legacy,activeRoute}=require("./packaged_reader.cjs");
const run=Function("assert",reader+`
  let now=5,idle,suspended=0,decoder;
  const window={addEventListener(){},dispatchEvent(){}};
  const performance={now:()=>now},setTimeout=fn=>(idle=fn),clearTimeout=()=>{};
  const document={body:{append(){}},addEventListener(){},createElement:()=>({style:{}})};
  class AudioContext {
    state="running"; sampleRate=48000; destination={maxChannelCount:2};
    get currentTime(){return now/1000}
    suspend(){this.state="suspended";suspended++;return Promise.resolve()}
    createBuffer(n,len,rate){
      const channels=Array.from({length:n},()=>new Float32Array(len));
      return {numberOfChannels:n,getChannelData:i=>channels[i],duration:len/rate};
    }
    createBufferSource(){return {connect(){},start(){},disconnect(){},stop(){}}}
  }
  const AudioDecoder=window.AudioDecoder=class {
    constructor(callbacks){decoder=this;this.callbacks=callbacks}
    configure(){} decode(){} close(){this.state="closed"}
  };
  const EncodedAudioChunk=window.EncodedAudioChunk=class {};
  const p=createCarAudio(()=>true);
  const raw=new ArrayBuffer(4096);
  new DataView(raw).setInt16(12,16384,true);
  const info={channel:2,bits:24,sample:48000};
  for(let i=0;i<12;i++){
    let wire=Uint8Array.of(67,80,53,49,3,2,0,48,i,0,0,0,0,0,0,0,1);
    if(!${legacy}){
      assert.ok(p.push(wire.buffer));
      assert.equal(decoder,undefined);
      wire=new Uint8Array(6160);
      wire.set([67,80,53,49,2,2,24,48,i,0,0,0,0,0,0,0]);
    }
    if(i%2)p.report(info);
    p.push(wire.buffer);
    if(i%3===0){now+=1300;idle()}
    assert.equal(suspended,0);
    assert.equal(p.push(raw),true);
    p.report(info);
    for(let n=0;n<17;n++)assert.equal(p.push(raw),true);
    assert.equal(p.status.sourceRate,44100);
    assert.equal(p.status.bits,16);
    assert.equal(p.status.peakDb,${reader.includes("peakDb")?"-6":"undefined"});
    if(${legacy}){
    assert.equal(decoder.state,"closed");
    let released=false;
    decoder.callbacks.output({close(){released=true}});
    assert.ok(released);
    }
    assert.equal(p.status.frames,${legacy?18:19}*(i+1));
    now+=420;
  }
  p.stop();
  assert.equal(suspended,1);
  p.report(info);
  assert.equal(p.push(raw),false);
`);
run(assert);
console.log("12 media handoff cycles passed, including idle, late metadata and obsolete callbacks");

// The receiver lives in Home. Dropping the inner CarPlay frame must not
// stop or suspend a cast that is playing through the same destination.
if(!activeRoute){
  const network=fs.readFileSync(process.argv[3]||__dirname+"/network.js","utf8");
  const factory=network.slice(network.indexOf("function createReceiverOutput()"),network.indexOf("const receiverOutput="));
  let contexts=0,links=0,hide;
  class Context {
    constructor(){contexts++}
    state="running";destination={channelCount:2,maxChannelCount:2};
    createMediaElementSource(){
      return {connect:dst=>{assert.equal(dst,this.destination);links++},disconnect(){links--}};
    }
    async suspend(){this.state="suspended"}
    async close(){this.state="closed"}
  }
  const output=Function("AudioContext",factory+";return createReceiverOutput()")(Context);
  const owner={defaultView:{owniceOutput:output},addEventListener(){},removeEventListener(){}};
  const win={frameElement:{ownerDocument:owner},dispatchEvent(){},addEventListener(k,f){if(k==="pagehide")hide=f}};
  const doc={body:{append(){}},addEventListener(){},createElement:()=>({style:{}})};
  const create=Function("window","document","AudioContext",reader+";return createCarAudio")(win,doc,Context);
  const first=create(()=>true);
  first.prime();
  const media={},ctx=output.attach(media);
  first.stop();
  hide();
  assert.equal(ctx.state,"running");
  assert.equal(links,1);
  const next=create(()=>true);
  next.prime();
  assert.equal(contexts,1);
  output.detach(media);
  assert.equal(links,0);
  next.stop();
  assert.equal(ctx.state,"suspended");
  console.log("Shared output survives CarPlay stop, frame unload and reconnect");
}
