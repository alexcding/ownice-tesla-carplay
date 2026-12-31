// Keep the adapter's fixed event labels only. Never store packet data.
function createSessionHealth(note, now, reconnect) {
  let layout, opened, lastMusic=-Infinity, lastRetry=-Infinity;
  let cursor=null, pending=null, socket, reading=false;
  function elapsed(start){return Math.min(9999999,Math.max(0,Math.round(now()-start)))}
  function cancel(){pending=null;socket=null;opened=null}
  return {
    area(text){
      if(text.endsWith(" requested"))layout=now();
      else if(layout!=null){
        if(/ (submitted|confirmed)$/.test(text))note("Resize acknowledged "+elapsed(layout)+" ms");
        layout=null;
      }
    },
    open(current){
      cancel();
      socket=current;
      opened=now();
    },
    music(stamp){
      lastMusic=stamp;
      if(opened!=null){
        note("Audio first packet "+elapsed(opened)+" ms");
        opened=null;
      }
      pending=null;
    },
    close:cancel,
    // A new media setup is evidence of intent. A quiet socket alone
    // isn't. Ignore prior history, normal pause/stop and guide packets.
    async check(current,live,read){
      if(reading)return;
      if(now()-lastMusic<3000){cursor=null;return}
      if(!live() || !socket || current!==socket){pending=null;cursor=null;return}
      reading=true;
      const started=now();
      try{
        const text=await read();
        if(!live() || socket!==current)return;
        const at=cursor;
        cursor=text.lastIndexOf("\n")+1;
        if(at===null || at>cursor){pending=null;return}
        for(const line of text.slice(at,cursor).split("\n")){
          if(/^media 1 /.test(line))pending=started;
          if(/^(TEARDOWN|media-retired|closed|stream-error|FLUSHBUFFERED|proposal|SETRATE) /.test(line))pending=null;
        }
        if(pending==null)return;
        if(lastMusic>=pending-3000){pending=null;return}
        if(now()-pending<4500)return;
        pending=null;
        note("Audio startup timeout");
        if(now()-lastRetry>=60000 && current.readyState===1){
          lastRetry=now();
          if(reconnect())note("Audio socket retry");
        }
      }catch{pending=null;cursor=null}
      finally{reading=false}
    }
  };
}
