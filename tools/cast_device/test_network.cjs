// Exercise the real host build on loopback. No box, Wi-Fi changes or LAN announcements.
const net=require("node:net"),dgram=require("node:dgram"),http=require("node:http");
const {once}=require("node:events"),{setTimeout:delay}=require("node:timers/promises");
const {execFileSync:run,spawn}=require("node:child_process");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os"),{join}=require("node:path");
const assert=require("node:assert/strict");
const {peer,source,formats,pictures}=require("../cast_sim/miracast.cjs").sender;
const ports=require("../cast_sim/ports.cjs");
const media=require("../cast_sim/media.cjs");
const host="127.0.0.1",image=process.argv[2];
const read=n=>run("unzip",["-p",image,"payload/"+n],{encoding:"utf8"});
const page=read("cast.html"),worker=read("cast-worker.js");
assert.equal(page.split("startPlayer();</script>").length,2);
assert.ok(!page.includes("Simulator only"));
function ts(codec){
  return run("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=30",
    "-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t","3","-c:a","aac",
    ...codec==="hevc"?["-c:v","libx265","-x265-params","log-level=error:pools=2:bframes=0:open-gop=0:scenecut=0:repeat-headers=1"]:["-c:v","libx264","-sc_threshold","0"],
    "-threads","2","-preset","veryfast","-tune","zerolatency","-g","30","-b:v","1200k","-pix_fmt","yuv420p",
    "-pes_payload_size","0","-mpegts_start_pid","256","-omit_video_pes_length","0","-f","mpegts","pipe:1"],{maxBuffer:8<<20});
}
const streams={h264:ts("h264"),hevc:ts("hevc")};
const mp4=run("ffmpeg",["-loglevel","error","-i","pipe:0","-c:v","copy","-c:a","aac","-movflags","frag_keyframe+empty_moov+default_base_moof","-f","mp4","pipe:1"],{input:streams.h264,maxBuffer:8<<20});
async function mirror(codec){
  const server=net.createServer().listen(7236,host);
  const tcp=net.connect(7250,host);
  const udp=dgram.createSocket("udp4");
  let c;
  try{
    const inbound=once(server,"connection");
    await once(tcp,"connect");
    const fields=Buffer.concat([Buffer.from([1,0,2,65,0,2,0,2,28,68,3,0,16]),Buffer.alloc(16,4)]);
    tcp.write(Buffer.concat([Buffer.from([0,fields.length+4,1,1]),fields]));
    [c]=await inbound;
    const p=peer(c);
    const port=await source(p,formats[codec],null);
    let seq=65524;
    for(const [i,frame] of pictures(streams[codec]).entries()){
      for(let k=0;k<frame.length;k+=1316){
        const h=Buffer.alloc(12);h[0]=128;h[1]=33;h.writeUInt16BE(seq++&65535,2);h.writeUInt32BE(i*3000,4);
        if(i===37 && k===0)continue;
        await new Promise((ok,bad)=>udp.send(Buffer.concat([h,frame.subarray(k,k+1316)]),port,host,e=>e?bad(e):ok()));
      }
      await delay(30);
    }
    p.send("TEARDOWN rtsp://127.0.0.1/wfd1.0/streamid=0 RTSP/1.0",5);
    await p.read("RTSP/1.0 200 OK",5);
  }finally{tcp.destroy();c?.destroy();server.close();udp.close()}
}

async function check(){
  const wait=async(expected,test)=>{
    for(let i=0;i<110;i++){if(test()) return;await new Promise(resolve=>setTimeout(resolve,45))}
    throw Error(expected+" missing / "+$("#cast-status").textContent);
  };
  try{
    $("#cast-connect").click();
    await wait("pair",()=>["cast","dlna","miracast"].every(network.available));
    if(localMode)throw Error("Connecting must not start a receiver");
    const stage=$("#cast-stage");
    for(const protocol of ["cast","dlna","hevc","h264","cancel"]){
      const mirrored=["hevc","h264"].includes(protocol);
      const choice=mirrored?"miracast":protocol==="dlna"?"dlna":"cast";
      await chooseService(choice);
      if(localMode!==choice || $("#service").value!==choice)throw Error("Wrong receiver selected");
      const send=fetch("/send/"+protocol);
      await wait(protocol,()=>!stage.hidden && (mirrored ? stage.querySelector("canvas")?.width===1280 : stage.querySelector("video")?.currentTime>0));
      if(mirrored){
        const sample=document.createElement("canvas");
        sample.width=32;sample.height=18;
        const ctx=sample.getContext("2d",{willReadFrequently:true});
        const pixels=()=>{
          ctx.drawImage(stage.querySelector("canvas"),0,0,32,18);
          return ctx.getImageData(0,0,32,18).data.join(",");
        };
        const first=pixels();
        await new Promise(resolve=>setTimeout(resolve,2250));
        const second=pixels();
        if(second===first) throw Error("Still image");
        await wait("motion after packet loss",()=>pixels()!==second);
      }else if(protocol==="cancel"){
        stage.click();
        if($("#receiver-switch").hidden)throw Error("No top bar while casting");
        await chooseService("dlna");
        if(!stage.hidden)throw Error("Local stop did not restore Home");
      }
      if(!(await send).ok)throw Error("Sender failed");
      await wait("release",()=>stage.hidden && !stage.querySelector("canvas,video"));
      await fetch("/ok/"+protocol);
    }
    $("#cast-connect").click();
    if(network.available("miracast")) throw Error("Stale service");
    await fetch("/done");
  }catch(e){await fetch("/fail/"+encodeURIComponent(String(e)))}
}

async function main(){
  const tmp=mkdtempSync(join(tmpdir(),"lan-receiver-"));
  const cert=tmp+"/test.crt",key=tmp+"/test.key";
  let receiver,chrome,timer,resolve,reject;
  const done=new Promise((ok,bad)=>{resolve=ok;reject=bad});
  const server=http.createServer(async(req,res)=>{
    const [,kind,arg]=req.url.split("/");
    try{
      if(kind==="send"){
        if(arg==="cast" || arg==="dlna" || arg==="cancel"){
          const stop=await media.play(arg==="cancel"?"cast":arg,tmp);
          await delay(600);await stop();
        }else await mirror(arg);
      }else if(kind==="clip.mp4"){
        res.setHeader("Content-Type","video/mp4");return res.end(mp4);
      }else if(kind==="cast-worker.js"){
        res.setHeader("Content-Type","text/javascript");return res.end(worker);
      }else if(kind==="ok") console.log(arg,"played and released");
      else if(kind==="done")resolve();
      else if(kind==="fail")reject(Error(decodeURIComponent(arg)));
      else if(!kind){
        res.setHeader("Content-Type","text/html;charset=utf-8");
        return res.end(page.replace("startPlayer();</script>","("+check.toString()+")();</script>"));
      }
      res.end();
    }catch(e){res.writeHead(500);res.end();reject(e)}
  });
  try{
    run("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout",key,"-out",cert],{stdio:"ignore"});
    server.listen(0,host);await once(server,"listening");
    const origin="http://"+host+":"+server.address().port;
    Object.assign(ports,{web:server.address().port,receiver:1400,cast:8009});
    receiver=spawn("build/live-cast/host/receiver",["-live","-bind",host,"-peer",host,"-home",origin,"-media-origin",origin,"-cert",cert,"-key",key]);
    receiver.on("exit",()=>reject(Error("receiver exited")));
    timer=setTimeout(()=>reject(Error("timed out")),27000);
    await Promise.race([once(receiver.stderr,"data").then(([line])=>assert.match(String(line),/Live receiver ready/)),done]);
    assert.equal((await fetch("http://127.0.0.1:19440/connect",{headers:{Origin:"https://other.invalid"}})).status,403);
    chrome=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      ["--headless=new","--disable-background-networking","--no-first-run","--autoplay-policy=no-user-gesture-required","--user-data-dir="+tmp+"/chrome",origin],{stdio:"ignore"});
    await done;
  }finally{
    clearTimeout(timer);receiver?.kill();
    if(chrome && chrome.exitCode===null){chrome.kill();await once(chrome,"exit")}
    server.close();server.closeAllConnections();
    rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
