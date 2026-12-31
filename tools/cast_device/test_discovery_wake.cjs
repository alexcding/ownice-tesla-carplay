// Use the actual packaged discovery closure with deterministic time and no network.
const fs=require("node:fs"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2],"utf8");
const source=html.slice(html.indexOf("// Do not contact the local service"),html.indexOf("// Log only known state names"));
const events={},timers=new Map();
const listen=(name,fn)=>events[name]=fn;
const window={WebTransport:true,isSecureContext:true,addEventListener:listen};
const document={hidden:false,createElement:()=>({style:{},append(){}}),addEventListener:listen};
let count=0,online=false;
const fetch=async()=>{count++;return {ok:online,json:async()=>({sha256:"a".repeat(64),
  expires:Date.now()/1000+60|0,unified:true,youtube:true})}};
const api=Function("window","document","fetch","setTimeout","clearTimeout",`
  const location={hostname:"www.zbox.link"},$=()=>({append(){}}),update=()=>{};
  const selection={options:[],querySelector:()=>({})};
  let changing=false,localMode="",pendingCast="auto";
  ${source}
  return {network,mode(value){localMode=value;pendingCast=""},pending:()=>pendingCast};
`)(window,document,fetch,(fn,delay)=>{timers.set(fn,delay);return fn},id=>timers.delete(id));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  await flush();
  for(let i=0;i<25;i++){
    assert.equal(timers.size,1);
    const [[fn,delay]]=timers;
    assert.equal(delay,Math.min(48000,3000*2**i));
    timers.delete(fn);
    await fn();
  }
  document.hidden=true;events.visibilitychange();events.online();
  assert.equal(timers.size,0);
  online=true;document.hidden=false;events.visibilitychange();events.online();events.pageshow();
  await flush();
  assert.equal(count,27);
  for(const mode of ["dlna","cast","youtube","auto",""]){
    api.mode(mode);
    events.pagehide();events.online();
    assert.equal(api.pending(),mode);
    assert.equal(timers.size,0);
    events.pageshow();await flush();
    assert.equal(api.pending(),mode);
    assert.equal(timers.size,0);
  }
  api.mode("dlna");
  api.network.disconnect("lost");
  assert.equal(api.pending(),"dlna");
  events.online();await flush();
  assert.equal(timers.size,0);
  console.log("Discovery backoff, wake, single flight, selection and Off passed");
})().catch(error=>{console.error(error);process.exitCode=1});
