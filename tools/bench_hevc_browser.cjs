// Exercise the real worker with a local 1080p60 HEVC source. Requires Chrome,
// ffmpeg with libx265, and ws. No device, accounts or live traffic involved.
// Measures canvas submissions. A display refresh is not observable here.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {existsSync, mkdtempSync, readFileSync, rmSync} = require("node:fs");
const {createServer} = require("node:http");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {WebSocketServer} = require("ws");

const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const worker = readFileSync(join(__dirname, "../player/worker.js"), "utf8");
const fps = 60, count = 360;
const clip = execFileSync("ffmpeg", ["-loglevel","error","-f","lavfi","-i","testsrc2=size=1920x1080:rate=60",
  "-frames:v","120","-c:v","libx265","-preset","ultrafast","-b:v","17M","-tune","zerolatency",
  "-x265-params","log-level=error:bframes=0:aud=1","-f","hevc","pipe:1"], {maxBuffer:32<<20});
const aud = Buffer.from([0,0,1,35<<1,1]);
const starts = [];
for (let i=clip.indexOf(aud); i>=0; i=clip.indexOf(aud,i+aud.length)) {
  starts.push(i>0 && clip[i-1]===0 ? i-1 : i);
}
assert.equal(starts.length,120);
assert.equal(starts[0],0);
const frames = starts.map((at,i)=>clip.subarray(at,starts[i+1]));

// Test-only instrumentation in the worker. No pixel readback or per-frame IPC.
function measure(limit) {
  const times = [], decode = [], drawMs = [];
  const before = onDecoded, submit = draw;
  onDecoded = frame => {
    decode.push(performance.now()-arrivals.get(frame.timestamp));
    before(frame);
  };
  draw = (...args) => {
    const start = performance.now();
    submit(...args);
    const end = performance.now();
    times.push(end);
    drawMs.push(end-start);
    if (times.length===limit) {
      const p95 = a=>a.sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];
      const gaps = times.slice(1).map((t,i)=>t-times[i]);
      self.postMessage({id:"done", codec, tuned, size:[canvas.width,canvas.height], frames:times.length,
        fps:1000*gaps.length/(end-times[0]), gapP95:p95(gaps), decodeP95:p95(decode), drawP95:p95(drawMs),
        resyncs:stats.resyncs, dropped:stats.dropped});
    }
  };
}
function simulate() {
  const w = new Worker("/worker.js");
  const canvas = document.querySelector("canvas").transferControlToOffscreen();
  w.onmessage = ({data}) => {
    if (data.id==="done" || data.id==="resync") fetch("/result",{method:"POST",body:JSON.stringify(data)});
  };
  w.postMessage({id:"InitRenderer",canvas},[canvas]);
  w.postMessage({id:"WsOpen",sock:1,url:"ws://"+location.host+"/video"});
}

const server = createServer((req,res)=>{
  if (req.url==="/worker.js") {
    res.setHeader("Content-Type","text/javascript");
    return res.end(worker+"\n;("+measure+")("+count+");");
  }
  if (req.url==="/result" && req.method==="POST") {
    let body="";
    req.on("data",chunk=>body+=chunk);
    req.on("end",()=>{
      res.end();
      result=JSON.parse(body);
    });
    return;
  }
  if (req.url!=="/") return res.writeHead(404).end();
  res.end('<!doctype html><canvas></canvas><script>('+simulate+')()</script>');
});
let result, sent=0;
const ws = new WebSocketServer({server,path:"/video"});
ws.on("connection",socket=>{
  const start = performance.now();
  function send() {
    if (socket.readyState!==1) return;
    socket.send(frames[sent++%frames.length]);
    if (sent<count) setTimeout(send, start+sent*1000/fps-performance.now());
  }
  send();
});
server.listen(0,"127.0.0.1",()=>{
  const profile = mkdtempSync(join(tmpdir(),"ownice-decode-"));
  const trace = join(profile,"media.json");
  const browser = spawn(chrome,["--headless=new","--window-size=1920,1080","--no-first-run",
    "--disable-background-networking","--user-data-dir="+profile,"--trace-startup=media,disabled-by-default-media",
    "--trace-startup-duration=8","--trace-startup-format=json","--trace-startup-file="+trace,
    "http://127.0.0.1:"+server.address().port+"/"],{stdio:"ignore"});
  const timeout = setTimeout(()=>browser.kill(),18000);
  const poll = setInterval(()=>{
    if (result && existsSync(trace)) {
      clearInterval(poll);
      setTimeout(()=>browser.kill(),500).unref();
    }
  },250);
  browser.on("error",err=>console.error(err.message));
  browser.on("close",()=>{
    clearInterval(poll);
    clearTimeout(timeout);
    for (const socket of ws.clients) socket.terminate();
    server.close();
    server.closeAllConnections();
    try {
      console.log({sent,mbps:clip.length*8*fps/frames.length/1e6,...result});
      assert.equal(result?.frames,count);
      assert.equal(result.resyncs,0);
      assert.equal(result.dropped,0);
      assert.deepEqual(result.size,[1920,1080]);
      const events = JSON.parse(readFileSync(trace,"utf8")).traceEvents;
      const decoders = new Set(events.map(e=>e.args?.decoder).filter(d=>typeof d==="string"));
      const output = events.filter(e=>e.name==="MojoVideoDecoderService::OnDecoderOutput");
      const shared = output.filter(e=>e.args?.video_frame?.includes("shared_image: {"));
      console.log({decoders:[...decoders],traced:output.length,sharedImages:shared.length});
    } finally {
      rmSync(profile,{recursive:true,force:true,maxRetries:3});
    }
  });
});
