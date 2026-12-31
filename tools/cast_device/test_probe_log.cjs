// Storage and wire contract only. These assertions make no claims about a car's audio hardware.
const assert=require("node:assert/strict"),fs=require("node:fs");
const code=fs.readFileSync(__dirname+"/probe_log.js","utf8");
const key="ownice.audio.field.v2",old="ownice.audio.pendingEvents.v1";
function store(){
  const data=new Map();
  return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
const local=store(),tab=store();
const at=Date.now(),entry={At:at,Chromium:155,Kind:"format",Values:[48000,6,1,0,1]};
tab.setItem(old,JSON.stringify([entry,{...entry,Kind:"bogus"}]));
function start(storage,session,online=false){
  const nodes={},timer=[],sent=[];
  const select=k=>nodes[k]??={hidden:true,dataset:{},setAttribute(){}};
  const win={localStorage:storage,sessionStorage:session,addEventListener(){}};
  class Transport{
    closed=new Promise(()=>{});
    async createBidirectionalStream(){
      return {writable:{getWriter:()=>({write:b=>sent.push(JSON.parse(new TextDecoder().decode(b)))})},
        readable:{pipeThrough:()=>({getReader:()=>({read:async()=>({value:"saved\n"})})})}};
    }
  }
  if(online)Object.assign(win,{WebTransport:Transport,TextDecoderStream});
  const api={$:select,window:win,location:{origin:"https://www.zbox.link"},navigator:{userAgent:"Chrome/155"},
    WebTransport:Transport,localStorage:storage,sessionStorage:session,setTimeout:fn=>timer.push(fn),
    clearTimeout(){},setInterval(){},scrollbar:{refresh(){}},
    fetch:async()=>({ok:true,json:async()=>({sha256:"0".repeat(64),expires:Date.now()/1000+60})})};
  const record=new Function(...Object.keys(api),code+"\nreturn probeLog;")(...Object.values(api));
  record("view",0,0);
  select("#ac-backup-toggle").onclick();
  assert.match(select("#ac-backup").textContent,/48 kHz 6ch FLAC stream 24-bit/);
  return {record,field:select("#ac-saved"),timer,sent};
}
(async()=>{
  const a=start(local,tab);
  assert.equal(tab.getItem(old),null);
  assert.match(a.field.textContent,/Saved on display · 2 pending/);
  const b=start(local,store(),true);
  await b.timer.shift()();
  assert.deepEqual(b.sent[0][0],entry);
  assert.match(b.field.textContent,/Saved on adapter/);
  assert.ok(JSON.parse(local.getItem(key)).every(e=>e.sent));
  const c=start(local,store(),true);
  await c.timer.shift()();
  assert.ok(c.sent.flat().every(e=>e.Kind!=="format"));
  const fail=store();fail.setItem=()=>{throw Error("Quota")};
  const next=store();next.setItem(old,JSON.stringify([entry]));
  assert.match(start(fail,next).field.textContent,/This tab only/);
  assert.ok(next.getItem(old));
  console.log("Legacy import, offline storage, reopening, numeric wire data, ack, history and blocked storage passed");
})().catch(e=>{console.error(e);process.exitCode=1});
