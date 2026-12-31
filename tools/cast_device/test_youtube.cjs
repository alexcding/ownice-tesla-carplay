// Anonymous online check. Keep pairing data in the temporary Chrome profile.
const {spawn,execFileSync}=require("node:child_process");
const {once}=require("node:events");
const fs=require("node:fs"),http=require("node:http"),assert=require("node:assert/strict");
const {join,resolve}=require("node:path");
const tmp=fs.mkdtempSync(join(require("node:os").tmpdir(),"ownice-yt-"));
const html=execFileSync("unzip",["-p",process.argv[2],"payload/cast.html"],{encoding:"utf8"});
async function layout(){
  const control=new AbortController();
  const image=()=>document.querySelector("#yt-panel iframe");
  const send=(event,info,source=image().contentWindow)=>window.dispatchEvent(new MessageEvent("message",{
    origin:"https://www.youtube.com",source,data:JSON.stringify({event,info})
  }));
  const verify=(ok,label)=>{if(!ok)throw Error(label)};
  try{
    youtube.begin(control.signal);
    youtube.handle("yt-load","abcdefghijk",70);
    const first=image();
    verify(first.dataset.start==="70","start position");
    send("onError",5);
    verify(image()!==first && image().dataset.start==="0","retry");
    send("onError",5);
    verify(!image(),"retry bound");
    youtube.handle("yt-load","abcdefghijk",8);
    send("onError",150);
    verify(!image(),"embedding restriction");
    youtube.handle("yt-load","abcdefghijk",0);
    const original=image();
    const stale=original.contentWindow;
    send("onStateChange",1);
    youtube.handle("yt-load","12345678901",0);
    const current=image();
    send("onStateChange",0,stale);
    send("onError",5,stale);
    verify(original!==current&&image()===current,"stale video callback");
    send("onStateChange",1);
    send("infoDelivery",{currentTime:3.25,duration:80,videoLoadedFraction:0.5,playerState:1});
    const a=youtube.handle("status");
    verify(a.state==="PLAYING"&&a.position===3.25&&a.duration===80&&a.loaded===40,"timeline");
    verify(getComputedStyle(current).pointerEvents==="none" && current.tabIndex===-1,"phone control");
    await new Promise(resolve=>setTimeout(resolve,0));
    verify($("#gear").hidden,"toolbar");
    $("#yt-panel").click();
    verify(!$("#gear").hidden,"tap to show controls");
    $("#yt-panel").click();
    verify($("#gear").hidden,"tap to dismiss controls");
    const rect=current.getBoundingClientRect();
    verify(rect.width===innerWidth && rect.height===innerHeight,"window size "+rect.width+" x "+rect.height);
    send("onStateChange",2);
    verify(image()===current && current.getBoundingClientRect().top>45,"pause");
    verify(youtube.handle("seek","",36.75).position===36.75,"seek acknowledgement");
    send("infoDelivery",{currentTime:36.9,playerState:2});
    verify(youtube.handle("status").position===36.9,"player correction");
    send("onStateChange",1);
    send("onStateChange",0);
    verify(!image(),"end");
    control.abort();
    verify(document.querySelector("#yt-panel").hidden,"close");
    fetch("/done");
  }catch(e){fetch("/fail/"+encodeURIComponent(e.message))}
}
const offline=process.argv.includes("--layout");
async function check(){
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function until(test,msg){
    for(let i=0;i<300;i++){if(test())return;await wait(60)}
    throw Error(msg);
  }
  try{
    await until(()=>network.available("youtube"),"service");
    await chooseService("youtube");
    const panel=$("#yt-panel");
    await until(()=>/^\d{8,16}$/.test($(".yt-code").textContent.replaceAll(" ","")),"TV code");
    if(panel.hidden || selection.value!=="youtube")throw Error("selection");
    if(!(await fetch("/verify")).ok)throw Error("discovery");
    await chooseService("dlna");
    if(!panel.hidden || $(".yt-code").textContent || !network.ready)throw Error("session cleanup");
    if(!(await fetch("/dlna")).ok)throw Error("switch");
    await network.select("off");
    await fetch("/done");
  }catch(e){await fetch("/fail/"+encodeURIComponent(e.message))}
}
async function main(){
 let chrome,child,timer,ok,bad;
 const done=new Promise((res,rej)=>{ok=res;bad=rej});
 const server=http.createServer(async(req,res)=>{
  try{
   const query=path=>fetch("http://127.0.0.1:1400/"+path);
   if(req.url==="/"){
    res.setHeader("Content-Type","text/html");
    const page=offline?html.replace('frame.src=origin+"/embed/"+id+"?"+params;', 'frame.dataset.start=params.get("start");'):html;
    return res.end(page.replace("startPlayer();</script>","("+(offline?layout:check).toString()+")();</script>"));
   }
   if(req.url==="/cast-dlna.json")return res.end(offline?"null":fs.readFileSync(tmp+"/dlna.json"));
   if(req.url==="/verify"){
    const desc=await query("dial.xml");
    assert.equal(desc.headers.get("application-url"),"http://127.0.0.1:1400/apps/");
    assert.equal((await query("device.xml")).status,404);
    assert.match(await (await query("apps/YouTube")).text(),/<state>running/);
   }
   if(req.url==="/dlna"){
    assert.equal((await query("dial.xml")).status,404);
    assert.equal((await query("device.xml")).status,200);
   }
   if(req.url==="/done")ok();
   if(req.url.startsWith("/fail/"))bad(Error(req.url));
   res.end();
  }catch(e){res.writeHead(500);res.end();bad(e)}
 });
 try{
   server.listen(0,"127.0.0.1");await once(server,"listening");
   const home="http://127.0.0.1:"+server.address().port;
   if(!offline){
   child=spawn(resolve("build/live-cast/host/dlna"),["-live","-unified","-youtube","-bind","127.0.0.1","-peer","127.0.0.1","-home",home],{cwd:tmp,env:{...process.env,CAST_BUILD_TIME:String(Math.floor(Date.now()/1000))}});
   child.on("exit",()=>bad(Error("service exited")));
   child.stderr.on("data",line=>process.stdout.write(line));
   timer=setTimeout(()=>bad(Error("timeout")),44000);
   await Promise.race([once(child.stderr,"data"),done]);
   } else timer=setTimeout(()=>bad(Error("timeout")),8000);
   chrome=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",["--headless=new","--disable-background-networking","--no-first-run","--user-data-dir="+tmp+"/chrome",home],{stdio:"ignore"});
   await done;
   console.log(offline?"PASS viewport, pause, retry bound and embed restrictions":"PASS Chrome shows TV code, DIAL active, switch to DLNA removes code and disables DIAL");
 }finally{
   clearTimeout(timer);child?.kill();if(chrome&&chrome.exitCode===null){chrome.kill();await once(chrome,"exit")}
   server.close();server.closeAllConnections();fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});
