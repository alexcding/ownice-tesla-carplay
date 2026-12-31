// Run a packaged player or --source in headless Chrome with synthetic HEVC.
// Needs ws, ffmpeg/libx265, unzip, and HEVC WebCodecs. No device connection.
const {WebSocketServer} = require("ws");
const {createServer} = require("node:http");
const {execFile, execFileSync, spawn} = require("node:child_process");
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
const unaligned = process.argv.includes("--unaligned");
const settings = files["/zq-settings.js"];
const paired = settings.includes("const PAIRED_RECEIVER = true;");
const picker = paired && settings.includes("const PAIRED_RESOLUTIONS =");
if (archive === "--source") assert.ok(picker, "expected the paired resolution picker");
const automatic = paired && (picker || !settings.includes("const FAST_SIZES ="));
const profiles = [
  {key:"auto",label:"Native 1080p",w:1920,h:1080,side:1168,wide:[1184,920]},
  {key:"medium",label:"Medium 1296p",w:2304,h:1296,side:1408,wide:[1424,1106]},
  {key:"high",label:"High 1440p",w:2560,h:1440,side:1552,wide:[1584,1230]},
];
const requested = profiles.filter(p=>process.argv.includes("--"+p.key));
assert.ok(requested.length<=1 && (!requested.length || picker),"choose one available paired preset");
const profile = requested[0] || profiles[0];
const stalePhone = process.argv.includes("--stale-phone");
const switchPreset = process.argv.includes("--switch");
const fresh = process.argv.includes("--fresh");
assert.ok(!fresh || profile.key==="auto");
assert.ok(!switchPreset || (picker && profile.key==="auto" && !unaligned));
const dynamic = !automatic && (unaligned || process.argv.includes("--dynamic"));
const warm = (automatic || dynamic) && process.argv.includes("--warm");
const compact = !automatic && process.argv.includes("--views720");
assert.ok(!compact || !dynamic, "Choose either dynamic resolution or fast resize");
const sideFirst = !automatic && process.argv.includes("--side-first");
const pairedSide = sideFirst || (dynamic && !unaligned && files["/zq-settings.js"].includes('key:"viewsside"'));
assert.ok(!sideFirst || !(compact || dynamic));
const fullWidth = sideFirst ? 1184 : compact ? 1280 : profile.w;
const fullHeightSide = settings.includes("ratio <= 4/3") && profile.key === "auto";
const wide = !fullHeightSide && !unaligned && !compact && !dynamic && (picker || settings.includes("wide:{w:1184,h:920}"));
const sideWidth = compact ? 784 : wide ? profile.wide[0] : profile.side;
const sideIndex = wide ? 2 : 1;
const fullHeight = sideFirst ? 920 : compact ? 720 : profile.h;
const preferences = JSON.stringify({fps:30,smooth:archive==="--source",debug:picker,
  ...(automatic ? {res:profile.key==="auto"?"views720":profile.key,vmode:1,resolutionChosen:true} : dynamic ? {res:"1440"} : {res:sideFirst?"viewsside":compact?"views720":"views",resolutionChosen:true})});
const stress = burst || process.argv.includes("--fps60");
const recover = process.argv.includes("--recover");
const recoverTwice = process.argv.includes("--recover-twice");
const coldSocket = process.argv.includes("--cold-socket");
const boot = process.argv.includes("--cold-boot");
const wifiDrop = process.argv.includes("--wifi-drop");
const connected = process.argv.includes("--connected");
const startupTest = boot || connected || wifiDrop;
const headed = process.argv.includes("--headed");
assert.ok(!headed || startupTest);
const slowState = process.argv.includes("--slow-state");
const otherBrowser = process.argv.includes("--other-browser");
const timing = process.argv.includes("--timing");
const checkWake = timing && process.argv.includes("--fps60") && !burst && archive==="--source";
const wakeOnLayout = process.argv.includes("--wake-on-layout");
const delayedInfo = process.argv.includes("--delayed-info");
const stalledLayout = process.argv.includes("--stalled-layout");
const streamHeight = recover || slowState || otherBrowser ? fullHeight-2 : fullHeight;
const picture = (size,source="testsrc2=") => execFileSync("ffmpeg", ["-loglevel","error","-f","lavfi","-i",source+"size="+size+":rate=60",
  "-frames:v","1","-c:v","libx265","-x265-params","log-level=error:bframes=0","-f","hevc","pipe:1"]);
const frame = picture(fullWidth+"x"+streamHeight);
const afterDrop = wifiDrop && picture(fullWidth+"x"+streamHeight,"color=c=blue:");
const switchFrames = switchPreset && profiles.map(p=>p===profile ? frame : picture(p.w+"x"+p.h));
// The estimated 1× side window is a fixture, never a player preset.
const [sideW,sideH] = stalePhone ? [1280,720] : unaligned ? [848,782] : [1184,920];
const sideFrame = dynamic && picture(sideW+"x"+sideH);
let activeFrame = sideFrame || frame;
const wait = ms => new Promise(r => setTimeout(r, ms));
async function drive() {
  const iframe = document.querySelector("iframe");
  const win = iframe.contentWindow;
  if (window.startupTest) {
    const note = text => {
      const row = document.createElement("li");
      row.textContent = text;
      document.querySelector("#steps").append(row);
    };
    if (window.boot) {
      note("Starting the access point…");
      const join = await fetch("/join",{method:"POST"});
      if (!join.ok) throw Error("Wi-Fi boot or association check failed");
      note("DHCP started · Wi-Fi joined");
    } else note("Wi-Fi already connected");
    note("Opening the receiver connection…");
    const loaded = new Promise(resolve=>iframe.addEventListener("load",resolve,{once:true}));
    iframe.src="/player.html";
    await loaded;
    // Sample the presented canvas. A stale picture from before the outage
    // cannot satisfy the blue-frame check after the sockets reconnect.
    const probe = document.createElement("canvas");
    probe.width=32; probe.height=18;
    const ctx = probe.getContext("2d",{willReadFrequently:true});
    const pictures = [];
    for (const blue of window.wifiDrop ? [false,true] : [false]) {
      if (blue) {
        if (window.headed) await wait(1500);
        note("Connection dropped · waiting for blue video");
        await fetch("/disconnect",{method:"POST"});
      }
      const deadline = performance.now()+12000;
      let init=false;
      while (performance.now()<deadline) {
        await wait(50);
        if (!init && win.__zq?.lastInit) {
          init=true;
          if (!blue) note("INIT sent · waiting for the phone");
        }
        const canvas = win.document.querySelector("canvas");
        if (!canvas?.width || !canvas.height || win.__zq?.areaStatus!=="Side confirmed") continue;
        const rect = canvas.getBoundingClientRect();
        if (win.document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)!==canvas) continue;
        ctx.drawImage(canvas,0,0,32,18);
        const pixels = ctx.getImageData(0,0,32,18).data;
        let matches = 0;
        for (let i=0;i<pixels.length;i+=4) {
          if (blue ? pixels[i+2]>180 && pixels[i]<60 && pixels[i+1]<60 : pixels[i]>100 || pixels[i+1]>100) matches++;
        }
        if (matches>200 && win.__zq.stats?.size) {
          const z=win.__zq;
          pictures.push({blue,decoded:z.stats.size,codec:z.stats.codec,kicks:z.kicks,bounds:z.touchBounds()});
          note((blue?"Video restored":"First picture")+" · "+z.stats.size);
          break;
        }
      }
      if (pictures.length !== (blue ? 2 : 1)) {
        const z=win.__zq;
        throw Error("No visible "+(blue?"recovery":"initial")+" picture "+JSON.stringify({
          visibility:win.document.visibilityState,layout:z?.areaStatus,size:z?.stats?.size,
          codec:z?.stats?.codec,error:z?.stats?.error,init:z?.lastInit,
        }));
      }
    }
    const response=await fetch("/done",{method:"POST",body:JSON.stringify({results:pictures})});
    note(response.ok ? "Passed · HEVC and touch bounds verified" : "Failed · see the test log");
    return;
  }
  async function openPanel() {
    const doc = win.document;
    // The video fixture has no home toolbar. Supply only its mounting point.
    const gear=doc.createElement("div");
    gear.className="settings-btn";
    doc.body.appendChild(gear);
    for (let i=0;i<40 && !doc.querySelector("#zq-btn");i++) await wait(25);
    doc.querySelector("#zq-btn").click();
    return doc;
  }
  if (window.switchPreset) {
    const observations = [];
    for (const next of ["Medium 1296p","High 1440p","Native 1080p",null]) {
      for (let i=0;i<100 && (!win.__zq?.stats?.size || win.__zq.areaStatus!=="Full submitted");i++) await wait(50);
      const doc = await openPanel();
      observations.push({
        selected:doc.querySelector(".resolutions [aria-pressed=true]").getAttribute("aria-label"),
        preview:doc.querySelector("#zq-resolution").textContent,
        decoded:win.__zq.stats.size,bounds:win.__zq.touchBounds(),
      });
      if (!next) break;
      doc.querySelector('.resolutions [aria-label="'+next+'"]').click();
      const loaded = new Promise(resolve=>iframe.addEventListener("load",resolve,{once:true}));
      doc.querySelector("#zq-panel .apply").click();
      await loaded;
    }
    return fetch("/done",{method:"POST",body:JSON.stringify({observations})});
  }
  if (window.stalePhone) {
    await wait(1000);
    return fetch("/done",{method:"POST",body:"{}"});
  }
  if (window.recoverTwice) {
    for (let i=0;i<350 && !win.__zq?.stats?.size;i++) await wait(100);
    const z = win.__zq;
    return fetch("/done",{method:"POST",body:JSON.stringify({results:[
      {kicks:z.kicks,decoded:z.stats?.size,codec:z.stats?.codec}
    ]})});
  }
  if (window.slowState) {
    for (let i=0;i<100 && win.__zq?.areaStatus!=="Side confirmed";i++) await wait(50);
    // Reload the real paired page, including its pagehide listener.
    await new Promise(resolve=>{iframe.onload=resolve;win.location.reload();});
  }
  const results = [];
  const {sideW,sideH} = window;
  const layouts = window.pairedSide ? [[sideW,sideH,"Side confirmed"],
      [1920,1080,window.dynamic?"Full submitted":"Full confirmed"],[sideW,sideH,"Side confirmed"]] : window.dynamic ? [[sideW,sideH,""],[1920,1080,"Full submitted"],[sideW,sideH,""]] : [[sideW,sideH,"Side confirmed"],[1920,1080,"Full submitted"],
                                     [sideW,sideH,"Side rejected -2"],[1920,1080,"Full submitted"],
                                     [sideW,sideH,"Side unconfirmed"],[1920,1080,"Full submitted"],
                                     [sideW,sideH,"Side unconfirmed"]];
  for (const [width,height,status] of layouts) {
    // Auto rounds up the requested stream size. Exercise hit testing
    // inside the centered picture even when it has fractional margins.
    iframe.width = width - window.trimWidth;
    iframe.height = height - window.trimHeight;
    for (let i=0; i<300 && (win.__zq?.areaStatus!==status || !win.__zq?.stats?.codec || (window.automatic && !win.__zq.stats.size) ||
        (window.dynamic && win.__zq.stats.size!==width+"x"+height)); ++i) await wait(50);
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
      for (let i=0; i<80 && canvas.width!==window.sideWidth; ++i) await wait(50);
    }
    // Send slider gestures through the real listeners and vendor control
    // sender. The local receiver records the actual wire coordinates.
    // Chrome in the scaled preview reports raw moves relative to the outer
    // page. Neither direction should jump to those unrelated coordinates.
    const [start,end] = width === sideW ? [.75,.25] : [.25,.75];
    const sustained = window.checkIdle && !results.length;
    if (window.checkWake && results.length===layouts.length-1) {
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
    results.push({width,status:z?.areaStatus, bounds:z?.touchBounds(), kicks:z?.kicks,launcher,backing:canvas.width,decoded:z?.stats?.size,
      dragHints,
      css:rect && [rect.width,rect.height,rect.left,rect.top], codec:z?.stats?.codec,
      input:z?.stats?.inFps, drawn:z?.stats?.fps, queue:z?.stats?.queue, resyncs:z?.stats?.resyncs,
      smooth:z?.stats?.smooth, cadence:z?.stats?.cadence,
      corners:[[0,0],[iframe.width-1,0],[0,iframe.height-1],[iframe.width-1,iframe.height-1]].map(([x,y])=>win.mapTest?.({x,y}))});
    if (z?.areaStatus!==status) break;
  }
  const doc=await openPanel();
  const picker = [...doc.querySelectorAll("#zq-panel button")];
  const panelCheck = {
    dpi: !!doc.querySelector("#zq-dpi"), apply: doc.querySelector("#zq-panel .apply").textContent,
    buttons: doc.querySelectorAll("#zq-panel .apply").length,
    fps30: picker.some(b=>b.textContent==="30"),
    selected: doc.querySelector(".resolutions [aria-pressed=true]")?.getAttribute("aria-label") ??
      picker.find(b=>b.classList.contains("on"))?.textContent,
  };
  const selection = picker.find(b=>b.textContent==="Fast resize (720p)")?.textContent;
  if (window.automatic) {
    panelCheck.choices = picker.map(b=>b.getAttribute("aria-label") || b.textContent);
    panelCheck.initial = doc.querySelector("#zq-resolution").textContent;
    const advanced = doc.querySelector("#zq-panel details");
    if (advanced) {
      // Chrome can retain layout boxes for hidden details content.
      panelCheck.collapsed = !advanced.open && advanced.offsetHeight <= advanced.querySelector("summary").offsetHeight+2;
      panelCheck.fits = picker.filter(b=>!advanced.contains(b)).every(b=>b.scrollWidth<=b.clientWidth);
    } else picker.find(b=>b.textContent==="On").click();
    doc.querySelector("#zq-panel .apply").click();
    panelCheck.overlay = !!doc.querySelector("#zq-debug");
    panelCheck.liveReloads = win.reloadCount || 0;
    doc.querySelector("#zq-btn").click();
    const buttons = () => [...doc.querySelectorAll("#zq-panel button")];
    if (advanced) {
      advanced.querySelector("summary").click();
      await wait(50);
      panelCheck.details = advanced.open && advanced.querySelector(".stream-info").textContent.includes("HEVC");
    } else {
      buttons().find(b=>b.textContent==="Off").click();
      doc.querySelector("#zq-panel .apply").click();
      panelCheck.removed = !doc.querySelector("#zq-debug");
      doc.querySelector("#zq-btn").click();
    }
    const alternate = doc.querySelector(".resolutions [aria-pressed=false]");
    if (alternate) {
      alternate.click();
      panelCheck.draft = doc.querySelector("#zq-resolution").textContent;
      panelCheck.changed = doc.querySelector("#zq-panel .apply").textContent;
      panelCheck.pressed = doc.querySelector(".resolutions [aria-pressed=true]").getAttribute("aria-label");
    }
    buttons().find(b=>b.textContent==="Page (stock)").click();
    doc.querySelector("#zq-panel .apply").click();
    const saved = JSON.parse(win.localStorage.getItem("zq.settings"));
    if (advanced) panelCheck.savedDebug = Object.hasOwn(saved,"debug");
    Object.assign(panelCheck,{reloads:win.reloadCount, fps:saved.fps, mode:saved.vmode, res:saved.res, sock:saved.sock});
  } else if (selection) {
    const preview = doc.querySelector("#zq-resolution");
    if (preview) panelCheck.initial = preview.textContent;
    picker.find(b=>b.textContent===(window.dynamic ? "720p" : selection)).click();
    if (preview) panelCheck.draft = preview.textContent;
    doc.querySelector("#zq-panel .apply").click();
    const saved=JSON.parse(win.localStorage.getItem("zq.settings"));
    Object.assign(panelCheck,{reloads:win.reloadCount, fps:saved.fps, res:saved.res});
  }
  const theme = [win.matchMedia("(prefers-color-scheme: dark)").matches,
    win.getComputedStyle(doc.querySelector("#zq-panel")).backgroundColor];
  // Saving no longer waits on adapter settings. Let the asynchronous
  // 100 ms overlay sample include the last simulated release and draw.
  const stagePanel=doc.querySelector("#preview-stages");
  if (stagePanel) {
    for (let i=0; i<30 && (!stagePanel.textContent.includes("Touch #"+layouts.length+" ") ||
        (window.checkWake && !stagePanel.textContent.includes("Release → input"))); i++) await wait(25);
  }
  const stages=stagePanel?.textContent;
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
let sideQueries=0, firstVideo, firstInput, reopened, restarted;
let refused=0, dropped=false, phoneReady=false, readyAt, videoOpens=0;
let joining=false, joined=!boot;
let firstInitDelay;
let status = "", browser, timeout, port, controls=0;
let paused=false, still=false;
function finish({results=[],selection=[],theme=[],panelCheck=[],stages,moving,idle,observations,error}) {
  if (!browser) return;
  clearTimeout(timeout);
  const chrome=browser;
  browser=null;
  if (headed) setTimeout(()=>chrome.kill(),6000);
  else chrome.kill();
  for (const s of ws.clients) s.terminate();
  server.close();
  if (headed) setTimeout(()=>server.closeAllConnections(),500);
  else server.closeAllConnections();
  console.log(JSON.stringify({controls,inits,commands,firstInitDelay,firstInput,reopened,restarted,selection,gestures,results,stages,panelCheck,observations}));
  if (error) throw Error(error);
  if (startupTest) {
    const sessions = wifiDrop ? 2 : 1;
    assert.ok(joined);
    assert.equal(refused,(boot ? 2 : 0)+(wifiDrop ? 1 : 0));
    assert.equal(controls,sessions);
    assert.equal(videoOpens,sessions);
    assert.deepEqual(inits,Array.from({length:sessions},()=>[fullWidth,fullHeight,60]));
    assert.deepEqual(commands,Array(sessions).fill(sideIndex));
    assert.equal(results.length,sessions,"no fresh visible picture after connection");
    if (boot) assert.ok(readyAt>=5500 && firstInitDelay<1000,"INIT should precede slow phone negotiation");
    for (const [i,r] of results.entries()) {
      assert.equal(r.blue,i===1);
      assert.equal(r.kicks,0);
      assert.equal(r.decoded,fullWidth+"x"+streamHeight);
      assert.match(r.codec,/^(hvc1|hev1)/);
      assert.deepEqual(r.bounds,{w:sideWidth,h:wide?profile.wide[1]:streamHeight});
    }
    return;
  }
  if (recoverTwice) {
    assert.equal(controls,1);
    assert.deepEqual(inits,[[fullWidth,fullHeight,60],[fullWidth,fullHeight-2,60],[fullWidth,fullHeight,60]]);
    assert.equal(results[0].kicks,2);
    assert.equal(results[0].decoded,fullWidth+"x"+fullHeight);
    assert.match(results[0].codec,/^(hvc1|hev1)/);
    return;
  }
  if (switchPreset) {
    const sequence = [...profiles,profiles[0]];
    assert.equal(controls,sequence.length);
    assert.deepEqual(inits,sequence.map(p=>[p.w,p.h,60]));
    assert.deepEqual(commands,sequence.map(()=>0));
    assert.deepEqual(observations,sequence.map(({label,w,h})=>({
      selected:label,preview:"Fullscreen · "+w+"×"+h,decoded:w+"x"+h,bounds:{w,h},
    })));
    return;
  }
  if (stalePhone) {
    assert.equal(controls,1);
    assert.ok(firstInitDelay >= 240, "stale HTTP report triggered INIT before phone identification");
    assert.deepEqual(inits,[[1280,720,60]]);
    assert.deepEqual(commands,[]);
    return;
  }
  if (timing) {
    assert.match(stages,/Control ×1 .*Start \d+ ms .*Open \d+ ms .*INIT \d+ ms/);
    assert.match(stages,/Touch #\d+ .*Handler → send \d+\.\d ms .*Queued \d+ B/);
    assert.ok(stages.includes("Touch #"+(dynamic || sideFirst ? 3 : 7)+" "));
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
  if (warm && picker) assert.ok(firstInitDelay >= 470 && firstInitDelay < 800,
    "an unconfirmed HTTP report must leave the 500 ms INIT fallback armed");
  if (dynamic) {
    assert.deepEqual(inits,[[sideW,sideH,60],[1920,1080,60],[sideW,sideH,60]]);
  }
  else {
    const initial = [fullWidth,fullHeight,60], recovery = [fullWidth,fullHeight-2,60];
    assert.deepEqual(inits,slowState ? [recovery,recovery] : otherBrowser ? [recovery]
      : recover ? [initial,recovery] : [initial]);
  }
  if (coldSocket) {
    // --warm delays the first STARTED until 800 ms and skips STARTING.
    const retryAfter = warm ? 3800 : 5000;
    assert.ok(reopened >= retryAfter - 50 && reopened < retryAfter + 1000,
      "retry the silent video socket after the first wait");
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
    assert.equal(results[0].backing,sideWidth);
  }
  // Dynamic mode must reclaim the default area for every paired canvas.
  assert.deepEqual(commands,pairedSide?[0,sideFirst?1:0,0]:dynamic?[0]:[sideIndex,0,sideIndex,0,sideIndex,0,sideIndex]);
  assert.equal(sideQueries,pairedSide?(sideFirst?3:2):dynamic?0:4);
  assert.deepEqual(changes,[]);
  if (picker) {
    const alternate = profiles.find(p=>p!==profile);
    const preview = p => "Side view · "+(unaligned || (settings.includes("ratio <= 4/3") && p.key==="auto") ? [p.side,p.h] : p.wide).join("×");
    assert.deepEqual(panelCheck,{
      dpi:false, apply:"Done", buttons:1, fps30:false, selected:profile.label,
      choices:[...profiles.map(p=>p.label),"Worker (fast)","Page (stock)","Done"],
      initial:preview(profile),draft:preview(alternate),changed:"Save all & reload",pressed:alternate.label,
      collapsed:true,details:true,fits:true,overlay:false,savedDebug:false,liveReloads:0,
      reloads:1,fps:60,mode:2,res:alternate.key,sock:"page",
    });
  } else if (automatic) {
    assert.deepEqual(panelCheck,{
      dpi:false, apply:"Save", buttons:1, fps30:false, selected:"Worker (fast)",
      choices:["Worker (fast)","Page (stock)","Off","On","Save"],
      initial:"Auto · 1080p HEVC · Target view "+(unaligned?"1168×1080":"1184×920"),
      overlay:true, liveReloads:0, removed:true, reloads:1, fps:60, mode:2, res:"auto", sock:"page",
    });
  } else if (archive==="--source" || selection) {
    const windowText = unaligned ? "Window 833×781" : "Window 1184×920";
    const fastTarget = (w,h,side) => windowText+" · Target "+w+"×"+h+" · Side area "+side+"×"+(side===1184?920:h)+" when confirmed";
    assert.deepEqual(panelCheck,{
      ...(archive==="--source" || panelCheck.initial ? {
        initial:sideFirst ? windowText+" · Target 1184×920 · Fullscreen scales 1184×666 to 16:9" : dynamic ? windowText+" · Target "+sideW+"×"+sideH : fastTarget(fullWidth,fullHeight,sideWidth),
        draft:dynamic ? windowText+" · Target "+(unaligned?768:928)+"×720" : fastTarget(1280,720,784),
      } : {}),
      dpi:false,apply:"Save all & reload",buttons:1,fps30:false,
      selected:sideFirst?"Fast resize (side 1×)":dynamic?"Auto (1×)":"Fast resize ("+fullHeight+"p)",
      reloads:1,fps:60,res:dynamic?"720":"views720",
    });
  }
  assert.deepEqual(results.map(r=>r.status),pairedSide?["Side confirmed",sideFirst?"Full confirmed":"Full submitted","Side confirmed"]:dynamic?["","Full submitted",""]:["Side confirmed","Full submitted","Side rejected -2","Full submitted",
    "Side unconfirmed","Full submitted","Side unconfirmed"]);
  results.forEach((r,i)=>{
    const w = dynamic ? r.width : i===0 ? sideWidth : fullWidth;
    const h = sideFirst ? (i===1 ? 666 : streamHeight) : dynamic && w===sideW ? sideH :
      wide && i===0 ? profile.wide[1] : streamHeight;
    if (sideFirst) assert.equal(r.decoded,"1184x920");
    if (dynamic || compact) assert.equal(r.decoded,(dynamic ? w : fullWidth)+"x"+h);
    if (automatic) {
      assert.equal(r.decoded,fullWidth+"x"+streamHeight);
      const [width,height,x,y] = r.css;
      const vw=r.width-(unaligned?15:0), vh=(r.width===sideW?sideH:1080)-(unaligned?1:0);
      const scale=Math.min(vw/w,vh/h);
      assert.ok(Math.abs(width-w*scale)<0.1 && Math.abs(height-h*scale)<0.1);
      assert.ok(Math.abs(2*x+width-vw)<0.1 && Math.abs(2*y+height-vh)<0.1);
    } else if (unaligned) {
      const [width,height,x,y] = r.css;
      assert.ok(Math.abs(width-(w-15)) < 0.1 && Math.abs(x) < 0.1);
      assert.ok(y > 1 && Math.abs(2*y+height-(h-1)) < 0.1);
    }
    if (archive==="--source") assert.equal(r.dragHints,Number(timing && burst && i===0));
    assert.deepEqual(r.bounds,{w,h});
    assert.deepEqual(r.launcher,{x:79,y:h-80});
    assert.equal(r.kicks,Number(recover));
    const y = Math.round(h*.7);
    const [start,end] = r.width === sideW ? [w*3/4,w/4] : [w/4,w*3/4];
    assert.deepEqual(gestures.slice(i*4,i*4+4),[[start,y,1],[w/2,y,1],[end,y,1],[end,y,0]]);
    for (const [j,p] of r.corners.entries()) {
      assert.ok(Math.abs(p.x-(j%2?w:0))<=3 && Math.abs(p.y-(j>=2?h:0))<=3);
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
    req.on("end",()=>{
      if (!headed) {res.end();finish(JSON.parse(data));return;}
      try {finish(JSON.parse(data));res.end();}
      catch (error) {console.error(error);process.exitCode=1;res.writeHead(500);res.end();}
    });
    return;
  }
  if (boot && path==="/join" && req.method==="POST" && !joining &&
      req.headers.origin==="http://127.0.0.1:"+port) {
    joining=true;
    // Chrome may load the player only after the real patched AP script has
    // passed the delayed station association test with stubbed hardware.
    execFile("python3",["-B","-I",join(__dirname,"test_wifi_boot.py"),"--firmware",stock,
      "BootTests.test_cold_boot_delayed_wifi_join"],{timeout:10000},(err,stdout,stderr)=>{
      if (err) { console.error(stderr || err); res.writeHead(500); }
      else joined=true;
      res.end();
    });
    return;
  }
  if (!joined && path==="/player.html") {res.writeHead(503);return res.end();}
  if (path==="/pause" && req.method==="POST") {paused=true;return res.end();}
  if (wifiDrop && path==="/disconnect" && req.method==="POST") {
    dropped=true;
    phoneReady=false;
    status="";
    activeFrame=afterDrop;
    for (const socket of ws.clients) socket.terminate();
    return res.end();
  }
  if (path==="/still" && req.method==="POST") {still=true;return res.end();}
  if (path==="/zq-video-area.txt") return res.end(status);
  if (path==="/zq-video-size.txt" && warm) return res.end((automatic?[fullWidth,fullHeight,60]:[sideW,sideH,60]).map(n=>n.toString(16).padStart(8,"0")).join(" ")+"\n");
  if (path==="/zq-video-size.txt" && (otherBrowser || stalePhone))
    return res.end([fullWidth,fullHeight-2,60].map(n=>n.toString(16).padStart(8,"0")).join(" ")+"\n");
  // Stock polls this resource every 3 s. Four 404s tear down an otherwise
  // healthy control socket during the longer recovery test.
  if (path==="/offline/offline.html") return res.end("ok");
  res.setHeader("Content-Type",(path.endsWith(".js")?"text/javascript":path===css?"text/css":"text/html")+"; charset=utf-8");
  if (path==="/") return res.end((unified && !fresh ? `<script>localStorage.setItem("zq.settings",'${preferences}')</script>` : '')+
    (startupTest ? readFileSync(join(__dirname,"guest","boot-check.html"),"utf8") : '')+
    '<script>window.startupTest='+startupTest+';window.wifiDrop='+wifiDrop+';window.boot='+boot+';window.headed='+headed+'</script>'+
    '<script>window.stalePhone='+stalePhone+';window.switchPreset='+switchPreset+';window.recoverTwice='+recoverTwice+'</script>'+
    (otherBrowser || slowState ? '<script>window.slowState='+slowState+';localStorage.setItem("zq.session",JSON.stringify({w:'+
      fullWidth+',h:'+(slowState ? streamHeight : fullHeight)+'}))</script>' : '')+
    '<script>window.trimWidth='+(unaligned?15:0)+';window.trimHeight='+(unaligned?1:0)+'</script>'+
    '<iframe width="'+(switchPreset?1920:unaligned?833:sideW)+'" height="'+(switchPreset?1080:unaligned?781:sideH)+'" src="'+(startupTest?'about:blank':'/player.html')+'"></iframe>'+
    '<script>window.onunhandledrejection=e=>fetch("/done",{method:"POST",body:JSON.stringify({error:e.reason?.stack || String(e.reason)})});</script>'+
    '<script>window.automatic='+automatic+';window.pairedSide='+pairedSide+';window.sideW='+sideW+';window.sideH='+sideH+';window.sideWidth='+sideWidth+';window.dynamic='+dynamic+';window.checkWake='+checkWake+';window.checkIdle='+(timing && burst)+';window.stalledLayout='+stalledLayout+';const wait='+wait+';window.onload='+drive+';</script>');
  if (!Object.hasOwn(files,path)) {res.writeHead(404);return res.end();}
  res.end(files[path]);
});
const ws=new WebSocketServer({server,verifyClient({req}) {
  // Wi-Fi and HTTP are available before the receiver starts accepting
  // control handshakes. Exercise the real bundle's retry timers.
  if (!joined) return false;
  if (req.url.startsWith("/control") && refused < (boot ? 2 : 0)+(dropped ? 1 : 0)) {
    refused++;
    return false;
  }
  return true;
}});
ws.on("connection",(s,req)=>{
  if (req.url.startsWith("/video")) {
    videoOpens++;
    if (firstVideo == null) firstVideo = performance.now();
    else reopened ??= Math.round(performance.now()-firstVideo);
    const batch=burst?3:1;
    const interval=stress?batch*1000/60:100;
    let next=performance.now(), timer;
    function sendFrame() {
      if (s.readyState!==1 || paused) return;
      const recovered = !recoverTwice || (inits.length===3 && inits[2][1]===fullHeight);
      if ((!startupTest || phoneReady) && !still && recovered && (!switchPreset || inits.length===controls) && (!coldSocket || reopened) && (!recover || inits.at(-1)?.[1] === streamHeight) &&
          (!(wakeOnLayout || delayedInfo) || commands.length)
          && !(stalledLayout && commands.length===1 && !reopened)) {
        firstInput ??= Math.round(performance.now()-firstVideo);
        for (let i=0;i<batch;i++) s.send(activeFrame);
      }
      next=Math.max(next+interval,performance.now());
      timer=setTimeout(sendFrame,next-performance.now());
    }
    sendFrame();
    s.on("close",()=>clearTimeout(timer));
  }
  if (!req.url.startsWith("/control")) return;
  controls++;
  const openedAt = performance.now();
  const session = (state,phone_type=5)=>s.send(JSON.stringify({message_id:11,session_state:state,phone_type}));
  const info = (height,width=fullWidth)=>s.send(JSON.stringify({message_id:14,width,height,content_width:width,content_height:height}));
  const delayedState = slowState && controls===2;
  if (boot && !dropped) {
    session(3);
    setTimeout(()=>{
      readyAt=performance.now()-openedAt;
      session(4);
      info(streamHeight);
      phoneReady=true;
    },5600);
  } else if (stalePhone) setTimeout(()=>session(4,7),250);
  else if (delayedState) {
    assert.deepEqual(commands, [sideIndex]);
    commands.length = sideQueries = 0;
    setTimeout(()=>{session(4); info(streamHeight);},1000);
  } else if (warm) setTimeout(()=>session(4),800);
  else if (coldSocket) { session(3); setTimeout(()=>session(4),150); }
  else session(4);
  s.on("message",data=>{
    const m=JSON.parse(data);
    if (m.message_id===2) {
      firstInitDelay ??= performance.now()-openedAt;
      inits.push([m.width,m.height,m.fps]);
      if (boot && !dropped) return; // No geometry or pictures until the phone is ready.
      if (startupTest) phoneReady=true;
      if (recoverTwice && inits.length===2) {
        // The phone reconnects, then sends neither UPDATE_INFO nor frames.
        session(6);
        setTimeout(()=>session(4),13000);
        return;
      }
      if (switchPreset) {
        const index=profiles.findIndex(p=>p.w===m.width && p.h===m.height);
        assert.ok(index>=0,"unexpected preset dimensions");
        activeFrame=switchFrames[index];
      }
      if (dynamic) {
        activeFrame = m.width===sideW ? sideFrame : frame;
        if (inits.length>1) { session(6); session(4); }
      }
      if (recover && inits.length === 2) {
        restarted = Math.round(performance.now()-firstVideo);
        for (const state of [6,4]) s.send(JSON.stringify({message_id:11,session_state:state,phone_type:5}));
      }
      if (!delayedInfo && !delayedState) info(m.height,m.width);
    }
    const word=m.video_focus_request;
    if (m.is_touch_down!=null) gestures.push([m.touch_x,m.touch_y,m.is_touch_down]);
    if (still && m.is_touch_down===0) setTimeout(()=>{still=false;},40);
    if (m.message_id===5 && word>>>24===0x5b) {
      changes.push(word>>8&255);
    }
    if (m.message_id===5 && word>>>24===0x5a) {
      const index=word>>8&1;
      // Before recovery, native submission succeeds but no picture follows.
      if (recover && inits.length===1) {
        status=word.toString(16)+" 0000000"+index+" 00000000";
        return;
      }
      if (word & 0x800000 && index) {
        if (pairedSide) {
          sideQueries++;
          status=word.toString(16)+" 00000001 "+(commands.at(-1) ? "0000029a" : "00000398");
          return;
        }
        // The first three reads can still see the previous phone layout.
        const side=startupTest || (commands.length===1 && ++sideQueries>=4);
        const old = automatic && commands.length===1 ? (wide ? profile.side : profile.wide[0]) : 1;
        status=word.toString(16)+" 00000001 "+(side?sideWidth:old).toString(16).padStart(8,"0");
        return;
      }
      commands.push(word & 0x800000 ? 2 : index);
      if (delayedInfo && commands.length===1) info(streamHeight);
      // Fifth transition sees a stale report. Seventh succeeds locally but
      // receives no matching video configuration. Neither should clip.
      if (switchPreset || pairedSide || commands.length!==5) status=word.toString(16)+" 0000000"+index+" "+(!switchPreset && !pairedSide && commands.length===3?"fffffffe":"00000000");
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
  if (unified && !switchPreset) files["/zq-settings.js"]=files["/zq-settings.js"].replace("location.reload();",
    "window.reloadCount=(window.reloadCount||0)+1;");
  const profile=mkdtempSync(join(tmpdir(),"ownice-views-"));
  browser=spawn(process.env.CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [...(headed?[]:["--headless=new"]),"--no-first-run","--disable-background-networking","--window-size=1980,1200",
     ...(headed?["--no-default-browser-check","--disable-backgrounding-occluded-windows","--disable-renderer-backgrounding","--disable-background-timer-throttling"]:[]),
     ...(process.argv.includes("--dark")?["--force-dark-mode"]:[]),
     "--user-data-dir="+profile,"http://127.0.0.1:"+port+"/"],{stdio:"ignore"});
  browser.on("exit",()=>rmSync(profile,{recursive:true,force:true,maxRetries:3}));
  timeout=setTimeout(()=>finish({error:"Chrome timed out. Check HEVC WebCodecs support and the recorded INIT and layout commands."}),
    recoverTwice || startupTest ? 40000 : recover || switchPreset ? 30000 : timing && burst ? 21000 : 18000);
});
