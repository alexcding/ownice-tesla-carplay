const assert=require("node:assert/strict"),fs=require("node:fs");
let src=fs.readFileSync(__dirname+"/session_health.js","utf8");
const main=fs.readFileSync(process.argv[2],"utf8");
const replacement=main.includes(src);
let continuity=replacement,fast=continuity;
let rotates=true;
if(!fast){
  const end=main.includes("\nwindow.carAudioAwaitingSetup=")?"\nwindow.carAudioAwaitingSetup=":"\nconst zqHealthMetrics=";
  src=main.slice(main.indexOf("// Keep the adapter's fixed event labels"),main.indexOf(end));
  const digest=require("node:crypto").createHash("sha256").update(src).digest("hex");
  const initial=fs.readFileSync(__dirname+"/../native/multitouch/initial_health.js","utf8");
  continuity=digest==="b4b44fc6f44e1f62c7989a2a6cbbac29e938006345b317e639619041268e1104";
  fast=continuity || digest==="21284452205ee1abaa514cd3ff8d719260eb621b6f72665c3a4db6e200e3d719";
  rotates=fast || digest==="67a0ff0c8edb1d827fc5521b641e0a8e847afe88aeabb6b5d493066060682db6";
  assert.ok(rotates || digest==="785d937fe942be5b264fbdafda44c79d50fa52125ad21d0f27df0364179f66a7" || src===initial);
}
const current=src.includes("epoch=0");
const create=Function(src+"\nreturn createSessionHealth")();
(async()=>{
  let now=0,retries=0,live=true,log="media 1 blocks=0 ch=0\n";
  const notes=[],socket={readyState:1};
  const health=create(x=>notes.push(x),()=>now,()=>{retries++;return true});
  const poll=async(ms,line="")=>{
    now+=ms;
    if(line)log+=line+" blocks=0 ch=0\n";
    await health.check(socket,()=>live,async()=>log);
  };
  health.open(socket);
  await poll(0);
  await poll(6000);
  assert.equal(retries,0,"ignore stale setup");
  await poll(3000,"media 1");
  await poll(3000,"TEARDOWN 1");
  await poll(6000);
  assert.equal(retries,0);
  await poll(3000,"media 1");
  await poll(3000);
  await poll(3000);
  assert.equal(retries,1);
  await poll(3000,"media 1");
  await poll(6000);
  assert.equal(retries,1,"retry bounded");
  await poll(60000,"media 1");
  health.music(now);
  await poll(6000);
  assert.equal(retries,1,"music cancels retry");
  live=false;
  await poll(10000,"media 1");
  live=true;
  await poll(3000);
  await poll(6000);
  assert.equal(retries,1);
  health.area("Full requested");now+=230;
  health.area("Side requested");now+=630;
  health.area("Side confirmed");
  assert.equal(notes.at(-1),"Resize acknowledged 630 ms");
  assert.ok(notes.some(n=>n.startsWith("Audio first packet ")));
  console.log("Session health passed, including superseded layout, stale audio, teardown and bounded retry");
})();
if(current)(async()=>{
  for(const pause of [false,true]){
    let now=0, retries=0, log="media 1 blocks=0 ch=0\n";
    const sock={readyState:1},read=async()=>log;
    const h=create(()=>{},()=>now,()=>{retries++;return true});
    await h.open(sock,read);
    log+="media 1 blocks=0 ch=0\nmusic-play 1 blocks=0 ch=0\n";
    for(now=3000;now<=18000;now+=3000){
      if(pause && now===6000)log+="music-pause 1 blocks=0 ch=0\n";
      await h.check(sock,()=>true,read);
    }
    assert.equal(retries,pause?0:1);
  }
  if(rotates){
    let now=0,retries=0,log="x".repeat(16383)+"\n";
    const sock={readyState:1},read=async()=>log;
    const h=create(()=>{},()=>now,()=>{retries++;return true});
    await h.open(sock,read);
    log="music-play 1 blocks=0 ch=0 up=21\n";
    await h.check(sock,()=>true,read);
    now=6000;
    await h.check(sock,()=>true,read);
    assert.equal(retries,1,"first event in rotated log");
  }
  console.log("Early setup, play without packets and pause passed");
})();
if(fast)(async()=>{
  if(replacement)for(const [events,expectRetry] of [
    [["TEARDOWN 1","renew-offer 1","media 1","music-play 1"],true],
    [["TEARDOWN 1","media 1"],true],
    [["TEARDOWN 1","media 1","SETRATE 1","music-play 1"],true],
    [["TEARDOWN 1","media 1","music-pause 1"],false],
    [["TEARDOWN 1","sent-bits 24"],false],
    [["TEARDOWN 0","media 1","music-play 1"],false],
    [["media 1","music-play 1","TEARDOWN 1"],false],
  ]){
    for(const received of [false,true]){
      let now=0,retries=0,log="verified\n";
      const socket={readyState:1},read=async()=>log;
      const h=create(()=>{},()=>now,()=>{retries++;return true});
      await h.open(socket,read);
      h.music(100);
      for(const event of events)log+=event+" blocks=600\n";
      for(now=1500;now<=7500;now+=1000){
        if(received && now===2500)h.music(now);
        await h.tick(socket,()=>true,read);
        assert.equal(retries,expectRetry && !received && now>=3500?1:0,events.join(", "));
      }
    }
  }
  if(continuity)for(const event of ["sent-bits 24","media-send-resumed 1","media-send-error -1"]){
    for(const received of [false,true]){
      let now=0,retries=0,log="verified\n";
      const socket={readyState:1},read=async()=>log;
      const h=create(()=>{},()=>now,()=>{retries++;return true});
      await h.open(socket,read);
      h.music(100);
      log+="music-pause 1 blocks=501\nFLUSHBUFFERED 1 blocks=501\nmusic-play 1 blocks=501\n"+event+" blocks=513\n";
      for(now=1500;now<=7500;now+=1000){
        if(received && now===2500)h.music(now);
        await h.tick(socket,()=>true,read);
        assert.equal(retries,received || now<3500?0:1,event);
      }
    }
  }
  for(const end of ["","music-pause","FLUSHBUFFERED","TEARDOWN","wait-input","wait-queued","packet","race","hidden"]){
    let now=0,retries=0,reads=0,log="verified\nproposal 1 blocks=0\ninfo 1 blocks=0\n";
    const sock={readyState:1},read=async()=>{reads++;return log};
    const h=create(()=>{},()=>now,()=>{retries++;return true});
    const tick=()=>h.tick(sock,()=>end!=="hidden",read);
    await h.open(sock,read);
    assert.equal(h.awaitingSetup,true);
    log+="media 1 blocks=0\nmusic-play 1 blocks=0\n";
    for(now=1000;now<8000;now+=1000){
      h.music(now);await tick();
    }
    assert.equal(reads,1,"no steady-state traffic");
    assert.equal(h.awaitingSetup,false);
    log+="music-pause 1 blocks=12\nFLUSHBUFFERED 1 blocks=12\nmusic-play 1 blocks=12\n";
    if(end==="race")await h.tick(sock,()=>true,async()=>{h.music(now);return log});
    else await tick();
    now+=1000;
    if(end==="packet")h.music(now);
    else if(end)log+=end+" 1 blocks=12\n";
    await tick();
    assert.equal(retries,0);
    now+=1000;await tick();
    assert.equal(retries,end?0:1,"silent skip "+end);
    now+=3000;await tick();
    assert.equal(retries,end?0:1,"no repeat");
  }
  console.log("Short skips, missing setup, pause, teardown, delayed phone input and packet races passed");
})();
