// Exercise cleanup from the strictly patched vendor bundle, without a box.
// Pass the stock firmware archive; no extracted vendor code is stored in Git.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import vm from "node:vm";
import {readFileSync} from "node:fs";

if (process.argv.length !== 3) throw Error("Usage: node tools/test_player_focus.mjs <firmware.zip>");
const bundle = execFileSync("python3", ["-c", `
import sys, zipfile
sys.path.insert(0, 'tools')
from player_patches import apply, BUNDLE_PATCHES, HEVC_BUNDLE_PATCHES
with zipfile.ZipFile(sys.argv[1]) as archive:
    source = archive.read('usr/z-loader/zjinnova/web/assets/index.0917c25d.js').decode()
print(apply(source, BUNDLE_PATCHES + HEVC_BUNDLE_PATCHES))
`, process.argv[2]], {encoding: "utf8", maxBuffer: 8 * 1024 * 1024});
const cleanup = bundle.match(/function cn\(\)\{[^}]*\}/)?.[0];
assert.ok(cleanup, "vendor cleanup function is present");
const focusStart = bundle.indexOf("function Xn(_)");
const focusEnd = bundle.indexOf("}function ", focusStart);
assert.ok(focusStart >= 0 && focusEnd > focusStart, "explicit focus function is present");
const focusSource = bundle.slice(focusStart, focusEnd + 1);

for (const mode of [0, 1, 2]) {
  for (const connected of [false, true]) {
    const sent = [];
    let closes = 0;
    const socket = {
      onopen() {}, onmessage() {}, onclose() {}, onerror() {},
      close() {
        for (const key of ["onopen", "onmessage", "onclose", "onerror"])
          assert.equal(this[key], null, "handlers cleared before closing");
        closes++;
      },
    };
    const context = vm.createContext({
      __zq: {h264: mode > 0}, n: connected ? socket : null,
      j: {value: "old"}, l: {value: true}, C: {value: true},
      me: {REQUEST_VIDEO_FOCUS: 5}, He: message => sent.push({...message}),
    });
    vm.runInContext(`${focusSource};${cleanup};cn();cn();`, context);
    assert.equal(closes, connected ? 1 : 0, "repeated cleanup closes socket once");
    assert.equal(context.n, null);
    assert.equal(context.j.value, "");
    assert.equal(context.l.value, false);
    assert.equal(context.C.value, false);
    assert.deepEqual(sent, mode === 0 ? [
      {message_id: 5, video_focus_request: 1},
      {message_id: 5, video_focus_request: 1},
    ] : [], `cleanup focus messages for mode ${mode}`);
    sent.length = 0;
    vm.runInContext("Xn(true);Xn(false);", context);
    assert.deepEqual(sent, [
      {message_id: 5, video_focus_request: 0},
      {message_id: 5, video_focus_request: 1},
    ], "explicit acquire and release remain available in every mode");
  }
}
console.log("Compressed cleanup retains focus; JPEG and explicit focus controls preserve stock behavior.");

// Touch mapping (patched ka): clamp to the stream from this page's UPDATE_INFO,
// not window x scale. Recorded 2026-10-22: a reused 2912x1440 session in a
// 1328x657 window at Resolution 1080 (scale 1.64) cut taps off below y = 1080,
// so the CarPlay home button at the bottom of the dock was unreachable.
{
  const ka = bundle.match(/function ka\(e\)\{[\s\S]*?\}\}(?=var Vi=)/)?.[0];
  assert.ok(ka, "touch mapping function is present (ends before the Home component)");
  const map = (bounds, gs = 0) => vm.runInContext(`${ka}; [ka({x: 30, y: 637}), ka({x: 664, y: 328})]`, vm.createContext({
    __zq: {touchBounds: () => bounds}, document: {documentElement: {clientWidth: 1328, clientHeight: 657}},
    en: v => v === Infinity ? 0 : parseInt((v || 0).toFixed(0)), Ue: 1.643835616438356,
    ls: 2912 / 1328, cs: {hor: 0, ver: 0}, gs, ft: {CARLIFE_WIRELESS: 7},
  }));
  const [corner, middle] = map({w: 2912, h: 1440});
  assert.deepEqual([corner.x, corner.y], [66, 1397]);  // the home button is reachable
  assert.deepEqual([middle.x, middle.y], [1456, 719]);
  const [stockCorner] = map(null);  // before UPDATE_INFO: stock window x scale bounds
  assert.equal(stockCorner.y, 1080);  // the clamp the fix removes once the stream size is known
  // CarLife wireless divides by Ue in its own mapping: it keeps stock bounds.
  assert.deepEqual(JSON.stringify(map({w: 2912, h: 1440}, 7)), JSON.stringify(map(null, 7)));
  const tap = (x, y, w, h, gs = 5) => {
    const ls = Math.max(912/w, 782/h);
    const cs = {hor: (w-912/ls)/2, ver: (h-782/ls)/2};
    return JSON.stringify(vm.runInNewContext(ka + ";ka(point)", {
      point: {x,y}, document: {documentElement: {}}, en: Math.round, ls, cs, gs,
      __zq: {touchBounds: () => ({w:912,h:782})}, ft: {CARPLAY_WIRELESS:5,CARLIFE_WIRELESS:12},
    }));
  };
  // Live USB picture, then the same stream with side margins.
  assert.equal(tap(47,690,807,782), JSON.stringify({x:53,y:729}));
  assert.equal(tap(197,729,1200,782), JSON.stringify({x:53,y:729}));
  assert.equal(tap(197,729,1200,782,7), JSON.stringify({x:341,y:729}));
  assert.equal(tap(0,0,807,782), JSON.stringify({x:0,y:0}));
  console.log("Touch mapping reaches the whole stream when it is larger than window x scale.");
}

// Run the bundle's actual state handler, worker callback and retry timers.
{
  const extract = (start, end) => {
    const i = bundle.indexOf(start), j = bundle.indexOf(end, i);
    assert.ok(i >= 0 && j > i);
    return bundle.slice(i, j);
  };
  const timers = new Map();
  let retries = 0, controls = 0;
  const c = vm.createContext({
    __zq: {mode: 2}, Se: {STARTED: 4, END: 6, WAIT_INIT: 0, VIDEO_LOST: 8},
    lt: {OPEN: 1, CLOSED: 3}, n: {readyState: 1}, e: {readyState: 1},
    st: true, ms: true, l: {}, g: {}, Z: {}, Me: {}, A: null,
    Worker: class {postMessage() {}}, f: false, p: null, l7: 6000,
    setInterval(fn, ms) { timers.set(ms, fn); return ms; },
    setTimeout(fn, ms) { timers.set(ms, ()=>{timers.delete(ms);fn();}); return ms; },
    clearTimeout(id) { timers.delete(id); },
    clearInterval(id) { timers.delete(id); }, lu() { retries++; }, ou() { controls++; },
  });
  vm.runInContext("let zqFit=null;" + extract("function an(_){if(_===Se.END", "function xc()") +
    extract("let zqRetry;function cu()", "function fu(") + "eu();cu();", c);
  const frame = (generation = c.A.zqGeneration, sock = 0) =>
    c.A.onmessage({currentTarget: c.A, data: {id: "render", generation, sock}});
  c.an(4);
  assert.equal(c.l.value, false);
  frame();
  assert.equal(c.l.value, true);
  c.an(6); c.an(4);
  assert.equal(c.l.value, false);
  assert.equal(c.A.zqGeneration, 1);
  frame(0); // queued before END, delivered after STARTED on the same socket
  assert.equal(c.n.zqPainted, false);
  assert.equal(c.l.value, false);
  c.an(8); frame(); c.an(4);
  assert.equal(c.l.value, true); // early render, no second frame on a still screen
  c.n = {readyState: 1, zqSock: 3}; c.an(4);
  frame(1,2);
  assert.equal(c.l.value, false);
  frame(1,3);
  assert.equal(c.l.value, true);
  c.e = {readyState:0};
  timers.get(250)();
  assert.equal(controls, 0);
  c.e = {readyState:1};
  c.n = {readyState:3};
  timers.get(500)();
  assert.equal(retries,1);
  retries=0;
  c.n = {readyState:0};
  const retry = () => timers.get(1000)();
  retry();
  assert.equal(retries, 0);
  c.n = null; retry();
  assert.equal(retries, 1);
  c.e = null; retry();
  assert.equal(controls, 1);
  c.f = true; retry();
  assert.equal(controls, 1);
  c.ff();
  assert.equal(timers.size, 0);
  c.__zq.mode = 1; c.an(4);
  assert.equal(c.l.value, true);
  console.log("HEVC waits for paint, accepts early frames, and retries closed sockets only.");
}

// Exercise the actual UPDATE_INFO and resize branches on a still frame.
{
  const fit = bundle.match(/const fit=\(\)=>\{Fn\/R\.width.*?A\.postMessage\(\{id:"UpdateFrame",w:Q,h:ae\}\)/)?.[0];
  const resize = bundle.match(/let zqFit=null;function wt\(event\).*?(?=function rf\()/)?.[0];
  assert.ok(fit && resize);
  let scheduled = 0, immediate = 0;
  const c = vm.createContext({
    R: {width: 1280, height: 720}, et: {value: 5}, ft: {IP_WIRELESS: 5, CARPLAY_WIRELESS: 5},
    s: {}, o: {}, r: {}, Y: {}, g: {value: 4}, Se: {STARTED: 4},
    n: {zqPainted: true}, ms: true, Fn: 1280, yt: 720, A: {postMessage() {}},
    __zq: {mode: 2, get carPlayLayout() { return this.mode === 2 && c.gs === 5; },
      streamFrame() {}, resizeLayout(size, ready, send) { c.layout = {size, ready, send}; }},
    e:{readyState:1}, lt:{OPEN:1}, f:false, gs:5,
    rf() { immediate++; }, a7: () => c.size, te() {}, clearTimeout() {}, setTimeout() { return ++scheduled; },
  });
  vm.runInContext('let uu=-1;' + resize, c);
  c.size = {w:1920,h:1100};
  c.g.value = 3;
  c.n = null;
  c.wt({isTrusted:true});
  assert.equal(scheduled, 0);
  vm.runInContext('{' + fit + '}', c);
  assert.equal(c.ls, 1280/1920);
  c.g.value = 4;
  c.n = {zqPainted:true};
  for (const [w, h] of [[1328,657], [1920,1100], [1328,657]]) {
    c.size = {w, h};
    c.wt({isTrusted: true});
    assert.ok(Math.abs((w/2 - c.cs.hor)*c.ls - 640) < 0.01);
    assert.ok(Math.abs((h/2 - c.cs.ver)*c.ls - 360) < 0.01);
    assert.equal(c.Y.value, h >= 1100);
  }

  assert.equal(scheduled, 0);
  c.wt({isTrusted: false, zqRecovery:true});
  assert.equal(immediate, 1);
  assert.equal(scheduled, 0);
  c.wt({isTrusted:false}); // unrelated synthetic event
  c.__zq.mode = 1;
  c.wt({isTrusted: true}); // H.264
  c.__zq.mode = 2;
  c.n.zqPainted = false;
  c.wt({isTrusted: true}); // still connecting
  assert.equal(scheduled, 2);
  c.size = {w:0, h:0};
  c.wt({isTrusted:true});
  assert.equal(c.Fn,1328);
  assert.equal(c.layout.ready(),false);
  c.n.zqPainted = true;
  assert.equal(c.layout.ready(),true);
  assert.equal(c.layout.send,c.rf);
  assert.equal(scheduled,2);
  c.gs = 7;
  c.wt({isTrusted:true});
  assert.equal(scheduled,3, "non-CarPlay projection uses the stock resize timer");
  console.log("HEVC fits both Tesla layouts immediately and defers aspect changes until video is ready.");
}

{
  const callback = bundle.match(/n=__zq.videoSocket.*?,A,(\(\)=>\{if\(f\|\|e.*?return true\})\)/)?.[1];
  assert.ok(callback);
  const sent = [];
  const c = vm.createContext({f:false, e:{readyState:1}, lt:{OPEN:1},
    g:{value:4}, Se:{STARTED:4}, gs:5, ft:{CARPLAY_WIRELESS:5},
    me:{REQUEST_VIDEO_FOCUS:5}, He:m=>sent.push({...m})});
  const ask = vm.runInContext(focusSource + ';(' + callback + ')',c);
  assert.equal(ask(),true);
  c.f=true; assert.equal(ask(),false);
  c.f=false; c.gs=7; assert.equal(ask(),false);
  c.gs=5; c.g.value=6; assert.equal(ask(),false);
  c.g.value=4; c.e=null; assert.equal(ask(),false);
  assert.deepEqual(sent,[{message_id:5,video_focus_request:0}]);
  console.log("First-picture retry only requests active CarPlay focus on a connected control channel.");
}

// Run real pointer listeners with the patched bundle's mapping, sender and
// Vue bindings. The socket stops at He(), before any network activity.
{
  const settings = readFileSync(new URL("../player/zq-settings.js", import.meta.url), "utf8");
  const ka = bundle.match(/function ka\(e\)\{[\s\S]*?\}\}(?=var Vi=)/)[0];
  const au = bundle.match(/function au\(_,R,Q\)\{.*?\}\)\}/)[0];
  const bindings = bundle.match(/class:"player-box",(onMousedown:.*?)\},\[d7/)[1];
  for (const support of ["raw", "embedded", "move", "legacy"]) {
    const listeners = {}, sent = [], captures = [];
    const on = (type, fn) => { listeners[type] = fn; };
    const window = {addEventListener: on};
    window.top = support === "embedded" ? {} : window;
    if (support !== "legacy") window.PointerEvent = class {};
    if (support === "raw" || support === "embedded") window.onpointerrawupdate = null;
    const document = {documentElement: {}, body: null, addEventListener: on};
    const ctx = vm.createContext({
      window, document, URL, location: {href:"https://box/player.html"},
      localStorage: {getItem: () => '{"touch":"stock"}'}, setInterval() {},
      performance: {timeOrigin: 100, now: () => 2}, navigator: {maxTouchPoints:5},
      en: Math.round, ls:2, cs:{hor:10,ver:5}, gs:5, ft:{CARPLAY_WIRELESS:5,CARLIFE_WIRELESS:12},
      me:{TOUCH_INPUT:8}, He: m => sent.push([m.touch_x,m.touch_y,m.is_touch_down]),
      t:[], e:{handleMouseEvt: () => sent.push("mouse")},
    });
    vm.runInContext(settings.replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;"), ctx);
    ctx.__zq = window.__zq;
    ctx.__zq.streamFrame(640,360);
    const handlers = vm.runInContext(ka + ";" + au + ";__zq.touchSender(ka,au);({" + bindings + "})", ctx);
    assert.equal(Object.keys(handlers).length, 6);
    if (support === "legacy") {
      assert.ok(Object.values(handlers).every(h => typeof h === "function"));
      assert.equal(listeners.pointerdown, undefined);
      handlers.onMousemove({buttons:0});
      handlers.onMousemove({buttons:1});
      assert.deepEqual(sent, ["mouse"]);
      continue;
    }
    assert.ok(Object.values(handlers).every(h => h === null));
    assert.equal(!!listeners.pointerrawupdate, support === "raw");
    const target = {closest: s => s === ".player-box", setPointerCapture: id => captures.push(id)};
    const fire = (type, props = {}) => listeners[type]({
      type, target, pointerId:1, pointerType:"touch", isPrimary:true, button:0, buttons:1,
      clientX:21, clientY:175, timeStamp:1, cancelable:true, preventDefault() {}, ...props,
    });
    fire("pointerdown", {target:{closest: () => true}}); // panel control
    fire("pointerdown", {button:2});
    fire("pointerdown", {isPrimary:false});
    fire("pointermove");
    assert.deepEqual(sent, []);
    fire("pointerdown");
    assert.deepEqual(sent, [[22,340,1]]); // synchronous, bottom-left
    assert.deepEqual(captures,[1]);
    fire("pointerdown", {pointerId:2, pointerType:"mouse"});
    fire("pointerup", {pointerId:2});
    // A second finger must never take over a primary slider drag or
    // release it, including if the second finger loses pointer capture.
    for (const type of ["pointerdown","pointerrawupdate","pointermove","pointerup","lostpointercapture"]) {
      if (listeners[type]) fire(type,{pointerId:3,isPrimary:false,clientX:200});
    }
    assert.deepEqual(sent, [[22,340,1]]);
    fire("pointermove", {clientX:21.1}); // same phone pixel
    const move = support === "raw" ? "pointerrawupdate" : "pointermove";
    const hints = [], touches = [];
    let onNote;
    const worker = {zqGeneration:3,addEventListener(_,fn){onNote=fn;},postMessage(m){
      if (m.id === "Drag") hints.push([sent.length,m.generation,m.early]);
      if (m.id === "Touch") touches.push([sent.length,m.generation]);
    }};
    ctx.__zq.videoSocket("wss://box:5002/",worker);
    const wake=ctx.__zq.wake;
    const report=(t,generation)=>onNote({currentTarget:worker,data:{id:"wake",t,generation,sock:1,drawMs:4}});
    assert.equal(wake.dispatchMs,1);
    report(101,3); // packet predates this touch
    report(120,2); // old renderer
    assert.equal(wake.down,102);
    report(190,3);
    assert.deepEqual([wake.sampleDown,wake.last,wake.drawMs],[102,88,4]);
    fire(move, {clientX:32});
    if (support === "raw") fire("pointermove", {clientX:28}); // stale duplicate
    fire("pointerup", {clientX:52});
    fire("lostpointercapture");
    assert.deepEqual(sent.splice(0), [[22,340,1],[44,340,1],[84,340,1],[84,340,0]]);
    assert.deepEqual(hints,[]);
    assert.deepEqual(touches.splice(0),[[4,3]]);
    fire("pointerdown");
    fire("pointerup");
    assert.deepEqual(touches.splice(0),[[1,3],[2,3]]);
    assert.deepEqual(sent.splice(0),[[22,340,1],[22,340,0]]);
    fire("pointerdown");
    for (const [i,t] of [80,81,199,201,225,281].entries()) fire(move,{clientX:32+i,timeStamp:t});
    fire("pointerup",{clientX:49,timeStamp:500});
    assert.deepEqual(hints,[[3,3,true],[5,3,false],[7,3,false]]);
    assert.deepEqual(touches,[[1,3],[9,3]]);
    assert.equal(sent.splice(0).length,9);
    ctx.__zq.workerGone(worker);
    for (const type of ["pointercancel","lostpointercapture","blur","pagehide","visibilitychange"]) {
      fire("pointerdown");
      fire("pointermove", {clientX:50}); // raw advertised but absent for this gesture
      document.hidden = true;
      fire(type,{clientX:0,clientY:0});
      fire("pointerup");
      assert.deepEqual(sent.splice(0), [[22,340,1],[80,340,1],[80,340,0]], type);
    }
    fire("pointerdown", {pointerType:"mouse"});
    fire("pointermove", {pointerType:"mouse",buttons:0});
    assert.deepEqual(sent.splice(0), [[22,340,1],[22,340,0]]);
    for (const change of ["viewport","area"]) {
      ctx.__zq.streamFrame(640,360);
      fire("pointerdown");
      fire(move,{clientX:151,timeStamp:0}); // delayed pre-down sample
      ctx.__zq.streamFrame(640,360); // repeated UPDATE_INFO must not cancel
      fire(move,{clientX:32});
      fire("pointerdown",{pointerId:3,isPrimary:false,clientX:181});
      if (change === "area") ctx.__zq.streamFrame(1168,1080);
      else fire("resize",{isTrusted:true});
      fire("pointerup",{pointerId:3,isPrimary:false,clientX:181});
      fire(move,{clientX:55});
      fire("pointerup",{clientX:88});
      assert.deepEqual(sent.splice(0), [[22,340,1],[44,340,1],[44,340,0]], change);
    }
  }
}
console.log("Automatic pointer input sends each gesture once, preserves swipe endpoints and releases interrupted drags.");
