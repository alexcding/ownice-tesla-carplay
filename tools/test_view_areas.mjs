// Interrupt a real area transition between sending Full and reading its status.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../player/view-areas.js", import.meta.url), "utf8");
for (const height of [1080, 1078, 720, 718]) {
  const profile = height < 1000 ? {w:1280,side:784} : {w:1920,side:1168};
  profile.area = (w,h) => w/h < 1.4 ? 1 : 0;
  const init = {w:profile.w,h:height};
  for (const interruption of ["hidden", "not ready"]) {
    const document = {hidden:false}, timers = new Map(), sent = [], updates = [];
    let ready = true, id = 0, now = 0, status, submissions = 0;
    const create = vm.runInNewContext(source + "\ncreateViewAreas", {
      document, AbortSignal, performance:{now:()=>now},
      setTimeout(fn, ms) { timers.set(++id, {fn,ms}); return id; },
      clearTimeout(key) { timers.delete(key); },
      fetch:async () => {
        const word = sent.at(-1);
        const line = [word,(word>>8)&1,word&0x800000?profile.side:0]
          .map(v=>v.toString(16).padStart(8,"0")).join(" ");
        return {ok:true, text:async()=>line};
      },
    });
    const controller = create({
      viewProfile:(w,h)=>w===init.w && h===height ? profile : undefined,
      ready:()=>ready, send:word=>sent.push(word), submitted:()=>submissions++, report:value=>status=value,
      refresh:(focus=true)=>updates.push([controller.width(profile.w),focus]),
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
    controller.attach(848,height,848,782);
    controller.wake(848,782,init);
    assert.equal(timers.size,0);
    controller.attach(profile.w,height,848,782);
    await step(); await step(); await step();
    assert.equal(status,"Side confirmed");
    assert.equal(submissions,1, "the read-only status query does not count as a new submission");
    assert.deepEqual(updates,[[profile.side,true]]);
    const before = now;
    controller.schedule(1920,1080);
    controller.schedule(848,782);
    assert.equal(timers.size,0);
    controller.schedule(1920,1080);

    assert.equal(controller.width(profile.w),profile.side);
    assert.deepEqual(updates,[[profile.side,true]]);
    controller.schedule(1920,1080);
    assert.equal(timers.size,1);
    await step();
    assert.equal(status,"Full requested");
    assert.ok(now - before >= 290, "wait for side animation after 70 ms of polling");
    if (interruption==="hidden") document.hidden = true;
    else ready = false;
    await step();
    document.hidden = false;
    ready = true;
    assert.equal(controller.width(profile.w),profile.w);
    assert.equal(submissions,1, "an interrupted poll cannot enable early socket recovery");
    assert.deepEqual(sent.filter(w=>!(w&0x800000)).map(w=>(w>>8)&1), [1,0]);
    assert.equal(timers.size,0);
    assert.equal(updates.length,2);
    controller.reset();
    controller.wake(848,782,init);
    await step(); await step(); await step();
    assert.equal(controller.width(profile.w),profile.w, "no crop until UPDATE_INFO");
    assert.equal(updates.length,2, "do not call fit before UPDATE_INFO");
    controller.attach(profile.w,height,848,782);
    assert.equal(controller.width(profile.w),profile.side);
    assert.equal(timers.size,0, "already confirmed, do not issue a duplicate switch");
  }
}
console.log("Both stream sizes and recovery heights restore full bounds even when status polling is interrupted.");
const settings = readFileSync(new URL("../player/zq-settings.js", import.meta.url),"utf8");
const profiles = vm.runInNewContext(settings.slice(settings.indexOf("  const DISPLAYS ="),settings.indexOf("  const PAIRED_RESOLUTIONS"))+"\nDISPLAYS");
assert.deepEqual([profiles[0].area(1184,920), profiles[0].area(1920,1080), profiles[0].area(1184,920)], [2,0,2]);
assert.equal(profiles[0].area(850,782),1);
assert.equal(profiles[0].area(1400,1000),2);
for (const other of profiles.slice(1)) assert.equal(other.area(1184,920),2);
