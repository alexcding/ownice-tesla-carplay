const ports=require("./ports.cjs");
const {spawn,execFileSync} = require("node:child_process");
const {once} = require("node:events");
const {readFileSync} = require("node:fs");
const {createServer} = require("node:http");
const net = require("node:net");
const assert = require("node:assert/strict");
const {setTimeout: delay} = require("node:timers/promises");
const {WebSocketServer} = require("ws");
const [tmp,stock,image] = process.argv.slice(2);
const source=image==="--source";
if(source && process.env.SIM_AUDIO_PYTHON) throw Error("Native audio tracing requires an archived package");
const dropPacket=process.env.SIM_LOSS!=="0";
const mirrorCodec=process.env.SIM_MIRACAST_CODEC || "hevc";
assert.ok(["hevc","h264"].includes(mirrorCodec),"SIM_MIRACAST_CODEC must be hevc or h264");
const record=process.env.SIM_RECORD==="1";
const live=process.env.SIM_WEB==="1";
const mirrorOnly=!live && process.env.SIM_MIRACAST_ONLY==="1";
const air=mirrorOnly?null:require("./airplay.cjs");
const preview=process.env.SIM_PREVIEW==="1";
// Keep changes in the in-memory simulator only. A native trace, if requested,
// must complete for precisely these inputs; no fallback on a digest mismatch.
const route=process.env.SIM_CARPLAY_AUDIO || "receiver";
assert.ok(["receiver","phone"].includes(route));
const receiverAudio=route==="receiver";
const trace=process.env.SIM_AUDIO_PYTHON ? JSON.parse(execFileSync(process.env.SIM_AUDIO_PYTHON,
  ["-I",__dirname+"/audio_route.py",stock,image],{encoding:"utf8"})) : null;
if(trace) console.log("ARM CarPlay disable-output flags for browser/phone requests:",
  trace.simulator.map(test=>test.disable));
const host = "127.0.0.1";
const cleanup = [];
async function guest() {
  const qemu = spawn("qemu-system-arm", ["-machine","virt","-cpu","cortex-a7","-m","256",
    "-nographic","-monitor","none","-no-reboot","-kernel",tmp+"/kernel","-initrd",tmp+"/initrd",
    "-append","console=ttyAMA0 rdinit=/init panic=1 quiet","-device","virtio-net-device,netdev=sim",
    "-netdev",["user,id=sim,restrict=on",
      "hostfwd=udp:"+host+":"+ports.rtp+"-:19000",
      "hostfwd=tcp:"+host+":"+ports.video+"-:19001",
      "hostfwd=tcp:"+host+":"+ports.receiver+"-:1400",
      "hostfwd=tcp:"+host+":"+ports.cast+"-:8009",
      "hostfwd=tcp:"+host+":"+ports.audio+"-:19004"].join(",")],
    {stdio:["ignore","pipe","inherit"]});
  cleanup.push(()=>qemu.kill());
  let log="";
  await new Promise((resolve,reject)=>{
    qemu.on("error",reject);
    qemu.on("exit",()=>reject(Error("Guest exited: "+log)));
    qemu.stdout.on("data",data=>{
      if(process.env.SIM_DEBUG) process.stderr.write(data);
      log+=data;

      if((mirrorOnly || log.includes("AIR AUDIO READY")) && log.includes("MP2T READY") && log.includes("CAST READY")) {
        if(!log.includes("PASS: TestDiscovery") || !log.includes("PASS: TestBadMessages"))
          return reject(Error("Guest checks missing: "+log));
        resolve();
      }
    });
  });
  console.log("QEMU Cortex-A7 MP2T, Cast and DLNA ready; guest discovery and parser tests passed");
  const video=net.connect(ports.video,host);
  cleanup.push(()=>video.destroy());
  await once(video,"connect");
  return video;
}


function unpack(file,path) {
  return execFileSync("unzip",["-p",file,"usr/z-loader/zjinnova/web/"+path],{maxBuffer:8<<20});
}
function replaceOnce(input,from,to) {
  assert.equal(input.split(from).length,2,from);
  return input.replace(from,()=>to);
}
function tone(hz) {
  return ["-f","lavfi","-i","sine=frequency="+hz+":sample_rate=48000:duration=3"];
}
const aac=["-ac","2","-c:a","aac","-b:a","128k"];
function audioFrames(hz) {
  const b=execFileSync("ffmpeg",["-loglevel","error",...tone(hz),...aac,"-f","adts","pipe:1"]);
  const frames=[];
  for(let i=0;i<b.length;) {
    const size=((b[i+3]&3)<<11)|(b[i+4]<<3)|(b[i+5]>>5);
    assert.ok(size>7 && i+size<=b.length);
    frames.push(b.subarray(i,i+size));
    i+=size;
  }
  return frames;
}
function media() {
  function transport(encoder) {
    return execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=30",
      ...tone(750),"-t","3",...aac,...encoder,"-threads","2","-preset","veryfast","-tune","zerolatency",
      "-g","30","-b:v","1800k","-pix_fmt","yuv420p","-pes_payload_size","0","-mpegts_start_pid","256",
      "-omit_video_pes_length","0","-f","mpegts","pipe:1"],{maxBuffer:8<<20});
  }
  // File casting still uses the AVC MP4, independently of the Miracast source.
  const fileTS=mirrorOnly && mirrorCodec==="hevc"?null:transport(["-c:v","libx264","-sc_threshold","0"]);
  const ts=mirrorCodec==="h264"?fileTS:transport(["-c:v","libx265","-x265-params",
    "log-level=error:pools=2:level-idc=3.1:bframes=0:open-gop=0:scenecut=0:repeat-headers=1"]);
  const clip=mirrorOnly?null:execFileSync("ffmpeg",["-loglevel","error","-i","pipe:0",...tone(1500),"-map","0:v","-map","1:a","-c:v","copy",...aac,
    "-movflags","frag_keyframe+empty_moov+default_base_moof","-f","mp4","pipe:1"],{input:fileTS,maxBuffer:8<<20});
  const hevc=execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720",
    "-frames:v","1","-c:v","libx265","-x265-params","log-level=error:bframes=0","-f","hevc","pipe:1"]);
  const avc=mirrorOnly?null:execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","smptebars=size=720x1280",
    "-frames:v","1","-c:v","libx264","-tune","zerolatency","-f","h264","pipe:1"]);
  return {ts,clip,hevc,avc,fileTS};
}

function sourcePlayer() {
  // Reuse the paired browser preview builder. No package or native code is built.
  return JSON.parse(execFileSync("python3",["-I","-B","-c",`
import hashlib, json, sys, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).parent))
from player_patches import preview_files
stock = Path(sys.argv[2])
if hashlib.md5(stock.read_bytes()).hexdigest() != "3a743be56b60df524825cffcf45238cd":
    sys.exit("Unexpected stock player archive")
with zipfile.ZipFile(stock) as archive:
    print(json.dumps(preview_files(archive)))
`,__dirname,stock],{encoding:"utf8",maxBuffer:8<<20}));
}
async function player(clip,arm,manual) {
  const bundle="/assets/index.0917c25d.js",css="/assets/index.5ab6d5df.css";
  const files=new Map([[css,unpack(stock,css.slice(1))],["/clip.mp4",clip]]);
  // Offline simulator has no device metadata.
  for(const path of ["/cgi-bin/checkname.cgi","/cgi-bin/checkver.cgi"]) files.set(path,'{"code":1}');
  files.set("/offline/offline.html",unpack(stock,"offline/offline.html"));
  if(source) {
    for(const [path,data] of Object.entries(sourcePlayer())) files.set(path,data);
    console.log("Local source player with paired display settings");
  } else {
    const id=unpack(image,"zq-build.txt").toString().split("\n")[0];
    assert.match(id,/^2\.9\.11-oc28\+[a-f0-9]{12}$/);
    console.log("Archived player",id);
    for(const path of [bundle,"/worker.js","/player.html","/zq-settings.js"])
      files.set(path,unpack(image,path.slice(1)).toString());
  }
  // Simulate the receiver's DPI readback across browser reloads. The test
  // pattern has no phone UI to resize. Never forward these messages to a box.
  let simulatedDpi=120;
  const interactive=new Map([["/","live.html"],["/designs","designs.html"],
    ["/settings.css","settings.css"],["/settings.js","settings.js"],["/home.js","home.js"],
    ["/home.css","home.css"],["/tesla.js","tesla.js"],["/themes.js","themes.js"],["/preview.html","preview.html"]]);
  if(live) {
    files.set("/player.html",replaceOnce(files.get("/player.html"),"</head>",'<script src="/tesla.js"></script><script src="/home.js"></script></head>'));
  }
  const http=createServer((req,res)=>{
    const path=req.url.split("?")[0];
    if(process.env.SIM_DEBUG)console.log(Date.now(),path);
    res.setHeader("Content-Security-Policy","default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' ws://"+host+":"+port+" http://127.0.0.1:"+ports.receiver);
    if(path==="/zq-dpi.txt") {
      res.writeHead(200,{"Content-Type":"text/plain","Cache-Control":"no-store"});
      return res.end(simulatedDpi+"\n");
    }
    if(live && !files.has(path) && /^\/(images\/[a-zA-Z0-9_-]+\.webp|DIN_Condensed_Bold\.ttf)$/.test(path)) {
      try {files.set(path,unpack(stock,path.slice(1)))} catch {}
    }
    let data=files.get(path);
    if(live && interactive.has(path)) data=readFileSync(__dirname+"/"+interactive.get(path));
    if(live && path===css) data=Buffer.concat([data,readFileSync(__dirname+"/home.css")]);
    if(!data) {res.writeHead(404);res.end();return}
    res.setHeader("Content-Type",path.endsWith(".webp")?"image/webp":path.endsWith(".ttf")?"font/ttf":path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":path==="/clip.mp4"?"video/mp4":"text/html");
    if(path==="/clip.mp4") {
      res.setHeader("Accept-Ranges","bytes");
      const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if(range) {
        const start=Number(range[1]);
        const end=Math.min(range[2]?Number(range[2]):data.length-1,data.length-1);
        if(start>end) {res.writeHead(416);res.end();return}
        res.writeHead(206,{"Content-Range":"bytes "+start+"-"+end+"/"+data.length,
          "Content-Length":end-start+1});
        return res.end(data.subarray(start,end+1));
      }
    }
    res.end(data);
  });
  const ws=new WebSocketServer({server:http,maxPayload:record?2<<20:65536});
  cleanup.push(()=>{for(const s of ws.clients)s.terminate();ws.close();http.close();http.closeAllConnections()});
  http.listen(ports.web,host);
  await once(http,"listening");
  const port=http.address().port;
  const base="http://"+host+":"+port;
  let code=replaceOnce(files.get(bundle),'st=window.location.protocol==="https:",Gi=st?"wss":"ws"',
    'st=window.isSecureContext,Gi="ws"');
  for(const [ports,name] of [["9002:9112","control"],["5002:5112","video"],["7002:7112","audio"]])
    code=replaceOnce(code,'${st?'+ports+'}',port+(live?"/":"/test/")+name+(live?'${location.search.includes("still")?"?still":""}':''));
  // The stock AirPlay-only mode uses the neutral Android mask 2048.
  // Keep the other session parameters, including audio focus, unchanged.
  code=replaceOnce(code,"android_wireless:Q,aa_density:Vs","android_wireless:2048,aa_density:Vs");
  code=replaceOnce(code,"is_use_phone_audio:1,is_hu_video_focus_on:",
    "is_use_phone_audio:window.simPhoneAudio,is_hu_video_focus_on:");
  if(live) code=replaceOnce(code,'c("div",S7,[e.showPinCode',
    'c("div",S7,[!e.showPinCode&&!e.hotspotWillDisable&&!e.exitFromLink&&window.simScene?c("div",{class:"sim-art",innerHTML:window.simScene}):null,e.showPinCode');
  files.set(bundle,code);
  files.set("/zq-settings.js",replaceOnce(files.get("/zq-settings.js"),"9002|9112","9002|"+port));
  files.set("/audio.js",readFileSync(__dirname+"/audio.js","utf8"));
  const chunks=[];
  let recorded=false;
  if(record) files.set("/audio.js",files.get("/audio.js")+"\n"+readFileSync(__dirname+"/capture.js","utf8"));
  const browserMedia=readFileSync(__dirname+"/overlay.js","utf8");
  const phoneDefault=receiverAudio?0:1;
  const choice=live?'(audio=>audio==="phone"?1:audio==="receiver"?0:'+phoneDefault+')(new URLSearchParams(location.search).get("audio"))':String(phoneDefault);
  files.set("/player.html",replaceOnce(files.get("/player.html"),"</head>",
    "<script>window.simPhoneAudio="+choice+"</script></head>"));
  files.set("/player.html",replaceOnce(files.get("/player.html"),"</body>",'<script src="/audio.js"></script><script>('+browserMedia+")("+JSON.stringify(readFileSync(tmp+"/player.token","utf8"))+","+preview+","+live+")</script></body>"));
  // Count actual canvas submissions, independent of throttled render notifications.
  files.set("/worker.js",replaceOnce(files.get("/worker.js"),"stats.shown++;",
    "stats.shown++;self.postMessage({id:'simDraw'});"));
  files.set(bundle,replaceOnce(code,"const D=R.data||{};","const D=R.data||{};if(D.id==='simDraw')window.drawCount=(window.drawCount||0)+1;"));
  const baseAudio=live || receiverAudio?audioFrames(375):null,airAudio=mirrorOnly?null:audioFrames(1125);
  let requestedPhone=null;
  function browserRoute() {
    if(requestedPhone===null) return false;
    const disabled=trace?trace.simulator[requestedPhone].disable:requestedPhone;
    return disabled===0 && (!live || manual.carActive());
  }
  let mirrorAudio,airSocket,musicSocket,eld=false,audioCount=0;
  function feed(socket,frames,isAir) {
    // MSE on the archived CarPlay path takes ADTS. The second decoder
    // receives a 90 kHz presentation timestamp followed by ADTS.
    let index=0;
    let start;
    const tick=setInterval(()=>{
      if(socket.readyState!==1) return;
      if(!isAir && !browserRoute()) {index=0;start=undefined;return}
      start??=performance.now();
      const due=Math.floor((performance.now()-start)*48/1024)+(isAir?1:12);
      if(index>=due)return;
      const group=[];
      if(isAir) {
        const pts=Buffer.alloc(4);
        pts.writeUInt32BE(index*1920>>>0);
        group.push(pts);
      }
      while(index<due) group.push(frames[index++%frames.length]);
      socket.send(Buffer.concat(group));
    },40);
    socket.on("close",()=>clearInterval(tick));
    cleanup.push(()=>clearInterval(tick));
  }
  let video,mirror,airplay,control,mediaSocket,stats,init=0,frames=0;
  ws.on("connection",(socket,req)=>{
    const raw=req.url.split("?")[0];
    if(req.headers.origin!==base || (!live && ["/control","/video","/audio"].includes(raw))) return socket.close();
    const path=live?raw:raw.replace(/^\/test\//,"/");
    if(process.env.SIM_DEBUG)console.log(Date.now(),path);
    if(req.url.endsWith("?still")) return;
    if(manual && manual(socket,path,req.url)===false) return;
    if(path==="/video") video=socket;
    if(path==="/audio" && baseAudio) feed(socket,baseAudio,false);
    if(path==="/mirror-audio") mirrorAudio=socket;
    if(path==="/airplay-audio" && airAudio) {airSocket=socket;if(!eld)feed(socket,airAudio,true)}
    if(path==="/music-audio") musicSocket=socket;
    if(path==="/mirror") mirror=socket;
    if(path==="/airplay") airplay=socket;
    if(path==="/media") {
      mediaSocket=socket;
      socket.on("message",(data,binary)=>{
        if(binary && record) {chunks.push(data);return}
        const msg=JSON.parse(data);
        if(msg.recorded) recorded=true;
        if(msg.stats) stats=msg.stats;
        else if(msg.error) {if(live)console.warn(msg.error);else throw Error(msg.error)}
      });
    }
    if(path!=="/control") return;
    control=socket;
    requestedPhone=null;
    if(!live) socket.send(JSON.stringify({message_id:11,session_state:4,phone_type:5}));
    socket.on("message",data=>{
      const request=JSON.parse(data);
      if(process.env.SIM_DEBUG) console.log(Date.now(),request.message_id,request.width,request.height);
      if(request.message_id===13) socket.send(JSON.stringify({message_id:13,content:13}));
      if(socket===control && request.message_id===5) {
        const dpi=(request.video_focus_request>>>8)&255;
        if([100,120,140,160].includes(dpi) && request.video_focus_request===(0x5b000000|(dpi<<8)))
          simulatedDpi=dpi;
      }
      if(request.message_id!==2) return;
      // An older player can reconnect while the simulator restarts.
      // Reject stale INITs without stopping the guest for other tabs.
      if(live && (socket!==control || request.android_wireless!==2048 ||
          ![0,1].includes(request.is_use_phone_audio) || request.is_hu_audio_focus_on!==0))
        return socket.close(1008,"Reload the simulator player");
      assert.equal(request.android_wireless,2048);
      assert.ok([0,1].includes(request.is_use_phone_audio));
      if(!live) assert.equal(request.is_use_phone_audio,phoneDefault);
      assert.equal(request.is_hu_audio_focus_on,0);
      requestedPhone=request.is_use_phone_audio;
      init++;
      socket.send(JSON.stringify({message_id:14,width:1280,height:720,content_width:1280,content_height:720}));
    });
  });
  let pending=Buffer.alloc(0);
  arm.on("data",data=>{
    pending=Buffer.concat([pending,data]);
    while(pending.length>=4) {
      const tag=pending.readUInt32BE();
      const length=tag&0x7fffffff;
      assert.ok(length>0 && length<=2*1024*1024);
      if(pending.length<length+4)break;
      const packet=pending.subarray(4,4+length);
      if(tag>>>31) {
        if(mirrorAudio?.readyState===1) {mirrorAudio.send(packet);audioCount++}
      } else if(mirror?.readyState===1) {mirror.send(packet);frames++}
      pending=pending.subarray(4+length);
    }
  });
  if(live) {
    console.log("Simulator web interface",base+"/");
    return new Promise(()=>{});
  }
  const chrome=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [...(preview?[]:["--headless=new","--mute-audio"]),"--autoplay-policy=no-user-gesture-required","--no-first-run","--no-proxy-server","--disable-background-networking","--window-size=1280,820",
      "--user-data-dir="+tmp+"/chrome",base+"/player.html"],{stdio:"ignore"});
  cleanup.push(()=>chrome.kill());
  for(let i=0;i<120 && !(video && mirror && mirrorAudio && mediaSocket && init);i++) await delay(50);
  assert.ok(video && mirror && mirrorAudio && mediaSocket && init,"Player sockets not ready: "+JSON.stringify([!!video,!!mediaSocket,init]));
  return {
    url:base+"/clip.mp4",
    async checkSound(source) {
      if(source==="CarPlay" && !receiverAudio) source="silence";
      const index=["CarPlay","Miracast","AirPlay","file"].indexOf(source);
      assert.ok(index>=0 || source==="silence");
      const matches=()=>stats.audio.levels.every((db,i)=>i===index?db> -48:db< -62);
      for(let i=0;i<20 && !matches();i++) await delay(50);
      assert.equal(stats.audio.errors,0);
      assert.ok(matches(),source+" mix "+JSON.stringify(stats.audio));
      console.log("Browser audio",source,stats.audio.levels.join(" / "),"dB");
    },
    async carplay(hevc) {
      const stream=setInterval(()=>{if(video.readyState===1) video.send(hevc)},80);
      cleanup.push(()=>clearInterval(stream));
      for(let i=0;i<45 && !/^(hvc1|hev1)/.test(stats?.codec);i++) await delay(100);
      assert.match(stats.codec,/^(hvc1|hev1)/);
      const session={video,control,init};
      let last=stats.draws;
      this.checkView=async covering=>{
        for(let i=0;i<30 && (stats.covering!==covering || stats.draws<=last);i++) await delay(50);
        assert.equal(stats.covering,covering,"cast visibility");
        assert.equal(stats.canvas,true,"underlying canvas");
        assert.ok(stats.draws>last,"CarPlay stopped drawing "+JSON.stringify(stats));
        assert.match(stats.codec,/^(hvc1|hev1)/);
        assert.ok(session.video===video && session.control===control && session.init===init,"CarPlay restarted "+JSON.stringify({video:session.video===video,control:session.control===control,init,first:session.init}));
        last=stats.draws;
      };
      await this.checkView(false);
      await this.checkSound("CarPlay");
      console.log("Simulated CarPlay underlay:",stats.codec);
    },
    async airplay(avc) {
      // Synthetic output from a second receiver. No Apple negotiation is simulated.
      mediaSocket.send("sample");
      const start=stats.timings.length;
      for(let round=0;round<4;round++) {
        const previous=airplay,oldAudio=airSocket;
        mediaSocket.send("airplay");
        for(let i=0;i<80 && (airplay===previous || oldAudio===airSocket);i++) await delay(25);
        assert.notEqual(airplay,previous);
        await delay(180); // sender connected, but waiting for a keyframe
        await this.checkView(false);
        await this.checkSound("CarPlay");
        if(round) {
          for(let i=0;i<6;i++) {airplay.send(avc);await delay(30)}
          await this.checkView(true);
          await this.checkSound("AirPlay");
          await delay(160); // a still picture remains visible
          await this.checkView(true);
        }
        airplay.close();
        await this.checkView(false);
        await this.checkSound("CarPlay");
      }
      assert.equal(stats.timings.length-start,3);
      // Visibility changes immediately on removal. The return timestamp
      // arrives on the next animation callback, possibly one report later.
      for(let i=0;i<20 && stats.released.length<stats.timings.length;i++) await delay(50);
      assert.equal(stats.released.length,stats.timings.length);
      assert.ok(stats.samples>30,"missing frame samples");
      assert.equal(stats.blank,0,"unexpected blank canvas");
      console.log("Simulated AirPlay output over HEVC CarPlay",{samples:stats.samples,blanks:stats.blank,
        drawToRevealMs:stats.timings.slice(start),closeToNextPaintMs:stats.released.slice(start)});
    },
    async airAudio(avc,fixtures) {
      if(record) {mediaSocket.send("record");await delay(1400)}
      eld=true;
      mediaSocket.send("airplay");
      for(let i=0;i<80 && (airplay.readyState!==1 || airSocket.readyState!==1);i++) await delay(25);
      assert.equal(airSocket.readyState,1);
      const show=setInterval(()=>{if(airplay.readyState===1) airplay.send(avc)},60);
      cleanup.push(()=>clearInterval(show));
      await Promise.all([air.stream(airSocket,fixtures.aace),(async()=>{
        await this.checkView(true);
        await this.checkSound("AirPlay");
        await delay(900);
        await this.checkSound("AirPlay");
      })()]);
      clearInterval(show);
      airplay.close();
      await this.checkView(false);
      await this.checkSound("CarPlay");
      for(const track of [fixtures.alac16,fixtures.alac24,fixtures.pcm]) {
        if(record) await delay(750);
        const prior=musicSocket;
        mediaSocket.send("music");
        for(let i=0;i<80 && prior===musicSocket;i++) await delay(25);
        assert.notEqual(prior,musicSocket);
        await this.checkView(false);
        await this.checkSound("CarPlay");
        if(record) mediaSocket.send("label:"+({alac16:"ALAC 16-bit   /   44.1 kHz",alac24:"ALAC 24-bit   /   48 kHz",pcm:"PCM   /   48 kHz"})[track.name]);
        await Promise.all([air.stream(musicSocket,track),(async()=>{
          await this.checkSound("AirPlay");
          await delay(950);
          await this.checkView(false);
          await this.checkSound("AirPlay");
        })()]);
        musicSocket.close();
        if(record) mediaSocket.send("label:");
        await this.checkSound("CarPlay");
        await this.checkView(false);
      }
      if(record) {
        await delay(1500);
        mediaSocket.send("label:stop");
        for(let i=0;i<50 && !recorded;i++) await delay(50);
        assert.ok(recorded && chunks.length);
        require("node:fs").writeFileSync("build/cast/airplay.webm",Buffer.concat(chunks));
      }
    },
    async verify() {
      const expected=dropPacket?67:90;
      for(let i=0;i<35 && stats?.projection.draws!==expected;i++) await delay(100);
      const m=stats.projection;
      console.log("Miracast",{frames,audioCount,...m});
      assert.ok(audioCount>100 && stats.audio.decoded>100);
      assert.equal(frames,expected);
      assert.equal(m.draws,expected);
      assert.equal(m.error,"");
      assert.equal(m.queue,0);
      assert.equal(m.size,"1280x720");
      assert.match(m.codec,mirrorCodec==="hevc"?/^(hvc1|hev1)\./:/^avc1\./);
      assert.equal(m.resyncs,0);
      assert.equal(m.gaps,0);
      await this.checkView(true);
      mirror.close();
      await this.checkView(false);
      await this.checkSound("CarPlay");
      console.log("Mirror disconnected; CarPlay visible without reconnect");
    }
  };
}
async function main() {
  console.log("Simulated CarPlay audio:",receiverAudio?"receiver AAC":"phone (external, no browser audio)");
  const {clip,ts,hevc,avc,fileTS}=media();
  const tracks=air?.fixtures(tmp);
  const arm=await guest();
  const client=await player(clip,arm,live?require("./live.cjs")({tracks,hevc,avc,ts,mirrorCodec,h264:fileTS,tmp,cleanup}):null);
  await client.carplay(hevc);
  const mirror=require("./miracast.cjs")(ts,cleanup,dropPacket,mirrorCodec);
  await delay(850);
  await client.checkSound("Miracast");
  await delay(1050);
  await client.checkSound("Miracast");
  await mirror;
  await client.verify();
  if(mirrorOnly) return;
  await client.airplay(avc);
  await client.airAudio(avc,tracks);
  await require("./media.cjs")(client,tmp,cleanup);
}
function stop() {while(cleanup.length)cleanup.pop()()}
const timeout=live?null:setTimeout(()=>{stop();throw Error("Simulation timed out")},60000);
process.on("exit",stop);
for(const signal of ["SIGTERM","SIGINT"]) process.once(signal,()=>process.exit());
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);stop()});
