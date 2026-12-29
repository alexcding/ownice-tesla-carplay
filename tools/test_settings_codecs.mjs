// Settings migration and numeric protocol modes, without a player connection.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../player/zq-settings.js", import.meta.url), "utf8");
function settings(saved, native) {
  const window = {addEventListener() {}};
  const context = vm.createContext({
    window, URL, location: {href: "https://box/player.html"}, navigator: {maxTouchPoints: 0}, performance: {now: () => 0},
    setInterval() {},
    document: {body: null, addEventListener() {}},
    localStorage: {getItem: () => typeof saved === "string" ? saved : JSON.stringify(saved)},
  });
  vm.runInContext(native ? source.replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;") : source, context);
  return window.__zq;
}
for (const native of [false, true]) {
  for (const [saved, mode] of [
    [{}, native ? 2 : 1], [{fps: 30, smooth:true}, native ? 2 : 1], [{h264: true}, 1], [{h264: false}, 0],
    [{vmode: 0, h264: true}, 0], [{vmode: 1, h264: false}, 1],
    [{vmode: 2}, native ? 2 : 1], [{vmode: "2"}, 1],
    [{vmode: -1}, 1], [{vmode: 3}, 1], [{vmode: null}, 1],
    ["null", native ? 2 : 1], ["{broken", native ? 2 : 1],
  ]) {
    const result = settings(saved, native);
    assert.equal(result.mode, native ? 2 : mode, JSON.stringify({saved, native}));
    if (saved?.fps === 30) assert.equal(result.fps, native ? 60 : 30);
    if (saved?.smooth) assert.equal(result.smooth,!native);
    assert.equal(result.h264, native || mode > 0);
  }
}
console.log("Native profiles always request HEVC. Web-only profiles retain compatibility modes.");

// Exercise the actual panel and Apply handler, including its reconnect guidance.
class Element {
  constructor() {
    this.children = []; this.style = {}; this.className = "";
    this.classList = {contains: () => false, toggle() {}, remove() {}};
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this.children = children; }
  addEventListener() {}
  setAttribute() {}
  remove() {}
  getBoundingClientRect() { return {right: 300, bottom: 20}; }
  querySelector(selector) {
    for (const child of this.children) {
      if (!(child instanceof Element)) continue;
      if (child.className.split(" ").includes(selector.slice(1))) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}
for (const native of [false, true]) {
  const elements = [];
  let ready, saved, reloads = 0;
  const document = {
    body: null, head: new Element(), documentElement: {clientWidth: 1280, clientHeight: 720},
    addEventListener(event, callback) { if (event === "DOMContentLoaded") ready = callback; },
    createElement() { const element = new Element(); elements.push(element); return element; },
    querySelector: () => null, querySelectorAll: () => [],
  };
  const window = {addEventListener() {}, innerWidth: 1280, innerHeight: 720};
  const context = vm.createContext({
    window, document, URL, history: {replaceState() {}}, navigator: {maxTouchPoints: 0}, performance: {now: () => 0},
    localStorage: {getItem: () => "{}", setItem: (key, value) => { saved = JSON.parse(value); }},
    location: {href: "https://box/player.html", reload: () => { reloads++; }}, setInterval() {},
    MutationObserver: class {observe() {}}, Date: class {static now() { return 0; }},
    fetch: async (url, options) => {
      assert.equal(url, "/zq-codec.txt");
      assert.equal(options.cache, "no-store");
      return {ok: true, text: async () => "Codec change failed; compressed passthrough retained.\n"};
    },
  });
  vm.runInContext(native ? source.replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;") : source, context);
  document.body = new Element(); ready();
  window.__zq.stats = {codec: "hvc1.1.6.L120.B0", size: "1280x720"};
  elements.find(el => el.id === "zq-btn").onclick();
  await new Promise(resolve => setImmediate(resolve));
  const panel = elements.find(el => el.id === "zq-panel");
  assert.match(panel.querySelector(".stream-info").children.join(""), /HEVC/);
  assert.equal(panel.querySelector(".stream-info").children.join("").includes("Codec change failed"), native);
  assert.ok(panel.children.some(el => el.textContent?.includes(native ? "always requests HEVC" : "requires the native")));
  const allButtons = () => panel.children.flatMap(el => el.children || []);
  assert.equal(allButtons().some(el => el.textContent === "30"), !native);
  for (const label of ["Low latency","Smooth"]) {
    assert.equal(allButtons().some(el => el.textContent === label), !native);
  }
  assert.ok(!allButtons().some(el => ["Raw (fast)", "Stock"].includes(el.textContent)));
  if (native) {
    assert.ok(!allButtons().some(el => /H.264|JPEG|HEVC/.test(el.textContent)));
    panel.querySelector(".apply").onclick();
    assert.equal(saved.vmode,2);
    assert.equal(saved.fps,60);
    context.localStorage.setItem = () => { throw Error("storage blocked"); };
    await panel.querySelector(".apply").onclick();
    assert.ok(panel.children.some(el => el.textContent?.includes("Allow site storage")));
  } else for (const [label, mode] of [["H.264 (HD)", 1], ["JPEG (compatible)", 0]]) {
    allButtons().find(el => el.textContent === label).onclick();
    panel.querySelector(".apply").onclick();
    assert.equal(saved.vmode, mode);
  }
  assert.equal(reloads, native ? 1 : 2);
}
console.log("Native panel omits codec choices and saves HEVC. Web-only mode choices still work.");

// Unsupported decoders must never switch the adapter to AVC or reload.
async function hevcLoad({probe, fresh = false, blocked = false, url = "https://box/player.html", stale} = {}) {
  const store = {"zq.settings": JSON.stringify({vmode: 2}), "zq.hevc": JSON.stringify(stale)};
  if (fresh) delete store["zq.settings"];
  const elements = [];
  let ready, tick, reloads = 0, replacement;
  const window = {addEventListener() {}};
  if (probe !== undefined) window.VideoDecoder = {isConfigSupported: async () => {
    if (probe instanceof Error) throw probe;
    return {supported: probe};
  }};
  const document = {
    body: null, head: new Element(), documentElement: {clientWidth: 1280, clientHeight: 720},
    addEventListener(event, fn) { if (event === "DOMContentLoaded") ready = fn; },
    createElement() { const el = new Element(); elements.push(el); return el; },
    querySelector: () => null, querySelectorAll: () => [],
  };
  const context = vm.createContext({
    window, document, URL, setTimeout, clearTimeout,
    navigator: {maxTouchPoints: 0, userAgent: "car/1"}, performance: {now: () => 0},
    localStorage: {getItem: key => store[key] ?? null, setItem: (key, value) => {
      if (blocked) throw Error("blocked"); store[key] = value;
    }},
    location: {href: url, reload() { reloads++; }, replace(value) { replacement = value; }},
    setInterval(fn) { tick = fn; }, MutationObserver: class {observe() {}},
    Date, fetch: async () => ({ok: false}),
  });
  vm.runInContext(source.replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;"), context);
  document.body = new Element(); ready();
  return {window, store, tick, get reloads() { return reloads; }, get replacement() { return replacement; }};
}
for (const probe of [true,false,undefined,Error("temporary")]) {
  const r = await hevcLoad({fresh:true,probe,blocked:true,url:"https://box/player.html?zq-h264=1"});
  assert.equal(r.window.__zq.mode,2);
  r.window.__zq.stats={hevcUnsupported:true};
  r.tick(); r.tick();
  assert.equal(r.window.__zq.mode,2);
  assert.equal(r.reloads,0);
  assert.equal(r.replacement,undefined);
  assert.equal(r.store["zq.settings"],undefined);
}
console.log("Old URLs, transient refusals and blocked storage never switch the native player to AVC.");

// INIT size policy and no-video recovery. The page's window gives 1328x658;
// dispatchEvent stands in for the bundle's resize handler, which asks
// __zq.initSize for the INIT size it will send.
const WIN = {w: 1328, h: 658};
const plain = v => JSON.parse(JSON.stringify(v));  // sandbox objects compare by value
async function recoveryPage(vmode, store = {}, player = source, sizeReport) {
  const intervals = [], resizes = [], listeners = {};
  let now = 0, ctrlSocket = null;
  class FakeSocket { constructor(url) { this.url = url; this.listeners = []; if (/:9002/.test(url)) ctrlSocket = this; }
    addEventListener(type, fn) { if (type === "message") this.listeners.push(fn); } }
  const window = {WebSocket: FakeSocket, VideoDecoder: {isConfigSupported: async () => ({supported: true})},
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(e) { resizes.push(plain(window.__zq.initSize(WIN.w, WIN.h))); }};
  const context = vm.createContext({
    window, URL, Event: class { constructor(type) { this.type = type; } }, setTimeout, clearTimeout,
    AbortSignal, fetch: async url => ({ok: url === "/zq-video-size.txt" && !!sizeReport, text: async () => sizeReport}),
    location: {href: "https://box/player.html"}, navigator: {maxTouchPoints: 0},
    performance: {now: () => now}, document: {body: null, addEventListener() {}},
    localStorage: {getItem: key => key === "zq.session" ? store.session ?? null : JSON.stringify({vmode,...store.settings}),
      setItem: (key, value) => { if (key === "zq.session") store.session = value; }},
    sessionStorage: {getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; },
      removeItem: key => { delete store[key]; }},
    setInterval(fn) { intervals.push(fn); },
  });
  vm.runInContext(vmode === 2 ? player.replace("const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;") : player, context);
  new window.WebSocket("wss://zbox.link:9002");  // the bundle's control socket, through the wrapper
  const ctrl = m => ctrlSocket.listeners.forEach(fn => fn({data: JSON.stringify(m)}));
  let id, sock;
  const retries = [], reopens = [];
  function connect() {
    sock = window.__zq.videoSocket("wss://zbox.link:5002", {
      addEventListener() {}, postMessage(m) { id = m.sock; if (m.id === "RetryVideo") reopens.push(now); },
    }, () => { retries.push(now); return true; });
    window.__zq.onWorkerSocket({sock: id, ev: "open"});
  }
  connect();
  return {window, resizes, listeners, store, connect, retries, reopens, paint: () => { sock.zqPainted = true; },
    layoutAccepted: () => { sock.zqLayoutAccepted = true; },
    note: (ev, needsKey, generation) => window.__zq.onWorkerSocket({sock: id, ev, needsKey, generation}),
    reset: () => { sock.worker.zqGeneration = (sock.worker.zqGeneration ?? 0) + 1; },
    session: (state, phone = 5) => ctrl({message_id: 11, session_state: state, phone_type: phone}),
    updateInfo: (width, height) => ctrl({message_id: 14, width, height}),
    tick: (ms, stats = window.__zq.stats) => { now += ms; window.__zq.stats = stats; intervals.forEach(fn => fn()); }};
}
{
  const paired = execFileSync("python3", ["-B", "-c", `
import sys
from player_patches import apply, VIEW_SETTINGS_PATCHES
print(apply(sys.stdin.read(), VIEW_SETTINGS_PATCHES))
`], {cwd:new URL(".", import.meta.url), input:source, encoding:"utf8"});
  // A display file can survive a projection switch on the same boot.
  // Exercise both HTTP orderings and a matching, stale local cache.
  const report1078 = "00000780 00000436 0000003c\n";
  for (const early of [false,true]) {
    for (const phone of [5,7]) {
      const p = await recoveryPage(2, {session:JSON.stringify({w:1920,h:1078})}, paired, report1078);
      if (early) await new Promise(resolve=>setImmediate(resolve));
      p.session(4);
      p.updateInfo(1920,1078);
      p.session(6);
      p.session(4,phone);
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(plain(p.window.__zq.initSize(1280,720)),phone===5 ? {w:1920,h:1080} : {w:1280,h:720});
    }
  }
  for (const phone of [null,7]) {
    const p = await recoveryPage(2, {session:JSON.stringify({w:1920,h:1078})}, paired, report1078);
    await new Promise(resolve=>setImmediate(resolve));
    if (phone) p.session(4,phone);
    assert.deepEqual(plain(p.window.__zq.initSize(1280,720)),phone ? {w:1280,h:720} : {w:1920,h:1080});
  }
  for (const [res,w,h] of [["auto",1920,1080],["medium",2304,1296],["high",2560,1440]]) {
    const p = await recoveryPage(2,{settings:{res}},paired);
    p.session(4);
    assert.deepEqual(plain(p.window.__zq.initSize(1184,920)),{w,h});
    p.tick(5000);
    assert.deepEqual(p.resizes,[{w,h:h-2}]);
    assert.equal(p.window.__zq.viewProfile(w,h-2).key,res);
    assert.equal(p.window.__zq.viewProfile(w,h-4),undefined);
    // END clears display reports. With no subsequent UPDATE_INFO, the
    // second restart must still change the last requested stream size.
    p.session(6);
    p.tick(13000);
    p.session(4);
    p.tick(8000);
    assert.deepEqual(p.resizes,[{w,h:h-2},{w,h}]);
    p.tick(20000);
    assert.equal(p.resizes.length,2);
    const switched = await recoveryPage(2,{settings:{res}},paired);
    switched.session(4);
    switched.window.__zq.initSize(1184,920);
    switched.tick(5000);
    switched.session(6);
    switched.session(4,7);
    switched.session(6,7);
    switched.tick(13000);
    switched.session(4);
    switched.tick(8000);
    assert.deepEqual(switched.resizes,[{w,h:h-2},{w,h:h-2}]);
  }
  for (const res of ["auto","hd","540","720","900","1080","1440","views720","viewsside","views"]) {
    const p = await recoveryPage(2,{settings:{res,resolutionChosen:true,vmode:1,fps:30}},paired);
    const z = p.window.__zq;
    p.session(4);
    p.updateInfo(1280,720);
    assert.equal(z.mode,2);
    assert.equal(z.fps,60);
    assert.deepEqual(plain(z.initSize(1184,920)),{w:1920,h:1080});
    p.updateInfo(1920,1080);
    p.paint();
    assert.equal(z.viewProfile(1280,720),undefined);
    for (const [w,h,index] of [[1184,920,2],[773,601,2],[848,782,1],[1920,1080,0],[1184,920,2]]) {
      assert.equal(z.viewProfile(1920,1080).area(w,h),index);
      z.resizeLayout({w,h},()=>true,()=>assert.fail("paired resize sent INIT"));
      p.tick(1400);
    }
  }
  const fastPage = (store = {},report) => recoveryPage(2,store,paired,report);
  const page = await fastPage();
  page.session(4);
  const open = p => plain(p.window.__zq.initSize(WIN.w, WIN.h));
  for (const [report,saved,expected] of [
    ["00000780 00000436 0000003c\n",1080,1078],
    ["00000780 00000438 0000003c\n",1078,1080],
    ["00000490 00000436 0000003c\n",1080,1080],
    ["00000780 00000436 0000001e\n",1080,1080],
    ["00000780 00000436",1080,1080],
  ]) {
    const cached = {session:JSON.stringify({w:1920,h:saved})};
    const other = await fastPage(cached,report);
    await new Promise(resolve => setImmediate(resolve));
    other.session(4);
    assert.deepEqual(open(other),{w:1920,h:expected});
    other.tick(5000);
    assert.deepEqual(other.resizes,[{w:1920,h:expected===1078?1080:1078}]);
  }
  const live = await fastPage({},"00000780 00000436 0000003c\n");
  live.session(4);
  live.updateInfo(1920,1080);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(open(live),{w:1920,h:1080});
  assert.deepEqual(open(page), {w:1920,h:1080});
  page.tick(5000);
  assert.deepEqual(page.resizes, [{w:1920,h:1078}]);
  page.updateInfo(1920,1078);
  // The control socket can take longer than the 500 ms INIT fallback
  // to report STARTED. Preserve a live same-tab handoff only.
  const leave = () => page.listeners.pagehide?.forEach(fn=>fn());
  leave();
  const recent = {...page.store};
  const slow = await fastPage({...recent});
  assert.deepEqual(open(slow), {w:1920,h:1078});
  slow.session(4);
  assert.deepEqual(open(slow), {w:1920,h:1078});
  for (const state of [0,3,6,8]) {
    const cold = await fastPage({...recent});
    cold.session(state);
    assert.deepEqual(open(cold), {w:1920,h:1080});
  }
  const stale = await fastPage({...recent,"zq.live1078":"1"});
  assert.deepEqual(open(stale), {w:1920,h:1080});
  const newer = await fastPage({...recent});
  newer.updateInfo(1920,1080);
  assert.deepEqual(open(newer), {w:1920,h:1080});
  const known = await fastPage({});
  known.updateInfo(1920,1078);
  assert.deepEqual(open(known), {w:1920,h:1078});
  const reload = await fastPage(page.store);
  reload.session(4);
  assert.deepEqual(open(reload), {w:1920,h:1078});
  reload.tick(5000);
  assert.deepEqual(reload.resizes, [{w:1920,h:1080}]);
  page.updateInfo(1920,1076);
  const unsupported = await fastPage(page.store);
  unsupported.session(4);
  assert.deepEqual(open(unsupported), {w:1920,h:1080});
}
{
  // Each initSize call is an INIT the bundle sends. Opening the player while
  // the phone is connected reuses the box's size (no phone reconnect).
  const first = await recoveryPage(2);
  first.updateInfo(1328, 600);  // a session at 1328x600 (remembered)
  assert.equal(first.store.session, JSON.stringify({w: 1328, h: 600}));
  const init = (page, w = WIN.w, h = WIN.h) => plain(page.window.__zq.initSize(w, h));
  const other = await recoveryPage(2);
  other.session(4, 7);
  init(other);
  other.updateInfo(WIN.w, WIN.h);
  other.listeners.resize.forEach(fn => fn({isTrusted:true}));
  assert.deepEqual(init(other, 1440, 920), {w:1440,h:920});
  other.tick(10000);
  assert.deepEqual(other.resizes, [], "non-CarPlay projection skips the HEVC watchdog");
  const fresh = await recoveryPage(2, first.store);
  assert.deepEqual(init(fresh), WIN);  // no running session yet: the window
  fresh.session(4);
  fresh.listeners.resize.forEach(fn => fn({isTrusted: true}));
  assert.deepEqual(init(fresh, 1920, 1100), WIN); // no settled layout request yet
  const layout = await recoveryPage(2, {session: JSON.stringify({w:848,h:782})});
  layout.session(4);
  assert.deepEqual(init(layout,1920,1100), {w:1920,h:1080}); // reopen wide
  layout.updateInfo(1920,1080);
  layout.window.__zq.streamFrame(1920,1080);
  let ready = false;
  const changes = [];
  const resize = (w,h) => layout.window.__zq.resizeLayout({w,h}, () => ready, () => changes.push(init(layout,w,h)));
  resize(1440,920); layout.tick(200);
  resize(848,782); layout.tick(1400);
  assert.deepEqual(changes, []); // still waiting for paint
  layout.paint();
  ready = true;
  layout.tick(250);
  assert.deepEqual(changes, [{w:848,h:782}]);
  assert.deepEqual(plain(layout.window.__zq.touchBounds()), {w:1920,h:1080});
  layout.updateInfo(848,782);
  layout.window.__zq.streamFrame(848,782);
  resize(848,780); layout.tick(1400);  // toolbar noise
  resize(1920,1080); layout.tick(200);
  resize(848,782); layout.tick(1400);  // expand cancelled
  resize(0,0); layout.tick(600);
  assert.equal(changes.length,1);
  resize(1920,1100); layout.tick(1249);
  assert.equal(changes.length,1);
  layout.tick(250); layout.tick(500);
  assert.deepEqual(changes, [{w:848,h:782},{w:1920,h:1080}]);
  assert.equal(layout.window.__zq.lastInit.reason, "resize");
  // One Chrome fullscreen gesture passes through 1280x800 for longer
  // than the old 400 ms debounce, then the toolbar leaves 1280x678.
  layout.updateInfo(1280,648);
  resize(1280,800); layout.tick(900);
  assert.equal(changes.length,2);
  resize(1280,678); layout.tick(1249);
  assert.equal(changes.length,2);
  layout.tick(250);
  assert.deepEqual(changes.slice(2),[{w:1280,h:678}]);
  layout.session(6); layout.tick(14000);
  layout.session(4); layout.updateInfo(1280,678); layout.tick(1500);
  assert.equal(changes.length,3);
  const next = await recoveryPage(1, first.store);
  next.session(4);
  assert.deepEqual(init(next), {w: 1328, h: 600});  // reuse: no restart
  next.listeners.resize.forEach(fn => fn({isTrusted: true}));  // a resize that changed nothing
  assert.deepEqual(init(next), {w: 1328, h: 600});
  next.listeners.resize.forEach(fn => fn({isTrusted: true}));  // a real resize
  assert.deepEqual(init(next, 1400, 700), {w: 1400, h: 700});
  assert.deepEqual(plain(next.window.__zq.touchBounds()), {w: 1400, h: 700});  // bounds follow the INIT
  next.window.__zq.streamFrame(1392, 700);  // ...then the bundle's UPDATE_INFO stream
  assert.deepEqual(plain(next.window.__zq.touchBounds()), {w: 1392, h: 700});
  next.listeners.resize.forEach(fn => fn({isTrusted: false}));  // synthetic: not a user resize
  assert.deepEqual(init(next, 1500, 750), {w: 1400, h: 700});  // keeps what the box holds
  next.listeners.resize.forEach(fn => fn({isTrusted: true}));
  next.tick(3000);  // no INIT followed within 2 s: the reason expired
  assert.deepEqual(init(next, 1500, 750), {w: 1400, h: 700});
  // Apply & reload: a new resolution asks for the settings' size once; a codec
  // change asks for a size other than the box's (the phone renegotiates).
  next.store["zq.init-reason"] = "resize";
  const applied = await recoveryPage(2, next.store);
  applied.session(4);
  assert.deepEqual(init(applied), WIN);
  assert.equal(next.store["zq.init-reason"], undefined);
  assert.deepEqual(init(applied), WIN);  // only once: then the box's size again
  next.store["zq.init-reason"] = "restart";
  const codec = await recoveryPage(2, next.store);
  codec.session(4);
  codec.updateInfo(1328,658);
  assert.deepEqual(init(codec), WIN); // stale fallback must not force a reconnect
  const odd = await recoveryPage(2);
  assert.deepEqual(init(odd,1280,649), {w:1280,h:650});
  odd.session(4);
  odd.updateInfo(1280,650);
  assert.deepEqual(init(odd,1280,649), {w:1280,h:650});
  console.log("INIT follows a settled aspect change and reuses even heights without a one-pixel restart.");
}
{
  const page = await recoveryPage(1);  // H.264: a reopened socket may wait for its first frame
  page.session(4);
  page.tick(10000);
  assert.deepEqual(page.resizes, []);
}
{
  const still = await recoveryPage(2);
  still.session(4);
  still.tick(4900);
  still.note("frame");
  still.tick(12000, {sockState: 1, sockVideoMsgs: 0, sockAgeMs: 10000});
  assert.deepEqual(still.resizes, []);  // stats can lag a real frame
  still.note("close");
  still.tick(9000);
  assert.deepEqual(still.resizes, []);
  still.connect();
  still.tick(7999);
  assert.deepEqual(still.resizes, []);
  still.tick(1);
  assert.equal(still.resizes.length, 1);
}
{
  const {window, resizes, session, updateInfo, tick} = await recoveryPage(2);
  session(4);
  tick(4999);
  assert.deepEqual(resizes, []);
  session(4); // duplicate state reports do not reset the wait
  tick(1);
  assert.deepEqual(resizes, [{w: 1328, h: 656}]);  // a size other than the session's
  updateInfo(1328, 656);  // the box restarted the session at that size
  tick(5000);
  assert.equal(resizes.length, 1);  // 20 s between restarts
  tick(20000);
  assert.deepEqual(resizes, [{w: 1328, h: 656}, {w: 1328, h: 658}]);  // differs again: back to full
  // A reused session of another size: the kick asks for the window's own size,
  // never a mix of the session's width and the window's height.
  const mixed = await recoveryPage(2, {session: JSON.stringify({w: 1200, h: 600})});
  mixed.session(4);
  mixed.tick(9000);
  assert.deepEqual(mixed.resizes, [WIN]);
  tick(30000);
  assert.equal(resizes.length, 2);  // at most twice per page load
  assert.equal(window.__zq.kicks, 2);
  // Recorded 2026-10-22: the box ended the session after the first INIT and the
  // phone came back 13 s later while the (older) socket was still empty: no kick
  // until the new session itself has run 8 s without video.
  const fresh = await recoveryPage(2);
  fresh.session(4); fresh.session(6);
  fresh.tick(13000);
  fresh.session(4);
  fresh.tick(7999);
  assert.deepEqual(fresh.resizes, []);  // the new session gets the full 8 s
  fresh.tick(1);
  assert.equal(fresh.resizes.length, 1);
  // Review case: a stale remembered 1200x600, but this page's INIT (sent before
  // session_state arrived) gave the box the window size. The recovery must
  // differ from what the box holds, not from the remembered size.
  const early = await recoveryPage(2, {session: JSON.stringify({w: 1200, h: 600})});
  early.window.__zq.initSize(WIN.w, WIN.h);  // load INIT before session_state: window size
  early.session(4);
  early.tick(9000);
  assert.deepEqual(early.resizes, [{w: 1328, h: 656}]);
  console.log("No-video recovery restarts a dead session twice at most and leaves still screens alone.");
}

{
  const p = await recoveryPage(2);
  p.session(4);
  p.tick(749);
  assert.deepEqual(p.retries, []);
  p.tick(1);
  p.note("frame"); // a delta is not a picture
  p.tick(1500);
  p.tick(1500);
  assert.deepEqual(p.retries, [750,2250]);
  p.paint();
  p.tick(10000);
  assert.deepEqual(p.resizes, []);
  p.session(6); p.reset(); p.session(4); // same worker socket, new phone session
  p.note("frame", false, 0); // message queued before the renderer reset
  p.tick(750);
  assert.equal(p.retries.length, 3);
  p.tick(7250);
  assert.equal(p.resizes.length, 1);
  const healthy = await recoveryPage(2);
  healthy.session(4); healthy.note("frame"); healthy.paint();
  healthy.tick(1000); healthy.tick(8000);
  assert.deepEqual(healthy.retries, []);
  assert.deepEqual(healthy.resizes, []);
  console.log("HEVC retries stop after paint and rearm after END on a surviving socket.");
}
{
  const p = await recoveryPage(2);
  p.session(4);
  p.tick(750);
  p.note("frame", true);
  p.tick(1500);
  p.tick(500);
  assert.deepEqual(p.retries, [750,2250]); // a delta before the second request is stale
  p.note("frame", true);
  p.tick(250);
  p.note("frame", true);
  p.tick(10000);
  assert.deepEqual(p.retries, [750,2250,3000]);
  assert.deepEqual(p.resizes, []); // exhausted retries never force a new size on partial input

  for (const event of ["paint", "key", "end", "close", "replace"]) {
    const x = await recoveryPage(2);
    x.session(4);
    x.tick(750);
    x.tick(1500);
    x.note("frame", true);
    x.tick(499);
    if (event === "paint") x.paint();
    if (event === "key") x.note("frame", false);
    if (event === "end") { x.session(6); x.session(4); }
    if (event === "close") x.note("close");
    if (event === "replace") x.connect();
    x.tick(1);
    assert.deepEqual(x.retries, [750,2250], event);
  }
  console.log("A late delta gets one extra picture request only on the same unpainted connection.");
}
{
  const p = await recoveryPage(2);
  p.session(4); p.paint(); p.session(6); p.session(4);
  p.tick(750); p.tick(1500); p.tick(2250); p.tick(250);
  assert.deepEqual(p.reopens, [4500]);
  p.connect(); p.tick(750); p.tick(1500); p.tick(2250);
  p.note("frame"); p.paint(); p.tick(10000);
  assert.deepEqual(p.resizes, []);
  assert.deepEqual(p.reopens, [4500]);
  console.log("A reused silent connection gets one video-only retry before changing INIT.");
}
for (const accepted of [false,true]) for (const outcome of ["picture","silent","new session","slow handshake"]) {
  const p = await recoveryPage(2);
  const retryAt = accepted ? 3000 : 5000;
  p.session(4); p.tick(750);
  if (accepted) p.layoutAccepted();
  p.tick(1500); p.tick(retryAt-2251);
  assert.deepEqual(p.reopens, []);
  p.tick(1);
  assert.deepEqual(p.reopens, [retryAt]);
  if (outcome === "slow handshake") { p.note("close"); p.tick(2000); }
  p.connect();
  if (outcome === "new session") { p.session(6); p.session(4); }
  const grace = accepted && outcome !== "slow handshake" ? 2000 : 1250;
  p.tick(750); p.tick(grace-751);
  assert.deepEqual(p.resizes, []);
  if (outcome === "picture") { p.note("frame"); p.paint(); }
  p.tick(1);
  assert.equal(p.resizes.length, ["silent","slow handshake"].includes(outcome) ? 1 : 0);
  assert.deepEqual(p.reopens, [retryAt]);
}
for (const condition of ["cold", "input", "paint"]) {
  const p = await recoveryPage(2);
  if (condition === "cold") p.session(3);
  p.session(4);
  p.tick(750);
  p.layoutAccepted();
  p.tick(1500);
  if (condition === "input") p.note("frame",true);
  if (condition === "paint") p.paint();
  p.tick(750);
  assert.deepEqual(p.reopens, [], condition);
  p.tick(1700);
  p.note("frame"); p.paint(); p.tick(10000);
  assert.deepEqual(p.resizes, [], condition);
}
console.log("An active session can retry video early after a layout reply. Cold starts and late frames keep their socket.");
for (const outcome of ["picture", "silent", "late frame", "no layout"]) {
  const p = await recoveryPage(2);
  p.session(3); p.tick(3500); p.session(4);
  p.tick(750);
  if (outcome !== "no layout") p.layoutAccepted();
  p.tick(1500); p.tick(2749);
  assert.deepEqual(p.reopens, []);
  if (outcome === "late frame") p.note("frame");
  p.tick(1);
  if (outcome === "late frame" || outcome === "no layout") {
    assert.deepEqual(p.reopens, []);
    assert.equal(p.resizes.length, Number(outcome === "no layout"));
    continue;
  }
  assert.deepEqual(p.reopens, [8500]);
  p.connect(); p.tick(750); p.tick(499);
  assert.deepEqual(p.resizes, []);
  if (outcome === "picture") { p.note("frame"); p.paint(); }
  p.tick(1);
  assert.equal(p.resizes.length, Number(outcome === "silent"));
}
console.log("Cold CarPlay waits five seconds after STARTED before trying one video-only recovery on an acknowledged layout.");
