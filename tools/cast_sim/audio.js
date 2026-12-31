// Silent Chrome output for the simulator. Inspect the mixed PCM graph without
// changing the system volume or playing the generated test tones on speakers.
function createAudio(video,preview,live) {
  const ctx=new AudioContext({sampleRate:48000,...(preview||live?{}:{sinkId:{type:"none"}})});
  const analyser=ctx.createAnalyser();
  analyser.fftSize=2048;
  analyser.smoothingTimeConstant=0;
  const output=ctx.createGain();
  output.gain.value=live?0:preview?0.15:1;
  analyser.connect(output).connect(ctx.destination);
  const bins=new Float32Array(analyser.frequencyBinCount);
  let owner,base,music,errors=0,decoded=0;
  function channel() {
    const node=ctx.createGain();
    node.gain.value=0;
    node.connect(analyser);
    return node;
  }
  const car=channel(),file=channel();
  ctx.createMediaElementSource(video).connect(file);
  function select(next) {
    if(owner===next) return;
    const t=ctx.currentTime;
    for(const ch of [owner,next]) {
      if(!ch) continue;
      ch.gain.cancelAndHoldAtTime(t);
      ch.gain.linearRampToValueAtTime(ch===next?1:0,t+0.012);
    }
    owner=next;
  }
  select(car);
  function attach() {
    const el=document.getElementById("aacaudioPlayer");
    if(el && el!==base) {
      ctx.createMediaElementSource(el).connect(car);
      base=el;
    }
  }
  document.addEventListener("DOMContentLoaded",attach);
  function mirror(name,ready,ended,query="") {
    const gain=channel();
    const socket=new WebSocket("ws://"+location.host+"/"+name+"-audio"+query);
    socket.binaryType="arraybuffer";
    let closed=false,anchor,pts,elapsed=0,decoder,pcmRate,started=false;
    function schedule(buffer,stamp) {
      const now=ctx.currentTime;
      // Bound buffering after a tab stall or a sender clock reset.
      if(anchor===undefined || anchor+stamp<now-0.015 || anchor+stamp>now+0.18)
        anchor=now+0.065-stamp;
      const source=ctx.createBufferSource();
      source.buffer=buffer;
      source.connect(gain);
      source.start(Math.max(now,anchor+stamp));
      decoded++;
      if(!started) {started=true;ready?.()}
    }
    function aac() {
      const d=new AudioDecoder({
        error(){errors++;close()},
        output(frame) {
          try {
            if(closed) return;
            const buffer=ctx.createBuffer(frame.numberOfChannels,frame.numberOfFrames,frame.sampleRate);
            for(let c=0;c<frame.numberOfChannels;c++)
              frame.copyTo(buffer.getChannelData(c),{planeIndex:c,format:"f32-planar"});
            schedule(buffer,frame.timestamp/1e6);
          } finally {frame.close()}
        }
      });
      d.configure({codec:"mp4a.40.2",sampleRate:48000,numberOfChannels:2,description:new Uint8Array([0x11,0x90])});
      return d;
    }
    socket.onclose=close;
    socket.onmessage=({data})=>{
      if(closed) return;
      // A PCM session starts with its sample rate. Binary packets carry
      // a 90 kHz timestamp and either float32 stereo or AAC-LC in ADTS.
      if(typeof data==="string") {
        if(started || decoder || pcmRate || !/^f32le:(44100|48000)$/.test(data)) {
          errors++;close();return;
        }
        pcmRate=Number(data.slice(6));
        return;
      }
      const b=new Uint8Array(data);
      if(b.length<12) {errors++;return}
      const time=new DataView(data).getUint32(0);
      if(pts!==undefined) elapsed+=(time-pts)|0;
      pts=time;
      if(pcmRate) {
        if((b.length-4)%8 || b.length>4+4096*8) {errors++;return}
        const pcm=new Float32Array(data,4);
        const buffer=ctx.createBuffer(2,pcm.length/2,pcmRate);
        for(let c=0;c<2;c++) {
          const channel=buffer.getChannelData(c);
          for(let i=0;i<channel.length;i++) channel[i]=pcm[i*2+c];
        }
        schedule(buffer,elapsed/90000);
        return;
      }
      decoder??=aac();
      let timestamp=elapsed;
      for(let i=4;i<b.length;) {
        const size=((b[i+3]&3)<<11)|(b[i+4]<<3)|(b[i+5]>>5);
        const header=b[i+1]&1?7:9;
        if(i+7>b.length || b[i]!==255 || (b[i+1]&0xf6)!==0xf0 ||
            (b[i+2]>>2)!==19 || ((b[i+2]&1)*4+(b[i+3]>>6))!==2 ||
            (b[i+6]&3) || size<=header || i+size>b.length) {errors++;return}
        decoder.decode(new EncodedAudioChunk({type:"key",timestamp:Math.round(timestamp*1e6/90000),
          data:b.subarray(i+header,i+size)}));
        timestamp+=1920; // 1024 samples at 48 kHz in 90 kHz ticks
        i+=size;
      }
    };
    function close() {
      if(closed) return;
      closed=true;
      socket.close();
      if(decoder && decoder.state!=="closed") decoder.close();
      ended?.();
      setTimeout(()=>gain.disconnect(),25);
    }
    return {gain,close,get started(){return started}};
  }
  let active;
  function focus(session) {
    active=session;
    select(video.style.visibility==="visible"?file:active?.audio.gain ||
      (music?.started?music.gain:car));
  }
  function openMusic() {
    music?.close();
    music=mirror("music",()=>focus(active),()=>{music=null;focus(active)});
  }
  function report() {
    attach();
    analyser.getFloatFrequencyData(bins);
    // Each fixture occupies a different FFT bin. Report dB after mixing.
    return {levels:[16,32,48,64].map(i=>Math.round(Math.max(-120,bins[i]))),
      decoded,errors,state:ctx.state,baseTime:base?.currentTime};
  }
  function carStatus() {
    if(!base || base.readyState<2) return "Waiting for AAC";
    if(base.paused || ctx.state!=="running") return "AAC ready";
    return "Browser AAC";
  }
  return {mirror,report,focus,openMusic,analyser,carStatus,sound(on) {
    ctx.resume();
    if(on && base?.readyState>=2 && base.paused) base.play().catch(()=>{});
    output.gain.setTargetAtTime(on?0.15:0,ctx.currentTime,0.01);
  }};
}
