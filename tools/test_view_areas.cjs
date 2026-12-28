// Run a packaged player or --source in headless Chrome with synthetic HEVC.
// Needs ws, ffmpeg/libx265, unzip, and HEVC WebCodecs. No device connection.
const {WebSocketServer} = require("ws");
const {createServer} = require("node:http");
const {execFileSync, spawn} = require("node:child_process");
const {mkdtempSync, rmSync, readFileSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const assert = require("node:assert/strict");
const archive = process.argv[2];
if (!archive) throw Error("Pass the --native-view-areas zip or --source");
const files = {};
// The package uses the installed vendor stylesheet. Missing centering rules
// invalidate all coordinates measured relative to the rendered picture.
const stock = process.env.STOCK_FIRMWARE || "build/runtime/stock.zip";
const css = "/assets/index.5ab6d5df.css";
files[css] = execFileSync("unzip", ["-p",stock,"usr/z-loader/zjinnova/web"+css], {encoding:"utf8"});
if (archive === "--source") {
  // Exercise the strict vendor replacements entirely in memory. No update
  // package or native toolchain is needed to iterate on the player.
  Object.assign(files, JSON.parse(execFileSync("python3", ["-B","-c",`
import json, sys, zipfile
sys.path.insert(0, sys.argv[1])
from player_patches import preview_files
with zipfile.ZipFile(sys.argv[2]) as stock:
    print(json.dumps(preview_files(stock)))
`,__dirname,stock], {encoding:"utf8",maxBuffer:8*1024*1024})));
} else for (const path of ["/player.html","/assets/index.0917c25d.js","/worker.js","/zq-settings.js"]) {
  files[path] = execFileSync("unzip", ["-p",archive,"usr/z-loader/zjinnova/web"+path],
    {encoding:"utf8",maxBuffer:8*1024*1024});
}
// Optional throughput check repeats one intra picture. It measures decoder
// and canvas submissions on localhost, without phone or network variability.
const burst = process.argv.includes("--burst");
const preferences = JSON.stringify({fps:30,smooth:archive==="--source"});
const stress = burst || process.argv.includes("--fps60");
const recover = process.argv.includes("--recover");
const coldSocket = process.argv.includes("--cold-socket");
const slowState = process.argv.includes("--slow-state");
const otherBrowser = process.argv.includes("--other-browser");
const timing = process.argv.includes("--timing");
const checkWake = timing && process.argv.includes("--fps60") && !burst && archive==="--source";
const wakeOnLayout = process.argv.includes("--wake-on-layout");
const delayedInfo = process.argv.includes("--delayed-info");
const stalledLayout = process.argv.includes("--stalled-layout");
const streamHeight = recover || slowState || otherBrowser ? 1078 : 1080;
const frame = execFileSync("ffmpeg", ["-loglevel","error","-f","lavfi","-i","testsrc2=size=1920x"+streamHeight+":rate=60",
  "-frames:v","1","-c:v","libx265","-x265-params","log-level=error:bframes=0","-f","hevc","pipe:1"]);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function drive() {
  const iframe = document.querySelector("iframe");
  const win = iframe.contentWindow;
  if (window.slowState) {
    for (let i=0;i<100 && win.__zq?.areaStatus!=="Side confirmed";i++) await wait(50);
    // Reload the real paired page, including its pagehide listener.
    await new Promise(resolve=>{iframe.onload=resolve;win.location.reload();});
  }
  const results = [];
  for (const [width,height,status] of [[848,782,"Side confirmed"],[1920,1080,"Full submitted"],
                                     [848,782,"Side rejected -2"],[1920,1080,"Full submitted"],
                                     [848,782,"Side unconfirmed"],[1920,1080,"Full submitted"],
                                     [848,782,"Side unconfirmed"]]) {
    iframe.width = width; iframe.height = height;
    for (let i=0; i<300 && (win.__zq?.areaStatus!==status || !win.__zq?.stats?.codec); ++i) await wait(50);
    await wait(240);
    const z = win.__zq;
    const canvas = [...win.document.querySelectorAll("canvas")].sort((a,b)=>b.clientWidth-a.clientWidth)[0];
    const rect = canvas.getBoundingClientRect();
    // Hit-test the visible launcher before the next frame on a stalled
    // switch. Directly dispatching to the canvas would hide clipping.
    const bounds = z.touchBounds();
    const x = rect.left + 79 * rect.width / bounds.w;
    const y = rect.top + (bounds.h-80) * rect.height / bounds.h;
    const hit = win.document.elementFromPoint(x,y);
    const launcher = hit === canvas ? z.mapTouch(x,y) : null;
    if (window.stalledLayout && !results.length) {
      for (let i=0; i<80 && canvas.width!==1168; ++i) await wait(50);
    }
    // Send slider gestures through the real listeners and vendor control
    // sender. The local receiver records the actual wire coordinates.
    // Chrome in the scaled preview reports raw moves relative to the outer
    // page. Neither direction should jump to those unrelated coordinates.
    const [start,end] = width === 848 ? [.75,.25] : [.25,.75];
    const sustained = window.checkIdle && !results.length;
    if (window.checkWake && results.length===6) {
      await fetch("/still",{method:"POST"});
      await wait(220);
    }
    const post = win.Worker.prototype.postMessage;
    let dragHints = 0;
    win.Worker.prototype.postMessage = function(msg,...args) {
      if (msg?.id === "Drag") dragHints++;
      return post.call(this,msg,...args);
    };
    for (const [type,x] of [["pointerdown",start],["pointerrawupdate",.9],
                            ["pointermove",.5],["pointerup",end]]) {
      if (sustained && type==="pointermove") await wait(220);
      canvas.dispatchEvent(new win.PointerEvent(type,{pointerId:71,pointerType:"touch",isPrimary:true,
        bubbles:true,button:0,buttons:type==="pointerup"?0:1,clientX:rect.left+rect.width*x,
        clientY:rect.top+rect.height*.7}));
    }
    win.Worker.prototype.postMessage = post;
    results.push({width,status:z?.areaStatus, bounds:z?.touchBounds(), kicks:z?.kicks,launcher,backing:canvas.width,
      dragHints,
      css:rect && [rect.width,rect.height,rect.left,rect.top], codec:z?.stats?.codec,
      input:z?.stats?.inFps, drawn:z?.stats?.fps, queue:z?.stats?.queue, resyncs:z?.stats?.resyncs,
      smooth:z?.stats?.smooth, cadence:z?.stats?.cadence,
      corners:[[0,0],[width-1,0],[0,height-1],[width-1,height-1]].map(([x,y])=>win.mapTest?.({x,y}))});
    if (z?.areaStatus!==status) break;
  }
  const doc=win.document;
  // The video fixture has no home toolbar. Supply only its mounting point.
  const gear=doc.createElement("div");
  gear.className="settings-btn";
  doc.body.appendChild(gear);
  await wait(100);
  doc.querySelector("#zq-btn").click();
  const dpi=doc.querySelector("#zq-dpi");
  const active=()=>dpi.querySelector(".on")?.textContent;
  await wait(120);
  const selection=[active()];
  const legacy = dpi.querySelector(".apply");
  const apply = legacy || doc.querySelector("#zq-panel .apply");
  const panelCheck = [apply.textContent,doc.querySelectorAll("#zq-panel .apply").length,
    [...doc.querySelectorAll("#zq-panel button")].some(b=>b.textContent==="30")];
  // The adapter accepts 160 but loses its confirmations. Re-selecting
  // the previously confirmed 140 must send another command before reload.
  for (const choice of ["140","160","140","120"]) {
    [...dpi.querySelectorAll(".row button")].find(b=>b.textContent===choice).click();
    apply.click();
    if (!legacy) apply.click(); // ignore double taps during adapter confirmation
    for(let i=0;i<60 && apply.disabled;i++) await wait(50);
    selection.push([active(),dpi.querySelector(".info").textContent,win.reloadCount || 0]);
  }
  if (!legacy) {
    apply.click(); // unchanged DPI must not write to the receiver
    await wait(50);
    panelCheck.push(win.reloadCount,JSON.parse(win.localStorage.getItem("zq.settings")).fps);
  }
  const theme = [win.matchMedia("(prefers-color-scheme: dark)").matches,
    win.getComputedStyle(doc.querySelector("#zq-panel")).backgroundColor];
  const stages=doc.querySelector("#preview-stages")?.textContent;
  const details=doc.querySelector("#preview-details");
  const moving=details?.textContent;
  if (window.checkIdle) {
    await fetch("/pause",{method:"POST"});
    for (let i=0;i<24 && !details?.textContent.startsWith("No new frames");i++) await wait(100);
  }
  const idle=details?.textContent;
  await fetch("/done",{method:"POST",body:JSON.stringify({results,selection,theme,panelCheck,stages,moving,idle})});
}
const commands = [], inits = [], gestures = [], changes = [];
let savedDpi, sideQueries=0, firstVideo, firstInput, reopened, restarted;
let status = "", browser, timeout, port, controls=0;
let paused=false, still=false;
function finish({results=[],selection=[],theme=[],panelCheck=[],stages,moving,idle}) {
  if (!browser) return;
  clearTimeout(timeout);
  browser.kill(); browser = null;
  for (const s of ws.clients) s.terminate();
  server.close();
  server.closeAllConnections();
  console.log(JSON.stringify({controls,inits,commands,firstInput,reopened,restarted,selection,gestures,results,stages}));
  if (timing) {
    assert.match(stages,/Control ×1 .*Start \d+ ms .*Open \d+ ms .*INIT \d+ ms/);
    assert.match(stages,/Touch #7 .*Handler → send \d+\.\d ms .*Queued \d+ B/);
    if (checkWake) {
      assert.match(stages,/Event → handler \d+\.\d ms/);
      assert.match(stages,/Down → input \d+ ms .*Release → input \d+ ms .*Input → draw \d+\.\d ms/);
    }
    if (burst) {
      assert.match(moving,/^Last second .*Last measured motion · history/s);
      assert.match(idle,/^No new frames in the last second .*0 in \/ 0 drawn .*Last measured motion · history/s);
    }
  }
  assert.equal(controls,slowState ? 2 : 1);
  assert.equal(theme[1],theme[0] ? "rgb(25, 27, 32)" : "rgb(255, 255, 255)");
  if (process.argv.includes("--dark")) assert.ok(theme[0]);
  if (slowState) assert.deepEqual(inits,[[1920,1078,60],[1920,1078,60]]);
  else if (otherBrowser) assert.deepEqual(inits,[[1920,1078,60]]);
  else assert.deepEqual(inits,recover ? [[1920,1080,60],[1920,1078,60]] : [[1920,1080,60]]);
  if (coldSocket) {
    assert.ok(reopened >= 4990 && reopened < 6000, "retry the silent video socket after the first wait");
    assert.ok(firstInput >= reopened && firstInput - reopened < 500);
  }
  if (wakeOnLayout || delayedInfo) {
    assert.ok(firstInput >= 740 && firstInput < 2500);
    assert.equal(reopened,undefined);
  }
  if (recover && archive === "--source") {
    assert.ok(reopened >= 2990 && reopened < 4500);
    assert.ok(restarted >= 4990 && restarted < 6000);
  }
  if (stalledLayout) {
    assert.ok(reopened > 1500 && reopened < 5500);
    assert.equal(results[0].backing,1168);
  }
  assert.deepEqual(commands,[1,0,1,0,1,0,1]);
  assert.equal(sideQueries,4);
  assert.deepEqual(changes,[140,160,140,120]);
  assert.equal(selection[0],"120");
  assert.match(selection[1][1],/Saved 140/);
  assert.match(selection[2][1],/confirm/);
  assert.match(selection[3][1],/Saved 140/);
  assert.match(selection[4][1],/Saved 120/);
  if (unified) {
    assert.deepEqual(panelCheck,["Save all & reload",1,false,4,60]);
    assert.deepEqual(selection.slice(1).map(s=>s[2]),[1,1,2,3]);
  }
  assert.deepEqual(results.map(r=>r.status),["Side confirmed","Full submitted","Side rejected -2","Full submitted",
    "Side unconfirmed","Full submitted","Side unconfirmed"]);
  results.forEach((r,i)=>{
    const w = i===0 ? 1168 : 1920;
    if (archive==="--source") assert.equal(r.dragHints,Number(timing && burst && i===0));
    assert.deepEqual(r.bounds,{w,h:streamHeight});
    assert.deepEqual(r.launcher,{x:79,y:streamHeight-80});
    assert.equal(r.kicks,Number(recover));
    const y = Math.round(streamHeight*.7);
    const [start,end] = r.width === 848 ? [w*3/4,w/4] : [w/4,w*3/4];
    assert.deepEqual(gestures.slice(i*4,i*4+4),[[start,y,1],[w/2,y,1],[end,y,1],[end,y,0]]);
    for (const [j,p] of r.corners.entries()) {
      assert.ok(Math.abs(p.x-(j%2?w:0))<=3 && Math.abs(p.y-(j>=2?streamHeight:0))<=3);
    }
  });
  assert.match(results.at(-1).codec,/^(hvc1|hev1)/);
  if (stress) {
    assert.equal(results.at(-1).resyncs,0);
    if (archive === "--source") assert.equal(results.at(-1).smooth,false);
    assert.ok(results.some(r=>r.input>=57 && r.drawn>=57),"no near-60 fps interval");
    if (burst && archive === "--source") {
      const [input,draw] = results.at(-1).cadence.map(line=>Number(line.match(/(\d+)\/\d+ long/)[1]));
      assert.ok(input>0 && draw<input/2, "draws still cluster into three-frame bursts");
    }
  }
}
const unified = archive === "--source" || files["/zq-settings.js"].includes("Save all & reload");
const server=createServer((req,res)=>{
  const path=req.url.split("?")[0];
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' ws://127.0.0.1:"+port);
  if (path==="/done") {
    let data="";
    req.on("data",chunk=>data+=chunk);
    req.on("end",()=>{res.end();finish(JSON.parse(data))});
    return;
  }
  if (path==="/pause" && req.method==="POST") {paused=true;return res.end();}
  if (path==="/still" && req.method==="POST") {still=true;return res.end();}
  if (path==="/zq-video-area.txt") return res.end(status);
  if (path==="/zq-video-size.txt" && otherBrowser) return res.end("00000780 00000436 0000003c\n");
  // Stock polls this resource every 3 s. Four 404s tear down an otherwise
  // healthy control socket during the longer recovery test.
  if (path==="/offline/offline.html") return res.end("ok");
  if (path==="/zq-dpi.txt") {
    if (savedDpi===160) { res.writeHead(503); return res.end(); }
    if (!savedDpi) res.writeHead(404);
    return res.end(savedDpi?savedDpi+"\n":"");
  }
  res.setHeader("Content-Type",path.endsWith(".js")?"text/javascript":path===css?"text/css":"text/html");
  if (path==="/") return res.end((unified ? `<script>localStorage.setItem("zq.settings",'${preferences}')</script>` : '')+
    (otherBrowser ? '<script>localStorage.setItem("zq.session",JSON.stringify({w:1920,h:1080}))</script>' : '')+
    (slowState ? '<script>window.slowState=true;localStorage.setItem("zq.session",JSON.stringify({w:1920,h:1078}))</script>' : '')+
    '<iframe width="848" height="782" src="/player.html"></iframe>'+
    '<script>window.checkWake='+checkWake+';window.checkIdle='+(timing && burst)+';window.stalledLayout='+stalledLayout+';const wait='+wait+';window.onload='+drive+';</script>');
  if (!Object.hasOwn(files,path)) {res.writeHead(404);return res.end();}
  res.end(files[path]);
});
const ws=new WebSocketServer({server});
ws.on("connection",(s,req)=>{
  if (req.url.startsWith("/video")) {
    if (firstVideo == null) firstVideo = performance.now();
    else reopened ??= Math.round(performance.now()-firstVideo);
    const batch=burst?3:1;
    const interval=stress?batch*1000/60:100;
    let next=performance.now(), timer;
    function sendFrame() {
      if (s.readyState!==1 || paused) return;
      if (!still && (!coldSocket || reopened) && (!recover || inits.at(-1)?.[1] === streamHeight) &&
          (!(wakeOnLayout || delayedInfo) || commands.length)
          && !(stalledLayout && commands.length===1 && !reopened)) {
        firstInput ??= Math.round(performance.now()-firstVideo);
        for (let i=0;i<batch;i++) s.send(frame);
      }
      next=Math.max(next+interval,performance.now());
      timer=setTimeout(sendFrame,next-performance.now());
    }
    sendFrame();
    s.on("close",()=>clearTimeout(timer));
  }
  if (!req.url.startsWith("/control")) return;
  controls++;
  const session = state=>s.send(JSON.stringify({message_id:11,session_state:state,phone_type:5}));
  const info = height=>s.send(JSON.stringify({message_id:14,width:1920,height,content_width:1920,content_height:height}));
  const delayedState = slowState && controls===2;
  if (delayedState) {
    assert.deepEqual(commands, [1]);
    commands.length = sideQueries = 0;
    setTimeout(()=>{session(4); info(streamHeight);},1000);
  } else if (coldSocket) { session(3); setTimeout(()=>session(4),150); }
  else session(4);
  s.on("message",data=>{
    const m=JSON.parse(data);
    if (m.message_id===2) {
      inits.push([m.width,m.height,m.fps]);
      if (recover && inits.length === 2) {
        restarted = Math.round(performance.now()-firstVideo);
        for (const state of [6,4]) s.send(JSON.stringify({message_id:11,session_state:state,phone_type:5}));
      }
      if (!delayedInfo && !delayedState) info(m.height);
    }
    const word=m.video_focus_request;
    if (m.is_touch_down!=null) gestures.push([m.touch_x,m.touch_y,m.is_touch_down]);
    if (still && m.is_touch_down===0) setTimeout(()=>{still=false;},40);
    if (m.message_id===5 && word>>>24===0x5b) {
      changes.push(word>>8&255);
      savedDpi=changes.at(-1);
    }
    if (m.message_id===5 && word>>>24===0x5a) {
      const index=word>>8&1;
      // Before recovery, native submission succeeds but no picture follows.
      if (recover && inits.length===1) {
        status=word.toString(16)+" 0000000"+index+" 00000000";
        return;
      }
      if (word & 0x800000) {
        // The first three reads only see full width during the transition.
        const side=commands.length===1 && ++sideQueries>=4;
        status=word.toString(16)+" 00000001 "+(side?"00000490":"00000001");
        return;
      }
      commands.push(index);
      if (delayedInfo && commands.length===1) info(streamHeight);
      // Fifth transition sees a stale report. Seventh succeeds locally but
      // receives no matching video configuration. Neither should clip.
      if (commands.length!==5) status=word.toString(16)+" 0000000"+index+" "+(commands.length===3?"fffffffe":"00000000");
    }
  });
});
server.listen(0,"127.0.0.1",()=>{
  port=server.address().port;
  const path="/assets/index.0917c25d.js";
  assert.ok(files[path].includes("createViewAreas("));
  files[path]=files[path].replace('st=window.location.protocol==="https:",Gi=st?"wss":"ws"',
      'st=window.isSecureContext,Gi="ws"').replace('function ka(e){','window.mapTest=ka;function ka(e){');
  for (const [pair,key] of [["9002:9112","control"],["5002:5112","video"],["7002:7112","audio"]])
    files[path]=files[path].replace('${st?'+pair+'}',port+'/'+key);
  files["/zq-settings.js"]=files["/zq-settings.js"].replace("9002|9112","9002|"+port);
  if (burst) {
    files["/worker.js"]=files["/worker.js"]
      .replace("stats.inFrames++;","stats.inFrames++; inputGaps.note(now);")
      .replace("stats.shown++;","stats.shown++; drawGaps.note(performance.now());")
      .replace("inFps: stats.inFrames,", "inFps: stats.inFrames, cadence: [inputGaps.read(), drawGaps.read()],")
      + "\n" + readFileSync(join(__dirname,"guest","cadence.js"),"utf8");
  }
  if (timing) {
    // The loopback fixture multiplexes control, audio and video on one port.
    const script=readFileSync(join(__dirname,"guest","timing.js"),"utf8")
      .replace(":(9002|19002)\\/",":"+port+"\\/control");
    files["/player.html"]=files["/player.html"].replace("</body>",()=>"<script>"+script+"</script></body>");
    files["/zq-settings.js"]=files["/zq-settings.js"].replace("const startup = {};",
      "const startup = window.usbStartup = {};");
  }
  // Count saves without navigating away mid-test. The slow-state case
  // above still reloads the iframe using the browser's real location.
  if (unified) files["/zq-settings.js"]=files["/zq-settings.js"].replace("location.reload();",
    "window.reloadCount=(window.reloadCount||0)+1;");
  const profile=mkdtempSync(join(tmpdir(),"ownice-views-"));
  browser=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ["--headless=new","--no-first-run","--disable-background-networking","--window-size=1980,1200",
     ...(process.argv.includes("--dark")?["--force-dark-mode"]:[]),
     "--user-data-dir="+profile,"http://127.0.0.1:"+port+"/"],{stdio:"ignore"});
  browser.on("exit",()=>rmSync(profile,{recursive:true,force:true,maxRetries:3}));
  timeout=setTimeout(()=>finish({}),recover ? 30000 : timing && burst ? 21000 : 18000);
});
