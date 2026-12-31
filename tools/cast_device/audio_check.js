// Original, silent 24-bit test vectors. No live audio enters the tests.
function audio24Markers(channels){
  const raw=new Uint8Array(4096*channels*3);
  for(let c=0;c<channels;c++)for(let i=0;i<128;i++){
    const sample=i?(i*7919+47*c)%200003-100001:1;
    const pos=((128+c*512+i)*channels+c)*3;
    raw[pos]=sample;raw[pos+1]=sample>>8;raw[pos+2]=sample>>16;
  }
  return raw;
}

function audio24File(test){
  if(test.codec!=="pcm"){
    const data=new Uint8Array(test.size);
    for(const [offset,part] of test.parts){
      const bytes=atob(part);
      for(let i=0;i<bytes.length;i++)data[offset+i]=bytes.charCodeAt(i);
    }
    return data;
  }
  // WAVEFORMATEXTENSIBLE, signed packed 24-bit PCM, standard 5.1 order.
  const {rate,channels}=test,raw=test.raw || audio24Markers(channels);
  const data=new Uint8Array(68+raw.length),v=new DataView(data.buffer);
  const text=(p,s)=>{for(let i=0;i<s.length;i++)data[p+i]=s.charCodeAt(i)};
  const u16=(p,x)=>v.setUint16(p,x,true),u32=(p,x)=>v.setUint32(p,x,true);
  text(0,"RIFF");u32(4,data.length-8);text(8,"WAVEfmt ");u32(16,40);
  u16(20,65534);u16(22,channels);u32(24,rate);u32(28,rate*channels*3);
  u16(32,channels*3);u16(34,24);u16(36,22);u16(38,24);u32(40,channels===8?1599:channels===6?63:3);
  data.set([1,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113],44);
  text(60,"data");u32(64,raw.length);data.set(raw,68);
  return data;
}

function audio24Compare(test){
  const raw=audio24Markers(test.channels),channels=test.channels;
  let frames=0,status="",different=false,signal=false;
  return {
    add(count,rate,length,plane){
      if(count!==channels){status=count+" ch";return}
      if(rate!==test.rate){status="Rate";return}
      if(frames+length>4096){status="Length";return}
      for(let c=0;c<count;c++){
        const values=plane(c);
        for(let i=0,p=(frames*count+c)*3;i<length;i++,p+=count*3){
          const expected=(raw[p]|raw[p+1]<<8|raw[p+2]<<24>>8);
          const actual=values[i]*8388608;
          if(!Number.isFinite(actual))status="Error";
          if(actual!==0)signal=true;
          if(actual!==expected)different=true;
        }
      }
      frames+=length;
    },
    result(){return status || (frames!==4096?"Length":!signal?"Silent":different?"Changed":"24-bit")}
  };
}

async function audio24Stream(test,bytes,signal){
  // Chrome renderer crash on the 48 kHz 5.1 raw PCM packet. Only send
  // compressed fixtures to WebCodecs. The live player unpacks PCM directly.
  if(!["flac","alac"].includes(test.codec) || !test.packets)return "Skipped";
  if(!window.AudioDecoder || !window.EncodedAudioChunk)return "No";
  const {codec,channels,rate}=test;
  const cfg={codec,sampleRate:rate,numberOfChannels:channels};
  if(test.config)cfg.description=bytes.slice(test.config[0],test.config[0]+test.config[1]);
  const available=await AudioDecoder.isConfigSupported(cfg).catch(()=>null);
  if(!available?.supported)return "No";
  if(signal.aborted)return "Stopped";
  const checker=audio24Compare(test);
  let failed=false;
  const decoder=new AudioDecoder({
    output(frame){
      try{
        checker.add(frame.numberOfChannels,frame.sampleRate,frame.numberOfFrames,c=>{
          const data=new Float32Array(frame.numberOfFrames);
          frame.copyTo(data,{planeIndex:c,format:"f32-planar"});
          return data;
        });
      }catch{failed=true}finally{frame.close()}
    },
    error(){failed=true}
  });
  const close=()=>{if(decoder.state!=="closed")decoder.close()};
  signal.addEventListener("abort",close,{once:true});
  try{
    decoder.configure(cfg);
    let frames=0;
    for(const [start,size,duration] of test.packets){
      decoder.decode(new EncodedAudioChunk({type:"key",timestamp:Math.round(frames*1e6/rate),
        duration:Math.round(duration*1e6/rate),data:bytes.subarray(start,start+size)}));
      frames+=duration;
    }
    await decoder.flush();
    return failed?"Error":checker.result();
  }finally{signal.removeEventListener("abort",close);close()}
}

async function audio24FileDecode(test,bytes,context){
  if(!context)return "No";
  const buf=await context.decodeAudioData(bytes.slice().buffer);
  const checker=audio24Compare(test);
  checker.add(buf.numberOfChannels,buf.sampleRate,buf.length,c=>buf.getChannelData(c));
  return checker.result();
}

async function audio24Bounded(operation,parent){
  const job=new AbortController();
  let timer;
  const cancel=()=>job.abort();
  if(parent.aborted)return "Stopped";
  parent.addEventListener("abort",cancel,{once:true});
  try{
    return await Promise.race([
      new Promise(resolve=>{
        job.signal.addEventListener("abort",()=>resolve(parent.aborted?"Stopped":"Timeout"),{once:true});
        timer=setTimeout(cancel,3000);
      }),
      operation(job.signal)
    ]);
  }catch(e){return ["NotSupportedError","EncodingError"].includes(e.name)?"No":"Error"}
  finally{clearTimeout(timer);parent.removeEventListener("abort",cancel);cancel()}
}

// Fixed event labels only. No device identifiers, traffic or audio are saved.
function attachCarLog(){
  const key="ownice.car.events",list=$("#ac-events"),section=$("#ac-log"),toggle=$("#ac-log-toggle");
  let events=[];
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved))events=saved.filter(x=>typeof x==="string" && x.length<=80).slice(-32);
  }catch{}
  function draw(){
    list.textContent=events.slice().reverse().join("\n") || "No recent events";
    scrollbar.refresh();
  }
  let previous="",last=0;
  window.recordCarEvent=event=>{
    const now=Date.now();
    if(previous===event && now-last<2000)return;
    previous=event;last=now;
    const audio=frame.contentWindow?.readAudioRate?.()!=null;
    const code=probeViews.indexOf(event);
    if(code>=0)probeLog("view",code,+audio);
    events.push(new Date(now).toTimeString().slice(0,8)+"  "+event+(audio?" · audio":""));
    if(events.length>32)events.shift();
    try{localStorage.setItem(key,JSON.stringify(events))}catch{}
    if(!section.hidden)draw();
  };
  let view;
  window.logPlayerView=mode=>{
    if(!mode || mode===view)return;
    view=mode;
    window.recordCarEvent(mode==="home"?"Home shown":"Player shown");
  };
  toggle.onclick=()=>{
    section.hidden=!section.hidden;
    toggle.setAttribute("aria-expanded",String(!section.hidden));
    draw();
  };
  $("#ac-clear").onclick=()=>{
    events=[];previous="";
    try{localStorage.removeItem(key)}catch{}
    draw();
  };
  window.recordCarEvent(performance.getEntriesByType("navigation")[0]?.type==="reload"?"Page reloaded":"Page opened");
  frame.addEventListener("load",()=>{
    window.recordCarEvent("Player loaded");
    frame.contentWindow.addEventListener("cast-init",()=>window.recordCarEvent("INIT"));
    frame.contentWindow.addEventListener("pagehide",()=>window.recordCarEvent("Player hidden"),{once:true});
  });
}

function attachAudioChecks(samples){
  attachCarLog();
  const panel=$("#audio-check"),run=$("#ac-run"),status=$("#ac-status"),rows=$("#ac-rows");
  const speaker=$("#ac-speakers"),position=$("#ac-position"),results=$("#ac-results");
  const labels={pcm:"PCM",flac:"FLAC",alac:"ALAC"};
  const buttons=Array.from(panel.querySelectorAll("[data-rate]"));
  let selected=48000,scan,output,playing;
  const cache=new Map();
  function describe(context){
    const live=frame.contentWindow?.carAudioOutput;
    if(context)output={rate:context.sampleRate,maxChannels:context.destination.maxChannelCount};
    const info=context?output:(live || output);
    const browser=navigator.userAgent.match(/(?:Chrome|Chromium)\/(\d+)/);
    const title=(browser?"Chromium "+browser[1]:"Browser")+" · "+(window.AudioDecoder?"WebCodecs":"No AudioDecoder");
    const limit=info?.maxChannels;
    const line=info?(info.rate/1000)+" kHz · "+(limit>0?limit+" channels available":"Channel limit unknown"):"Check Chrome 5.1 & 7.1 output to measure Web Audio";
    $("#ac-output").textContent=title+"\n"+line;
    $("#ac-note").textContent=limit>0 && limit<6?"This output cannot play six discrete channels. 5.1 is folded to stereo.":
      "Decode results do not verify speaker routing or hardware bit depth.";
  }
  function summarize(){
    const matched=(name,ch)=>cache.get([selected,name,"stream",ch].join())==="24-bit";
    const best=[6,2].map(ch=>{
      const codecs=["flac","alac"].filter(name=>matched(name,ch)).map(name=>labels[name]);
      return codecs.length?(ch===6?"5.1":"Stereo")+" · "+codecs.join(", "):"";
    }).filter(Boolean);
    $("#ac-summary").textContent=best.length?"Exact compressed streams at "+selected/1000+" kHz — "+best.join(" / "):
      "";
  }
  function render(){
    for(const b of buttons)b.setAttribute("aria-pressed",String(Number(b.dataset.rate)===selected));
    summarize();
    rows.replaceChildren();
    for(const codec of Object.keys(labels)){
      const tr=document.createElement("tr"),name=document.createElement("th");
      name.scope="row";name.textContent=labels[codec];tr.append(name);
      for(const method of ["stream","file"])for(const channels of [2,6]){
        const cell=document.createElement("td");
        if(codec==="pcm" && method==="stream"){
          cell.textContent="—";tr.append(cell);continue;
        }
        const result=cache.get([selected,codec,method,channels].join());
        const button=document.createElement("button");
        button.type="button";
        button.textContent=result || "Test";
        button.setAttribute("aria-label",labels[codec]+" "+method+" "+channels+" channels "+button.textContent);
        button.onclick=()=>testOne(selected,codec,channels,method);
        if(result)cell.dataset.outcome=result==="24-bit"?"exact":result==="No"?"no":"other";
        cell.append(button);
        tr.append(cell);
      }
      rows.append(tr);
    }
    scrollbar.refresh();
  }
  for(const b of buttons)b.onclick=()=>{selected=Number(b.dataset.rate);render()};
  function stopSpeakers(){
    if(!playing)return;
    const {ctx,source,timer}=playing;playing=null;
    probeLog("sweep",ctx.sampleRate,ctx.destination.channelCount,0);
    clearInterval(timer);source.onended=null;
    try{source.stop()}catch{}
    ctx.close().catch(()=>{});mark("");
    speaker.textContent="Web Audio tone sweep";run.disabled=false;
    position.textContent="Test stopped. Tap to repeat at low volume.";
  }
  function cancel(){
    media.stop();
    scan?.abort();
    stopSpeakers();
  }
  panel.addEventListener("toggle",()=>{
    if(panel.open){describe();window.recordCarEvent("Diagnostics opened")}else cancel();
    scrollbar.refresh();
  });
  dialog.addEventListener("close",cancel);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)cancel()});
  window.addEventListener("pagehide",cancel);
  new MutationObserver(()=>{if($("#receivers").hidden)cancel()}).observe($("#receivers"),{attributes:true,attributeFilter:["hidden"]});
  // Deliberate, isolated checks. Opening the table never opens a decoder or sink.
  const outputs=$("#ac-outputs"),options=$("#ac-options"),probe=$("#ac-probe"),limit=$("#ac-limit");
  const sink=$("#ac-sink"),mode=$("#ac-mode");
  const busy=()=>casting() || frame.contentWindow?.readAudioRate?.()!=null;
  const paused="Pause music or casting, wait two seconds and try again.";
  const key="ownice.audio.pending";
  function mark(value){
    try{if(value)localStorage.setItem(key,value);else localStorage.removeItem(key)}catch{}
  }
  try{
    const prior=localStorage.getItem(key);
    if(prior)probeLog("interrupted");
    if(prior)status.textContent="Last check interrupted · "+prior.slice(0,80)+". Choose a different check.";
    mark("");
  }catch{}
  const media=attachMediaChecks({
    busy,paused,mark,describe,occupied:()=>!!(playing || scan || enumerating),
    lock:value=>{lock(value);run.disabled=value}
  });
  function lock(value){
    for(const control of [speaker,outputs,mode,sink,probe,...buttons])control.disabled=value;
  }
  run.onclick=()=>{
    if(media.active)return;
    if(scan)scan.abort();
    results.hidden=!results.hidden;
    run.setAttribute("aria-expanded",String(!results.hidden));
    run.textContent=results.hidden?"24-bit format tests":"Hide format tests";
    if(!results.hidden)render();
    scrollbar.refresh();
  };
  async function testOne(rate,codec,channels,method){
    if(scan || playing || media.active)return;
    if(busy()){status.textContent=paused;return}
    const job=scan=new AbortController();
    const name=labels[codec]+" · "+rate/1000+" kHz · "+(channels===6?"5.1":"stereo")+" · "+method;
    status.textContent="Checking "+name;
    lock(true);mark(name);
    const fields=[rate,channels,formatNames.indexOf(codec),+(method==="file")];
    probeLog("format-start",...fields);
    try{
      const test=codec==="pcm"?{rate,codec,channels}:samples.find(s=>s.rate===rate && s.codec===codec && s.channels===channels);
      const bytes=audio24File(test);
      const value=await audio24Bounded(signal=>method==="stream"?audio24Stream(test,bytes,signal):
        audio24FileDecode(test,bytes,new OfflineAudioContext(channels,1,rate)),job.signal);
      if(job.signal.aborted)return;
      probeLog("format",...fields,probeOutcomes.indexOf(value));
      cache.set([rate,codec,method,channels].join(),value);
      status.textContent=name+" · "+value;
      render();
    }catch{probeLog("format",...fields,-1);status.textContent=name+" · Unavailable"}
    finally{
      if(job.signal.aborted)status.textContent="Stopped. Select a cell to retry.";
      mark("");scan=null;lock(false);scrollbar.refresh();
    }
  }
  let enumerating=false;
  outputs.onclick=async()=>{
    if(scan || playing || enumerating || media.active)return;
    if(!options.hidden){options.hidden=true;scrollbar.refresh();return}
    options.hidden=false;enumerating=true;probe.disabled=true;
    mode.value="all";
    sink.replaceChildren(new Option("Default",""));
    limit.textContent="Checking exposed outputs…";
    scrollbar.refresh();
    try{
      const devices=await Promise.race([navigator.mediaDevices.enumerateDevices(),
        new Promise(resolve=>setTimeout(()=>resolve([]),1800))]);
      if("sinkId" in AudioContext.prototype)for(const d of devices){
        if(d.kind==="audiooutput" && d.deviceId && !["default","communications"].includes(d.deviceId))
          sink.add(new Option("Output "+sink.length,d.deviceId));
      }
    }catch{}
    enumerating=false;probe.disabled=!!scan;
    if(!panel.open || !dialog.open || document.hidden)return;
    await probe.onclick();
    scrollbar.refresh();
  };
  probe.onclick=async()=>{
    if(scan || playing || enumerating || media.active)return;
    if(busy()){limit.textContent=paused;return}
    scan=new AbortController();
    const job=scan;
    const modes=Array.from(mode.options).filter(o=>o.value!=="all" && (mode.value==="all" || o.selected));
    const lines=[];
    lock(true);
    try{
      for(const opt of modes){
        if(job.signal.aborted || busy()){lines.push("Stopped");break}
        const name=sink.selectedOptions[0].text+" · "+opt.text;
        mark(name);
        limit.textContent="Checking "+name+"…";
        let ctx;
        try{
          const config={latencyHint:opt.value};
          if(sink.value)config.sinkId=sink.value;
          ctx=new AudioContext(config);
          if(sink.value && ctx.sinkId!==sink.value)throw Error("Unavailable output");
          const dst=ctx.destination,attempts=[];
          for(const n of [6,8]){
            let error=0;
            try{dst.channelCount=n;dst.channelInterpretation="discrete"}
            catch(e){error=probeErrors.indexOf(e.name)+2}
            probeLog("output",ctx.sampleRate,dst.maxChannelCount,n,dst.channelCount,error,opt.index,sink.selectedIndex);
            attempts.push((n===6?"5.1":"7.1")+(!error && dst.channelCount===n?" accepted":" rejected"));
          }
          lines.push(opt.text+" · "+ctx.sampleRate/1000+" kHz · max "+dst.maxChannelCount+" ch · "+attempts.join(" · "));
          if(!sink.value)describe(ctx);
        }catch{probeLog("error",1);lines.push(name+" · Output unavailable")}
        finally{
          try{await Promise.race([ctx?.close(),new Promise(resolve=>setTimeout(resolve,1000))])}catch{}
        }
      }
      limit.textContent=lines.join("\n");
    }finally{mark("");scan=null;lock(false);scrollbar.refresh()}
  };
  speaker.onclick=async()=>{
    if(playing){stopSpeakers();return}
    if(scan || media.active)return;
    if(busy()){position.textContent="Pause music or casting, wait two seconds and try again.";return}
    let ctx;
    mark("Speaker test");
    try{
      ctx=new AudioContext();
      const dst=ctx.destination;
      const width=dst.maxChannelCount>=8?8:dst.maxChannelCount>=6?6:Math.min(dst.maxChannelCount||2,2);
      dst.channelCount=width;
      dst.channelInterpretation="discrete";
      if(dst.channelCount!==width || dst.channelInterpretation!=="discrete")throw Error("No discrete output");
      const names=width===1?["Mono"]:["Front left","Front right","Center","Subwoofer","Rear left","Rear right","Side left","Side right"];
      const rate=48000,pcm=ctx.createBuffer(width,width*rate,rate);
      // One optional, quiet 24-bit pulse per position with soft edges.
      for(let c=0;c<width;c++){
        const data=pcm.getChannelData(c);
        for(let i=0;i<rate/2;i++){
          const signal=.035*Math.sin(2*Math.PI*(c===3?75:510)*i/rate)*Math.sin(2*Math.PI*i/rate)**2;
          data[c*rate+rate/8+i]=Math.round(signal*8388608)/8388608;
        }
      }
      const source=ctx.createBufferSource();
      source.buffer=pcm;source.connect(dst);
      probeLog("sweep",ctx.sampleRate,width,1);
      const current=playing={ctx,source};
      run.disabled=true;speaker.textContent="Stop speaker test";
      position.textContent="Starting…";
      await ctx.resume();
      if(current!==playing)return;
      describe(ctx);
      const start=ctx.currentTime+.1;
      current.timer=setInterval(()=>{
        if(current!==playing)return;
        if(busy() || ctx.state!=="running"){stopSpeakers();return}
        const channel=Math.floor(ctx.currentTime-start);
        if(names[channel])position.textContent=(channel+1)+" of "+width+" · "+names[channel];
      },75);
      source.onended=()=>{
        if(current!==playing)return;
        probeLog("sweep",ctx.sampleRate,width,2);
        stopSpeakers();position.textContent="Finished · "+width+" output channels requested. Verify each position by ear.";
      };
      source.start(start);
    }catch{
      if(playing?.ctx===ctx && playing)stopSpeakers();
      else ctx?.close().catch(()=>{});
      probeLog("error",2);mark("");position.textContent="Speaker test unavailable on this output.";
    }
  };
}
