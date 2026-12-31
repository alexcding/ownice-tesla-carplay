// The optional direct link keeps the CarPlay iframe disconnected until Done.
function openAudioPage(){
  if(new URLSearchParams(location.search).get("audioTest")!=="1")return false;
  dialog.classList.add("audio-only");
  $("h2").textContent="Audio diagnostics";
  $("#audio-check").open=true;
  dialog.showModal();
  $("#ac-media").click();
  dialog.addEventListener("close",()=>{
    dialog.classList.remove("audio-only");
    $("h2").textContent="Receivers";
    $("#audio-check").open=false;
    const url=new URL(location.href);
    url.searchParams.delete("audioTest");
    history.replaceState(null,"",url);
    startPlayer();
  },{once:true});
  return true;
}

function mediaWav(n){
  const raw=new Uint8Array(48000*n*n*3);
  for(let c=0;c<n;c++){
    const period=c===3?640:96;
    for(let i=0;i<19200;i++){
      const x=period/4-Math.abs(i%period-period/2);
      const peak=x*(period/2-Math.abs(x))*(c===3?10:440);
      const sample=Math.trunc(peak*Math.min(960,i,19200-i)/960);
      const p=((c*48000+9600+i)*n+c)*3;
      raw[p]=sample;raw[p+1]=sample>>8;raw[p+2]=sample>>16;
    }
  }
  return audio24File({codec:"pcm",rate:48000,channels:n,raw});
}
async function mediaBytes(path,n,test){
  if(path==="wav")return mediaWav(n);
  const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const compressed=new Blob([decode(test.mp4)]);
  const stream=compressed.stream().pipeThrough(new DecompressionStream("gzip"));
  const mp4=new Uint8Array(await new Response(stream).arrayBuffer());
  if(path!=="flac")return mp4;
  return new Uint8Array(await new Blob([decode(test.header),
    ...test.payloads.map(([start,end])=>mp4.subarray(start,end))]).arrayBuffer());
}

// Keep the media element on its default output. Creating a Web Audio source
// from it would route it through the very channel limit we want to compare.
function attachMediaChecks({busy,paused,describe,occupied,lock,mark}){
  const toggle=$("#ac-media"),panel=$("#ac-player"),live=$("#ac-live"),support=$("#ac-support");
  const widths=[...panel.querySelectorAll("[data-width]")],paths=[...panel.querySelectorAll("[data-path]")];
  const verdict=$("#ac-verdict"),history=$("#ac-history");
  const names={wav:"WAV",flac:"FLAC",mp4:"MP4 FLAC",mse:"MSE FLAC",bridge:"MediaStream",worklet:"Worklet"};
  const mp4='audio/mp4; codecs="flac"';
  const mime={wav:"audio/wav",flac:"audio/flac",mp4,mse:mp4};
  const labels=["Front left","Front right","Center","Subwoofer","Rear left","Rear right","Side left","Side right"];
  let width=6,current,last;
  const records=new Map();
  function draw(){
    history.textContent=Array.from(records,([name,result])=>name+" · "+result).join("\n");
    scrollbar.refresh();
  }
  function finish(message,completed=false){
    if(!current)return;
    const job=current;current=null;
    const {audio,url,button,name}=job;
    probeLog("result",job.path,job.n,+completed,Math.round(audio.currentTime*1000),audio.error?.code||0,
      ["Stopped","Timed out","MSE unavailable","Media error","Played","Graph","Ended early","Append"].findIndex(s=>message.startsWith(s)));
    clearInterval(job.timer);clearTimeout(job.tail);
    audio.onended=audio.onerror=null;
    if(job.source)job.source.onsourceopen=null;
    if(job.buffer)job.buffer.onupdateend=job.buffer.onerror=null;
    audio.pause();
    if(job.track)job.track.stop();
    if(job.context)job.context.close().catch(()=>{});
    audio.srcObject=null;audio.removeAttribute("src");audio.load();audio.remove();
    if(url)URL.revokeObjectURL(url);
    button.textContent=job.title;delete button.dataset.stop;
    for(const b of [...paths,...widths])b.disabled=false;
    lock(false);mark("");
    live.textContent=message;
    last=completed?name:null;
    verdict.hidden=!completed;
    records.set(name,message);
    window.recordCarEvent(name+" · "+(completed?"played":"stopped"));
    draw();
  }
  const stop=()=>finish("Stopped");
  toggle.onclick=()=>{
    if(!panel.hidden)stop();
    panel.hidden=!panel.hidden;
    toggle.setAttribute("aria-expanded",String(!panel.hidden));
    toggle.textContent=panel.hidden?"Direct media tests":"Hide direct media tests";
    scrollbar.refresh();
  };
  for(const b of widths)b.onclick=()=>{
    if(current)return;
    generation++;matrix.hidden=true;
    width=Number(b.dataset.width);
    for(const x of widths)x.setAttribute("aria-pressed",String(b===x));
    verdict.hidden=true;live.textContent="Choose a playback path.";support.textContent="";
  };
  for(const b of verdict.querySelectorAll("button"))b.onclick=()=>{
    if(!last || current)return;
    probeLog("heard",Object.values(names).findIndex(x=>last.startsWith(x+" ·")),width,["Separate","Mixed","Missing"].indexOf(b.textContent));
    records.set(last,"Heard · "+b.textContent);
    window.recordCarEvent(last+" · "+b.textContent);
    verdict.hidden=true;draw();
  };
  const codecs=$("#ac-codecs"),matrix=$("#ac-codec-results"),body=$("#ac-codec-table");
  let generation=0;
  codecs.onclick=async()=>{
    if(current || occupied())return;
    const id=++generation,n=width,audio=new Audio();
    matrix.hidden=false;body.replaceChildren();
    const summary=$("#ac-destination");
    if(busy())summary.textContent="Pause playback to measure output. Showing codec estimates only.";
    else{
      let ctx;
      try{
        ctx=new AudioContext();
        describe(ctx);
        const dst=ctx.destination;
        summary.textContent="Web Audio · "+ctx.sampleRate/1000+" kHz · default "+dst.channelCount+" ch · max "+dst.maxChannelCount+" ch";
        try{
          dst.channelCount=n;
          dst.channelInterpretation="discrete";
          probeLog("output",ctx.sampleRate,dst.maxChannelCount,n,dst.channelCount,0,0,0);
          summary.textContent+=" · "+n+" requested → "+dst.channelCount+" ch";
        }catch(e){probeLog("output",ctx.sampleRate,dst.maxChannelCount,n,dst.channelCount,probeErrors.indexOf(e.name)+2,0,0);summary.textContent+=" · "+n+" ch rejected ("+e.name+")"}
      }catch(e){probeLog("error",3);summary.textContent="Output check · "+e.name}
      finally{ctx?.close().catch(()=>{})}
    }
    $("#ac-codec-note").textContent=n+" input channels · 48 kHz · File decoding estimate";
    for(const [label,type] of [
      ["PCM","audio/wav"],["FLAC","audio/flac"],["FLAC MP4",mp4],
      ["ALAC",'audio/mp4; codecs="alac"'],["AAC",'audio/mp4; codecs="mp4a.40.2"'],
      ["Opus",'audio/webm; codecs="opus"'],["AC-3",'audio/mp4; codecs="ac-3"'],
      ["E-AC-3",'audio/mp4; codecs="ec-3"'],["E-AC-3 spatial",'audio/mp4; codecs="ec-3"'],["AC-4",'audio/mp4; codecs="ac-4"'],
      ["APAC",'audio/mp4; codecs="apac"']
    ]){
      const row=body.insertRow();
      for(const item of [label,label.endsWith(" spatial")?"—":audio.canPlayType(type)||"no",label.endsWith(" spatial")?"—":window.MediaSource?.isTypeSupported(type)?"yes":"no"])
        row.insertCell().textContent=item;
      const value=row.insertCell();value.textContent="…";
      try{
        const cfg={type:"file",audio:{contentType:type,channels:String(n),samplerate:48000,
          bitrate:label==="PCM"?48000*n*24:label.startsWith("FLAC") || label==="ALAC"?n*600000:640000}};
        if(label.endsWith(" spatial"))cfg.audio.spatialRendering=true;
        const info=await Promise.race([navigator.mediaCapabilities.decodingInfo(cfg),
          new Promise(resolve=>setTimeout(resolve,500))]);
        value.textContent=info?(info.supported?"yes":"no"):"?";
      }catch{value.textContent="?"}
      probeLog("codec",n,body.rows.length-1,...Array.from(row.cells).slice(1).map(c=>["no","yes","maybe","probably","?","—"].indexOf(c.textContent)));
      if(id!==generation || current || panel.hidden || !dialog.open)return;
    }
    scrollbar.refresh();
  };
  async function graph(job,n,path){
    const ctx=job.context=new AudioContext({sampleRate:48000});
    if(path==="worklet"){
      if(!ctx.audioWorklet){finish("AudioWorklet unavailable");return}
      job.url=URL.createObjectURL(new Blob([`class WidthCheck extends AudioWorkletProcessor{
        process(_,out){this.port.postMessage(out[0].length);return false}
      }registerProcessor("width-check",WidthCheck)`],{type:"text/javascript"}));
      await Promise.all([ctx.resume(),ctx.audioWorklet.addModule(job.url)]);
      if(job!==current)return;
      const node=job.node=new AudioWorkletNode(ctx,"width-check",{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[n]});
      node.port.onmessage=e=>{
        if(current===job)probeLog("worklet",n,e.data,ctx.destination.channelCount,ctx.destination.maxChannelCount,ctx.sampleRate);
        if(current===job)finish("Graph "+e.data+" ch · output "+ctx.destination.channelCount+" ch · max "+ctx.destination.maxChannelCount);
      };
      node.connect(ctx.destination);
      return;
    }
    const dst=ctx.createMediaStreamDestination();
    job.track=dst.stream.getAudioTracks()[0];
    dst.channelCount=n;dst.channelInterpretation="discrete";
    job.audio.srcObject=dst.stream;
    job.audio.hidden=true;document.body.append(job.audio);
    const source=job.node=ctx.createBufferSource(),raw=mediaWav(n);
    const buf=ctx.createBuffer(n,n*48000,48000);
    for(let c=0;c<n;c++){
      const plane=buf.getChannelData(c);
      for(let i=c*48000+9600;i<c*48000+28800;i++){
        const p=68+3*(i*n+c);
        plane[i]=(raw[p]|raw[p+1]<<8|raw[p+2]<<24>>8)/8388608;
      }
    }
    source.buffer=buf;source.connect(dst);
    await Promise.all([ctx.resume(),job.audio.play()]);
    if(job!==current)return;
    probeLog("bridge",n,dst.channelCount,job.track.getSettings().channelCount,ctx.sampleRate);
    support.textContent="Requested "+n+" ch · stream node "+dst.channelCount+" ch · track "+
      (job.track.getSettings().channelCount??"unknown")+" · speaker routing unverified";
    job.started=ctx.currentTime+.15;
    source.onended=()=>{if(job===current)job.tail=setTimeout(()=>{
      if(job===current)finish(job.audio.currentTime>n-.25?"Played "+n+" s":"Stream stalled",job.audio.currentTime>n-.25);
    },300)};
    source.start(job.started);
  }
  function append(job,test,bytes){
    const source=job.source=new MediaSource();
    const limits=[0,...test.parts];
    let i=0;
    source.onsourceopen=()=>{
      if(current!==job || job.buffer)return;
      try{
        const buffer=job.buffer=source.addSourceBuffer(mp4);
        buffer.onerror=()=>{if(current===job)finish("MSE rejected fragment "+i)};
        const next=()=>{
          if(current!==job)return;
          try{
            if(i===limits.length-1){buffer.onupdateend=null;source.endOfStream();return}
            buffer.appendBuffer(bytes.subarray(limits[i],limits[i+1]));i++;
          }catch(e){finish("Append · "+e.name)}
        };
        buffer.onupdateend=next;next();
      }catch(e){finish("MSE · "+e.name)}
    };
    job.url=URL.createObjectURL(source);
  }
  for(const button of paths)button.onclick=async()=>{
    if(current){if(current.button===button)stop();return}
    if(occupied()){live.textContent="Finish the other test first.";return}
    if(busy()){live.textContent=paused;return}
    const path=button.dataset.path,n=width,test=channelTests[n];
    const name=names[path]+" · "+(n===6?"5.1":n===8?"7.1":"stereo");
    const audio=new Audio();
    const job=current={audio,button,name,title:button.textContent,path:mediaPaths.indexOf(path),n};
    probeLog("play",job.path,n);
    generation++;
    lock(true);mark(name);verdict.hidden=true;
    for(const b of [...paths,...widths])b.disabled=b!==button;
    button.textContent="Stop";button.dataset.stop="";
    live.textContent="Preparing "+name+"…";support.textContent="";
    const start=performance.now();
    job.timer=setInterval(()=>{
      if(current!==job)return;
      if(busy() || document.hidden){stop();return}
      if(performance.now()-start>(n+6)*1000){finish("Timed out at "+audio.currentTime.toFixed(1)+" s");return}
      const c=Math.max(0,Math.floor(job.started===undefined?audio.currentTime:job.context.currentTime-job.started));
      if(!audio.paused && c<n)live.textContent=(c+1)+" of "+n+" · "+labels[c];
    },80);
    try{
      if(path==="bridge" || path==="worklet"){await graph(job,n,path);return}
      const mse=path==="mse",type=mime[path];
      const reported=mse?!!window.MediaSource?.isTypeSupported(type):audio.canPlayType(type);
      support.textContent=(mse?"MSE":"HTML audio")+" reports "+(reported===true?"support":reported||"no support");
      if(mse && !reported){finish("MSE unavailable for FLAC in MP4");return}
      const bytes=await mediaBytes(path,n,test);
      if(current!==job)return;
      if(busy() || document.hidden){stop();return}
      if(mse)append(job,test,bytes);
      else job.url=URL.createObjectURL(new Blob([bytes],{type:type.split(";")[0]}));
      audio.onerror=()=>{
        if(current===job)finish("Media error · "+(["unknown","aborted","network","decode","unsupported"][audio.error?.code]||"unknown"));
      };
      audio.onended=()=>{
        if(current!==job)return;
        const ok=Math.abs(audio.currentTime-n)<.15;
        finish((ok?"Played ":"Ended early · ")+audio.currentTime.toFixed(1)+" s",ok);
      };
      audio.src=job.url;
      await audio.play();
      if(current!==job)return;
      const info=await navigator.mediaCapabilities?.decodingInfo?.({
        type:mse?"media-source":"file",
        audio:{contentType:type,channels:String(n),bitrate:Math.round(bytes.length*8/n),samplerate:48000}
      }).catch(()=>null);
      if(current===job && info)probeLog("media-info",job.path,n,+info.supported,+info.smooth,+info.powerEfficient);
      if(current===job && info)support.textContent+=" · Decode "+(info.supported?"yes":"no")+
        " · Smooth "+(info.smooth?"yes":"no")+" · Efficient "+(info.powerEfficient?"yes":"no");
    }catch(e){if(current===job)finish(names[path]+" · "+e.name)}
  };
  return {stop,get active(){return !!current}};
}
