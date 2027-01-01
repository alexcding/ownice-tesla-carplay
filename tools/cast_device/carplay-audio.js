// The legacy BOX_1189B stream sends 1024 stereo S16LE frames per packet.
// AUDIO_INFO can be sent just once per socket, even when the
// music changes rate. Only infer a change for the two measured burst patterns.
function createMusicFormat(){
  let rate,bits,origin,valid,last,start,count,blocks,repeats,first,framed;
  function reset(){
    framed=false;
    rate=44100;bits=16;origin="requested";valid=true;
    last=undefined;count=blocks=repeats=0;
  }
  reset();
  function report(info){
    const sample=Number(info.sample),depth=Number(info.bits),channels=Number(info.channel);
    // An incomplete update must not overwrite a negotiated format.
    if(!sample || !channels || !depth)return;
    const wasFramed=framed;
    reset();
    framed=wasFramed;
    valid=channels===2 && (depth===16 || depth===24) &&
      (sample===44100 || sample===48000);
    if(valid){rate=sample;bits=depth;origin="reported"}
  }
  function observe(now){
    // Burst timing was measured for S16LE only.
    if(bits!==16)return rate;
    if(last===undefined || now-last>=1200){
      start=now;count=0;repeats=0;
    }else if(now-last>150){
      const candidate=count===17?44100:count===18?48000:0;
      const usable=candidate && now-start>=270 && now-start<=510;
      if(!usable || count!==blocks)repeats=0;
      blocks=count;
      if(usable){
        if(!repeats)first=start;
        repeats++;
        // Check both the packet count and elapsed time. A late network
        // delivery or a partial burst alone must never change pitch.
        if(repeats>=6){
          const measured=1024000*blocks*repeats/(now-first);
          if((candidate!==rate || origin==="requested") && Math.abs(measured/candidate-1)<.026){
            rate=candidate;origin="estimated";
          }
          repeats=0;
        }
      }
      start=now;count=0;
    }
    last=now;count++;
    return rate;
  }
  function accepts(size){
    // The vendor can report the CP51 envelope (24-bit stereo) only once
    // per socket. The legacy stream resumes with 1,024 S16LE pairs and
    // no new AUDIO_INFO. Restore its own clock even after an idle gap.
    // Control and audio use separate sockets. A late CP51 AUDIO_INFO can
    // arrive AFTER the first untagged burst. Keep the envelope hint until
    // actual packed S24 arrives or this socket closes.
    if(framed && valid && size===4096 && bits===24){
      reset();framed=true;
    }
    if(valid && bits===24 && size===6144)framed=false;
    return valid && size===1024*2*(bits/8);
  }
  return {report,observe,reset,accepts,noteFramed(){framed=true},get valid(){return valid},get bits(){return bits},get origin(){return origin}};
}

// Packed signed 24-bit LE uses three bytes per sample. The signed high
// byte extends the sign. Float32 can represent every normalized S24 value.
function unpackMusicPCM(data,bits,left,right,offset=0){
  const src=data instanceof DataView?data:new DataView(data);
  if(bits===24){
    for(let j=0,i=offset;j<left.length;j++,i+=6){
      left[j]=((src.getInt8(i+2)<<16)|src.getUint16(i,true))/8388608;
      right[j]=((src.getInt8(i+5)<<16)|src.getUint16(i+3,true))/8388608;
    }
  }else{
    for(let j=0;j<left.length;j++){
      left[j]=src.getInt16(j*4,true)/32768;
      right[j]=src.getInt16(j*4+2,true)/32768;
    }
  }
}

// The stereo-only adapter sends 1024 packed S24 frames with a 16-byte header.
function readCar51(v){
  if(v.byteLength!==6160 || v.getUint32(4)!==0x02021830)return null;
  return {generation:v.getUint32(8,true),timestamp:v.getUint32(12,true)};
}

// CP51 is buffered music. On BOX_1189B the phone's 21.33 ms blocks
// reached the audio socket up to 96 ms apart even without Wi-Fi video.
// Add headroom only on startup or starvation, never stretch the clock.
function createMusicLead(){
  let target=0.130;
  return {
    reset(){target=0.130},
    seconds(buffered,recovering){
      if(!buffered)return recovering?0.065:0.035;
      if(recovering)target=Math.min(0.250,target+0.040);
      return target;
    }
  };
}

// CPNA carries alternate CarPlay audio independently of buffered media.
// Duplicate mono to both front channels, on the stereo output.
function readGuidance(data,ctx){
  if(data.byteLength<=12 || data.byteLength>4108)return null;
  const v=new DataView(data),channels=v.getUint8(5),bits=v.getUint8(6),rate=v.getUint32(8,true);
  if(v.getUint32(0)!==0x43504e41 || v.getUint8(4)!==1 || v.getUint8(7)!==0 ||
     (channels!==1 && channels!==2) || (bits!==16 && bits!==24) ||
     rate<8000 || rate>48000)return null;
  const step=bits/8,frames=(data.byteLength-12)/(step*channels);
  if(!Number.isInteger(frames))return null;
  const pcm=ctx.createBuffer(2,frames,rate);
  for(let c=0;c<2;c++){
    const plane=pcm.getChannelData(c);
    for(let i=0,p=12+(c%channels)*step;i<frames;i++,p+=step*channels){
      plane[i]=bits===16?v.getInt16(p,true)/32768:
        ((v.getInt8(p+2)<<16)|v.getUint16(p,true))/8388608;
    }
  }
  return pcm;
}

function createCarAudio(selected) {
  let ctx, queue, next=0, idle, prompt, lastPacket=0;
  const format=createMusicFormat(),lead=createMusicLead();
  let prior=null;
  function route(){
    const dst=ctx.destination;
    if(dst.channelCount!==2 && dst.maxChannelCount>=2)dst.channelCount=2;
    window.carAudioOutput={rate:ctx.sampleRate,channels:ctx.destination.channelCount,
      maxChannels:ctx.destination.maxChannelCount};
    window.dispatchEvent(new Event("car-audio-output"));
  }
  const stats={frames:0,underruns:0,resets:0,leadMs:0,maxLeadMs:0,gapMs:0};
  const nodes=new Set(),guides=new Set();
  let guideNext=0;
  function clearGuidance(){
    for(const node of guides){node.onended=null;node.stop();node.disconnect()}
    guides.clear();guideNext=0;
  }
  function playGuidance(data){
    if(window.carAudioOnPhone)return;
    if(!ctx || ctx.state!=="running" && !prompt)prime();
    const pcm=readGuidance(data,ctx);
    if(!pcm)return;
    format.noteFramed();
    if(ctx.state!=="running" && !prompt){
      prompt=setTimeout(()=>{button.hidden=ctx?.state==="running"},300);
    }
    // Queue the opening syllable even if resume() has not settled yet.
    const now=ctx.currentTime;
    if(guideNext>now+1 || guides.size>=128)clearGuidance();
    const node=ctx.createBufferSource();
    node.buffer=pcm;
    node.connect(ctx.destination);
    guides.add(node);
    node.onended=()=>{guides.delete(node);node.disconnect()};
    guideNext=Math.max(guideNext,now+.025);
    node.start(guideNext);guideNext+=pcm.duration;
    stats.guideRate=pcm.sampleRate;
    stats.guidePackets=(stats.guidePackets||0)+1;
  }
  const owner=window.frameElement?.ownerDocument;
  const output=owner?.defaultView?.owniceOutput;
  const button=document.createElement("button");
  button.type="button";
  button.textContent="Tap for sound";
  button.style.cssText="position:fixed;bottom:20px;right:20px;z-index:12;min-height:48px;border-radius:28px;padding:0 18px;background:white;color:#17191e;border:0;font:500 16px system-ui";
  button.hidden=true;
  document.body.append(button);
  function prime(){
    if(!selected())return;
    if(!ctx){
      ctx=output?.get() ?? new AudioContext({latencyHint:"interactive"});
      window.carAudioStats=stats;
      if(typeof createStereoQueue==="function")queue=createStereoQueue(ctx,stats);
      route();
      ctx.onstatechange=()=>{if(ctx?.state==="running")button.hidden=true};
    }
    if(ctx.state!=="running")ctx.resume().catch(()=>{});
  }
  function activate(e){
    if(!e.isTrusted || !selected())return;
    // A tap can unlock audio before the first INIT. Once sent, its route wins.
    if(!ctx && (window.carAudioOnPhone ?? (localStorage.getItem("ownice.carplay.audio")==="phone")))return;
    if(ctx?.state!=="running")prime();
  }
  document.addEventListener("pointerup",activate,true);
  owner?.addEventListener("pointerup",activate,true);
  document.addEventListener("click",activate,true);
  owner?.addEventListener("click",activate,true);
  function clear(){
    queue?.clear();
    for(const n of nodes){n.onended=null;n.stop();n.disconnect()}
    nodes.clear();next=0;lead.reset();
  }
  function stop(resetFormat=true,keepRunning=false){
    clearTimeout(idle);idle=undefined;clearTimeout(prompt);prompt=undefined;
    button.hidden=true;
    queue?.close();
    stats.renderer=undefined;
    clear();
    if(!keepRunning)clearGuidance();
    if(resetFormat)format.reset();
    prior=null;
    lastPacket=0;stats.sourceRate=stats.leadMs=stats.gapMs=stats.underruns=0;
    if(!keepRunning && !output?.casting && ctx?.state==="running")ctx.suspend().catch(()=>{});
  }
  window.addEventListener("pagehide",()=>{
    owner?.removeEventListener("click",activate,true);
    owner?.removeEventListener("pointerup",activate,true);
    stop();
    if(output && ctx)ctx.onstatechange=null;
    if(!output)ctx?.close().catch(()=>{});
    ctx=null;
  });
  function checkIdle(){
    const delay=1200-(performance.now()-lastPacket);
    if(delay>0)idle=setTimeout(checkIdle,Math.ceil(delay));
    // An app switch is not a socket close. Suspending here discards a
    // whole PCM burst while resume() is pending and may need another tap.
    else stop(false,true);
  }
  function push(data){
    if(!selected())return false;
    const v=new DataView(data),tag=v.byteLength>=4?v.getUint32(0):0;
    if(tag===0x43504e41){playGuidance(data);return true}
    const frame=tag===0x43503531?readCar51(v):null;
    if(frame)format.noteFramed();
    else if(tag===0x43503531)return true;
    else if(!format.accepts(v.byteLength))return false;
    const stamp=performance.now();
    const rate=frame?48000:format.observe(stamp);
    stats.sourceRate=rate;stats.origin=frame?"reported":format.origin;
    stats.bits=frame?24:format.bits;stats.channels=2;stats.codec="PCM";
    // A single idle timer per stream avoids allocating a fresh timer
    // on each 21 ms packet during continuous playback.
    if(!idle)idle=setTimeout(checkIdle,1200);
    if(lastPacket)stats.gapMs=Math.max(stats.gapMs,Math.round(stamp-lastPacket));
    lastPacket=stamp;
    if(!ctx || ctx.state!=="running" && !prompt)prime();
    if(ctx.state!=="running"){
      if(!prompt)prompt=setTimeout(()=>{button.hidden=ctx?.state==="running"},300);
      return true;
    }
    if(prompt){clearTimeout(prompt);prompt=undefined;button.hidden=true}
    if(frame){
      if(!prior || prior.generation!==frame.generation ||
         frame.timestamp!==((prior.timestamp+1024)>>>0))clear();
    }else if(prior){queue?.close();clear()}
    prior=frame;
    if(frame && queue?.push(data,next)){
      next=0;
      stats.renderer="worklet";
      stats.frames++;
      return true;
    }
    stats.renderer="scheduled";
    const pcm=ctx.createBuffer(2,1024,rate);
    unpackMusicPCM(v,stats.bits,pcm.getChannelData(0),pcm.getChannelData(1),frame?16:0);
    return schedule(pcm,!!frame);
  }
  function schedule(pcm,buffered){
    const now=ctx.currentTime;
    // BOX_1189B can batch ~18 buffers per delivery. A 160 ms cap was
    // deleting most of each burst before the speaker could play it.
    if(next-now>.85){clear();stats.resets++}
    if(next<now+.003){
      if(next)stats.underruns++;
      next=now+lead.seconds(buffered,!!next);
    }
    const node=ctx.createBufferSource();
    node.buffer=pcm;
    node.connect(ctx.destination);
    nodes.add(node);
    node.onended=()=>{nodes.delete(node);node.disconnect()};
    node.start(next);next+=pcm.duration;
    stats.frames++;
    stats.leadMs=Math.round((next-now)*1000);
    stats.maxLeadMs=Math.max(stats.maxLeadMs,stats.leadMs);
    return true;
  }
  function report(info){
    if(!selected())return;
    // CP51 packets carry their own format. Keep the separate unframed
    // stereo reader available for ordinary CarPlay streams and prompts.
    if(Number(info.channel)===6 && Number(info.sample)===48000 &&
       (Number(info.bits)===16 || Number(info.bits)===24))return;
    format.report(info);
    if(!format.valid)stop(false);
  }
  return {push,stop,report,prime,get status(){return {...stats,state:ctx?.state,rate:ctx?.sampleRate,queued:nodes.size}}};
}
