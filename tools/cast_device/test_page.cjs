// Offline Chrome integration test of the extracted web add-on. All socket
// destinations are changed in memory only, before the fixture can load.
const {WebSocketServer}=require("ws");
const {createServer}=require("node:http");
const {execFileSync,spawn}=require("node:child_process");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const assert=require("node:assert/strict");
const [stock,image]=process.argv.slice(2);
const tapTest=process.env.CAST_TAP||"";
assert.ok(["","blocked","select","again"].includes(tapTest));
const manual=tapTest==="select" || tapTest==="again";
const read=(zip,name)=>execFileSync("unzip",["-p",zip,name],{encoding:"utf8"});
const files={};
const pairedAudio=process.argv.includes("--carplay-audio");
for(const name of ["cast.html","cast-player.html","cast-preview.html","cast-settings.js","cast-main.js","cast-worker.js"])
  files["/"+name]=read(image,(pairedAudio?"usr/z-loader/zjinnova/web/":"payload/")+name);
const routes=pairedAudio || execFileSync("unzip",["-Z1",image],{encoding:"utf8"}).includes("payload/index.html");
if(routes){
  const root=pairedAudio?"usr/z-loader/zjinnova/web/":"payload/";
  files["/"]=files["/index.html"]=read(image,root+"index.html");
  files["/player.html"]=read(image,root+"player.html");
  assert.equal(files["/"],files["/player.html"]);
  // Keep the HTTPS redirect test in this loopback-only fixture.
  const guard='location.protocol==="https:"';
  for(const name of ["/","/index.html","/player.html"]){
    assert.equal(files[name].split(guard).length,2);
    files[name]=files[name].replace(guard,"window.isSecureContext");
  }
}
const css="/assets/index.5ab6d5df.css";
files[css]=read(stock,"usr/z-loader/zjinnova/web"+css);
const frame=execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=1920x1080:rate=60",
  "-frames:v","1","-c:v","libx265","-x265-params","log-level=error:bframes=0","-f","hevc","pipe:1"]);
// Match the observed iPhone portrait stream (High Profile level 4.2).
const avc=execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=720x1562:rate=60",
  "-frames:v","60","-c:v","libx264","-preset","veryfast","-tune","zerolatency","-profile:v","high",
  "-level:v","4.2","-x264-params","aud=1:keyint=60:scenecut=0","-b:v","3M","-f","h264","pipe:1"],{maxBuffer:8<<20});
const boundaries=[];
for(let i=0;i+5<avc.length;i++)
  if(avc.readUInt32BE(i)===1 && avc[i+4]===9)boundaries.push(i);
assert.equal(boundaries.length,60);
const portrait=boundaries.map((start,n)=>avc.subarray(start,boundaries[n+1]));
// Optional variant of this exact x264 fixture. In this SPS the VUI
// presence flag is bit 83. End the RBSP there to omit the reorder hint.
if(process.env.CAST_NO_VUI==="1"){
  const idr=portrait[0],sps=idr.indexOf(Buffer.from([0,0,0,1,0x67]))+4;
  const pps=idr.indexOf(Buffer.from([0,0,0,1,0x68]));
  assert.equal(idr.subarray(sps,pps).toString("hex"),"6764002aacb405a062fc980880000003008000003c478c1950");
  portrait[0]=Buffer.concat([idr.subarray(0,sps+10),Buffer.from([0x88]),idr.subarray(pps)]);
}
let mirror=false,seq=0;
const rate=process.env.CAST_RATE==="44100"?44100:48000;
// Encoder priming can add an extra frame. Slice on actual ADTS boundaries
// so the steady stream delivers exactly 3072 samples per timer tick.
const makeAAC=rate=>execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","anullsrc=r="+rate+":cl=stereo",
  "-frames:a","31","-c:a","aac","-f","adts","pipe:1"]);
const silent=makeAAC(rate),otherClip=makeAAC(rate===48000?44100:48000);
let boundary=0;
for(let i=0;i<3;i++){
  assert.equal(silent[boundary],255);
  boundary+=((silent[boundary+3]&3)<<11)|(silent[boundary+4]<<3)|(silent[boundary+5]>>5);
}
const packet=silent.subarray(0,boundary);
const profile=mkdtempSync(join(tmpdir(),"cast-test-"));
let browser,timeout,active=false,control,returnFocus=false,homeRequested=false;
const inits=[];
const audioRoutes=[];
function session(state,phone=5) {
  control.send(JSON.stringify({message_id:11,session_state:state,phone_type:state?phone:0}));
}
async function check(tapTest){
  const wait=()=>new Promise(resolve=>setTimeout(resolve,60));
  const find=s=>document.querySelector(s);
  const child=()=>find("#screen")?.contentWindow;
  const back=()=>child()?.document.querySelector("#sim-car");
  const hiddenBack=()=>back()?.hidden && back().disabled && !back().getClientRects().length;
  const segment=mode=>find('#receiver-switch [data-mode="'+mode+'"]');
  const selected=mode=>segment(mode).getAttribute("aria-pressed")==="true";
  function checkBar(){
    const a=segment("link").getBoundingClientRect(),b=segment("airPlay").getBoundingClientRect();
    const gear=find("#gear").getBoundingClientRect();
    if(a.height<44 || b.height<44 || a.right>b.left || b.right>=gear.left ||
       Math.abs(a.y+a.height/2-gear.y-gear.height/2)>1 || a.left<0)
      throw Error("Invalid receiver switch layout");
    if(a.left>40 || back()?.getClientRects().length)throw Error("Duplicate or misplaced controls");
    const p=find("#receiver-picker").getBoundingClientRect();
    if(selected("airPlay") && p.width)
      throw Error("Invalid receiver picker layout");
  }
  const until=async(name,condition)=>{
    for(let i=0;i<85;i++){if(condition()) return;await wait()}
    throw Error(name+" missing. "+document.body.innerText.slice(0,240)+" / "+child()?.document.body?.innerText.slice(0,150));
  };
  const choose=name=>find('[data-view="'+name+'"]').click();
  try {
    if(location.pathname!=="/cast.html")throw Error("Unexpected home route");
    await until("Home",()=>child()?.document.querySelector("#sim-car") && !find("#gear").hidden);
    if(!hiddenBack() || child().document.querySelector("#sim-name"))throw Error("Unexpected return button or name on cold start");
    if(!selected("link") || selected("airPlay"))throw Error("Initial selector state");
    checkBar();
    segment("link").click();
    if(!location.search.includes("background=night&paint=silver"))throw Error("Missing Tesla defaults");
    find("#gear").click();
    const output=find("#carplay-audio");
    if(find("#carplay-audio-row").hidden)throw Error("Hidden CarPlay audio route");
    if(!output.options[0].disabled){
      await until("Initial CarPlay INIT",()=>child().castWireless===16);
      if(output.value!=="receiver")throw Error("Receiver must be the default");
      output.value="phone";
      output.dispatchEvent(new Event("change"));
      if(localStorage.getItem("ownice.carplay.audio")!=="phone")throw Error("Phone preference missing");
    }else if(output.value!=="phone")throw Error("Unsupported route selected");
    choose("video");
    await until("Resolution",()=>find("#video-controls").innerText.includes("1296p"));
    choose("device");
    await until("Device",()=>find("#device-controls .car-settings-land"));
    choose("appearance");
    find('[data-theme="7"]').click();
    await until("Tesla",()=>child().document.querySelector(".vehicle"));
    choose("receivers");
    const select=find("#service");
    find("#done").click();
    await until("Settings closed",()=>!find("dialog").open);
    segment("airPlay").click();
    await until("AirPlay",()=>child().adapter.selection==="airPlay" && selected("airPlay") && find("#receiver-picker").hidden && find("#cast-settings").hidden);
    if(!(await fetch("/airplay")).ok)throw Error("No AirPlay INIT");
    if(!hiddenBack())throw Error("Return visible during AirPlay");
    checkBar();
    if([...select.options].filter(o=>!o.disabled).length!==1)throw Error("Unconnected protocol enabled");
    segment("airPlay").click();
    if(child().adapter.selection!=="airPlay")throw Error("Return switched receivers");
    segment("link").click();
    await until("CarPlay",()=>child().adapter.selection==="link" && selected("link") && !find("#receiver-picker").hidden && select.disabled);
    if(!(await fetch("/link")).ok)throw Error("No return to CarPlay INIT");
    if(!output.options[0].disabled){
      output.value="receiver";
      output.dispatchEvent(new Event("change"));
    }
    await fetch("/start");
    await until("video",()=>find("#gear").hidden && child().__zq?.stats?.size);
    if(child().document.querySelector("#mirror-tap"))throw Error("AirPlay blocked CarPlay input");
    if(!find("#receiver-switch").hidden)throw Error("Receiver switch covers video");
    const {size,codec}=child().__zq.stats;
    if(child().__zq.stats.softwarePreferred)throw Error("Changed CarPlay decoder");
    const before=child().document;
    await fetch("/house");
    await until("house returns to custom Home",()=>back() && before.body.innerText.includes("CarPlay connected") && !find("#gear").hidden);
    checkBar();
    if(!before.querySelector(".vehicle") || !before.body.innerText.includes("CarPlay connected"))
      throw Error("Wallpaper or connected state lost");
    if(find("#return-carplay").hidden)throw Error("Return to CarPlay missing");
    find("#return-carplay").click();
    await until("return to video",()=>find("#gear").hidden && !back());
    if(child().document!==before)throw Error("Player reloaded");
    await fetch("/house");
    await until("second Home",()=>back() && before.body.innerText.includes("CarPlay connected"));
    const wallpaper=before.querySelector(".vehicle");
    const status=()=>before.querySelector(".ev-status")?.textContent;
    let lostHome=false;
    const observer=new MutationObserver(()=>{
      if(!wallpaper.isConnected || before.querySelector(".hu-device")?.getClientRects().length)
        lostHome=true;
    });
    observer.observe(before.querySelector("#app"),{subtree:true,childList:true,attributes:true});
    if(tapTest!=="select")segment("airPlay").click();
    if(tapTest==="select" || tapTest==="again"){
      if(tapTest==="again")await until("AirPlay selected",()=>selected("airPlay"));
      document.title="Audio check – tap Receiver";
      for(let i=0;i<1200 && child().lastAudio?.state!=="running";i++)await wait();
      if(child().lastAudio?.state!=="running")throw Error("No activation on AirPlay button");
    }
    const primed=child().lastAudio;
    if(!primed)throw Error("AirPlay did not create an audio context before the first packet");
    if(!(await fetch("/airplay")).ok)throw Error("No AirPlay INIT after house");
    if(lostHome || !hiddenBack())throw Error("Lost custom Home during AirPlay switch");
    await until("AirPlay switch",()=>selected("airPlay") && status()==="Switching to AirPlay…");
    await fetch("/stop");
    await until("AirPlay idle",()=>status()==="Waiting for AirPlay" && hiddenBack());
    await fetch("/ap-change");
    await until("Wi-Fi prompt",()=>status()?.includes("Bluetooth") && hiddenBack());
    await until("Wi-Fi reconnected",()=>status()==="Waiting for AirPlay" && selected("airPlay"));
    await fetch("/disconnect");
    await until("offline",()=>status()==="Reconnecting to adapter…" && hiddenBack());
    await until("reconnected",()=>status()==="Waiting for AirPlay" && !find("#gear").hidden);
    observer.disconnect();
    if(lostHome || child().document!==before)throw Error("Home replaced while reconnecting");
    const tap=()=>before.querySelector("#mirror-tap");
    const home=()=>before.querySelector("#mirror-home");
    await fetch("/mirror");
    await until("mirror playing",()=>tap() && !home() && !back() && find("#gear").hidden && find("#receiver-switch").hidden);
    const at=(x,y)=>before.elementFromPoint(x,y);
    const {innerWidth:w,innerHeight:h}=child();
    if(at(w/2,h/2)!==tap())throw Error("Tap does not reach AirPlay controls");
    const sound=()=>child().__zq.mirrorAudio;
    const cue=before.querySelector("#mirror-sound");
    if(!cue?.hidden)throw Error("Unexpected prompt before audio arrived");
    if(!(await fetch("/burst")).ok)throw Error("Audio socket missing");
    if(tapTest==="blocked"){
      await until("blocked audio prompt",()=>sound()?.frames>0 && !sound().running && !cue.hidden);
      await fetch("/stop");
      await until("prompt cleanup",()=>cue.hidden && !sound());
      await fetch("/result",{method:"POST",body:JSON.stringify({size,codec,blocked:true})});
      return;
    }
    await until("AAC burst recovery",()=>sound()?.frames>=31 && sound().running && sound().catchups>0);
    if(child().lastAudio!==primed || !cue.hidden)throw Error("Audio permission lost during reconnect");
    const audioLeadMs=sound().queuedMs;
    const initialCatchups=sound().catchups;
    if(audioLeadMs>170)throw Error("AAC backlog "+audioLeadMs);
    tap().click();
    if(find("#gear").hidden || find("#receiver-switch").hidden || back() || home() || !selected("airPlay"))
      throw Error("Wrong mirror controls");
    checkBar();
    if(at(w/2,h-44)!==tap())throw Error("Bottom of mirror obscured");
    tap().click();
    if(!find("#gear").hidden || !find("#receiver-switch").hidden) throw Error("Second tap did not dismiss controls");
    tap().click();
    if(find("#gear").hidden)throw Error("Controls did not return");
    const revealed=performance.now();
    await until("toolbar timeout",()=>find("#gear").hidden && find("#receiver-switch").hidden);
    if(performance.now()-revealed<2900)throw Error("Toolbar disappeared early");
    if(sound().frames<155 || sound().queuedMs>170)throw Error("AAC playback stalled");
    if(sound().catchups>initialCatchups+1)throw Error("Repeated audio skips during steady playback");
    const playingAudio=sound();
    const {codec:airCodec,decodeMs,fps,inFps,gaps,resyncs,queue,softwarePreferred}=child().__zq.stats;
    if(softwarePreferred!==(navigator.platform==="MacIntel"))throw Error("Wrong AVC decoder preference");
    if(!airCodec?.startsWith("avc1.") || fps<40 || gaps || resyncs)throw Error("Unhealthy mirror "+JSON.stringify({airCodec,fps,inFps,gaps,resyncs}));
    tap().click();
    find("#gear").click();
    await until("settings over mirror",()=>find("dialog").open && tap() && !back());
    choose("video");
    if(!(await fetch("/next-clip")).ok)throw Error("Audio switch failed");
    await until("new sample rate",()=>sound()!==playingAudio && sound()?.running && sound().frames>5);
    if(child().lastAudio!==primed || !cue.hidden)throw Error("Another tap required after clip switch");
    await until("toolbar timeout in settings",()=>find("#gear").hidden);
    if(!find("dialog").open || !tap() || child().document!==before)throw Error("Settings interrupted the mirror");
    find("#done").click();
    await until("settings dismissed",()=>!find("dialog").open && tap() && !back());
    await fetch("/stop");
    await until("wallpaper restored",()=>hiddenBack() && !tap() && !sound() &&
      !find("#gear").hidden && status()==="Waiting for AirPlay");
    await fetch("/mirror");
    await until("mirror restarted",()=>tap() && !back());
    await fetch("/burst");
    await until("sound after restart",()=>sound()?.running && sound().frames>5 && cue.hidden);
    if(child().lastAudio!==primed)throw Error("Audio context replaced");
    tap().click();
    segment("link").click();
    if(!(await fetch("/link")).ok)throw Error("Could not leave mirror");
    await fetch("/stop");
    await until("CarPlay waiting",()=>selected("link") && !tap() && hiddenBack() && !sound());
    await fetch("/result",{method:"POST",body:JSON.stringify({size,codec,airCodec,decodeMs,fps,inFps,queue,softwarePreferred,audioLeadMs,steadyMs:playingAudio.queuedMs,catchups:playingAudio.catchups,tapTest})});
  }catch(e){
    await fetch("/result",{method:"POST",body:JSON.stringify({error:String(e)})});
  }
}
function finish(r){
  clearTimeout(timeout);
  console.log("Phone audio flags",audioRoutes);
  if(audioRoutes.some((flag,i)=>flag!==(pairedAudio && inits[i]===16 && i!==2?0:1)))process.exitCode=1;
  console.log(r,"INIT",inits,"return focus",returnFocus);
  if(r.error || !/^(hvc1|hev1)/.test(r.codec) || !returnFocus || inits.join()!==(r.blocked?"16,32,16,32,32,32":"16,32,16,32,32,32,16")) process.exitCode=1;
  browser.kill();for(const client of wss.clients)client.terminate();
  wss.close();server.close();server.closeAllConnections();
}
const server=createServer((req,res)=>{
  const path=req.url.split("?")[0];
  if(path==="/result"){
    let result="";req.on("data",b=>result+=b);
    req.on("end",()=>{res.end();finish(JSON.parse(result))});return;
  }
  if(path==="/airplay" || path==="/link"){
    const end=Date.now()+3000;
    const poll=()=>{
      if(inits.at(-1)===(path==="/link"?16:32))return res.end();
      if(Date.now()>end){res.writeHead(500);return res.end()}
      setTimeout(poll,60);
    };
    return poll();
  }
  if(path==="/start" || path==="/mirror"){
    seq=0;mirror=path==="/mirror";session(4,mirror?6:5);control.send(JSON.stringify({message_id:14,width:1920,height:1080,content_width:1920,content_height:1080}));
    active=true;return res.end();
  }
  if(path==="/house"){
    homeRequested=true;
    control.send(JSON.stringify({message_id:3,is_hu_focus_on:1}));
    return res.end();
  }
  if(path==="/stop"){active=false;session(6);return res.end()}
  if(path==="/ap-change"){control.send(JSON.stringify({message_id:17}));return res.end()}
  if(path==="/disconnect"){control.close();return res.end()}
  if(path==="/next-clip"){
    for(const client of wss.clients)if(client.audio && client.readyState===1){
      clearInterval(client.ticker);
      client.send(otherClip);
      return res.end();
    }
    res.writeHead(500);return res.end();
  }
  if(path==="/burst"){
    const end=Date.now()+2000;
    function send(){
      for(const client of wss.clients)if(client.audio && client.readyState===1){
        for(let i=0;i<8;i++)client.send(silent.subarray(i*silent.length/8,(i+1)*silent.length/8));
        clearInterval(client.ticker);
        const clock=client.ticker=setInterval(()=>{
          if(active && client.readyState===1)client.send(packet);
          else clearInterval(clock);
        },Math.round(3*1024000/rate));
        return res.end();
      }
      if(Date.now()<end)return setTimeout(send,60);
      res.writeHead(500);res.end();
    }
    return send();
  }
  if(path==="/offline/offline.html")return res.end("ok");
  if(path.startsWith("/cgi-bin/"))return res.end('{"code":-1,"data":{}}');
  if(!Object.hasOwn(files,path)){res.writeHead(404);return res.end()}
  res.setHeader("Content-Type",path===css?"text/css":path.endsWith(".js")?"text/javascript":"text/html; charset=utf-8");
  res.end(files[path]);
});
const wss=new WebSocketServer({server});
wss.on("connection",(socket,req)=>{
  if(req.url.startsWith("/audio"))socket.audio=true;
  if(req.url.startsWith("/control")){
    control=socket;
    session(0);
    socket.on("message",d=>{
      const m=JSON.parse(d);
      if(m.message_id===2){inits.push(m.apple_wireless);audioRoutes.push(m.is_use_phone_audio)}
      if(homeRequested && m.message_id===5 && m.video_focus_request===0) returnFocus=true;
    });
  }
  if(req.url.startsWith("/video")){
    const clock=setInterval(()=>{if(active && socket.readyState===1)socket.send(mirror?portrait[seq++%portrait.length]:frame)},17);
    socket.on("close",()=>clearInterval(clock));
  }
});
server.listen(0,"127.0.0.1",()=>{
  const port=server.address().port;
  function patch(path,old,value){
    assert.equal(files[path].split(old).length,2);
    files[path]=files[path].replace(old,()=>value);
  }
  patch("/cast-main.js",'st=window.location.protocol==="https:",Gi=st?"wss":"ws"','st=window.isSecureContext,Gi="ws"');
  for(const [pair,key] of [["9002:9112","control"],["5002:5112","video"],["7002:7112","audio"]])
    patch("/cast-main.js",'$'+'{st?'+pair+'}',port+'/'+key);
  patch("/cast-settings.js","9002|9112","9002|"+port);
  patch("/cast-player.html","<head>",'<head><script>window.AudioContext=class extends AudioContext{constructor(...args){super(...args);window.lastAudio=this}}</script>');
  files["/cast.html"]+="<script>("+check+")("+JSON.stringify(tapTest)+")</script>";
  browser=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [...(manual?[]:["--headless=new"]),"--no-first-run","--no-default-browser-check","--autoplay-policy="+(tapTest?"document-user-activation-required":"no-user-gesture-required"),"--disable-background-networking","--window-size="+(process.env.CAST_WINDOW||"1440,900"),
      "--user-data-dir="+profile,"http://127.0.0.1:"+port+(routes?"/":"/cast.html")],{stdio:"ignore"});
  browser.on("exit",()=>rmSync(profile,{recursive:true,force:true,maxRetries:3}));
  timeout=setTimeout(()=>finish({error:"timeout"}),manual?95000:31000);
});
