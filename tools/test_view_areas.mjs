// Interrupt a real area transition between sending Full and reading its status.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../player/view-areas.js", import.meta.url), "utf8");
for (const height of [1080, 1078]) {
  for (const interruption of ["hidden", "not ready"]) {
    const document = {hidden:false}, timers = new Map(), sent = [], updates = [];
    let ready = true, id = 0, now = 0, status, submissions = 0;
    const create = vm.runInNewContext(source + "\ncreateViewAreas", {
      document, AbortSignal, performance:{now:()=>now},
      setTimeout(fn, ms) { timers.set(++id, {fn,ms}); return id; },
      clearTimeout(key) { timers.delete(key); },
      fetch:async () => {
        const word = sent.at(-1);
        const line = [word,(word>>8)&1,word&0x800000?1168:0]
          .map(v=>v.toString(16).padStart(8,"0")).join(" ");
        return {ok:true, text:async()=>line};
      },
    });
    const controller = create({
      ready:()=>ready, send:word=>sent.push(word), submitted:()=>submissions++, report:value=>status=value,
      refresh:(focus=true)=>updates.push([controller.width(1920),focus]),
    });
    async function step() {
      assert.equal(timers.size,1);
      const [[key,{fn,ms}]] = timers;
      timers.delete(key);
      now += ms;
      fn();
      await new Promise(resolve=>setImmediate(resolve));
    }
    controller.attach(1920,1076,848,782);
    controller.attach(1280,height,848,782);
    controller.wake(848,782);
    assert.equal(timers.size,0);
    controller.attach(1920,height,848,782);
    await step(); await step(); await step();
    assert.equal(status,"Side confirmed");
    assert.equal(submissions,1, "the read-only status query does not count as a new submission");
    assert.deepEqual(updates,[[1168,true]]);
    controller.schedule(1920,1080);
    assert.deepEqual(updates.at(-1),[1920,false]);
    await step();
    assert.equal(status,"Full requested");
    if (interruption==="hidden") document.hidden = true;
    else ready = false;
    await step();
    document.hidden = false;
    ready = true;
    assert.equal(controller.width(1920),1920);
    assert.equal(submissions,1, "an interrupted poll cannot enable early socket recovery");
    assert.deepEqual(sent.filter(w=>!(w&0x800000)).map(w=>(w>>8)&1), [1,0]);
    assert.equal(timers.size,0);
    assert.equal(updates.length,2);
    controller.reset();
    controller.wake(848,782);
    await step(); await step(); await step();
    assert.equal(controller.width(1920),1920, "no crop until UPDATE_INFO");
    assert.equal(updates.length,2, "do not call fit before UPDATE_INFO");
    controller.attach(1920,height,848,782);
    assert.equal(controller.width(1920),1168);
    assert.equal(timers.size,0, "already confirmed, do not issue a duplicate switch");
  }
}
console.log("Both display heights restore full bounds even when status polling is interrupted.");
