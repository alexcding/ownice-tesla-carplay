// Runs inside the archived player. Each mirror owns its own decoder and canvas.
// File casting uses a separate video element, with acknowledgements after
// the browser actually changes state, including a presented video frame.
function browserMedia(token,preview,live) {
  if(live && location.search.includes("still")) return;
  const video=document.createElement("video");
  video.style.cssText="position:fixed;inset:0;width:100%;height:100%;background:black;object-fit:contain;z-index:2147483647";
  const audio=createAudio(video,preview,live);
  video.playsInline=true;
  // A sender can arrive before the first user gesture. Muting only the
  // Web Audio output does not make the HTML video eligible for autoplay.
  video.muted=live;
  // Keep CarPlay visible and interactive until the first cast frame is ready.
  video.style.visibility="hidden";
  const hide=()=>{video.style.visibility="hidden";audio.focus(current)};
  video.addEventListener("ended",hide);
  video.addEventListener("error",hide);
  document.body.append(video);
  const ws=new WebSocket("ws://"+location.host+"/media");
  // Accept a second Annex B feed at the receiver output boundary. A
  // pending stream never covers CarPlay, even if no keyframe arrives.
  let current=null, pending=null, mirrored=0, mirrorStats={};
  const timings=[], released=[];
  let mirrorId;
  function reportMirror(id,event) {
    if(id && id===mirrorId && ws.readyState===1) ws.send(JSON.stringify({mirror:id,event}));
  }
  async function prepareMirror(id,codec) {
    mirrorId=id;
    const tags=codec==="hevc"?["hvc1.1.6.L93.90","hev1.1.6.L93.90"]:["avc1.64001f"];
    let supported=!!window.VideoDecoder;
    if(window.VideoDecoder?.isConfigSupported) {
      supported=false;
      for(const tag of tags) {
        try {
          const result=await VideoDecoder.isConfigSupported({codec:tag,codedWidth:1280,codedHeight:720});
          if(result.supported) {supported=true;break}
        } catch { /* Try the alternative HEVC tag before falling back. */ }
      }
    }
    if(id!==mirrorId) return;
    if(!supported) return reportMirror(id,"unsupported");
    openMirror("mirror",id);
  }
  function openMirror(name,id) {
    pending?.close();
    const mirror=document.createElement("canvas");
    mirror.dataset.mirror=name;
    mirror.style.cssText=video.style.cssText;
    mirror.style.visibility="hidden";
    document.body.append(mirror);
    const worker=new Worker("/worker.js");
    const canvas=mirror.transferControlToOffscreen();
    const query=id?"?session="+id:"";
    const session={mirror,close,id,audio:audio.mirror(name,undefined,undefined,query)};
    pending=session;
    let closed=false, firstDraw=0;
    function close() {
      if(closed) return;
      closed=true;
      session.audio.close();
      worker.terminate();
      mirror.remove();
      if(pending===session) pending=null;
      if(current===session) {
        current=null;
        audio.focus(null);
        const start=performance.now();
        requestAnimationFrame(()=>released.push(Math.round(performance.now()-start)));
      }
    }
    worker.onmessage=({data})=>{
      if(closed) return;
      if(data.id==="simDraw") mirrored++;
      if(data.id==="stats") {
        session.codec=data.codec;
        mirrorStats=data;
        if(data.hevcUnsupported) reportMirror(id,"unsupported");
      }
      if(data.id==="render" && !firstDraw) {
        firstDraw=performance.now();
        // The OffscreenCanvas draw and the placeholder update are separate.
        // Allow a compositor frame before bringing the new canvas forward.
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(closed || pending!==session) return;
          const prior=current;
          current=session;
          pending=null;
          mirror.style.visibility="visible";
          audio.focus(session);
          reportMirror(id,"rendered");
          prior?.close();
          timings.push(Math.round(performance.now()-firstDraw));
        }));
      }
      if(data.id==="ws" && (data.ev==="close" || data.ev==="error")) close();
    };
    worker.onerror=close;
    worker.postMessage({id:"InitRenderer",canvas},[canvas]);
    worker.postMessage({id:"WsOpen",sock:1,url:"ws://"+location.host+"/"+name+query});
  }
  if(!live) openMirror("mirror");
  let mode="home",problem="";
  const headers={"X-Player":token};
  let preferences;
  if(live) window.sim={
    get receiver() {return preferences},
    enabled(source) {return preferences?.enabled(source)},
    get mode() {return mode},
    switchTo(next) {
      problem="";
      if(ws.readyState!==1) return;
      ws.send(JSON.stringify({select:next}));
    },
    sound(on) {audio.sound(on);video.muted=!on},
    status() {
      if(problem) return problem;
      if(current?.mirror.dataset.mirror==="mirror") {
        const codec=current.codec || "";
        const name=/^(hvc1|hev1)/.test(codec)?"HEVC":codec.startsWith("avc1")?"H.264":"Detecting codec…";
        return "Miracast  ·  "+name+" 720p  ·  AAC-LC";
      }
      if(current) return "AirPlay mirror  ·  H.264 portrait  ·  AAC-LC";
      if(mode==="home") return "Ready for incoming casts";
      if(mode==="cast" || mode==="dlna") return (mode==="cast"?"Chromecast":"DLNA")+
        (video.style.visibility==="visible"?"  ·  MP4 720p  ·  AAC":"  ·  Loading…");
      if(mode==="airplay" || mode==="miracast") return "Waiting for first picture…";
      if(mode==="aace") return "AirPlay audio  ·  AAC-ELD 44.1 kHz";
      return {alac16:"AirPlay audio  ·  ALAC 16-bit 44.1 kHz",
        alac24:"AirPlay audio  ·  ALAC 24-bit 48 kHz",pcm:"AirPlay audio  ·  PCM 48 kHz"}[mode] ||
        ("CarPlay  ·  "+(window.__zq?.stats?.codec || "Waiting for video")+"  ·  "+
          (window.simPhoneAudio?"Phone audio":audio.carStatus()));
    }
  };
  if(live) {
    preferences=mountReceiverSettings(headers,window.sim.switchTo);
    video.addEventListener("ended",()=>{
      if(ws.readyState===1) ws.send(JSON.stringify({ended:mode}));
    });
    ws.addEventListener("close",()=>{problem="Simulator disconnected. Reload to reconnect."});
  }
  let capture;
  ws.onmessage=({data})=>{
    if(data.startsWith("incoming:")) preferences?.incoming(data.slice(9),mode);
    if(data==="record") capture=recordOutput(audio,()=>current?.mirror,b=>ws.send(b));
    if(data.startsWith("label:")) capture?.(data.slice(6));
    if(data==="airplay") openMirror("airplay");
    if(data.startsWith("miracast:")) {
      const [,id,codec]=data.split(":");
      prepareMirror(Number(id),codec);
    }
    if(data==="music") audio.openMusic();
    if(data.startsWith("state:")) {
      mirrorId=undefined;
      if(pending?.id) pending.close();
      if(current?.id) current.close();
      preferences?.dismiss();
      mode=data.slice(6);
      problem="";
    }
    if(data==="failed") problem="Playback failed. Try sending again.";
    if(data==="mirror-error:timeout") problem="Miracast timed out. Try sending again.";
    if(data==="mirror-error:connection") problem="Miracast disconnected. Try sending again.";
    if(data==="mirror-error:decoder") problem="Miracast video couldn’t be decoded. Check browser codec support.";
  };

  // Test-only sampling. The two generated patterns have non-black centers.
  // Never use pixel brightness to accept or reject a real sender's picture.
  const probe=document.createElement("canvas");
  probe.width=probe.height=8;
  const ctx=probe.getContext("2d",{willReadFrequently:true});
  let samples=0,blank=0;
  function sample() {
    const base=document.querySelector("#app canvas");
    if(base && window.drawCount && video.style.visibility!=="visible") {
      const layer=current?.mirror || base;
      ctx.clearRect(0,0,8,8);
      ctx.drawImage(layer,0,0,8,8);
      const pixels=ctx.getImageData(0,0,8,8).data;
      if(!pixels.some((v,i)=>i%4!==3 && v>32)) blank++;
      samples++;
    }
    requestAnimationFrame(sample);
  }
  ws.addEventListener("message",event=>{
    if(event.data==="sample") requestAnimationFrame(sample);
  });
  const endpoint="http://127.0.0.1:"+(Number(location.port)-3)+"/player";
  async function poll() {
    for (;;) {
      const response=await fetch(endpoint,{headers});
      if(response.status===204) continue;
      if(!response.ok) throw Error("Player request failed "+response.status);
      const {id,action,url,time}=await response.json();
      let state;
      try {
        if(action==="load") {
          if(url!==location.origin+"/clip.mp4") throw Error("Unexpected media");
          hide();
          await new Promise((resolve,reject)=>{
            video.onloadeddata=resolve;
            video.onerror=()=>reject(Error("Load failed"));
            video.src=url;
          });
        } else if(action==="play") {
          const shown=new Promise(resolve=>video.requestVideoFrameCallback(resolve));
          await video.play();
          await shown;
          if(video.videoWidth!==1280 || video.getVideoPlaybackQuality().totalVideoFrames<1)
            throw Error("No picture");
          if(!video.ended) video.style.visibility="visible";
          audio.focus(current);
        } else if(action==="pause") video.pause();
        else if(action==="seek") {
          await new Promise(resolve=>{video.onseeked=resolve;video.currentTime=time||0});
        } else if(action==="stop") {
          video.pause();video.removeAttribute("src");video.load();hide();
        } else if(action!=="status") throw Error("Unknown command");
        state=!video.hasAttribute("src") || video.ended || video.error?"IDLE":video.paused?"PAUSED":"PLAYING";
      } catch {hide();state="ERROR"}
      await fetch(endpoint,{headers,method:"POST",body:JSON.stringify({
        id,state,position:video.currentTime||0,duration:video.duration||0
      })});
    }
  }
  poll().catch(error=>ws.send(JSON.stringify({error:String(error)})));
  setInterval(()=>{
    const s=window.__zq?.stats;
    const top=document.elementFromPoint(innerWidth/2,innerHeight/2);
    const covering=top===video || top===current?.mirror;
    const projection={draws:mirrored,codec:mirrorStats.codec,queue:mirrorStats.queue,
      size:mirrorStats.size,resyncs:mirrorStats.resyncs,gaps:mirrorStats.gaps,error:mirrorStats.error};
    const baseVisible=[...document.querySelectorAll("canvas")].some(c=>!c.dataset.mirror && c.checkVisibility({visibilityProperty:true,opacityProperty:true}) && c.clientWidth>0);
    if(s && ws.readyState===1) ws.send(JSON.stringify({stats:{audio:audio.report(),timings,released,blank,samples,covering,canvas:baseVisible,projection,codec:s.codec,size:s.size,queue:s.queue,
      resyncs:s.resyncs,gaps:s.gaps,draws:window.drawCount||0,error:s.error}}));
  },100);
}
