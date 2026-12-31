// Keep the remote player in a cross-origin frame. No third-party scripts
// run in Home, which has access to the adapter's settings and player.
const youtube=(()=>{
  const origin="https://www.youtube.com";
  const panel=document.createElement("div");
  panel.id="yt-panel";
  panel.hidden=true;
  panel.innerHTML='<div class="yt-card"><strong>YouTube</strong><div class="yt-code" aria-live="polite"></div><div class="yt-help"></div></div>';
  $("main").append(panel);
  panel.onclick=()=>{if(panel.classList.contains("playing"))toggleOverlay()};
  new MutationObserver(update).observe(panel,{attributes:true,attributeFilter:["class","hidden"]});
  const card=panel.firstElementChild;
  const idle=()=>({state:"IDLE",position:0,duration:0});
  let current,signal;
  function message(text,code=""){
    card.hidden=false;
    card.children[1].textContent=code;
    card.children[2].textContent=text;
  }
  function close(){
    if(!current)return;
    clearTimeout(current.timeout);
    clearInterval(current.timer);
    panel.classList.remove("playing");
    current.frame.remove();
    current=null;
  }
  function begin(control){
    signal=control;
    panel.hidden=false;
    message("Connecting to YouTube…");
    signal.addEventListener("abort",()=>{
      close();
      message("");
      panel.hidden=true;
    },{once:true});
  }
  function finish(text="Choose a video on your phone."){
    close();
    message(text);
  }
  function load(id,time,retried=false){
    if(!/^[a-zA-Z0-9_-]{11}$/.test(id))throw Error("Invalid YouTube video");
    close();
    const frame=document.createElement("iframe");
    frame.title="YouTube";
    frame.allow="autoplay; encrypted-media; picture-in-picture";
    frame.tabIndex=-1;
    frame.referrerPolicy="strict-origin-when-cross-origin";
    const params=new URLSearchParams({enablejsapi:1,playsinline:1,autoplay:1,
      origin:location.origin,start:Math.floor(time||0),fs:0,controls:0,disablekb:1});
    frame.src=origin+"/embed/"+id+"?"+params;
    const item=current={id,frame,state:"BUFFERING",position:time||0,duration:0,loaded:0,
      retried,seekPending:time>0};
    const send=event=>frame.contentWindow?.postMessage(JSON.stringify(event),origin);
    item.call=(func,...args)=>send({event:"command",func,args});
    item.timer=setInterval(()=>send({event:"listening",id:1}),250);
    item.timeout=setTimeout(()=>finish("YouTube couldn’t load. Check the browser connection."),18000);
    card.hidden=true;
    panel.append(frame);
  }
  window.addEventListener("message",event=>{
    const item=current;
    if(!item || event.origin!==origin || event.source!==item.frame.contentWindow)return;
    let msg;
    try{msg=JSON.parse(event.data)}catch{return}
    if(msg?.event==="onReady"){
      clearInterval(item.timer);
      clearTimeout(item.timeout);
      for(const name of ["onError","onStateChange"])item.call("addEventListener",name);
      item.call("playVideo");
    }
    if(msg?.event==="onError"){
      // The player can fail on a resume range even when time zero plays.
      // Never retry an embedding restriction.
      if(msg.info===5 && !item.retried){
        // Try once within this pairing. A failed seek restarts from zero.
        return load(item.id,item.seekPending?0:Math.floor(item.position),true);
      }
      if(msg.info===101 || msg.info===150)return finish("This video doesn’t allow embedded playback.");
      if(msg.info===5)return finish("YouTube couldn’t play this video. Try another video.");
      return finish("This video can’t play here. Try another video.");
    }
    const data=msg?.info;
    if(Number.isFinite(data?.currentTime))item.position=data.currentTime;
    if(Number.isFinite(data?.duration))item.duration=data.duration;
    if(Number.isFinite(data?.videoLoadedFraction))item.loaded=Math.max(0,Math.min(1,data.videoLoadedFraction))*item.duration;
    const state=msg?.event==="onStateChange"?data:data?.playerState;
    if(state===0)return finish();
    if(state===1){
      item.state="PLAYING";
      panel.classList.add("playing");
      if(msg.event==="onStateChange")item.seekPending=false;
    }
    if(state===2 || state===5){
      item.state="PAUSED";
      panel.classList.remove("playing");
    }
    if(state===3)item.state="BUFFERING";
  });
  function handle(action,url,time){
    if(!signal || signal.aborted)return idle();
    if(action==="yt-code" && /^[0-9]{8,16}$/.test(url)){
      message("In YouTube, tap Cast and choose Link with TV code.",url.match(/.{1,3}/g).join(" "));
    }else if(action==="yt-error")finish("YouTube disconnected. Check the adapter’s internet connection and reselect YouTube.");
    else if(action==="yt-unlinked" && !current)message("Phone disconnected. Reconnect from the YouTube Cast menu.");
    else if(action==="yt-linked" && !current)message("Connected. Choose a video on your phone.");
    else if(action==="yt-load")load(url,time);
    else if(action==="stop")finish();
    else if(current){
      if(action==="play")current.call("playVideo");
      if(action==="pause")current.call("pauseVideo");
      if(action==="seek"){
        const target=Math.min(time||0,current.duration||Infinity);
        current.seekPending=target>0;
        current.call("seekTo",target,true);
        current.position=target;
      }
    }
    if(!current)return idle();
    const {state,position,duration,loaded}=current;
    return {state,position,duration,loaded};
  }
  return {begin,handle};
})();
