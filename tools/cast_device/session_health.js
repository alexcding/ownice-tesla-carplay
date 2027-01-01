// Keep the adapter's fixed event labels only. Never store packet data.
function createSessionHealth(note, now, reconnect) {
  let layout, opened, lastMusic=-Infinity, lastRetry=-Infinity;
  let cursor=null, pending=null, socket, reading=null, epoch=0;
  let lastRead=-Infinity, delivered=false, awaitingSetup=false;
  function elapsed(start){return Math.min(9999999,Math.max(0,Math.round(now()-start)))}
  function cancel(){
    epoch++;
    pending=socket=opened=cursor=reading=null;
    lastMusic=lastRead=-Infinity;
    delivered=awaitingSetup=false;
  }
  return {
    get awaitingSetup(){return awaitingSetup},
    area(text){
      if(text.endsWith(" requested"))layout=now();
      else if(layout!=null){
        if(/ (submitted|confirmed)$/.test(text))note("Resize acknowledged "+elapsed(layout)+" ms");
        layout=null;
      }
    },
    open(current,read){
      cancel();
      socket=current;
      opened=now();
      // Start before the handshake. A stale read cannot advance the next socket.
      if(read)return this.check(current,()=>true,read);
    },
    music(stamp){
      lastMusic=stamp;
      delivered=true;
      awaitingSetup=false;
      if(opened!=null){
        note("Audio first packet "+elapsed(opened)+" ms");
        opened=null;
      }
      pending=null;
    },
    close:cancel,
    tick(current,live,read){
      if(current===socket && lastRead>lastMusic && pending===null && now()-lastRead<2800)return;
      return this.check(current,live,read);
    },
    // A new media setup is evidence of intent. A quiet socket alone
    // isn't. Ignore prior history, normal pause/stop and guide packets.
    async check(current,live,read){
      if(reading)return;
      if(!live() || !socket || current!==socket){pending=cursor=null;return}
      // Keep the cursor through playback. A pause/flush/play sequence
      // often finishes before the first silent poll. Never fetch per block.
      if(now()-lastMusic<1000)return;
      const token=epoch;
      reading=token;
      const started=now();
      lastRead=started;
      try{
        const text=await read();
        if(token!==epoch || !live() || socket!==current)return;
        const at=cursor;
        cursor=text.lastIndexOf("\n")+1;
        if(lastMusic<started){
          const offer=text.lastIndexOf("\nproposal 1 ");
          awaitingSetup=offer>Math.max(text.lastIndexOf("\nmedia 1 "),text.lastIndexOf("\nclosed "));
        }
        if(at===null || lastMusic>=started){pending=null;return}
        const playedSinceRead=delivered;
        delivered=false;
        let boundary=false, replacing=false;
        for(const line of text.slice(at>cursor?0:at,cursor).split("\n")){
          // A setup already satisfied by music is stale. A new play
          // after a boundary can still be missing its first packet.
          // An accepted media teardown retires the previous track's
          // receipt even when its replacement arrives in this same read.
          if(/^TEARDOWN 1 /.test(line))replacing=true;
          if((!playedSinceRead || replacing) && /^media 1 /.test(line))pending=started;
          if((!playedSinceRead || replacing || boundary) && /^music-play 1 /.test(line))pending=started;
          // A sender can report success with no display attached. Only
          // music() confirms receipt, even after a previously healthy track.
          if(!playedSinceRead && /^(sent-bits 24|media-send-resumed|media-send-error) /.test(line))
            pending??=started;
          if(/^(TEARDOWN|media-retired|closed|stream-error|FLUSHBUFFERED|proposal|music-pause|SETRATE|SETRATEANCHORTIME|rate|wait-input|wait-eof|wait-queued|render-failed) /.test(line)){
            pending=null;
            boundary=/^(music-pause|FLUSHBUFFERED) 1 /.test(line);
          }
        }
        if(pending==null)return;
        if(now()-pending<2000)return;
        pending=null;
        note("Audio startup timeout");
        if(now()-lastRetry>=60000 && current.readyState===1){
          lastRetry=now();
          if(reconnect())note("Audio socket retry");
        }
      }catch{if(token===epoch)pending=cursor=null}
      finally{if(token===epoch)reading=null}
    }
  };
}
