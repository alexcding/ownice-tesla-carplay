// Local adapter simulation. Requires Node, ws, ffmpeg with libx265, and HEVC-capable Chrome.
// NODE_PATH=/path/to/node_modules node tools/test_hevc_browser.cjs
const {WebSocketServer} = require("ws");
const {createServer} = require("node:http");
const {execFileSync, spawn} = require("node:child_process");
const {readFileSync, mkdtempSync, rmSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const assert = require("node:assert/strict");
const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const interactive = process.argv.includes("--serve");
const baseline = process.argv.includes("--oc15");
const settings = (baseline
  ? execFileSync("git", ["show","2.9.11-oc15:player/zq-settings.js"], {encoding:"utf8",cwd:__dirname})
  : readFileSync(join(__dirname, "../player/zq-settings.js"), "utf8"))
  .replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;");
// Compare the settings and decoder from the same revision.
const worker = baseline
  ? execFileSync("git", ["show","2.9.11-oc15:player/worker.js"], {cwd:__dirname})
  : readFileSync(join(__dirname, "../player/worker.js"));
const pair = execFileSync("ffmpeg", ["-loglevel","error","-f","lavfi","-i","testsrc2=size=640x360",
  "-frames:v","2","-c:v","libx265","-x265-params","log-level=error:bframes=0:aud=1","-f","hevc","pipe:1"]);
const split = pair.indexOf(Buffer.from([0,0,1,35 << 1,1]), 4);
assert.ok(split > 4, "missing second HEVC access unit delimiter");
const frame = pair.subarray(0, split);
const delta = pair.subarray(split);
const avc = execFileSync("ffmpeg", ["-loglevel","error","-f","lavfi","-i","testsrc2=size=640x360",
  "-frames:v","1","-c:v","libx264","-tune","zerolatency","-f","h264","pipe:1"]);
const cases = ["fast", "late", "silent", "reconnect"];
if (!baseline) cases.push("delta","reopen");
// Stand in for the bundle's worker routing and resize INIT debounce.
function simulate(name) {
  const run = crypto.randomUUID();
  const result = {name, kicks: [], errors: []};
  const ms = () => Math.round(performance.now());
  window.onerror = message => result.errors.push(message);
  const z = window.__zq;
  Promise.resolve(z.hevcReady).then(() => {
    result.ready = ms();
    result.mode = z.mode;
    const ctrl = new WebSocket("ws://" + location.host + "/control/" + name + "/" + run);
    let socket;
    const worker = new Worker("/worker.js");
    const canvas = document.querySelector("canvas").transferControlToOffscreen();
    worker.postMessage({id:"InitRenderer", canvas}, [canvas]);
    worker.onmessage = ({data:d}) => {
      if (d.id === "stats") z.stats = d;
      if (d.id === "ws") z.onWorkerSocket(d);
      if (d.id === "render") {
        socket.zqPainted = true;
        result.render ??= ms();
      }
      if (d.id === "resync") {
        if (!["silent","reopen"].includes(name) || result.retry) result.errors.push("unexpected resync");
        result.retry = ms();
        socket.close();
        openVideo();
      }
    };
    function openVideo() {
      socket = z.videoSocket("ws://" + location.host + "/video/" + name + "/" + run, worker, () => {
        ctrl.send(JSON.stringify({message_id:5, video_focus_request:0}));
        result.requests = (result.requests || 0) + 1;
        return true;
      });
      socket.onopen = () => result.open ??= ms();
      socket.onmessage = () => result.input ??= ms();
    }
    ctrl.onmessage = ({data}) => {
      if (JSON.parse(data).session_state !== 4 || result.start != null) return;
      result.start = ms();
      z.initSize(640,360);
      openVideo();
    };
    addEventListener("resize", e => {
      if (e.isTrusted) return;
      result.kicks.push(ms());
      setTimeout(() => ctrl.send(JSON.stringify(z.initSize(640,360))), e.zqRecovery ? 0 : 500);
    });
  });
  const status = document.querySelector("output");
  const timer = setInterval(() => {
    const state = result.errors[0] || (result.mode === 1 ? "HEVC unavailable" :
      result.render ? "First frame " + result.render + " ms" :
      result.input ? "Decoding" : result.kicks.length ? "Restarting" :
      result.open ? "Waiting for video" : "Connecting");
    status.textContent = state + " · " + result.kicks.length + " restarts";
    if (ms() > 11500) clearInterval(timer);
  }, 100);
  if (window.simInteractive) return;
  setTimeout(() => fetch("/result", {method:"POST", body:JSON.stringify(result)}), 11500);
}
const results = [];
const server = createServer((req,res) => {
  if (!interactive && req.url === "/result") {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", () => {
      res.end();
      const data = JSON.parse(body);
      console.log(data);
      results.push(data);
      if (results.length === cases.length) finish();
    });
    return;
  }
  const name = req.url.slice(1);
  if (req.url === "/worker.js" || req.url === "/settings.js") {
    res.setHeader("Content-Type","text/javascript");
    return res.end(req.url === "/worker.js" ? worker : settings.replace("9002|9112","9002|"+server.address().port));
  }
  res.setHeader("Content-Type","text/html");
  if (req.url === "/") return res.end(`<!doctype html><meta charset="utf-8">
    <title>Ownice · HEVC simulator</title>
    <style>body{background:#10151d;color:#f5f8ff;font:15px system-ui;margin:4vh auto;width:min(94%,1000px)}
    h1{font-size:26px;margin:0}p{color:#adc1d8}main{display:grid;grid-template-columns:1fr 1fr;gap:16px}
    iframe{width:100%;height:clamp(214px,35vh,350px);border:0;border-radius:15px;background:#1b2533}
    button{float:right;background:#b3f3df;border:none;border-radius:20px;font:600 14px system-ui;padding:10px 18px;cursor:pointer}</style>
    <button onclick="location.reload()">Run again</button><h1>HEVC connection simulator</h1>
    <p>Local WebSockets · 640 × 360 test pattern · Timed from each page load to worker draw</p>
    <main>${cases.map(c => '<iframe title="'+c+'" src="/'+c+'"></iframe>').join("")}</main>
    <p>Simulated restart returns video immediately after recovery INIT. Wi-Fi and phone negotiation are excluded.</p>`);
  if (!cases.includes(name)) return res.end();
  const labels = {fast:"Immediate video",late:"Late video · 4.7 s",silent:"Silent until restart",reconnect:"Phone reconnect · video at 8 s",
    reopen:"Silent until socket reopen",delta:"Late delta · waiting for a fresh keyframe"};
  res.end(`<!doctype html><meta charset="utf-8"><style>body{font:16px system-ui;color:white;margin:14px}
    canvas{display:block;width:100%;height:calc(100vh - 94px);background:#0b1017;object-fit:contain;margin:8px 0}
    output{color:#9be9cf;font-size:14px}</style><b>${labels[name]}</b><canvas></canvas><output>Starting</output>
    <script>window.simInteractive=${interactive};`+'localStorage.setItem("zq.settings",JSON.stringify({vmode:2}))</script>'+
    '<script src="/settings.js"></script><script>('+simulate+')("'+name+'")</script>');
});
const ws = new WebSocketServer({server});
const videos = new Map(), waiting = new Set();
function play(socket, picture = frame) {
  for (let i=0; i<6; i++) setTimeout(() => socket.send(picture), i*40);
}
ws.on("connection", (socket,req) => {
  const [,type,name,run] = req.url.split("?")[0].split("/");
  if ((!cases.includes(name) && name !== "avc" && name !== "retry") || !run) return socket.close();
  if (type === "audio") return;
  if (type === "control") {
    const state = n => socket.send(JSON.stringify({message_id:11,session_state:n,phone_type:5}));
    state(4);
    if (name === "reconnect") {
      setTimeout(() => state(6), 1000);
      setTimeout(() => state(4), 2000);
    }
    socket.on("message", bytes => {
      let size;
      try { size = JSON.parse(bytes); } catch { return; }
      if (size.message_id != null) {
        // The screen becomes ready after the two initial requests. A lone
        // predictive picture cannot decode until another request succeeds.
        if (name === "delta" && size.message_id === 5 && videos.get(run)?.sentDelta) {
          play(videos.get(run));
        }
        // Model a lost first keyframe. Ignore socket-open focus requests,
        // release the first frame only for a later acquisition on this session.
        if (name === "retry" && size.message_id === 5 && size.video_focus_request === 0 &&
            performance.now() - socket.initTime >= 600 && videos.has(run)) {
          play(videos.get(run));
        }
        if (size.message_id !== 2) return;
        socket.initTime ??= performance.now();
        if (name === "fast") socket.send(JSON.stringify({message_id:14,
          width:640, height:360, content_width:640, content_height:360}));
        const requested = size.width + "x" + size.height;
        if (socket.initialSize && socket.initialSize !== requested && videos.has(run)) play(videos.get(run));
        socket.initialSize = requested;
        return;
      }
      if (videos.has(run) && (size.h !== 360 || size.w !== 640)) play(videos.get(run));
    });
  } else {
    videos.set(run,socket);
    socket.on("close", () => { if (videos.get(run)===socket) videos.delete(run); });
    if (name==="reopen") {
      if (waiting.delete(run)) return play(socket);
      waiting.add(run);
    }
    if (name === "avc") return play(socket,avc);
    if (name === "delta") setTimeout(() => {
      socket.sentDelta = true;
      socket.send(delta);
    }, 2800);
    const delay = {fast:0, late:4700, reconnect:8000}[name];
    if (delay != null) setTimeout(() => play(socket), delay);
  }
});
let browser, timeout;
function finish() {
  clearTimeout(timeout);
  browser.kill();
  for (const socket of ws.clients) socket.terminate();
  server.close();
  server.closeAllConnections();
  assert.equal(results.length,cases.length);
  for (const r of results) {
    assert.equal(r.mode,2,"Chrome needs HEVC WebCodecs support");
    assert.deepEqual(r.errors,[]);
    assert.ok(r.render >= r.input && r.input >= r.open, r.name + " never drew a picture");
    if (r.name === "delta") {
      assert.equal(r.requests, 3);
      assert.ok(r.render - r.input < 1250);
    }
    assert.equal(r.kicks.length, r.name === "silent" ? 1 : 0);
    if (r.name === "reopen") {
      assert.ok(r.retry-r.open>=4999 && r.render-r.retry<1200);
    }
    if (r.name === "silent") {
      const wait = r.kicks[0] - r.open;
      assert.ok(baseline ? wait >= 7999 && wait < 10500 : wait >= 6249 && wait < 7250, "unexpected recovery delay " + wait);
    }
  }
}
server.listen(interactive ? 9112 : 0,"127.0.0.1", () => {
  if (interactive) return console.log("http://127.0.0.1:9112/");
  const profile = mkdtempSync(join(tmpdir(),"ownice-browser-"));
  browser = spawn(chrome, ["--headless=new","--no-first-run","--disable-background-networking",
    "--user-data-dir="+profile,"http://127.0.0.1:"+server.address().port+"/"], {stdio:"ignore"});
  browser.on("exit", () => rmSync(profile,{recursive:true,force:true,maxRetries:3}));
  timeout = setTimeout(finish,20000);
});
