// Do not contact the local service until the owner opts in.
// Home owns the output so a CarPlay reconnect cannot close the cast's graph.
function createReceiverOutput(){
  let context,attached;
  const sources=new WeakMap();
  function get(){
    return context??=new AudioContext({latencyHint:"interactive"});
  }
  function detach(video){
    if(attached!==video)return;
    sources.get(video).disconnect();
    attached=null;
  }
  function attach(video){
    const ctx=get();
    let source=sources.get(video);
    if(!source){
      source=ctx.createMediaElementSource(video);
      sources.set(video,source);
    }
    if(attached!==video){
      source.connect(ctx.destination);
      attached=video;
    }
    return ctx;
  }
  return {get,attach,detach,get casting(){return !!attached}};
}
const receiverOutput=window.owniceOutput=createReceiverOutput();
const network=(()=>{
  const base="http://127.0.0.1:19440";
  const connect=$("#cast-connect"),status=$("#cast-status");
  const description=status.textContent;
  const onBox=location.hostname==="www.zbox.link" || location.hostname==="zbox.link";
  const stage=document.createElement("div");
  stage.id="cast-stage";
  stage.hidden=true;
  stage.style.cssText="position:absolute;inset:0;background:#000;z-index:1;touch-action:manipulation";
  $("main").append(stage);
  const sound=document.createElement("button");
  sound.type="button";
  sound.id="cast-sound";
  sound.textContent="Tap for sound";
  sound.hidden=true;
  stage.append(sound);
  let connection,active,session,request,name,pin,unified=false,hasYouTube=false;
  let ready=false,retryTimer,retries=0,discovery,parked=false;
  const supported=window.WebTransport && window.isSecureContext;
  const paused=()=>parked || document.hidden;
  // The adapter boots without a clock. Each short-lived certificate is
  // pinned by the same-origin manifest. Derive only local adapter names.
  function currentLeaf(info,now){
    const valid=p=>p && Number.isSafeInteger(p.expires) && /^[a-f0-9]{64}$/.test(p.sha256) &&
      now>=p.expires-13*86400 && now<p.expires;
    if(valid(info))return info;
    return info.windows?.find(valid);
  }
  function retryDiscovery(){
    if(onBox && !paused() && !ready){
      clearTimeout(retryTimer);
      retryTimer=setTimeout(checkAdapter,3000 * 2**retries);
      retries=Math.min(4,retries+1);
    }
  }
  // Only a public certificate digest is served from Home. Media commands
  // stay on the encrypted, single-player session for the selected receiver.
  async function checkAdapter(){
    if(discovery || ready || (onBox && paused()))return;
    clearTimeout(retryTimer);
    const attempt=discovery=new AbortController();
    const timeout=setTimeout(()=>attempt.abort(),4000);
    if(onBox){
      connect.disabled=true;
      connect.textContent="Check again";
      status.textContent="Checking the adapter…";
    }
    try{
      const res=await fetch("/cast-dlna.json",{cache:"no-store",signal:attempt.signal});
      const info=res.ok?await res.json():null;
      if(connection || discovery!==attempt)return;
      if(!info || !info.sha256)throw Error("Receiver not ready");
      if(!currentLeaf(info,Date.now()/1000)){
        status.textContent="Check the display date or update the receiver.";
        return;
      }
      window.connectionNote?.("Cast ready");
      pin=info;
      name="Ownice T3";
      unified=info.unified===true;
      hasYouTube=unified && info.youtube===true;
      selection.querySelector('[value="youtube"]').hidden=!hasYouTube;
      devices({dlna:true,auto:unified,cast:unified,youtube:hasYouTube});
      selection.querySelector('[value="auto"]').hidden=!unified;
      connect.hidden=true;
      status.textContent=hasYouTube?"Choose Ownice T3 in Bilibili on the same Wi-Fi. Select YouTube for a TV code.":unified?"Automatic accepts DLNA or compatible Cast V2 media. Only one stream plays at a time.":"Select DLNA above, then choose Ownice T3 in Bilibili on the same Wi-Fi.";
      if(location.hash==="#dlna" && window.top===window && !document.referrer){
        history.replaceState(null,"",location.pathname+location.search);
        pendingCast="dlna";
        update();
      }else update();
    }catch{
      if(discovery!==attempt)return;
      if(onBox)status.textContent=description;
      retryDiscovery();
    }finally{
      clearTimeout(timeout);
      if(discovery===attempt){
        discovery=null;
        if(onBox)connect.disabled=false;
      }
    }
  }
  if(supported){
    checkAdapter();
  }else if(onBox){
    connect.hidden=true;
    status.textContent="Network casting requires WebTransport over HTTPS.";
  }
  async function direct(signal,mode){
    const leaf=currentLeaf(pin,Date.now()/1000);
    if(!leaf)throw Error("No current receiver certificate");
    const receiverHost=leaf!==pin?"cast-"+leaf.expires+".zbox.link":onBox?"3.3.3.3":location.hostname;
    const value=Uint8Array.from(leaf.sha256.match(/../g),n=>parseInt(n,16));
    const link=new WebTransport("https://"+receiverHost+":19441/dlna",{
      serverCertificateHashes:[{algorithm:"sha-256",value}]
    });
    const close=()=>link.close();
    signal.addEventListener("abort",close,{once:true});
    link.closed.catch(()=>{});
    const timeout=setTimeout(close,5500);
    try{
      await link.ready;
      const stream=await link.createBidirectionalStream();
      const writer=stream.writable.getWriter();
      const reader=stream.readable.pipeThrough(new TextDecoderStream()).getReader();
      const encoder=new TextEncoder();
      const send=line=>writer.write(encoder.encode(line+"\n"));
      let buffer="";
      async function receive(){
        while(!buffer.includes("\n")){
          const {done,value}=await reader.read();
          if(done || buffer.length+value.length>131072) throw Error("DLNA disconnected");
          buffer+=value;
        }
        const pos=buffer.indexOf("\n");
        const line=buffer.slice(0,pos);
        buffer=buffer.slice(pos+1);
        return JSON.parse(line);
      }
      const service=mode==="dlna"?"ready":mode;
      const clock=mode==="youtube" || (pin.dlnaClock && (mode==="auto" || mode==="dlna"));
      await send(service+(clock?" "+Math.floor(Date.now()/1000):""));
      if(await receive()!=="ready") throw Error("DLNA unavailable");
      return async(path,options)=>options?send(options.body):{status:200,json:receive};
    }finally{clearTimeout(timeout)}
  }
  stage.onclick=event=>{
    if(event.target!==sound)toggleOverlay();
    if(active?.audio) active.audio.play().catch(()=>{});
    active?.unlockAudio?.();
  };
  function show(item,node){
    if(active!==item) return;
    if(dialog.open) dialog.close();
    stage.prepend(node);
    node.style.cssText="display:block;width:100%;height:100%;object-fit:contain";
    stage.hidden=false;
    update();
    hideOverlay();
  }
  function hide(item,replacing=false){
    if(active!==item) return;
    stage.hidden=true;
    active=null;
    update();
  }
  function devices(available={}){
    for(const option of selection.options)
      if(option.value!=="off"){
        option.hidden=option.disabled=!available[option.value];
      }
  }
  function disconnect(message,leaving=false){
    clearTimeout(retryTimer);
    discovery?.abort();
    discovery=null;
    const resume=onBox && pin && localMode;
    if(onBox && pin){
      pin=null;
      unified=hasYouTube=false;
      connect.hidden=false;
    }
    ready=false;
    session?.abort();
    session=null;
    active?.close();
    if(request && localMode)request("/receiver",{method:"POST",body:"off",keepalive:true,signal:null}).catch(()=>{});
    connection?.abort();
    connection=request=null;
    connect.disabled=false;
    connect.textContent=onBox?"Check again":"Connect local receiver";
    if(!leaving)window.connectionNote?.("Cast offline");
    status.textContent=message;
    devices({dlna:!!pin,cast:unified,auto:unified,youtube:hasYouTube});
    localMode="";
    if(resume)pendingCast=resume;
    if(!leaving && resume)retryDiscovery();
    if(!leaving) update();
  }
  window.addEventListener("pagehide",()=>{
    parked=true;
    disconnect(description,true);
  });
  if(onBox && supported){
    function wake(){
      if(paused() || ready || discovery || pin || changing)return;
      retries=0;
      checkAdapter();
    }
    window.addEventListener("pageshow",()=>{parked=false;wake()});
    window.addEventListener("online",wake);
    document.addEventListener?.("visibilitychange",()=>{
      if(!paused())return wake();
      clearTimeout(retryTimer);
      discovery?.abort();
      discovery=null;
    });
  }
  connect.onclick=async()=>{
    if(onBox){retries=0;return checkAdapter()}
    if(connection) return disconnect(description);
    const control=connection=new AbortController();
    const {signal}=control;
    connect.disabled=true;
    status.textContent="Connecting…";
    const timeout=setTimeout(()=>disconnect("Receiver unavailable. Check the local service."),4000);
    try{
      const key=await (await fetch(base+"/connect",{signal,cache:"no-store"})).text();
      if(!/^[a-f0-9]{64}$/.test(key) || signal.aborted) throw Error("Pairing failed");
      request=async(path,options={})=>{
        const res=await fetch(base+path,{signal,headers:{"X-Player":key},cache:"no-store",...options});
        if(!res.ok) throw Error("Receiver disconnected");
        return res;
      };
      const {settings,available}=await (await request("/receiver",{method:"POST",body:"off"})).json();
      if(signal.aborted) return;
      if(!available) throw Error("Unsupported service");
      available.miracast=!!(available.miracast && window.VideoDecoder && window.OffscreenCanvas);
      devices(available);
      name=settings.name;
      status.textContent=name+" connected. Choose a service above.";
      connect.disabled=false;
      connect.textContent="Disconnect receiver";
      update();
    }catch(e){
      if(!signal.aborted) disconnect("Receiver unavailable. Check the local service.");
    }finally{clearTimeout(timeout)}
  };
  async function select(mode){
    const switching=!!session;
    ready=false;
    session?.abort();
    active?.close();
    const control=session=new AbortController();
    const {signal}=control;
    if(pin){
      if(mode==="off") return;
      // Let the prior WebTransport session release the single player.
      if(switching) await new Promise(resolve=>setTimeout(resolve,160));
      if(signal.aborted)return;
      let channel;
      try{channel=await direct(signal,mode)}catch(error){
        if(signal.aborted)return;
        throw error;
      }
      if(signal.aborted)return;
      if(mode==="youtube")youtube.begin(signal);
      retries=0;
      ready=true;
      update();
      commands(channel,signal).catch(()=>{
        if(!signal.aborted)disconnect("Network connection lost. Select a receiver to retry.");
      });
      return;
    }
    const {settings}=await (await request("/receiver",{method:"POST",body:mode,
      signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])})).json();
    if(signal.aborted || mode==="off")return;
    if(!settings[mode])throw Error("Selection failed");
    const send=(path,options={})=>request(path,{signal,...options});
    ready=true;
    const run=mode==="miracast"?mirrors:commands;
    run(send,signal).catch(()=>{
      if(!signal.aborted)disconnect("Receiver disconnected.");
    });
  }
  function waitFor(element,name,timeout=pin?8500:3800){
    return new Promise((resolve,reject)=>{
      const listeners=new AbortController();
      const finish=error=>{
        listeners.abort();clearTimeout(timer);
        if(error) reject(error);else resolve();
      };
      const timer=setTimeout(()=>finish(Error("Media timeout")),timeout);
      const options={signal:listeners.signal};
      element.addEventListener(name,()=>finish(),options);
      element.addEventListener("error",()=>finish(Error("Media error")),options);
    });
  }
  async function commands(request,signal){
    // Keep the same media element after a gesture grants it audio playback.
    let volume=100,muted=false,playerVideo,directVideo;
    const errorPanel=document.getElementById("cast-error");
    let noticeTimer,notice;
    function mediaFailure(video,error){
      // Keep raw browser messages private. They can contain signed URLs.
      const detail=video?.error?.message || "";
      if(error?.message==="Media timeout")return "timeout";
      if(/403|401|ACCESS_DENIED/i.test(detail))return "denied";
      if(/DEMUXER|DECODER|codec/i.test(detail) || video?.error?.code===3)return "decode";
      if(/NETWORK|HTTP|ERR_|load failed/i.test(detail) || video?.error?.code===2)return "network";
      return "media";
    }
    function warn(reason){
      const messages=new Map([
        ["length","The video link is too long."],
        ["malformed","The video link is invalid."],
        ["scheme","This video needs a different receiver."],
        ["address","Direct IP video links are unsupported."],
        ["port","The video server uses an unsupported port."],
        ["host","The video host is unsupported."],
        ["lookup","The adapter could not get a public video link."],
        ["source","The public video source is unsupported."],
        ["network","Chrome could not fetch this video. Try casting it again."],
        ["denied","The video server denied playback. Cast again for a fresh link."],
        ["decode","Chrome could not decode this video format."],
        ["timeout","The video took too long to load. Try casting it again."],
        ["media","The browser could not play the video."]
      ]);
      const message=messages.get(reason)||"Unsupported video link.";
      if(errorPanel){
        errorPanel.hidden=false;
        errorPanel.textContent=message;
      }
      if(!notice){
        notice=document.createElement("div");
        notice.setAttribute("role","status");
        notice.style.cssText="position:fixed;z-index:99;left:50%;transform:translateX(-50%);bottom:12%;background:#17171bef;color:white;padding:12px 20px;border-radius:20px;pointer-events:none;text-align:center";
        document.body.append(notice);
        signal.addEventListener("abort",()=>{clearTimeout(noticeTimer);notice.remove()},{once:true});
      }
      notice.textContent=message;
      notice.hidden=false;
      clearTimeout(noticeTimer);
      noticeTimer=setTimeout(()=>{notice.hidden=true},5000);
    }
    // Keep only timings for the current clip, never a media URL or title.
    function reportSeek(item,entry){
      if(active!==item || item.lastSeek!==entry)return;
      const lines=item.seeks.map(s=>s.start.toFixed(1)+" → "+s.target.toFixed(1)+" → "+
        s.landed.toFixed(1)+" · "+(s.error?"failed":s.startupRepeat?"startup repeat":s.duplicate?"already there":
          s.frame==null?"awaiting frame":"frame "+s.frame.toFixed(1)));
      item.video.setAttribute("aria-label",item.label+" · seeks "+lines.slice(-4).join(", "));
      const panel=document.getElementById("cast-seeks");
      if(panel){
        panel.hidden=false;
        panel.querySelector("p").textContent=lines.join("\n");
      }
    }
    async function seek(item,target){
      const video=item.video;
      if(!Number.isFinite(target) || target<0)throw Error("Invalid time");
      const now=performance.now();
      const deadline=now+(pin?8200:3600);
      const start=video.currentTime;
      const playing=!video.paused;
      const entry={start,target,error:true};
      const previous=item.lastSeek;
      item.lastSeek=entry;
      const near=()=>!video.seeking && Math.abs(video.currentTime-target)<0.25;
      try{
        if(target>video.duration)throw Error("Invalid time");
        // Bilibili can repeat zero on each startup poll. Honor the first
        // reset, then return the advancing clock without flushing the video.
        // Only a burst beginning in the first two seconds can qualify.
        if(target!==0) item.startupUntil=0;
        if(playing && now<item.startupUntil && !video.seeking){
          if(previous?.startupZero && !previous.error && now-previous.at<1800){
            entry.startupZero=entry.startupRepeat=true;
            entry.at=now;
            entry.error=false;
            return;
          }
          if(start<2 && !previous?.startupZero){
            entry.startupZero=true;
            entry.at=now;
          }else item.startupUntil=0;
        }
        // A repeated command for the frame already on screen should not
        // flush the decoder again. A later jump back to that time still runs.
        if(previous?.target===target && !previous.error && !video.seeking && Math.abs(start-target)<0.05){
          entry.duplicate=true;
          entry.error=false;
          return;
        }
        // A seeked event can report a position clamped to the end of the
        // currently available range. Check the media clock before replying.
        for(let attempt=0;attempt<2;attempt++){
          if(active!==item || signal.aborted)throw Error("Cast changed");
          if(attempt){
            // Let a progressive download extend its seekable range once.
            const ranges=video.seekable;
            if(ranges?.length && target>ranges.end(ranges.length-1)){
              await waitFor(video,"progress",Math.min(1200,deadline-performance.now())).catch(()=>{});
            }
            if(active!==item || signal.aborted || performance.now()>=deadline)break;
          }
          const ready=waitFor(video,"seeked",deadline-performance.now());
          video.currentTime=target;
          await ready;
          if(active===item && !signal.aborted && near()){
            if(playing && video.paused && !video.ended) await video.play();
            entry.error=false;
            return;
          }
        }
        throw Error("Seek missed target");
      }finally{
        if(active===item && !signal.aborted){
          entry.landed=video.currentTime;
          item.seeks.push(entry);
          if(item.seeks.length>8)item.seeks.shift();
          reportSeek(item,entry);
          // Observe the compositor asynchronously. Hidden tabs and paused
          // videos may have no next frame, so never block the DLNA response.
          if(!entry.error && !entry.duplicate && video.requestVideoFrameCallback){
            if(item.frameCheck!=null)video.cancelVideoFrameCallback(item.frameCheck);
            item.frameCheck=video.requestVideoFrameCallback((_,frame)=>{
              item.frameCheck=null;
              entry.frame=frame.mediaTime;
              if((item.lastSeek?.duplicate || item.lastSeek?.startupRepeat) && item.lastSeek.target===target)reportSeek(item,item.lastSeek);
              else reportSeek(item,entry);
            });
          }
        }
      }
    }
    while(!signal.aborted){
      const res=await request("/player");
      if(res.status===204) continue;
      const {action,id,url,time,backup}=await res.json();
      if(signal.aborted) return;
      let item=active,video=item?.video;
      const result={id,state:"IDLE"};
      try{
        if(localMode==="youtube"){
          Object.assign(result,youtube.handle(action,url,time));
        }else if(action==="reject"){
          warn(url);
        }else if(["audio","volume","mute"].includes(action)){
          if(action==="volume")volume=time||0;
          if(action==="mute")muted=!!time;
          if(video && action!=="audio"){
            video.volume=volume/100;
            item.applyMute();
          }
          result.volume=video?Math.round(video.volume*100):volume;
          result.mute=Number(video?video.muted:muted);
        }else if(action==="load"){
          if(active && !video) throw Error("Mirroring in progress");
          item?.close(true);
          const current=item=active={seeks:[],autoplayMuted:false,applyMute(){
            video.muted=muted || this.autoplayMuted;
            const blocked=this.ctx && this.ctx.state!=="running";
            sound.hidden=!(blocked || this.autoplayMuted) || muted || !volume;
          },unlockAudio(){
            if(this.ctx && this.ctx.state!=="running")this.ctx.resume().catch(()=>{});
            this.autoplayMuted=false;
            this.applyMute();
          },close(replacing=false){
            if(active!==current)return;
            sound.hidden=true;
            if(current.frameCheck!=null)video.cancelVideoFrameCallback(current.frameCheck);
            current.ctx?.removeEventListener("statechange",refresh);
            receiverOutput.detach(video);
            video.onended=video.onerror=null;
            video.pause();video.removeAttribute("src");video.load();video.remove();
            hide(current,replacing===true);
          }};
          function refresh(){
            if(active===current)current.applyMute();
          }
          const deadline=performance.now()+(pin?8500:3800);
          async function load(direct,source,until){
            if(performance.now()>=until)throw Error("Media timeout");
            // An element bound to Web Audio can never revert to direct output.
            video=current.video=direct?(directVideo??=document.createElement("video")):
              (playerVideo??=document.createElement("video"));
            video.playsInline=true;
            video.volume=volume/100;video.muted=muted;
            video.preload="auto";
            if(!direct)video.crossOrigin="anonymous";
            const ready=waitFor(video,"loadeddata",until-performance.now());
            video.src=source;
            await ready;
          }
          function resetSource(){
            receiverOutput.detach(video);
            video.removeAttribute("src");video.load();
          }
          async function openSource(source,until){
            try{
              await load(false,source,until);
              if(current!==active)return;
              current.ctx=receiverOutput.attach(video);
              current.ctx.addEventListener("statechange",refresh);
            }catch(error){
              if(current!==active)return;
              // An opaque CDN response needs an element outside Web Audio.
              if(!pin || (!video.error && video.readyState<2))throw error;
              resetSource();
              await load(true,source,until);
            }
          }
          // Both links are validated by the adapter. Keep retries inside
          // the original command timeout and acknowledge only one load.
          const retry=pin && backup && backup!==url;
          try{
            await openSource(url,retry?deadline-3400:deadline);
          }catch(error){
            if(current!==active || signal.aborted)return;
            if(!retry || performance.now()>=deadline)throw error;
            resetSource();
            result.backup=true;
            await openSource(backup,deadline);
          }
          if(current!==active || signal.aborted)return;
          current.label=current.ctx?"Cast video · Web Audio":"Cast video · Direct audio";
          if(errorPanel)errorPanel.hidden=true;
          if(notice)notice.hidden=true;
          video.setAttribute("aria-label",current.label);
          video.onended=current.close;
          video.onerror=()=>{
            warn(mediaFailure(video));
            current.close();
          };
        }else if(video){
          if(action==="play"){
            if(item.ctx && item.ctx.state!=="running")item.ctx.resume().catch(()=>{});
            item.applyMute();
            // Both attempts share one budget inside the receiver's 5 s
            // command deadline. The outer catch closes and unloads on expiry.
            let timer;
            const timeout=new Promise((_,reject)=>{
              timer=setTimeout(()=>reject(Error("Playback timeout")),3800);
            });
            try{
              try{await Promise.race([video.play(),timeout])}catch(e){
                if(e.name!=="NotAllowedError" || active!==item || signal.aborted)throw e;
                item.autoplayMuted=true;
                item.applyMute();
                await Promise.race([video.play(),timeout]);
              }
            }finally{clearTimeout(timer)}
            if(active!==item || signal.aborted)throw Error("Playback cancelled");
            if(pin && (localMode==="dlna" || localMode==="auto"))item.startupUntil??=performance.now()+8000;
            show(item,video);
          }else if(action==="pause"){
            item.startupUntil=0;
            video.pause();
          }else if(action==="seek") await seek(item,time??0);
          else if(action==="stop") item.close();
        }
        if(video && item===active) Object.assign(result,{
          state:video.paused?"PAUSED":"PLAYING",position:video.currentTime,
          duration:Number.isFinite(video.duration)?video.duration:0
        });
      }catch(e){
        if(action==="load" && !signal.aborted){
          result.mediaError=video?.error?.code || (e.message==="Media timeout"?5:0);
          warn(mediaFailure(video,e));
        }
        // A failed drag must not tear down otherwise playable media.
        if(action!=="seek" && video && active===item) item.close();
        result.state="ERROR";
      }
      await request("/player",{method:"POST",body:JSON.stringify(result)});
    }
  }

  async function mirrors(request,signal){
    while(!signal.aborted){
      const stream=new AbortController();
      const res=await request("/mirror",{signal:AbortSignal.any([signal,stream.signal])});
      if(res.status===204) continue;
      if(active || signal.aborted){stream.abort();continue}
      const worker=new Worker("/cast-worker.js");
      const canvas=document.createElement("canvas");
      const offscreen=canvas.transferControlToOffscreen();
      const audio=new Audio();
      let source,buffer,objectURL,queue=[];
      let rendered=false;
      const firstFrame=setTimeout(()=>{
        if(!rendered && active===item){
          status.textContent="No picture received. Check the source codec.";
          item.close();
        }
      },6000);
      const item=active={audio,close(){
        clearTimeout(firstFrame);
        stream.abort();worker.terminate();canvas.remove();
        audio.pause();audio.removeAttribute("src");audio.load();
        if(objectURL) URL.revokeObjectURL(objectURL);
        hide(item);
      }};
      function pump(){
        if(active!==item || !buffer || buffer.updating || !queue.length) return;
        try{buffer.appendBuffer(queue.shift())}catch{item.close()}
      }
      function sound(data){
        if(!window.MediaSource?.isTypeSupported("audio/aac")) return;
        if(!source){
          source=new MediaSource();
          audio.src=objectURL=URL.createObjectURL(source);
          source.onsourceopen=()=>{
            if(active!==item) return;
            buffer=source.addSourceBuffer("audio/aac");
            buffer.onupdateend=pump;
            pump();
          };
          if(rendered) audio.play().catch(()=>{});
        }
        if(queue.length>=32) queue.shift();
        queue.push(data);
        pump();
      }
      worker.onmessage=({data})=>{
        if(data.id==="render" && active===item && !rendered){
          clearTimeout(firstFrame);
          rendered=true;
          show(item,canvas);
          if(source) audio.play().catch(()=>{});
        }
      };
      worker.onerror=item.close;
      worker.postMessage({id:"InitRenderer",canvas:offscreen},[offscreen]);
      const reader=res.body.getReader();
      // Length-prefixed Annex B or timestamped ADTS, split at arbitrary HTTP boundaries.
      let payload=new Uint8Array(4),used=0,header=true,aac=false;
      try{
        while(active===item){
          const {done,value}=await reader.read();if(done) break;
          for(let offset=0;offset<value.length;){
            const count=Math.min(payload.length-used,value.length-offset);
            payload.set(value.subarray(offset,offset+count),used);
            offset+=count;used+=count;
            if(used!==payload.length) continue;
            if(header){
              const size=new DataView(payload.buffer).getUint32(0);
              aac=!!(size>>>31);
              const n=size&0x7fffffff;
              if(n<5 || n>(aac?65540:2097152)) throw Error("Bad packet");
              payload=new Uint8Array(n);
            }else{
              if(aac) sound(payload.subarray(4));
              else worker.postMessage({id:"Data",data:payload},[payload.buffer]);
              payload=new Uint8Array(4);
            }
            used=0;header=!header;
          }
        }
      }catch(e){if(!stream.signal.aborted && !signal.aborted) status.textContent="Mirror interrupted"}
      finally{if(active===item) item.close()}
    }
  }
  async function clearConnections(){
    const leaf=pin&&currentLeaf(pin,Date.now()/1000);
    if(!leaf)throw Error("Offline");
    const host=leaf!==pin?"cast-"+leaf.expires+".zbox.link":"3.3.3.3";
    const value=Uint8Array.from(leaf.sha256.match(/../g),n=>parseInt(n,16));
    const transport=new WebTransport("https://"+host+":19441/connections",{
      serverCertificateHashes:[{algorithm:"sha-256",value}]
    });
    transport.closed.catch(()=>{});
    const timer=setTimeout(()=>transport.close(),16000);
    try{
      await transport.ready;
      const stream=await transport.createBidirectionalStream();
      const writer=stream.writable.getWriter();
      await writer.write(new TextEncoder().encode("clear-connection-history\n"));
      const reply=await new Response(stream.readable).text();
      if(reply!=="cleared\n")throw Error("Clear failed");
      await writer.close();
    }finally{clearTimeout(timer);transport.close()}
  }
  return {clearConnections,get name(){return name},get ready(){return ready},select,disconnect,
    available:mode=>!!(pin || request) && [...selection.options].some(o=>o.value===mode && !o.disabled)};
})();
