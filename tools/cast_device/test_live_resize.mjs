// Node 22+, adb, Chrome and a connected iPhone. Run with the other player closed.
// Uses only the installed Home and the real adapter's sockets. No synthetic video.
import {execFileSync,spawn} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";

const adb=(...args)=>execFileSync("adb",["-d",...args],{encoding:"utf8",timeout:5000}).trim();
assert.equal(adb("get-serialno"),"0402101560");
const profile=mkdtempSync(join(tmpdir(),"ownice-live-"));
const ports=[], rules=[];
let chrome, sessionId, seq=0, buffer="";
const pending=new Map();
let probes=0, manifests=0;
function call(method,params={},session=sessionId) {
  return new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>reject(Error(method+" timed out")),8000);
    pending.set(id,msg=>{
      clearTimeout(timer);
      if(msg.error) reject(Error(msg.error.message)); else resolve(msg.result);
    });
    chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId:session})+"\0");
  });
}
function sample(){
  const win=document.querySelector("#screen")?.contentWindow;
  const z=win?.__zq, c=win?.document.querySelector(".player-box canvas");
  if(!z||!c)return {waiting:true,mode:win?.adapter?.mode};
  const b=z.touchBounds(), r=c.getBoundingClientRect();
  const mapped=b&&[.1,.5,.9].every(q=>{
    const x=r.left+r.width*q,y=r.top+r.height*(1-q);
    const p=z.mapTouch(x,y);
    return win.document.elementFromPoint(x,y)===c&&p&&
      Math.abs(p.x-q*b.w)<=2&&Math.abs(p.y-(1-q)*b.h)<=2;
  });
  // A full viewport can still be a distorted picture. Check both axes
  // against the same scale, including the interval before the next frame.
  const scale = b && Math.min(win.innerWidth/b.w,win.innerHeight/b.h);
  const fitted = !!b && Math.abs(r.width-b.w*scale)<1 && Math.abs(r.height-b.h*scale)<1 &&
    Math.abs(r.left+r.right-win.innerWidth)<2 && Math.abs(r.top+r.bottom-win.innerHeight)<2;
  return {fitted,picture:[r.width,r.height],viewport:[win.innerWidth,win.innerHeight],area:z.areaStatus,
    canvas:[c.width,c.height],bounds:[b?.w,b?.h],mapped,decoded:z.decoded??z.stats?.size,
    kicks:z.kicks,init:z.lastInit?.h};
}
const resize=(width,height)=>call("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
let first, opens=0, inits=0;
const expanded=process.argv.includes("--expanded");
const music=process.argv.includes("--music");
// --music uses the same installed player and a live phone playing music.
// Avoid Network.enable here: copying video frames via CDP skews audio timing.
async function verifyMusic(){
  let start,firstFrame,last,low=Infinity,high=0;
  const deadline=Date.now()+45000;
  while(start?Date.now()-start<60000:Date.now()<deadline){
    await wait(1000);
    const response=await call("Runtime.evaluate",{returnByValue:true,expression:`(()=>{
      const w=document.querySelector("#screen")?.contentWindow,a=w?.carAudioStats;
      return {route:w?.carAudioOnPhone,video:w?.__zq?.decoded??w?.__zq?.stats?.size,
        kbps:w?.readAudioRate?.(),output:w?.carAudioOutput?.rate,
        state:a&&window.owniceOutput?.get().state,...a};
    })()`});
    const s=response.result.value;
    if(!s)continue;
    if(!start || Date.now()-last>=4900){
      console.log(JSON.stringify(s));
      last=Date.now();
    }
    if(s.state==="suspended" && !start){
      await call("Runtime.evaluate",{userGesture:true,expression:"window.owniceOutput.get().resume()"});
      continue;
    }
    assert.ok(!s.workletErrors,"worklet failed");
    if(!start && !s.rendered)continue;
    assert.equal(s.renderer,"worklet");
    assert.equal(s.state,"running");
    assert.deepEqual([s.bits,s.channels,s.sourceRate,s.output],[24,2,48000,48000]);
    assert.equal(s.underruns,0);
    assert.equal(s.resets,0);
    start??=Date.now();
    firstFrame??=s.rendered;
    low=Math.min(low,s.leadMs);
    high=Math.max(high,s.leadMs);
    assert.ok(s.rendered-firstFrame>=(Date.now()-start-900)*48,"render clock stalled");
  }
  assert.ok(start,"No live 24-bit music rendered");
  console.log("60 seconds of stereo playback, sampled queue range",low,high,"ms");
}
const layouts=new Map([[920,[1296,1296]],[1200,[1728,1296]],[1350,[1920,1280]],
  [1440,[2064,1290]],[1600,[2304,1296]],[1700,[2304,1152]],[1680,[2240,960]],
  [1184,[1424,1106]],[850,[1408,1296]]]);
async function verify(width,height){
  const start=Date.now();
  let since, state;
  while(Date.now()-start<(first?10000:50000)){
    const result=await call("Runtime.evaluate",{expression:"("+sample+")()",returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception.description);
    state=result.result.value;
    if(state.viewport?.join()===String([width,height]) && state.bounds?.[0] && first)
      assert.ok(state.fitted,JSON.stringify(state));
    const full=expanded?width===1600:width===1920;
    const goal=expanded?layouts.get(width):full?[1920,state.init]:[1184,920];
    const stream=expanded?2304:1920;
    const lines=expanded?1296:1080;
    if(state.viewport?.join()===String([width,height])&&state.fitted&&state.mapped&&
      [lines-2,lines].includes(state.init)&&state.decoded===stream+"x"+state.init&&
      state.canvas.join()===String(goal)&&state.bounds.join()===String(goal)&&
      state.area===(full?(expanded?"Full confirmed":"Full submitted"):"Side confirmed")){
      since??=Date.now();
      if(Date.now()-since>=650){
        const session=[opens,inits,state.init,state.kicks];
        assert.ok(opens && inits,"missing control or INIT observations");
        first??=session;
        assert.deepEqual(session,first,"control reconnected, INIT repeated or video restarted");
        console.log(width,height,state.area,goal.join("x"),"stable after",since-start,"ms");
        return;
      }
    }else since=null;
    await wait(80);
  }
  throw Error("Layout timeout "+JSON.stringify(state));
}
try{
  if(process.argv.includes("--wifi")){
    // Match the live adapter over both transports before testing the WLAN.
    const local=adb("forward","tcp:0","tcp:443");
    ports.push(local);
    const history=(host,port)=>execFileSync("curl",["--noproxy","*","-kfsS","-m","4",
      "--resolve","www.zbox.link:"+port+":"+host,"https://www.zbox.link:"+port+"/connection-history.txt"],
      {encoding:"utf8"}).trim().split("\n").at(-1).split(" ")[0];
    const boot=history("127.0.0.1",local);
    assert.match(boot,/^[0-9a-f]{8}$/);
    assert.equal(history("3.3.3.3",443),boot);
    rules.push("MAP www.zbox.link 3.3.3.3");
    console.log("Direct Wi-Fi to adapter boot",boot);
  }else for(const p of [443,5002,7002,9002]){
    const local=adb("forward","tcp:0","tcp:"+p);
    ports.push(local);
    rules.push("MAP www.zbox.link:"+p+" 127.0.0.1:"+local);
  }
  chrome=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ["--headless=new","--no-first-run","--disable-background-networking","--no-proxy-server",
     "--mute-audio","--ignore-certificate-errors","--user-data-dir="+profile,"--remote-debugging-pipe",
     "--host-resolver-rules="+rules.join(",")+",MAP * ~NOTFOUND","about:blank"],
     {stdio:["ignore","ignore","ignore","pipe","pipe"]});
  chrome.stdio[4].setEncoding("utf8").on("data",chunk=>{
    const lines=(buffer+chunk).split("\0");buffer=lines.pop();
    for(const line of lines){
      const msg=JSON.parse(line);
      if(msg.method==="Network.requestWillBeSent"&&msg.params.request.url.endsWith("/cast-dlna.json"))manifests++;
      if(msg.method==="Network.webSocketCreated"&&msg.params.url.includes(":9002"))opens++;
      if(msg.method==="Network.webSocketFrameSent"&&msg.params.response.opcode===1){
        try{
          const id=JSON.parse(msg.params.response.payloadData).message_id;
          if(id===2)inits++;
          if(id===31)probes++;
        }catch{}
      }
      if(msg.id){pending.get(msg.id)?.(msg);pending.delete(msg.id)}
    }
  });
  const {targetId}=await call("Target.createTarget",{url:"about:blank"});
  ({sessionId}=await call("Target.attachToTarget",{targetId,flatten:true}));
  if(!music)await call("Network.enable");
  if(expanded){
    // Set the requested profile in this isolated test origin before INIT.
    await call("Page.enable");
    await call("Page.addScriptToEvaluateOnNewDocument",{source:`
      if(location.hostname==="www.zbox.link")
        localStorage.setItem("zq.settings",JSON.stringify({res:"medium"}));
    `});
  }
  await resize(1184,920);
  await call("Page.navigate",{url:"https://www.zbox.link/cast.html"});
  if(music)await verifyMusic();
  else await verifyLayouts();
}finally{
  if(chrome&&chrome.exitCode===null){
    const closed=new Promise(resolve=>chrome.once("exit",resolve));
    chrome.kill();await closed;
  }
  for(const p of ports)adb("forward","--remove","tcp:"+p);
  rmSync(profile,{recursive:true,force:true});
}

async function verifyLayouts(){
  await verify(1184,920);
  const sizes=expanded?[[920,920],[1200,900],[1350,900],[1440,900],[1600,900],
    [1700,850],[1680,720],[850,782],[1184,920]]:[[1920,1080],[1184,920]];
  for(const [w,h] of sizes){
    await resize(850,782);await wait(60);
    await resize(1344,920);await wait(65);
    await resize(w,h);
    await wait(100);
    const early=await call("Runtime.evaluate",{expression:"("+sample+")()",returnByValue:true});
    assert.ok(early.result.value.fitted,"stretched or clipped during transition");
    await verify(w,h);
  }
  if(process.argv.includes("--wake")){
    // Trigger the display's online handlers twice. The receiver still answers
    // over USB. Hold past the wake deadline to catch a spurious reconnect.
    const initial=probes, before=manifests;
    await call("Runtime.evaluate",{expression:`for(const w of [window,document.querySelector("#screen").contentWindow]){
      w.dispatchEvent(new w.Event("online"));
      w.dispatchEvent(new w.Event("online"));
    }`});
    await wait(500);
    assert.equal(probes-initial,1,"expected one immediate control probe");
    assert.ok(manifests-before<=1,"duplicate manifest checks");
    await wait(12000);
    await verify(1184,920);
    console.log("Wake kept the existing control connection, INIT and view");
  }
  if(process.argv.includes("--logs")){
    const result=await call("Runtime.evaluate",{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const dialog=document.querySelector("dialog");
      // The phone is focused after the resize run. Exercise the real sidebar
      // without asking the phone to change foreground apps.
      if(!dialog.open)dialog.showModal();
      document.querySelector('[data-view="connections"]').click();
      const text=id=>document.getElementById(id).textContent;
      for(let i=0;i<50&&!text("box-log");i++)await new Promise(r=>setTimeout(r,100));
      const logs=text("box-log"),display=text("display-log");
      const button=document.getElementById("log-clear");
      button.click();
      return {adapter:logs.includes("Wi-Fi")&&logs.includes("Bluetooth"),
        size:logs.includes("${expanded?2304:1920}×"),views:display.includes("View ${expanded?1424:1184}×")&&display.includes("Stream ${expanded?2304:1920}×"),
        confirmed:button.textContent==="Confirm clear",status:text("log-state"),
        visible:document.getElementById("connections").getBoundingClientRect().width>0};
    })()`});
    const log=result.result.value;
    console.log(log);
    assert.ok(log?.visible && log.adapter && log.size && log.views && log.confirmed);
  }
}
