// One real WebTransport session on loopback with a silent pattern in place
// of Internet video. Never contact the adapter or a content provider.
const {spawn,execFileSync}=require("node:child_process"),http=require("node:http"),fs=require("node:fs");
const {once}=require("node:events"),{join,resolve}=require("node:path");
const assert=require("node:assert/strict");
const tmp=fs.mkdtempSync(join(require("node:os").tmpdir(),"dlna-test-"));
const host="127.0.0.1",combined=process.argv.includes("--unified");
const ports=require("../cast_sim/ports.cjs"),media=require("../cast_sim/media.cjs");
const page=execFileSync("unzip",["-p",process.argv[2],"payload/cast.html"],{encoding:"utf8"});
const mp4=fs.readFileSync("build/live-cast/trial/cast-trial.mp4");
async function check(){
  const delay=t=>new Promise(ok=>setTimeout(ok,t));
  try{
    for(let i=0;i<60 && !network.available("dlna");i++) await delay(50);
    if(!network.available("dlna"))throw Error("No DLNA pin");
    const unified=network.available("auto");
    if(unified){
      startPlayer();
      for(let i=0;i<65 && !network.ready;i++)await delay(60);
      if(!network.ready || selection.value!=="auto") throw Error("Automatic not ready");
    }else{
      startPlayer();
      await chooseService("dlna");
      if(localMode!=="dlna")throw Error($("#cast-status").textContent);
    }
    await fetch("/play");
    await delay(500);
    const stage=$("#cast-stage");
    if(!stage.querySelector("video")?.currentTime || stage.hidden || !gear.hidden)throw Error("No picture");
    stage.click();await delay(80);
    const alpha=+getComputedStyle(gear).opacity;
    if(!(alpha>0 && alpha<1))throw Error("Fade in "+alpha);
    await delay(160);stage.click();await delay(80);
    const out=+getComputedStyle(gear).opacity;
    if(!(out>0 && out<1)) throw Error("Fade out "+out);
    await delay(160);
    if(!gear.hidden)throw Error("Second tap");
    await fetch("/stop");
    await delay(250);
    if(!stage.hidden || gear.hidden) throw Error("No Home after Stop");
    if(unified){
      if(localMode!=="auto" || selection.value!=="auto")throw Error("DLNA did not release Home");
      await fetch("/cast");
      await delay(300);
      if(localMode!=="auto" || stage.hidden || !stage.querySelector("video")?.currentTime)throw Error("Cast playback");
      await fetch("/release");
      await delay(250);
      if(!stage.hidden || localMode!=="auto" || !network.ready)throw Error("Cast did not release Home");
      const adapter=frame.contentWindow.adapter;
      adapter.mode="projecting";
      update();
      if(picker.getClientRects().length || !gear.hidden || !receiverSwitch.hidden || !network.ready)
        throw Error("CarPlay must keep listening with no controls");
      await fetch("/play");
      await delay(500);
      if(stage.hidden)throw Error("Cast did not cover CarPlay");
      const close=$("#cast-close");
      if(!close.hidden)throw Error("Close obscures video");
      stage.click();
      if(picker.getClientRects().length || !gear.hidden || !receiverSwitch.hidden || !$("#return-carplay").hidden)
        throw Error("Only Close should appear over CarPlay");
      const box=close.getBoundingClientRect();
      if(close.hidden || box.height<44 || box.width<44 || box.left<0 || box.left>75 ||
          box.bottom>innerHeight || box.bottom<innerHeight-75)throw Error("Close placement");
      await delay(3200);
      if(!close.hidden)throw Error("Close timeout");
      stage.click();
      close.click();
      await delay(500);
      if(!close.hidden || !network.ready || localMode!=="auto")throw Error("Receiver did not resume");
      if(adapter!==frame.contentWindow.adapter || !stage.hidden || picker.getClientRects().length)throw Error("CarPlay was replaced");
      adapter.mode="home";
      update();
      if(!picker.closest("#cast-settings") || picker.hidden)throw Error("Cast missing in Settings");
      selection.value="cast"; selection.onchange();
      for(let i=0;i<65 && changing;i++)await delay(60);
      if(localMode!=="cast" || !network.ready)throw Error("Manual Cast failed");
      await fetch("/inactive");
      await fetch("/manual");
      await fetch("/release");
    }
    await network.select("off");
    await delay(300);
    await fetch("/done");
  }catch(e){await fetch("/fail/"+encodeURIComponent(String(e)))}
}
async function main(){
 let child,chrome,timer,ok,bad,stop;
 const done=new Promise((res,rej)=>{ok=res;bad=rej});
 const desc=()=>fetch("http://127.0.0.1:1400/device.xml");
 async function soap(method,args="",expected=200){
   const service=method==="GetProtocolInfo"?"ConnectionManager":/Volume|Mute/.test(method)?"RenderingControl":"AVTransport";
   const avt="urn:schemas-upnp-org:service:"+service+":1";
   const body='<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:'+method+' xmlns:u="'+avt+'"><InstanceID>0</InstanceID>'+args+'</u:'+method+'></s:Body></s:Envelope>';
   const r=await fetch("http://127.0.0.1:1400/"+service,{method:"POST",headers:{SOAPAction:'"'+avt+'#'+method+'"'},body});
   assert.equal(r.status,expected,method);return r.text();
 }
 const server=http.createServer(async(req,res)=>{
   try{
     const path=req.url;
     if(path==="/"){
       res.setHeader("Content-Type","text/html");
       return res.end(page.replace("startPlayer();</script>","("+check.toString()+")();</script>").replace("video.src=url;",'video.src=url.startsWith("https://cdn.bilivideo.com/")?"/clip":url;'));
     }
     if(path.startsWith("/cast-player.html")){
       res.setHeader("Content-Type","text/html");
       return res.end('<div id="app"></div><script>window.adapter={mode:"home",selection:"link",streaming:false,name:"Ownice T3"};setTimeout(()=>{window.castWireless=16;dispatchEvent(new Event("cast-init"))},150)</script>');
     }
     if(path==="/inactive")assert.equal((await desc()).status,404);
     if(path==="/cast" || path==="/manual"){
       stop=await media.play("cast",tmp);
       if(path==="/cast")await soap("SetAVTransportURI","<CurrentURI>https://cdn.bilivideo.com/video.mp4</CurrentURI>",500);
     }
     if(path==="/release"){await stop();stop=null}
     if(path==="/cast-dlna.json")return res.end(fs.readFileSync(tmp+"/dlna.json"));
     if(path==="/play"){
       const d=await desc();assert.equal(d.status,200);
       const xml=await d.text();assert.match(xml,/ConnectionManager:1/);assert.match(xml,/RenderingControl:1/);
       assert.match(await soap("GetProtocolInfo"),/video\/mp4/);
       for(const svc of ["ConnectionManager","RenderingControl"]){
         const response=await fetch("http://127.0.0.1:1400/"+svc+".xml");
         assert.equal(response.status,200);assert.match(await response.text(),/<actionList>/);
       }
       await soap("SetAVTransportURI","<CurrentURI>https://bilivideo.com.evil.invalid/path</CurrentURI>",500);
       await soap("SetAVTransportURI","<CurrentURI>http://cdn.bilivideo.com/movie.mp4?a=2&amp;b=1</CurrentURI>");
       await soap("Play","<Speed>1</Speed>");
       assert.match(await soap("GetTransportInfo"),/>PLAYING</);
       const channel="<Channel>Master</Channel>";
       await soap("SetVolume",channel+"<DesiredVolume>42</DesiredVolume>");
       assert.match(await soap("GetVolume",channel),/>42</);
       await soap("SetVolume",channel+"<DesiredVolume>101</DesiredVolume>",500);
       await soap("SetMute",channel+"<DesiredMute>1</DesiredMute>");
       assert.match(await soap("GetMute",channel),/>1</);
       await soap("SetMute",channel+"<DesiredMute>0</DesiredMute>");
     }
     if(path==="/stop")await soap("Stop");
     if(path==="/clip" || path==="/clip.mp4"){res.setHeader("Content-Type","video/mp4");return res.end(mp4)}
     if(path==="/done"){assert.equal((await desc()).status,404);ok()}
     if(path.startsWith("/fail/"))bad(Error(decodeURIComponent(path)));
     res.end();
   }catch(e){res.writeHead(500);res.end();bad(e)}
 });
 try{
   server.listen(0,host);await once(server,"listening");
   const home="http://"+host+":"+server.address().port;
   Object.assign(ports,{web:server.address().port,cast:8009});
   child=spawn(resolve("build/live-cast/host/dlna"),["-live",...(combined?["-unified","-media-origin","http://127.0.0.1:"+ports.web]:["-bilibili"]),"-bind",host,"-peer",host,"-home",home],{cwd:tmp,env:{...process.env,CAST_BUILD_TIME:String(Math.floor(Date.now()/1000))}});
   child.on("exit",()=>bad(Error("service exited")));
   child.stderr.on("data",line=>process.stdout.write(line));
   timer=setTimeout(()=>bad(Error("timed out")),17000);
   await Promise.race([once(child.stderr,"data"),done]);
   assert.equal((await desc()).status,404);
   chrome=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",["--headless=new","--disable-background-networking","--no-first-run","--autoplay-policy=no-user-gesture-required","--user-data-dir="+tmp+"/chrome",home],{stdio:"ignore"});
   await done;
   console.log(combined?"PASS Automatic DLNA → Cast → CarPlay overlay → manual Cast":"PASS DLNA"," URL policy, playback, both fades, second tap, stop, release");
 }finally{
   clearTimeout(timer);child?.kill();if(chrome && chrome.exitCode===null){chrome.kill();await once(chrome,"exit")}
   server.close();server.closeAllConnections();fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});
