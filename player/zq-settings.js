// In-car video settings for the zjinnova player.
// Loaded by player.html before the vendor bundle; the patched bundle reads
// window.__zq for the stream size, frame rate and codec it requests.
// The "Video" button appears on the box's home screen (Tesla house icon).

(function () {
  if (window.__zqLoaded) return; // idempotent: tolerate a double <script> include
  window.__zqLoaded = true;

  const PROJECT = "ownice-tesla-carplay";
  const PROJECT_URL = "github.com/alexcding/ownice-tesla-carplay";
  const KEY = "zq.settings";
  const NATIVE_HEVC = false; // set by the opt-in native package builder
  const PAIRED_RECEIVER = false; // native CarPlay view areas
  // vmode is the video mode sent to the box as is_h264_mode: 0 JPEG (local decode),
  // 1 H.264 passthrough, 2 HEVC passthrough. The box treats any non-zero value as
  // passthrough; the codec is decided by what the native receiver advertises (2 vs 1).
  const DEFAULTS = {res: "auto", fps: 60, vmode: NATIVE_HEVC ? 2 : 1, smooth: false, sock: "worker"};
  const AUTO_MAX_HEIGHT = 1200; // Keep default traffic bounded on larger panels.
  // Auto HD: the window size scaled up (by devicePixelRatio, at least 1.5x)
  // within DiPlay's ~3.7 MP budget for 50+ fps.
  const HD_MIN_SCALE = 1.5;
  const HD_MAX_PIXELS = 3.7e6;
  const HD_MAX_HEIGHT = 1800;
  const RESOLUTIONS = [
    ["auto", "Auto (1×)"],
    ["hd", "Auto HD"],
    ["540", "540p"],
    ["720", "720p"],
    ["900", "900p"],
    ["1080", "1080p"],
    ["1440", "1440p"],
  ];
  // Match the areas advertised by the paired receiver. Each preset keeps
  // one coded size while the iPhone lays out the visible portion.
  const DISPLAYS = [
    {key:"auto", label:"Native", w:1920, h:1080, side:1168, wide:{w:1184,h:920}},
    {key:"medium", label:"Medium", w:2304, h:1296, side:1408, wide:{w:1424,h:1106}},
    {key:"high", label:"High", w:2560, h:1440, side:1552, wide:{w:1584,h:1230}},
  ];
  function closestArea(w,h) {
    // The geometric mean is where both rectangles fill equal viewport area.
    const ratio = w/h, middle = this.wide.w/this.wide.h;
    if (ratio >= Math.sqrt(middle * this.w/this.h)) return 0;
    // Preserve the full grid height in the default Tesla side window.
    if (this.key === "auto" && ratio <= 4/3) return 1;
    return ratio < Math.sqrt(middle * this.side/this.h) ? 1 : 2;
  }
  for (const profile of DISPLAYS) profile.area = closestArea;
  const PAIRED_RESOLUTIONS = DISPLAYS.map(p => [p.key, p.label, p.h + "p"]);
  function viewProfile(w,h) {
    if (w === display.w && (h === display.h || h === display.h - 2)) return display;
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      const value = saved && typeof saved === "object" ? saved : {};
      const vmode = value.vmode === undefined && typeof value.h264 === "boolean"
        ? (value.h264 ? 1 : 0) : (value.vmode === undefined ? DEFAULTS.vmode : value.vmode);
      delete value.touch; // Retire the old Raw/Stock picker, including saved overrides.
      return {...DEFAULTS, ...value, vmode};
    } catch (e) {
      return {...DEFAULTS};
    }
  }

  function save(s) {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
      return true;
    } catch (e) {
      return false;
    }
  }

  const settings = load();
  // Retire earlier paired presets, including an explicitly saved 720p.
  const options = PAIRED_RECEIVER ? PAIRED_RESOLUTIONS : RESOLUTIONS;
  if (!options.some(([key]) => key === settings.res)) settings.res = "auto";
  const display = DISPLAYS.find(p => p.key === settings.res) || DISPLAYS[0];
  delete settings.resolutionChosen;
  const pairedViews = PAIRED_RECEIVER;
  // The native receiver negotiates before the browser opens. Never let a
  // stale preference or temporary decoder refusal flip it back to AVC.
  if (NATIVE_HEVC) {
    settings.vmode = 2;
    settings.smooth = false; // HEVC automatically paces bursts, including old Smooth profiles.
    settings.fps = 60; // Ignore 30 fps preferences from earlier players.
  } else if (![0, 1].includes(settings.vmode)) settings.vmode = 1;
  delete settings.h264;
  delete settings.debug; // Ignore the retired in-car overlay preference.

  // Read the control socket's session messages (the box's view of the phone
  // session) for Chrome diagnostics and the no-video recovery below. One
  // listener on that socket; video is untouched.
  // since: when session_state last changed (the no-video recovery measures how
  // long the running session itself has been without video).
  // First events on this page, in ms since navigation (including failed
  // attempts). These distinguish a silent sender from a slow first decode.
  const startup = {};
  function startupLine() {
    const ms = value => value == null ? "…" : value + " ms";
    const input = settings.sock === "worker" ? " · video " + ms(startup.input) : "";
    return "From load · INIT " + ms(startup.init) + input + " · draw " + ms(startup.draw);
  }
  let interruptedAt = null, lastReconnect = null;
  const sessionHistory = [];
  const ctrl = {state: null, since: 0, starts: 0, phone: null};
  if (window.WebSocket) {
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = class extends NativeWebSocket {
      constructor(url, protocols) {
        super(url, protocols);
        if (!/:(9002|9112)(\/|\?|$)/.test(String(url))) return;
        this.addEventListener("message", e => {
          let m;
          try {
            m = JSON.parse(e.data);
          } catch (err) {
            return; // not a JSON control message
          }
          if (!m || typeof m !== "object") return;
          if (m.message_id === 11) {
            const ended = [0,6,8].includes(m.session_state);
            const changedProjection = m.phone_type && m.phone_type !== (ctrl.phone || 5);
            // The receiver's size file can outlive a projection session.
            // Discard even an in-flight read once that session is gone.
            if (pairedViews && (m.session_state !== 4 || m.phone_type !== 5)) {
              acceptDisplayReport = false;
              reportedSize = null;
            }
            if (pairedViews && (ended || changedProjection)) {
              boxSize = sessionSize = null;
              if (changedProjection) lastCarPlayInit = null;
            }
            if (m.session_state !== ctrl.state) {
              sessionHistory.push(m.session_state);
              if (sessionHistory.length > 6) sessionHistory.shift();
              if (ctrl.state === 4) interruptedAt ??= performance.now();
              // END clears the renderer, but the worker socket can survive it.
              // Frames from the previous session must not disarm the next one.
              if (ended) {
                const current = sockets.get(nextSocket);
                if (current) {
                  current.previousPicture ||= current.zqPainted;
                  current.receivedVideo = false;
                  current.needsKey = false;
                  current.zqPainted = false;
                  current.zqLayoutAccepted = false;
                  current.retries = 0;
                }
              }
              ctrl.since = performance.now();
              if (m.session_state === 4) ctrl.starts++;
            }
            ctrl.state = m.session_state;
            ctrl.phone = m.phone_type;
          }
          // UPDATE_INFO: the size the box's session now has.
          if (m.message_id === 14 && m.width > 0 && m.height > 0) sessionUpdated(m.width, m.height);
        });
      }
    };
  }
  const target = Number(settings.res) || 0;
  function hdScale(w,h) {
    const desired = Math.max(window.devicePixelRatio || 1, HD_MIN_SCALE);
    const factor = Math.min(desired, Math.sqrt(HD_MAX_PIXELS / (w*h)));
    return Math.max(1, factor);
  }

  // The patched bundle opens the video socket through videoSocket(). In
  // "worker" mode the socket lives in worker.js, so frames go straight to the
  // decoder instead of through this (busy) main thread; the bundle gets a
  // WebSocket-like stand-in driven by {id: "ws"} notes from the worker.
  const sockets = new Map(); // id -> stand-in
  let nextSocket = 0;
  let videoWorker = null;

  function videoSocket(url, worker, requestPicture) {
    videoWorker = worker;
    if (worker && !worker.zqWake) {
      worker.zqWake = true;
      worker.addEventListener("message", onWorkerNote);
    }
    if (settings.sock !== "worker" || !worker) return new WebSocket(url);
    const id = ++nextSocket;
    const sock = {
      readyState: 0, // WebSocket.CONNECTING
      binaryType: "arraybuffer",
      zqSock: id,
      worker,
      requestPicture,
      retries: 0,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(data) {
        if (sock.readyState === 1) worker.postMessage({id: "WsSend", sock: id, data});
      },
      close() {
        if (sock.readyState >= 2) return;
        sock.readyState = 3;
        sockets.delete(id);
        worker.postMessage({id: "WsClose", sock: id});
      },
    };
    sockets.set(id, sock);
    worker.postMessage({id: "WsOpen", sock: id, url});
    return sock;
  }

  function onWorkerSocket({sock: id, ev, needsKey, generation = 0}) {
    const sock = sockets.get(id);
    if (!sock) return; // closed by the page already
    if (ev === "open") {
      sock.readyState = 1;
      sock.openedAt = performance.now();
      if (sock.onopen) sock.onopen({});
    } else if (ev === "frame") {
      if (generation !== (sock.worker.zqGeneration ?? 0)) return;
      startup.input ??= Math.round(performance.now());
      sock.receivedVideo = true;
      sock.needsKey = needsKey;
      if (sock.onmessage) sock.onmessage({zq: true}); // frames arriving; data stays in the worker
    } else if (ev === "error") {
      if (sock.onerror) sock.onerror({});
    } else if (ev === "close") {
      sock.readyState = 3;
      sockets.delete(id);
      if (sock.onclose) sock.onclose({});
    }
  }

  // The bundle is terminating a worker: its sockets die with it.
  function workerGone(worker) {
    if (worker === videoWorker) videoWorker = null;
    for (const [id, sock] of sockets) {
      if (sock.worker !== worker) continue;
      sock.readyState = 3;
      sockets.delete(id);
      if (sock.onclose) sock.onclose({});
    }
  }

  // One pointer owns the entire gesture. Keep the vendor mouse/touch handlers
  // only on older browsers. Never wait for an animation frame to send input.
  const rawTouch = typeof window.PointerEvent === "function";
  // Chrome can report raw motion in outer-window coordinates inside a
  // scaled iframe. Keep drag, down and up in the same player viewport.
  const MOVE_EVENT = window.top === window && "onpointerrawupdate" in window
    ? "pointerrawupdate" : "pointermove";
  const touchStats = {event: rawTouch ? MOVE_EVENT : "touchmove", moves: 0, sent: 0, delay: 0, since: 0};
  // Touch-to-frame: from a touch-down to the first video frame after a still
  // screen (worker "wake" note). The phone round trip, without decode/display.
  const WAKE_WINDOW = 1000;
  const wake = {down: 0, last: 0, samples: []};
  let touchMap = null;
  let touchSend = null;
  let gesture = null;

  function touchSender(map, send) {
    touchMap = map;
    touchSend = send;
  }
  // Debug/test: the phone coordinates a tap at client (x, y) maps to.
  function mapTouch(x, y) {
    return touchMap ? touchMap({x, y}) : null;
  }

  function countMove(e) {
    touchStats.moves++;
    touchStats.delay += Math.max(0, performance.now() - e.timeStamp);
  }

  // Send input first. A tap can finish before the first move hint, and
  // the phone may not animate a button until the finger lifts.
  function hintTouch() {
    if (NATIVE_HEVC && videoWorker) {
      videoWorker.postMessage({id:"Touch", generation:videoWorker.zqGeneration ?? 0});
    }
  }

  function onPointerDown(e) {
    const start = performance.now();
    const t = e.target;
    if (gesture || !touchSend || !e.isPrimary || e.button !== 0 ||
        !t.closest?.(".player-box") || t.closest("#zq-btn, #zq-panel, button, input, a")) return;
    wake.down = performance.timeOrigin + start;
    wake.dispatchMs = Math.max(0, start - e.timeStamp);
    if (e.cancelable) e.preventDefault();
    const {x, y} = mapTouch(e.clientX, e.clientY);
    gesture = {id: e.pointerId, x, y, raw: false, started: e.timeStamp, nextHint: e.timeStamp + 80};
    touchSend(x, y, true);
    hintTouch();
    // Keep releases outside the picture. Window listeners still work if the
    // pointer has already gone up by the time capture is requested.
    try { t.setPointerCapture(e.pointerId); } catch {}
  }

  function sendMove(e) {
    const {x, y} = mapTouch(e.clientX, e.clientY);
    if (x === gesture.x && y === gesture.y) return;
    gesture.x = x;
    gesture.y = y;
    touchStats.sent++;
    touchSend(x, y, true);
    // A short swipe can be over before 200 ms. Use one short hint for
    // its moving portion, then renew only during sustained movement.
    if (NATIVE_HEVC && videoWorker && e.type !== "pointerup" && e.timeStamp >= gesture.nextHint) {
      const early = e.timeStamp - gesture.started < 200;
      gesture.nextHint = e.timeStamp + (early ? 120 : 80);
      videoWorker.postMessage({id:"Drag", early, generation:videoWorker.zqGeneration ?? 0});
    }
  }

  function onPointerMove(e) {
    if (!gesture || e.pointerId !== gesture.id) return;
    if (e.timeStamp < gesture.started) return;
    if (e.pointerType === "mouse" && !(e.buttons & 1)) return release();
    // Some browsers expose raw updates but only dispatch pointermove.
    // Once raw data arrives, ignore its frame-aligned duplicate.
    if (e.type === "pointerrawupdate") gesture.raw = true;
    else if (gesture.raw) return;
    touchStats.event = e.type;
    countMove(e);
    sendMove(e);
  }

  function release() {
    if (!gesture) return;
    const {x, y} = gesture;
    gesture = null;
    touchSend(x, y, false);
    hintTouch();
  }

  function onPointerEnd(e) {
    if (!gesture || e.pointerId !== gesture.id) return;
    // Up can contain the last sample of a quick swipe. Cancellation and
    // lost capture can have zero coordinates, so use the last known point.
    if (e.type === "pointerup") sendMove(e);
    release();
  }

  function onWorkerNote(e) {
    const d = e.data;
    if (d && d.id === "render") {
      if ((d.generation ?? 0) !== (e.currentTarget?.zqGeneration ?? 0) ||
          (d.sock && !sockets.has(d.sock))) return;
      startup.draw ??= Math.round(performance.now());
      if (interruptedAt != null && ctrl.state === 4) {
        lastReconnect = Math.round(performance.now() - interruptedAt);
        interruptedAt = null;
      }
    }
    if (!d || d.id !== "wake" || !wake.down || e.currentTarget !== videoWorker ||
        (d.generation ?? 0) !== (videoWorker?.zqGeneration ?? 0) || (d.sock && !sockets.has(d.sock))) return;
    const ms = d.t - wake.down;
    if (ms < 0 || ms > WAKE_WINDOW) return;
    wake.sampleDown = wake.down;
    wake.drawMs = d.drawMs;
    wake.down = 0;
    wake.last = ms;
    wake.samples.push(ms);
    if (wake.samples.length > 20) wake.samples.shift();
  }

  if (rawTouch) {
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, true);
    if (MOVE_EVENT === "pointerrawupdate") window.addEventListener(MOVE_EVENT, onPointerMove, true);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      window.addEventListener(type, onPointerEnd, true);
    }
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", () => { if (document.hidden) release(); });
  } else {
    window.addEventListener("touchmove", countMove, {capture: true, passive: true});
  }

  // "Touch …" panel line; counters cover the time since the previous call.
  function touchLine() {
    const now = performance.now();
    const s = touchStats;
    const secs = s.since ? (now - s.since) / 1000 : 0;
    const out = !secs || !s.moves ? `Touch ${s.event} · drag to measure`
      : `Touch ${s.event} · ${Math.round(s.moves / secs)} moves/s` +
        (rawTouch ? ` · ${Math.round(s.sent / secs)} sent/s` : "") +
        ` · input delay ${(s.delay / s.moves).toFixed(1)} ms`;
    Object.assign(s, {moves: 0, sent: 0, delay: 0, since: now});
    return out;
  }

  function wakeLine() {
    if (!wake.samples.length) return "Touch→frame · tap a still screen to measure";
    const avg = wake.samples.reduce((a, b) => a + b, 0) / wake.samples.length;
    return `Touch→frame ${Math.round(wake.last)} ms · avg ${Math.round(avg)} ms (${wake.samples.length})`;
  }

  // INIT size. CarPlay fixes the phone's screen size when its session starts:
  // the box sets a session up at the size of the last INIT it received and
  // restarts it (~13 s phone reconnect) whenever a later INIT asks for another
  // size. So restart only when it is wanted:
  //   load:    reuse the paired display, including a live recovery height.
  //   resize:  switch visible areas. Unpaired HEVC changes stream on aspect changes.
  //   restart: request a different size for deliberate no-video recovery.

  const SESSION_KEY = "zq.session";
  let sessionSize = null; // {w, h} remembered from the last UPDATE_INFO (any page)
  let boxSize = null; // what the box holds, as this page knows it: last INIT sent or UPDATE_INFO
  // A restart itself causes END. Remember its request only for the next
  // watchdog attempt, never as evidence of a live display on load.
  let lastCarPlayInit = null;
  let lastWindow = null; // the window-based size at this page's last INIT
  let reportedSize = null;
  let acceptDisplayReport = true;
  async function readDisplaySize() {
    // Race the normal control handshake. Never wait for HTTP to send INIT,
    // and never apply a late reply to a live session or deliberate restart.
    try {
      const response = await fetch("/zq-video-size.txt", {cache:"no-store", signal:AbortSignal.timeout(1000)});
      if (!response.ok) return;
      const line = await response.text();
      if (!acceptDisplayReport || boxSize || lastWindow || !/^[0-9a-f]{8} [0-9a-f]{8} 0000003c\n$/.test(line)) return;
      reportedSize = {w:parseInt(line.slice(0,8),16), h:parseInt(line.slice(9,17),16)};
    } catch {} // Older receiver or a cold start before display negotiation.
  }
  try {
    const v = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (v && v.w > 0 && v.h > 0) sessionSize = {w: v.w | 0, h: v.h | 0};
  } catch (e) {
    // none remembered
  }
  function sessionUpdated(w, h) {
    boxSize = {w, h};
    if (sessionSize && sessionSize.w === w && sessionSize.h === h) return;
    sessionSize = {w, h};
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(sessionSize)); } catch (e) {} // this page only
  }
  // A reason applies to the INIT that follows it: the bundle sends that within
  // 500 ms (resize debounce), so a reason no INIT picked up expires.
  const REASON_TTL = 2000;
  let pending = null; // {reason, at}
  function requestInit(reason) {
    pending = {reason, at: performance.now()};
  }
  // "Apply & reload" carries its reason to the next page load: "resize" for a
  // new resolution or frame rate. Ignore old codec-switch restarts.
  const APPLY_KEY = "zq.init-reason";
  let loadReason = "load";
  try {
    const r = sessionStorage.getItem(APPLY_KEY);
    if (r === "resize") loadReason = r;
    sessionStorage.removeItem(APPLY_KEY);
  } catch (e) {
    // blocked: the reload reuses the box's size until the next real resize
  }
  function applyReason(reason) {
    try { sessionStorage.setItem(APPLY_KEY, reason); } catch (e) {}
  }
  const same = (a, b) => !!a && !!b && a.w === b.w && a.h === b.h;
  // A reload can hit the 500 ms INIT fallback before the first session
  // report. Restoring the normal height then restarts a live phone. Only
  // carry the recovery height across an immediate same-tab navigation.
  const LIVE_HEIGHT_KEY = "zq.live" + (display.h - 2);
  const isRecovery = size => size?.w === display.w && size.h === display.h - 2;
  window.addEventListener("pagehide", () => {
    release();
    if (!pairedViews) return;
    try {
      if (ctrl.state === 4 && ctrl.phone === 5 && isRecovery(boxSize) &&
          same(boxSize, sessionSize)) sessionStorage.setItem(LIVE_HEIGHT_KEY, String(Date.now()));
      else sessionStorage.removeItem(LIVE_HEIGHT_KEY);
    } catch {} // storage disabled
  });
  function hasLiveRecoverySize() {
    if (boxSize) return isRecovery(boxSize);
    if (!isRecovery(sessionSize)) return false;
    try {
      const age = Date.now() - Number(sessionStorage.getItem(LIVE_HEIGHT_KEY));
      return age >= 0 && age < 10000;
    } catch { return false; }
  }
  // Ignore small toolbar and alignment changes. A real change requires
  // the iPhone to lay out a new screen, which can restart CarPlay.
  function differentLayout(a, b) {
    return !!a && !!b && Math.abs(a.w * b.h - b.w * a.h) > 0.04 * Math.max(a.w * b.h, b.w * a.h);
  }
  // Chrome pauses at the outer display size during fullscreen animation,
  // then reports the usable viewport after its toolbar appears. Committing
  // that intermediate size costs a second phone reconnect.
  const LAYOUT_SETTLE_MS = 1250;
  let layout = null;
  function resizeLayout(size, ready, send) {
    // Resize is also fired during animation, minimize and reconnect. Never
    // replace the initial INIT or a deliberate recovery timer.
    layout = size.w >= 320 && size.h >= 240
      ? {size, ready, send, after: performance.now() + LAYOUT_SETTLE_MS} : null;
  }
  function checkLayout() {
    if (!layout || document.hidden || performance.now() < layout.after || !layout.ready()) return;
    const {size, send} = layout;
    layout = null;
    if (pairedViews || !differentLayout(boxSize, size)) return;
    requestInit("resize");
    send();
  }
  // Called by the patched bundle with the INIT size it computed (window based,
  // capped and 16-aligned); returns the size to send.
  function initSize(w, h, viewportW = w, viewportH = h) {
    startup.init ??= Math.round(performance.now());
    const fresh = pending && performance.now() - pending.at <= REASON_TTL;
    const reason = fresh ? pending.reason : loadReason;
    pending = null;
    loadReason = "load";
    const hevc = window.__zq.carPlayLayout;
    // Auto: near 16:9, fit an exact 16:9 stream within the capped size.
    // Multiples of 32 give an aligned width and an even height.
    if (hevc && !target && Math.abs(w / h * 9 / 16 - 1) <= 0.03) {
      const units = Math.floor(Math.min(w / 32, h / 18));
      if (units > 0) { w = units * 32; h = units * 18; }
    }
    // The phone rounds 649 lines to 650. Always request the same even
    // height on first load and on reconnect, including before UPDATE_INFO.
    if (hevc && h % 2) h++;
    if (hevc && pairedViews) {
      w = display.w; h = display.h;
    }
    const win = {w, h};
    const held = boxSize || (ctrl.state === 4 ? sessionSize : null);
    let out;
    if (reason === "restart") {
      // Any size other than the box's makes it restart the session: the
      // window's own size, or 2 px shorter when that is what it holds.
      const previous = held || lastCarPlayInit;
      out = same(previous, win) || !previous ? {w, h: h - 2} : win;
    } else if (reason === "load" && !lastWindow && !boxSize && hevc && PAIRED_RECEIVER &&
               ctrl.state === 4 && ctrl.phone === 5 && viewProfile(reportedSize?.w, reportedSize?.h)) {
      out = reportedSize;
    } else if (reason === "load" && !lastWindow && ctrl.state === null &&
               hevc && window.__zq.pairedViews && hasLiveRecoverySize()) {
      out = {w, h:h-2};
    } else if (hevc && pairedViews) {
      out = reason === "load" && ctrl.state === 4 && viewProfile(held?.w,held?.h) ? held : win;
    } else if ((reason === "resize" && (!same(lastWindow, win) || (hevc && differentLayout(held, win)))) ||
               (hevc && !lastWindow && differentLayout(held, win))) {
      out = win;
    } else {
      out = ctrl.state === 4 && held ? held : win;
    }
    boxSize = {w: out.w, h: out.h};
    lastCarPlayInit = hevc && pairedViews ? boxSize : null;
    lastWindow = win;
    // Until UPDATE_INFO the old picture still uses its original touch bounds.
    if (!hevc || !touchSize) touchSize = boxSize;
    // For the Chrome preview: what the last INIT asked for, and why.
    window.__zq.lastInit = {w: out.w, h: out.h, window: `${w}x${h}`,
      viewport: `${viewportW}×${viewportH}`, reason, state: ctrl.state};
    return out;
  }
  // Touch clamp bounds (patched bundle ka()): the stream the bundle itself
  // derives from UPDATE_INFO (streamFrame), else the size this page requested.
  let touchSize = null;
  let layoutTimer;
  function streamFrame(w, h) {
    if (w > 0 && h > 0) {
      // A delayed view-area acknowledgement can change the mapping after
      // pointerdown. End the old drag at its last valid phone coordinate.
      const changed = touchSize && (w !== touchSize.w || h !== touchSize.h);
      if (changed) release();
      if (window.__zq.pairedViews) {
        // The worker cannot resize its backing store until the next draw.
        // Clip the old frame at its original scale now, so CSS centering
        // and the touch transform use the same left edge even on a still.
        const canvas = document.querySelector?.(".player-box canvas");
        const paired = ctrl.phone === 5 && (
          (w === display.w || w === display.side) && viewProfile(display.w,h) ||
          w === display.wide.w && h === display.wide.h);
        if (canvas) {
          if (paired) {
            canvas.dataset.zqWidth = String(w);
            canvas.dataset.zqHeight = String(h);
          } else {
            delete canvas.dataset.zqWidth;
            delete canvas.dataset.zqHeight;
          }
        }
        if (changed) {
          clearTimeout(layoutTimer);
          const sock = sockets.get(nextSocket);
          if (paired && sock?.zqPainted) {
            const session = ctrl.starts, generation = sock.worker.zqGeneration;
            layoutTimer = setTimeout(() => {
              if (document.hidden || ctrl.state !== 4 || ctrl.phone !== 5 || session !== ctrl.starts ||
                  sockets.get(nextSocket) !== sock || !sock.zqPainted || sock.readyState !== 1) return;
              sock.worker.postMessage({id:"RetryLayout", sock:sock.zqSock, generation, w, h});
            }, 1500);
          }
        }
      }
      touchSize = {w, h};
    }
  }

  window.__zq = {
    pairedViews,
    viewProfile,
    // multiplier applied by the player to the window size it requests
    get scale() {
      const el = document.documentElement;
      const h = el.clientHeight || window.innerHeight || 720;
      if (target) return target / h;
      if (settings.res !== "hd") return 1;
      const w = el.clientWidth || window.innerWidth || 1280;
      return hdScale(w,h);
    },
    maxh: target || (settings.res === "hd" ? HD_MAX_HEIGHT : AUTO_MAX_HEIGHT),
    fps: settings.fps,
    mode: settings.vmode,
    // Before the first phone report, preserve the outstanding control-open INIT.
    get carPlayLayout() { return this.mode === 2 && (!ctrl.phone || ctrl.phone === 5); },
    h264: settings.vmode > 0, // compat: any non-zero mode is compressed passthrough

    smooth: settings.smooth,
    rawTouch,
    touchStats,
    touchSender,
    mapTouch,
    wake,
    stats: null, // set once per second by the patched bundle from worker.js
    videoSocket,
    onWorkerSocket,
    workerGone,
    resizeLayout,
    receiverLines,
    initSize, // INIT size policy (patched bundle), see above
    streamFrame, // the bundle's UPDATE_INFO stream size (patched bundle)
    touchBounds: () => touchSize, // touch clamp bounds (patched bundle ka()); null: stock
    kicks: 0,
    pictureRequests: 0,
  };
  if (PAIRED_RECEIVER) void readDisplaySize();

  // No-video recovery. After the phone has run a session with no player
  // connected for a while (browser closed, adapter booted before the page
  // opened), HEVC never resumes: a new video socket stays open with zero
  // messages and the keyframe request gets no answer. A same-size INIT does
  // not help; an INIT with a different size makes the box restart the CarPlay
  // session, which recovers. A healthy reload took ~4 s. Allow 5 s for
  // the first connection and retain the full 8 s after a restart or resync.
  const FIRST_VIDEO_WAIT = 5000;
  const LAYOUT_RETRY_WAIT = 3000;
  const REOPEN_GRACE = 1250;
  const RECONNECT_WAIT = 8000;
  const KICK_INTERVAL = 20000;
  const KICK_LIMIT = 2;
  let lastKick = -Infinity;
  let retriedSession = 0;
  let initialDeadline = null;
  setInterval(() => {
    if (!window.__zq.carPlayLayout || ctrl.state !== 4) return;
    checkLayout();
    // Only worker sockets have stand-ins. Use their live events: the 1 Hz
    // stats can still say zero after the first frame or a socket replacement.
    const sock = sockets.get(nextSocket);
    if (!sock || sock.readyState !== 1 || sock.zqPainted || document.hidden) return;
    const now = performance.now();
    const elapsed = now - Math.max(ctrl.since, sock.openedAt);
    // The socket-open request can precede the phone's screen setup. Retry
    // while waiting for a first picture, including delta-only input. Never
    // use an idle decoder or the absence of motion to restart a painted page.
    // A late delta can be the only packet on a still screen. The worker
    // checks its keyframe timeout only on subsequent input. Allow one more
    // request on this socket if input AFTER both retries still needs a key.
    const lateDelta = sock.retries === 2 && sock.needsKey && now - sock.lastRequest >= 500;
    const initial = elapsed >= [750, 2250][sock.retries] && elapsed < FIRST_VIDEO_WAIT;
    if (sock.requestPicture && (initial || lateDelta) && sock.requestPicture()) {
      sock.retries++;
      sock.lastRequest = now;
      sock.needsKey = false;
      window.__zq.pictureRequests++;
    }
    if (sock.receivedVideo) return;
    // On an existing session a matched layout reply tells us the receiver
    // has handled the control request. Try the video socket inside the first
    // five seconds, without advancing the deadline for restarting the phone.
    // On cold starts allow the full wait for phone setup. If the receiver
    // answered the layout request, try just the video connection before
    // paying for a second phone negotiation.
    const first = ctrl.starts === 1 && nextSocket === 1 && !window.__zq.kicks;
    const attached = first && sessionHistory.length === 1;
    const retryWait = attached && sock.zqLayoutAccepted ? LAYOUT_RETRY_WAIT : FIRST_VIDEO_WAIT;
    if ((sock.previousPicture || attached || (first && sock.zqLayoutAccepted)) && sock.retries >= 2 &&
        elapsed >= (first ? retryWait : 4500) &&
        ctrl.phone === 5 && retriedSession !== ctrl.starts) {
      retriedSession = ctrl.starts;
      if (first) initialDeadline = Math.max(now - elapsed + FIRST_VIDEO_WAIT, now + REOPEN_GRACE);
      sock.worker.postMessage({id: "RetryVideo", sock: nextSocket});
      return;
    }
    // An old socket can survive a phone restart. Give both the running
    // session and the open socket the full wait before changing INIT size.
    if (initialDeadline != null && ctrl.starts === 1 && nextSocket <= 2 && !window.__zq.kicks) {
      // Give the replacement socket time for its first retry even after a
      // slow handshake. Never carry this deadline across a phone restart.
      if (now < initialDeadline || elapsed < REOPEN_GRACE) return;
    } else if (elapsed < (first ? FIRST_VIDEO_WAIT : RECONNECT_WAIT)) return;
    if (window.__zq.kicks >= KICK_LIMIT || now - lastKick < KICK_INTERVAL) return;
    lastKick = now;
    window.__zq.kicks++;
    requestInit("restart");
    // The watchdog already waited for video. Skip the window drag debounce.
    window.dispatchEvent(Object.assign(new Event("resize"), {zqRecovery: true}));
  }, 250);
  // HEVC schedules its own resize after the window settles.
  window.addEventListener("resize", e => {
    if (e.isTrusted && gesture) release();
    if (e.isTrusted && !window.__zq.carPlayLayout) requestInit("resize");
  });

  const CSS = `
    .player-box canvas[data-zq-width]{object-fit:none;object-position:left top}
    .player-box canvas[data-zq-width="${display.w}"]{width:${display.w}px}
    .player-box canvas[data-zq-width="${display.side}"]{width:${display.side}px}
    .player-box canvas[data-zq-width="${display.wide.w}"]{width:${display.wide.w}px}
    .player-box canvas[data-zq-height="${display.h}"]{height:${display.h}px}
    .player-box canvas[data-zq-height="${display.h-2}"]{height:${display.h-2}px}
    .player-box canvas[data-zq-height="${display.wide.h}"]{height:${display.wide.h}px}
    /* CarPlay gets every touch: no browser pan/zoom gesture detection on the player */
    .player-box{touch-action:none;user-select:none;-webkit-user-select:none}
    /* match the vendor toolbar buttons (.settings-btn / .refresh-btn): a 30px icon on a gray pill */
    #zq-btn{display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;
      width:86px;height:50px;margin-left:30px;padding:0;border-radius:26px;border:0;cursor:pointer;
      background:#F0F0F0;color:#6d6d6d;box-shadow:0 2px 4px #0003;-webkit-user-select:none;user-select:none}
    #zq-btn svg{width:30px;height:30px;pointer-events:none}
    /* match the vendor settings card: light surface, gray pills, blue accent */
    #zq-panel{position:fixed;top:60px;right:8px;z-index:99999;width:min(340px,calc(100vw - 16px));padding:18px;border-radius:20px;
      background:#fff;color:#222;font:16px system-ui,sans-serif;box-shadow:0 6px 24px #0004;display:none;
      box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain}
    #zq-panel.open{display:block}
    #zq-panel h4{margin:16px 0 8px;font-size:13px;font-weight:600;color:#555b65;text-transform:uppercase}
    #zq-panel h4:first-child{margin-top:0}
    #zq-panel .row{display:flex;flex-wrap:wrap;gap:8px}
    #zq-panel button{flex:1 0 auto;min-height:44px;padding:0 14px;border-radius:22px;border:0;cursor:pointer;
      background:#F0F0F0;color:#414751;font:600 15px system-ui,sans-serif}
    #zq-panel .resolutions button{flex:1 1 0;min-width:0;padding:6px 2px;line-height:1.3}
    #zq-panel .resolutions button span{display:block;font-size:12px;font-weight:500}
    #zq-panel #zq-resolution{margin-top:8px;color:inherit;font-size:14px}
    #zq-panel button.on{background:#105bf1;color:#fff}
    #zq-panel .apply{width:100%;margin-top:16px;background:#105bf1;color:#fff}
    #zq-panel .info{margin-top:8px;font-size:14px;color:#505763;line-height:1.45;overflow-wrap:anywhere}
    #zq-panel .attribution{margin-top:14px;font-size:12px;text-align:center}
    #zq-panel details{margin-top:12px;border-top:1px solid #80808040}
    #zq-panel summary{cursor:pointer;padding:14px 0 10px;font:600 15px system-ui,sans-serif}
    #zq-panel details h4{margin-top:4px}
    #zq-panel .stream-info{font-size:13px;font-variant-numeric:tabular-nums}
    /* The browser can theme its own controls. The phone owns map colors. */
    @media (prefers-color-scheme:dark){
      #zq-panel{background:#191b20;color:#f4f6fa}
      #zq-btn,#zq-panel button:not(.on):not(.apply){background:#343840;color:#eef1f6}
      #zq-panel h4,#zq-panel .info{color:#c3c8d1}
    }
  `;

  // Box AP radio settings from the read-only CGIs the vendor settings page uses.
  // Replies are loose JSON (checkband sends `"band": 0000`), so values are
  // picked out with a regex instead of JSON.parse. Fetched when the panel opens.
  let wifi = null;
  let wifiAt = 0;
  const WIFI_TTL = 30000;

  async function cgi(name) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      const r = await fetch(`/cgi-bin/${name}.cgi?t=${Date.now()}`, {cache: "no-store", signal: ctl.signal});
      const text = await r.text();
      const code = /"code":\s*(-?\d+)/.exec(text);
      if (!code || code[1] !== "0") return {};
      const out = {};
      for (const [, k, v] of text.matchAll(/"(\w+)":\s*"([^"]*)"/g)) out[k] = v;
      return out;
    } catch (e) {
      return {};
    } finally {
      clearTimeout(timer);
    }
  }

  async function refreshWifi(done) {
    if (Date.now() - wifiAt < WIFI_TTL) return;
    wifiAt = Date.now();
    const [ap, mode] = await Promise.all([cgi("getapchannel"), cgi("getwifimode")]);
    wifi = {channel: ap.apchannel, country: ap.country, mode: mode.ChannelMode};
    if (!wifi.channel) wifiAt -= WIFI_TTL - 5000; // failed: retry on an open after 5 s
    done();
  }

  function wifiLine() {
    if (!wifi) return "Wi-Fi …";
    if (!wifi.channel) return "Wi-Fi status unavailable";
    const ch = parseInt(wifi.channel, 10);
    const band = ch > 14 ? "5 GHz" : ch > 0 ? "2.4 GHz" : "";
    return [`Wi-Fi ch ${wifi.channel}`, band, wifi.mode, wifi.country].filter(Boolean).join(" · ");
  }

  const HEVC_NOTE = "HEVC decoding unavailable. Open the secure player in a browser with an HEVC decoder.";

  // Name the live stream codec for the stats readout, rather than assuming H.264.
  function codecName(codec) {
    if (/^(hvc1|hev1)\./.test(codec || "")) return "HEVC";
    if (/^avc1\./.test(codec || "")) return "H.264";
    return "";
  }

  // Read only while a diagnostic overlay is visible. Ignore stale failures
  // from before the most recent completed install. Never echo arbitrary log text.
  let nativeReport = "Receiver log pending";
  let reportAt = -Infinity;
  async function refreshReceiver() {
    if (!NATIVE_HEVC || document.hidden || performance.now() - reportAt < 5000) return;
    reportAt = performance.now();
    try {
      const response = await fetch("/zq-native.txt", {cache: "no-store", signal: AbortSignal.timeout(3000)});
      if (!response.ok) throw Error();
      const lines = (await response.text()).split("\n");
      let build = "", event = "";
      for (const line of lines) {
        const installed = /install: installed ([0-9a-zA-Z.+-]+)/.exec(line);
        const stop = /watchdog: z-link status=(\d+)(?: failures=(\d+))?/.exec(line);
        if (installed) { build = installed[1]; event = ""; }
        if (stop) event = stop[1] === "0" ? "Clean stop (0)" :
          "Exit " + stop[1] + " · failures " + (stop[2] || "?");
        if (line.includes("restore: stock native files restored")) event = "Stock receiver restored";
        if (line.includes("restore aborted") || line.includes("restore incomplete")) event = "Restore failed";
        if (line.includes("startup: HEVC setup failed")) event = "HEVC setup failed";
      }
      nativeReport = [build, event].filter(Boolean).join(" · ") || "Receiver log unavailable";
    } catch { nativeReport = "Receiver log unavailable"; }
  }

  function receiverLines() {
    refreshReceiver();
    const z = window.__zq, s = z.stats;
    const requested = ["JPEG", "H.264", "HEVC"][z.mode];
    const live = ctrl.state === 4 && s && (s.jpeg ? "JPEG" : codecName(s.codec));
    const init = z.lastInit;
    const sent = init ? " " + init.w + "×" + init.h + " (" + init.reason + ")" : "";
    const timing = interruptedAt != null ? "Reconnecting " + Math.round(performance.now() - interruptedAt) + " ms"
      : lastReconnect != null ? "Last reconnect " + lastReconnect + " ms" : "";
    return [
      "Requested " + requested + sent + " · Receiving " + (live ? live + " " + (s.size || "") : "waiting") +
        (live && s.size && s.canvasSize && s.size !== s.canvasSize ? " · Canvas " + s.canvasSize : ""),
      [NATIVE_HEVC ? nativeReport : "", "Session " + (sessionHistory.join(" → ") || "…"), timing].filter(Boolean).join(" · "),
    ];
  }

  function group(title, key, options, draft, render) {
    const h = document.createElement("h4");
    h.textContent = title;
    const row = document.createElement("div");
    row.className = "row";
    if (PAIRED_RECEIVER && key === "res") row.className += " resolutions";
    for (const [value, label, lines] of options) {
      const b = document.createElement("button");
      b.textContent = label;
      if (lines) {
        const detail = document.createElement("span");
        detail.textContent = lines;
        b.setAttribute("aria-label", label + " " + lines);
        b.append(detail);
      }
      const selected = String(draft[key]) === String(value);
      b.setAttribute("aria-pressed", String(selected));
      b.className = selected ? "on" : "";
      b.onclick = () => {
        draft[key] = value;
        render();
      };
      row.appendChild(b);
    }
    return [h, row];
  }

  function buildUI() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);

    const btn = document.createElement("button");
    btn.id = "zq-btn";
    btn.title = "Video settings";
    btn.setAttribute("aria-label", "Video settings");
    // Video camera icon, drawn in the button's text color
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
      ' stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="14" height="12" rx="2"/>' +
      '<path d="M16 10.5l6-3.5v10l-6-3.5z"/></svg>';
    const panel = document.createElement("div");
    panel.id = "zq-panel";

    const draft = {...settings};
    let codecError = "";
    // Which decode paths this browser supports (asked once, when the panel
    // first opens). Chrome has no software HEVC decoder; H.264 may be either.
    let decoderPaths = "";
    function refreshDecoderPaths() {
      const VD = window.VideoDecoder;
      if (decoderPaths || !VD || !VD.isConfigSupported) return;
      decoderPaths = "checking…";
      const ask = (codec, hardwareAcceleration) => Promise.race([
        Promise.resolve().then(() => VD.isConfigSupported({codec, hardwareAcceleration}))
          .then(r => r.supported ? "✓" : "✗", () => "?"),
        new Promise(resolve => setTimeout(() => resolve("?"), 1500)), // never settled: unknown
      ]);
      const formats = NATIVE_HEVC ? [["HEVC", "hvc1.1.6.L120.B0"]] : [["H.264", "avc1.640020"]];
      Promise.all(formats.map(([name, codec]) =>
        Promise.all([ask(codec, "prefer-hardware"), ask(codec, "prefer-software")])
          .then(([hw, sw]) => `${name} hw ${hw} sw ${sw}`)))
        .then(parts => { decoderPaths = parts.join(" · "); updateInfo(); });
    }
    function refreshCodecStatus() {
      if (!NATIVE_HEVC) return;
      fetch("/zq-codec.txt", {cache: "no-store"})
        .then(response => response.ok ? response.text() : "")
        .then(text => { codecError = text.trim(); updateInfo(); })
        .catch(() => {});
    }
    const preview = document.createElement("div");
    preview.id = "zq-resolution";
    preview.className = "info";
    function previewResolution() {
      const {clientWidth:w, clientHeight:h} = document.documentElement;
      if (!w || !h) return;
      const profile = DISPLAYS.find(p => p.key === draft.res);
      const index = profile.area(w,h);
      const area = index === 2 ? profile.wide : index === 1 ? {w:profile.side,h:profile.h} : profile;
      preview.textContent = `${index ? "Side view" : "Fullscreen"} · ${area.w}×${area.h}`;
    }
    const advanced = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Advanced";
    function diagnostics() {
      refreshWifi(updateInfo);
      refreshCodecStatus();
      refreshDecoderPaths();
      updateInfo();
    }
    advanced.ontoggle = () => { if (advanced.open) diagnostics(); };
    function render() {
      if (PAIRED_RECEIVER) previewResolution();
      panel.replaceChildren(
        ...group("Resolution", "res", options, draft, render),
        ...(PAIRED_RECEIVER ? [preview] : []),
        ...(NATIVE_HEVC ? [] : group("Frame rate", "fps", [[30, "30"], [60, "60"]], draft, render)),
        ...(NATIVE_HEVC ? [] : group("Video", "vmode", [[1, "H.264 (HD)"], [0, "JPEG (compatible)"]], draft, render)),
        ...(NATIVE_HEVC ? [] : group("Playback", "smooth", [[false, "Low latency"], [true, "Smooth"]], draft, render)),
      );
      const apply = document.createElement("button");
      apply.className = "apply";
      const unchanged = PAIRED_RECEIVER && draft.sock === settings.sock && draft.res === settings.res;
      apply.textContent = unchanged ? "Done" : PAIRED_RECEIVER ? "Save all & reload" : "Apply & reload";
      apply.onclick = () => {
        if (unchanged) {
          panel.classList.remove("open");
          return;
        }
        if (!save(draft)) {
          codecHelp.textContent = "Couldn’t save browser settings. Allow site storage and try again.";
          return;
        }
        if (draft.res !== settings.res || draft.fps !== settings.fps) applyReason("resize");
        location.reload();
      };
      const info = document.createElement("div");
      info.className = "info stream-info";
      const codecHelp = document.createElement("div");
      codecHelp.className = "info";
      codecHelp.textContent = NATIVE_HEVC
        ? "This player always requests HEVC at 60 fps. The phone controls the actual frame rate."
        : "HEVC selection requires the native codec-switch package. Stream stats show the codec currently received.";
      const socket = group("Video socket", "sock", [["worker", "Worker (fast)"], ["page", "Page (stock)"]], draft, render);
      const footer = document.createElement("div");
      footer.className = "info attribution";
      footer.append(PROJECT + " · custom, unofficial", document.createElement("br"), PROJECT_URL);
      if (PAIRED_RECEIVER) {
        codecHelp.textContent = draft.res !== settings.res
          ? "Changing resolution may reconnect CarPlay."
          : "HEVC · Up to 60 fps · Automatic resize";
        advanced.replaceChildren(summary, ...socket, info);
        panel.append(codecHelp, advanced, apply, footer);
      } else {
        panel.append(...socket, codecHelp, apply, info, footer);
      }
      updateInfo();
    }

    function updateInfo() {
      if (PAIRED_RECEIVER && !advanced.open) return;
      const info = panel.querySelector(".stream-info");
      if (!info) return;
      const s = window.__zq.stats;
      const lines = [`Window ${document.documentElement.clientWidth}×${document.documentElement.clientHeight}` +
        ` @${window.devicePixelRatio || 1}x`, wifiLine(), touchLine(), wakeLine()];
      if (codecError) lines.push(codecError);
      if (s?.hevcUnsupported || (NATIVE_HEVC && !window.VideoDecoder)) lines.push(HEVC_NOTE);
      if (s && s.error) lines.push(`Decoder error ${s.error}`);
      if (s && s.nativeReports) lines.push(`Native ×${s.nativeReports}: ${s.nativeReport}`);
      if (decoderPaths || (s && s.codec)) {
        const running = s && s.codec ? ` · running ${codecName(s.codec) || s.codec} ${s.tuned ? "hardware-preferred" : "plain config"}` : "";
        lines.push(`Decoder ${decoderPaths || "?"}${running}`);
      }
      if (s && s.codec) {
        const name = codecName(s.codec);
        lines.push(`Stream ${s.size} ${name ? `${name} · ` : ""}${s.codec}`);
        lines.push(`${s.fps} fps shown / ${s.inFps} in · decode ${s.decodeMs} ms · queue ${s.queue}`);
        // Bits per pixel per frame: the phone's bitrate spread over the stream size.
        // Lower means blockier motion; compare resolutions with the same screen moving.
        const [w, h] = String(s.size).split("x").map(Number);
        const bpp = w && h && s.inFps ? ((s.inKbps * 1000) / (w * h * s.inFps)).toFixed(3) : "-";
        lines.push(`Bitrate ${(s.inKbps / 1000).toFixed(1)} Mbps · ${bpp} bits/px`);
        if (s.smooth) lines.push(`Smooth delay ${s.delayMs} ms · late ${s.late}`);
        const sock = settings.sock !== "worker" ? "page" : s.socket ? "worker" : "worker (closed)";
        lines.push(`Resyncs ${s.resyncs} · frame gaps ${s.gaps || 0} · socket ${sock}`);
      }
      lines.push(startupLine());
      info.replaceChildren(...lines.flatMap((l, i) => (i ? [document.createElement("br"), l] : [l])));
    }
    setInterval(() => {
      if (panel.classList.contains("open")) updateInfo();
    }, 1000);

    // Keep taps on our controls away from the CarPlay touch handlers.
    for (const el of [btn, panel]) {
      for (const t of ["touchstart", "touchmove", "touchend", "mousedown", "mouseup"]) {
        el.addEventListener(t, e => e.stopPropagation());
      }
    }
    function positionPanel() {
      // Keep the scrollable panel on screen when returning to side view.
      const r = btn.getBoundingClientRect();
      const w = panel.offsetWidth || 300;
      const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
      panel.style.right = "auto";
      panel.style.left = `${Math.round(left)}px`;
      const top = Math.max(8, Math.round(Math.min(r.bottom + 8, window.innerHeight - 128)));
      panel.style.top = `${top}px`;
      panel.style.maxHeight = `${Math.max(120, window.innerHeight - top - 8)}px`;
    }
    window.addEventListener("resize", () => {
      if (!panel.classList.contains("open")) return;
      positionPanel();
      if (PAIRED_RECEIVER) previewResolution();
    });
    btn.onclick = () => {
      render();
      const open = !panel.classList.contains("open");
      if (open) positionPanel();
      panel.classList.toggle("open", open);
      if (open && (!PAIRED_RECEIVER || advanced.open)) diagnostics();
    };
    document.body.append(panel); // the button lives in the vendor toolbar (see sync)

    // Put the Video button inline in the vendor home toolbar, right after the
    // settings (gear) button, instead of floating over the screen. Vue may
    // re-render and drop it, so the observer below re-inserts it.
    let queued = false;
    function sync() {
      queued = false;
      const gear = document.querySelector(".settings-btn");
      for (const el of document.querySelectorAll("#zq-btn")) if (el !== btn) el.remove();
      if (gear) {
        if (btn.previousElementSibling !== gear) gear.insertAdjacentElement("afterend", btn);
      } else {
        btn.remove();
        panel.classList.remove("open");
      }
    }
    new MutationObserver(() => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(sync);
      }
    }).observe(document.body, {childList: true, subtree: true});
    sync();
  }

  if (document.body) buildUI();
  else document.addEventListener("DOMContentLoaded", buildUI);
})();
