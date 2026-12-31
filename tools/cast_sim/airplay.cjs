// Synthetic sender at the receiver's negotiated audio boundary. The guest
// receives raw access units, never a file path or a pre-decoded ALAC track.
const {execFileSync: run}=require("node:child_process");
const {readFileSync}=require("node:fs");
const {once}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");
const net=require("node:net");
const assert=require("node:assert/strict");

function fixtures(tmp) {
  const result={};
  for(const [name,rate,bits] of [["alac16",44100,16],["alac24",48000,24],["aace",44100,16],["pcm",48000,16]]) {
    const file=tmp+"/"+name+".m4a";
    const wav=tmp+"/"+name+".wav";
    const raw=bits===16?"s16le":"s24le";
    // Different channels and nonzero low bits test both precision and interleaving.
    const pcm=run("ffmpeg",["-v","error","-f","lavfi","-i",
      "aevalsrc=0.09*sin(2*PI*1125*t)|0.06*sin(2*PI*1125*t):s="+rate+":d=2",
      "-f",raw,"pipe:1"]);
    if(name==="pcm") {
      const frames=[];
      for(let i=0;i<pcm.length;i+=960*4) {
        const block=pcm.subarray(i,i+960*4);
        const floats=Buffer.alloc(block.length*2);
        for(let j=0;j<block.length;j+=2) floats.writeFloatLE(block.readInt16LE(j)/32768,j*2);
        frames.push(floats);
      }
      result[name]={name,frames,pcm,rate,bits};
      continue;
    }
    const input=["-v","error","-f",raw,"-ar",String(rate),"-ac","2","-i","pipe:0"];
    if(name==="aace") {
      run("ffmpeg",[...input,wav],{input:pcm});
      run("afconvert",["-f","m4af","-d","aace","-b","128000",wav,file]);
    } else run("ffmpeg",[...input,"-c:a","alac",file],{input:pcm});
    const stream=JSON.parse(run("ffprobe",["-v","error","-show_entries",
      "stream=extradata,profile","-show_data","-of","json",file])).streams[0];
    if(name==="aace") assert.equal(stream.profile,"ELD");
    const config=Buffer.from(stream.extradata.trim().split("\n").map(line=>
      line.slice(10,49).replaceAll(" ","")).join(""),"hex");
    assert.equal(config.length,name==="aace"?4:36);
    const bytes=readFileSync(file);
    const {packets}=JSON.parse(run("ffprobe",["-v","error","-show_entries","packet=pos,size","-of","json",file]));
    const frames=packets.map(p=>bytes.subarray(+p.pos,+p.pos+ +p.size));
    result[name]={name,rate,bits,config,frames,pcm:name==="aace"?null:pcm};
  }
  return result;
}

function size(n) {
  const b=Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

async function* decode({name,rate,config,frames}) {
  if(name==="pcm") {yield* frames;return}
  const arm=net.connect(require("./ports.cjs").audio,"127.0.0.1");
  try {
    await once(arm,"connect");
    arm.setNoDelay(true);
    arm.write(Buffer.concat([Buffer.from(name.slice(0,4)),size(config.length),config]));
    const input=arm[Symbol.asyncIterator]();
    let pending=Buffer.alloc(0);
    async function take(n) {
      while(pending.length<n) {
        const {value,done}=await input.next();
        assert.ok(!done,"ARM rejected "+name);
        pending=Buffer.concat([pending,value]);
      }
      const part=pending.subarray(0,n);
      pending=pending.subarray(n);
      return part;
    }
    for(const frame of frames) {
      arm.write(Buffer.concat([size(frame.length),frame]));
      const header=await take(8);
      assert.equal(header.readUInt32BE(),rate);
      const count=header.readUInt32BE(4);
      assert.ok(count>0 && count<=4096);
      yield await take(count*8);
    }
  } finally {arm.destroy()}
}

async function stream(socket,fixture) {
  const {rate,bits,pcm,name}=fixture;
  let samples=0,start;
  socket.send("f32le:"+rate);
  for await(const block of decode(fixture)) {
    // Compare every decoded stereo sample before browser resampling or mixing.
    if(pcm) {
      for(let i=0;i<block.length/4;i++) {
        const expected=pcm.readIntLE((samples*2+i)*bits/8,bits/8);
        assert.equal(block.readFloatLE(i*4)*2**(bits-1),expected);
      }
    }
    start??=performance.now();
    await delay(Math.max(0,start+samples*1000/rate-performance.now()));
    assert.equal(socket.readyState,1);
    socket.send(Buffer.concat([size(Math.round(samples*90000/rate)),block]));
    samples+=block.length/8;
  }
  if(pcm) assert.equal(samples*2*bits/8,pcm.length);
  await delay(Math.max(0,start+samples*1000/rate+85-performance.now()));
  console.log(name,rate,"Hz",samples,"stereo frames",pcm?"sample-exact before mixing":"decoded on ARM");
}
module.exports={fixtures,stream};
