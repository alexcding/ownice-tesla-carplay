const assert=require("node:assert/strict"),fs=require("node:fs");
const src=fs.readFileSync(__dirname+"/session_health.js","utf8");
const main=fs.readFileSync(process.argv[2],"utf8");
const current=main.includes(src);
if(!current)assert.ok(main.includes(fs.readFileSync(__dirname+"/../native/multitouch/initial_health.js","utf8")));
const create=Function((current?src:fs.readFileSync(__dirname+"/../native/multitouch/initial_health.js","utf8"))+"\nreturn createSessionHealth")();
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
  console.log("Early setup, play without packets and pause passed");
})();
