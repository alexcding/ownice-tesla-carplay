// One interactive page, one active test sender. Serialize native transport
// commands so an old STOP cannot hide a newly selected stream.
const {stream}=require("./airplay.cjs");
const {play}=require("./media.cjs");
const mirror=require("./miracast.cjs");
const sources=["home","car","airplay","miracast","cast","dlna","alac16","alac24","aace","pcm"];
module.exports=function live({tracks,hevc,avc,ts,mirrorCodec,h264,tmp,cleanup,
  sendMirror=mirror,connectTimeout=4000}) {
  let base="home",mode="home",control,video,media,air,music,stopFile,sessionID=0;
  let queue=Promise.resolve(),attempt;
  function session() {
    if(control?.readyState===1)
      control.send(JSON.stringify({message_id:11,session_state:base==="home"?0:4,phone_type:base==="home"?0:5}));
  }
  function notify(message) {
    if(media?.readyState===1) media.send(message);
  }
  function finish(id,error) {
    if(sessionID!==id) return;
    if(error) console.warn(error);
    select(base);
    if(error) notify("failed");
  }
  function closeMirror() {
    const old=attempt;
    if(!old) return;
    attempt=null;
    clearTimeout(old.timer);
    old.sender.abort();
    old.video?.close();
    old.audio?.close();
  }
  cleanup.push(closeMirror);
  function decoderFailed(active) {
    if(attempt!==active) return;
    if(active.codec==="hevc" && h264) return select("miracast","h264");
    select(base);
    notify("mirror-error:decoder");
  }
  function select(next,retryCodec) {
    if(next==="stop") next=base;
    if(!sources.includes(next) || (next===mode && !retryCodec)) return;
    const id=++sessionID;
    const last=base;
    // Incoming senders own only the overlay. They never start or reset CarPlay.
    if(next==="home" || next==="car") base=next;
    mode=next;
    // Invalidate the old attempt before a state change closes its browser sockets.
    closeMirror();
    notify("state:"+mode);
    air?.close();music?.close();
    air=music=null;
    if(last!==base) session();
    queue=queue.then(async()=>{
      const stop=stopFile;
      stopFile=null;
      if(stop) await stop();
      if(id!==sessionID) return;
      if(next==="airplay") notify("airplay");
      if(tracks[next]) notify("music");
      if(next==="miracast") {
        const active=attempt={id,codec:retryCodec || mirrorCodec,sender:new AbortController()};
        active.timer=setTimeout(()=>{
          if(attempt!==active) return;
          select(base);
          notify("mirror-error:timeout");
        },connectTimeout);
        notify("miracast:"+id+":"+active.codec);
      }
      if(next==="cast" || next==="dlna") stopFile=await play(next,tmp);
    }).catch(error=>finish(id,error));
  }
  function startMirror(active) {
    if(!active.video || !active.audio) return;
    const {id,codec,sender}=active,release=[];
    // A restart waits for the previous RTSP teardown before reusing the RTP port.
    queue=queue.then(async()=>{
      if(id!==sessionID) return;
      try {
        await sendMirror(codec==="h264"?h264:ts,release,false,codec,sender.signal);
        if(attempt!==active) return;
        await new Promise(resolve=>setTimeout(resolve,130));
        if(!active.rendered) return decoderFailed(active);
        finish(id);
      } finally {while(release.length) release.pop()()}
    }).catch(error=>finish(id,error));
  }
  const clock=setInterval(()=>{
    if(base==="car" && video?.readyState===1) video.send(hevc);
    if(mode==="airplay" && air?.readyState===1) air.send(avc);
  },100);
  cleanup.push(()=>clearInterval(clock));
  function connect(socket,path,url=path) {
    if(path==="/sender") {
      socket.on("message",data=>{
        const source=data.toString();
        if(source==="stop" || (sources.includes(source) && source!=="car" && source!=="home"))
          notify("incoming:"+source);
      });
      return;
    }
    if(path==="/media") {
      select("home");
      media=socket;
      socket.on("close",()=>{if(media===socket) select("home")});
      socket.on("message",data=>{
        if(socket!==media) return;
        const msg=JSON.parse(data);
        if(attempt && msg.mirror===attempt.id) {
          if(msg.event==="unsupported") decoderFailed(attempt);
          if(msg.event==="rendered") {
            attempt.rendered=true;
            clearTimeout(attempt.timer);
          }
        }
        if(msg.select) select(msg.select);
        if(msg.ended && msg.ended===mode && (mode==="cast" || mode==="dlna")) finish(sessionID);
      });
    }
    if(path==="/control") {control=socket;session()}
    if(path==="/video") video=socket;
    if(path==="/airplay") {
      if(mode==="airplay") air=socket;
      else socket.close();
    }
    if(path==="/mirror" || path==="/mirror-audio") {
      const active=attempt,kind=path==="/mirror"?"video":"audio";
      // A late socket must never replace the relay's current destination.
      if(!active || active[kind] || url!==path+"?session="+active.id) {
        socket.close();
        return false;
      }
      active[kind]=socket;
      const disconnected=()=>{
        if(attempt!==active) return;
        select(base);
        notify("mirror-error:connection");
      };
      socket.once("close",disconnected);
      socket.once("error",disconnected);
      startMirror(active);
    }
    if(path==="/music-audio") {
      const track=tracks[mode],id=sessionID;
      if(!track) return socket.close();
      music=socket;
      stream(socket,track).then(()=>finish(id),error=>finish(id,error));
    }
  }
  connect.carActive=()=>base==="car";
  return connect;
};
