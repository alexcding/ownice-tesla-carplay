// Virtual time isolates the worker from the browser compositor and decoder.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(process.argv[2] || new URL("../player/worker.js", import.meta.url), "utf8");
function run(input, {reset, queued=false, smooth=false, hevc=true, resetId="ResetRenderer", dragAt=[], touchAt=[], early=false, generation=0}={}) {
  const timers = new Map(), drawn = [], closed = [], notes = [];
  let time = 0, sequence = 0, listener;
  const context = vm.createContext({
    performance: {now:()=>time}, URLSearchParams, setInterval(){},
    setTimeout(fn,ms) {timers.set(++sequence, {fn, at: time + ms}); return sequence;},
    clearTimeout(id) {timers.delete(id);}, WebSocket:{OPEN:1},
    self:{location:{search:smooth?"?smooth=1":""}, postMessage(m){notes.push(m);},addEventListener(_,fn){listener=fn;}},
    paint(frame){drawn.push([frame.timestamp,time]);},
  });
  vm.runInContext(source, context);
  vm.runInContext('hevc='+hevc+'; canvas={}; ctx={drawImage:paint,clearRect(){}}; decoder={decodeQueueSize: '+Number(queued)+',close(){}}',context);
  function advance(now) {
    for (const [id,timer] of timers) if (timer.at<=now) {
      time = timer.at; timers.delete(id); timer.fn();
    }
    time=now;
  }
  for (const [i,t] of input.entries()) {
    advance(t);
    if (touchAt.includes(i)) listener({data:{id:"Touch",generation}});
    if (dragAt.includes(i)) listener({data:{id:"Drag",generation,early}});
    context.frame = {timestamp:i,close:()=>closed.push(i)};
    vm.runInContext("arrivals.set(frame.timestamp,performance.now()); onDecoded(frame)",context);
    if (reset===i) {
      listener({data:{id:resetId, generation:7}});
      assert.equal(timers.size,0);
    }
    assert.ok(timers.size<=(hevc?2:6));
  }
  advance(time+(smooth?250:50));
  assert.deepEqual(closed,input.map((_,i)=>i));
  return {drawn,context,listener,notes};
}
const series=Array.from({length:360},(_,i)=>i*1000/60);
const startup = run(series.slice(0,60));
assert.equal(startup.drawn.length,60);
const renders = notes => notes.filter(n=>n.id==="render").map(n=>n.generation);
assert.deepEqual(renders(startup.notes), [0,0,0,0]);
// The first frame after a reset still wakes the page immediately, even
// inside the throttle interval and with no subsequent video.
assert.deepEqual(renders(run([0,20],{reset:0}).notes), [0,7]);
for(const times of [series,[0,33,66,99,600,800], [0,1,2,4,5,300]]) {
  const {drawn}=run(times,{queued:times.length===6});
  assert.deepEqual(drawn.map(d=>d[1]),times);
}
const input=series.map((t,i)=>i%2?t-12:t);
const {drawn}=run(input);
const output=drawn.map(d=>d[1]);
assert.deepEqual(drawn.map(d=>d[0]),series.map((_,i)=>i));
const meanError = ts => ts.slice(1).reduce((s,t,i)=>s+Math.abs(t-ts[i]-1000/60),0)/(ts.length-1);
const waits=output.map((t,i)=>t-input[i]);
assert.ok(Math.max(...waits)<=12.001);
assert.ok(meanError(output)<meanError(input)*.3);
console.log('Synthetic alternating early frames, 60 fps', {inputErrorMs:meanError(input),
  outputErrorMs:meanError(output),meanHoldMs:waits.reduce((a,b)=>a+b)/waits.length,frames:output.length});
assert.deepEqual(run([0,2,3,4,6,600]).drawn.map(d=>d[0]),[0,1,2,3,4,5]);
assert.deepEqual(run([0,2,3],{reset:1}).drawn,[[0,0],[2,3]]);
// Real receivers can deliver three pictures in a single Wi-Fi burst.
// A stale Smooth preference must have no effect on native HEVC.
const triples = series.map((_,i)=>Math.floor(i/3)*50);
const spaced = run(triples).drawn;
assert.deepEqual(run(triples,{smooth:true}).drawn,spaced);
assert.deepEqual(spaced.map(d=>d[0]),series.map((_,i)=>i));
assert.ok(spaced.every(([i,t])=> t>=triples[i] && t-triples[i]<=24.001));
assert.ok(spaced.every(([,t],i)=>!i || (t-spaced[i-1][1]>=7 && t-spaced[i-1][1]<27)));
const settled = [0,1,2,...series.slice(1,40).map(t=>t+2)];
assert.equal(run(settled).drawn.at(-1)[1],settled.at(-1));
// A 60 Hz sender with 3 ms of alternating transport jitter never
// satisfies the narrow 2 ms test. Do not keep the initial burst's hold.
const recovering = [0,1,2,...series.slice(1,61).map((t,i)=>2+t+(i%2?0:3))];
const recovered = run(recovering).drawn;
assert.deepEqual(recovered.map(([i])=>i),recovering.map((_,i)=>i));
assert.ok(recovered.slice(-30).every(([i,t])=>t-recovering[i]<4));
assert.ok(recovered.every(([,t],i)=>!i || t-recovered[i-1][1]<21));
assert.deepEqual(run([0,1,2,300]).drawn.at(-1),[3,300]);
// Only coalesce already-decoded pictures in the same interactive slot.
// The newest frame inherits the original deadline, even under continuous load.
const dragInput = [0,1,2,19,36,250,251,252,269];
const normal = run(dragInput).drawn;
const direct = run(dragInput,{touchAt:[0]}).drawn;
assert.deepEqual(direct.slice(0,4),[[0,0],[2,9],[3,21],[4,36]]);
assert.deepEqual(direct.slice(4),normal.slice(5));
assert.deepEqual(run(dragInput,{dragAt:[2]}).drawn.slice(0,2),[[0,0],[2,10]]);
assert.deepEqual(run([0,1,2,3],{touchAt:[3]}).drawn,[[0,0],[3,11]]);
assert.deepEqual(run([0,1,2,3,4,5,6,7,8,9],{touchAt:[0]}).drawn,[[0,0],[8,8],[9,17]]);
for(const hint of ["touchAt","dragAt"]) {
  const opts = {[hint]:[0]};
  assert.deepEqual(run(dragInput,{...opts,generation:1}).drawn,normal);
  assert.deepEqual(run(dragInput,{...opts,reset:0}).drawn,run(dragInput,{reset:0}).drawn);
  assert.deepEqual(run(series,{[hint]:[0,5,10]}).drawn,run(series).drawn);
  assert.deepEqual(run(dragInput,{...opts,hevc:false,smooth:true}).drawn,
    run(dragInput,{hevc:false,smooth:true}).drawn);
}
const short = [0,1,2,19,125,126,127,144];
assert.deepEqual(run(short,{dragAt:[0], early:true}).drawn.slice(-4),run(short).drawn.slice(-4));
assert.deepEqual(run(short,{dragAt:[0], early:true,touchAt:[3]}).drawn.slice(-3),[[4,125],[6,134],[7,146]]);
assert.equal(run([0,1,2,3,4,5,6,7,8],{hevc:false,smooth:true}).drawn.length,9);
for (const resetId of ["ResetRenderer", "ClearBuffer"]) {
  assert.deepEqual(run([0,1,2,3],{reset:2,resetId}).drawn,[[0,0],[3,3]]);
  const options = {hevc:false,smooth:true,reset:1,resetId};
  const silent = run([0,10], options);
  assert.deepEqual(silent.drawn, []);
  assert.ok(!silent.notes.some(n => n.id === "render"));
  const fresh = run([0,10,20], options);
  assert.deepEqual(fresh.drawn.map(([stamp])=>stamp),[2]);
  assert.deepEqual(fresh.notes.filter(n=>n.id==="render").map(n=>n.generation),[7]);
}
const {context,listener,notes}=run([10000]);
vm.runInContext("socketId=3;socket={readyState:1};lastData=9800",context);
const retry = sock=>listener({data:{id:"RetryVideo",sock}});
retry(3);
vm.runInContext("lastData=0",context);
retry(2);
assert.ok(!notes.some(m=>m.id==="resync"));
retry(3);
assert.equal(notes.filter(m=>m.id==="resync").length,1);

{
  const test = run([10000]);
  vm.runInContext("socketId=4;socket={readyState:1};lastData=9900;canvas.width=1920;canvas.height=1080",test.context);
  test.listener({data:{id:"UpdateFrame",w:1168,h:1080}});
  const check = overrides=>test.listener({data:{
    id:"RetryLayout", generation:0, sock:4, w:1168, h:1080, ...overrides,
  }});
  check(); // recent input
  vm.runInContext("lastData=0",test.context);
  check({generation:1});
  check({sock:3});
  check({w:1920});
  vm.runInContext("canvas.width=1168",test.context);
  check(); // correct size, still picture
  assert.ok(!test.notes.some(m=>m.id==="resync"));
  vm.runInContext("canvas.width=1920",test.context);
  check();
  assert.equal(test.notes.filter(m=>m.id==="resync").length,1);
}

// A full 64-bit timestamp must retain small deltas across a low-word wrap.
const picture = Buffer.from([0,0,0,1,2,1,0x80]);
for (let i=0; i<=40; i++) {
  const hex = (0x12345678ffffffffn + BigInt(i*16667)).toString(16);
  const us=((0xffffffff+i*16667)>>>0).toString(16).padStart(8,"0");
  context.packet = new Uint8Array(Buffer.concat([picture,Buffer.from([0,0,0,1,80,1,5,40]),
    Buffer.from("ownice-zq-time02"+hex+us), Buffer.from([128])]));
  const result = vm.runInContext("removeTiming(packet,"+(i*16.667)+")",context);
  assert.deepEqual(Buffer.from(result),picture);
}
assert.match(vm.runInContext("screenTiming()",context),/16667\/16667 .*1000.0 ticks\/ms/);
assert.match(vm.runInContext("screenTiming()",context),/Receiver 60.0 fps .*transit change 0 ms/);
// Identical total durations can hide a late frame followed by a burst.
// Compare each gap to the matching receiver interval, including the
// opposite case where the browser catches up after a slow conversion.
vm.runInContext(`
  tickGaps.splice(0, tickGaps.length, [41,41,41], [16,40,16], [40,16,40],
    ...Array.from({length:5},()=>[16,16,16]));
`,context);
assert.match(vm.runInContext("screenTiming()",context),
  /transit change 0 ms\nInput gaps .*also at receiver 1 .*only after receiver 1/);
vm.runInContext("tickGaps[0][2]=NaN",context);
assert.doesNotMatch(vm.runInContext("screenTiming()",context),/Input gaps|Receiver/);
vm.runInContext("removeTiming(packet,1100)",context);
assert.equal(vm.runInContext("screenTiming()",context),"", "no stale summary after a pause");
for (const offset of [0,3,4,5,6,7,8,23,24,39,40,47,48]) {
  const damaged = context.packet.slice();
  damaged[picture.length+offset] = 255;
  context.bad = damaged;
  assert.equal(vm.runInContext("removeTiming(bad,1000)",context),damaged);
}
