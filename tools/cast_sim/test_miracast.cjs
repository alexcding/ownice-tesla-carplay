// Exercise the interactive protocol without a browser, QEMU or network listeners.
const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {setTimeout:delay,setImmediate:flush}=require("node:timers/promises");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
const live=require("./live.cjs");

function harness(t,{timeout=1000,support=()=>true,omit,empty=false}={}) {
  const cleanup=[],workers=[],streams=[],connections=[],messages=[];
  t.after(()=>{while(cleanup.length) cleanup.pop()()});
  const connect=live({tracks:{},mirrorCodec:"hevc",ts:"hevc",h264:"h264",cleanup,connectTimeout:timeout,
    async sendMirror(ts,release,loss,codec,signal) {
      assert.equal(ts,codec);
      streams.push(codec);
      if(!empty) await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
    }
  });
  const media=new EventEmitter();
  function attach(url) {
    const {pathname,search}=new URL(url);
    const socket=new EventEmitter();
    socket.readyState=1;
    socket.close=()=>{
      if(socket.readyState!==1) return;
      socket.readyState=3;
      socket.emit("close");
    };
    connections.push(socket);
    if(pathname!==omit) connect(socket,pathname,pathname+search);
    return socket;
  }
  const page={
    location:{host:"localhost:29305",port:29305,search:""},
    VideoDecoder:{async isConfigSupported({codec}){return {supported:await support(codec)}}},
    document:{body:{append(){}},createElement(){return {dataset:{},style:{},remove(){},
      addEventListener(){},getContext(){},transferControlToOffscreen(){return {}}}}},
    WebSocket:class {
      constructor() {
        this.readyState=1;
        media.readyState=1;
        media.send=data=>{messages.push(data);this.onmessage({data})};
        connect(media,"/media");
      }
      addEventListener(){}
      send(data){media.emit("message",data)}
    },
    Worker:class {
      constructor(){workers.push(this)}
      postMessage(m){if(m.id==="WsOpen") this.socket=attach(m.url)}
      terminate(){this.socket?.close()}
      emit(data){this.onmessage({data})}
    },
    createAudio(){return {focus(){},carStatus(){return "AAC"},mirror(name,ready,end,query){
      return attach("ws://localhost/"+name+"-audio"+query);
    }}},
    mountReceiverSettings(){return {dismiss(){}}},
    performance,requestAnimationFrame:fn=>fn(),setInterval(){},fetch:()=>new Promise(()=>{})
  };
  page.window=page;
  vm.runInNewContext(readFileSync(__dirname+"/overlay.js","utf8")+'\nbrowserMedia("",false,true)',page);
  const select=async source=>{page.sim.switchTo(source);await flush()};
  return {select,sim:page.sim,workers,streams,connections,messages,attach,media};
}

for(const omit of ["/mirror","/mirror-audio"]) test("timeout with missing "+omit,async t=>{
  const h=harness(t,{omit,timeout:25});
  await h.select("car");
  await h.select("miracast");
  await delay(60);
  assert.equal(h.sim.mode,"car");
  assert.match(h.sim.status(),/timed out/);
  assert.ok(h.connections.every(s=>s.readyState===3));
  assert.deepEqual(h.streams,[]);
});

test("early disconnect permits immediate retry and rejects stale sockets and events",async t=>{
  const h=harness(t);
  await h.select("miracast");
  h.connections[0].close();
  assert.match(h.sim.status(),/disconnected/);
  await h.select("miracast");
  assert.deepEqual(h.streams,["hevc","hevc"]);
  assert.equal(h.attach("ws://localhost/mirror?session=1").readyState,3);
  h.media.emit("message",JSON.stringify({mirror:1,event:"unsupported"}));
  assert.equal(h.sim.mode,"miracast");
  assert.equal(h.workers.length,2);
  await h.select("stop");
  assert.equal(h.sim.mode,"home");
});

test("HEVC capability refusal negotiates AVC before opening media sockets",async t=>{
  const h=harness(t,{support:codec=>codec.startsWith("avc1")});
  await h.select("miracast");
  assert.deepEqual(h.streams,["h264"]);
  assert.equal(h.connections.length,2);
});

test("worker HEVC refusal retries once and rendered AVC survives the startup timeout",async t=>{
  const h=harness(t,{timeout:40});
  await h.select("car");
  await h.select("miracast");
  h.workers[0].emit({id:"stats",hevcUnsupported:true});
  await flush();
  assert.deepEqual(h.streams,["hevc","h264"]);
  h.workers[1].emit({id:"stats",codec:"avc1.64001f"});
  h.workers[1].emit({id:"render"});
  await delay(70);
  assert.match(h.sim.status(),/H\.264/);
  await h.select("stop");
  assert.equal(h.sim.mode,"car");
});

test("both codecs rejected leaves a visible decoder error",async t=>{
  const h=harness(t,{support:()=>false});
  await h.select("miracast");
  assert.equal(h.sim.mode,"home");
  assert.match(h.sim.status(),/decoded/);
  assert.deepEqual(h.streams,[]);
  assert.equal(h.messages.filter(m=>m.startsWith("miracast:")).length,2);
});

test("no picture on either stream ends the retry and restores CarPlay",async t=>{
  const h=harness(t,{empty:true});
  await h.select("car");
  await h.select("miracast");
  await delay(350);
  assert.deepEqual(h.streams,["hevc","h264"]);
  assert.equal(h.sim.mode,"car");
  assert.match(h.sim.status(),/decoded/);
});
