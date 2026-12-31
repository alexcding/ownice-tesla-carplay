// Low-latency video worker for the zjinnova player.
// Drop-in replacement for the stock web/worker.js: same message protocol
// (InitRenderer, ResetRenderer, Data, ClearBuffer, UpdateFrame), with
// WebCodecs for HEVC and H.264 (Annex B) in addition to JPEG.
//
// Extra messages to the page (handled by the patched bundle):
//   {id: "resync"}  reopen the video socket; a new socket starts with SPS/IDR
//   {id: "stats"}   once per second, shown in the Video settings panel
//   {id: "ws"}      events of a worker-owned video socket (WsOpen/WsSend/WsClose)
//   {id: "wake"}    arrival and canvas submission of the first picture after idle
//
// Backlog recovery and smooth pacing follow DiPlay's measurements
// (VideoBacklogRecovery.kt, docs/SMOOTH_WIRELESS.md).

const SMOOTH = new URLSearchParams(self.location.search).get("smooth") === "1";

// Backlog recovery (ms)
const PAUSE_GAP = 120; // input gap that marks a still screen; held frames are not backlog
const CLEAR_AGE = 150; // oldest undecoded frame younger than this: no backlog
const CLEAR_SPAN = 50; // queued frames spanning less than this: nothing to drain
const MIN_SPAN = 100; // span needed before an old frame counts as backlog
const SOFT_AGE = 250; // backlog worth watching
const SOFT_GRACE = 750; // ...that must keep growing this long before we resync
const GROW_SPAN = 100; // "growing": the span rose this much...
const GROW_FRAMES = 4; // ...or the queue this many frames (a draining burst does neither)
const HARD_AGE = 1500; // resync immediately
const STALL = 500; // decoder holds queued input this long without progress
const RESYNC_INTERVAL = 1000; // at most one resync per second
const KEYFRAME_TIMEOUT = 3000; // still no key frame after a resync: try again

// Web-only Smooth pacing (ms)
const WINDOW = 120; // arrivals used for the jitter estimate
const MIN_DELAY = 30;
const MAX_DELAY = 200;
const MARGIN = 20;
const MAX_PENDING = 6; // decoded frames waiting to be shown

// Automatic HEVC pacing
const FRAME_MS = 1000 / 60;
const HEVC_MAX_HOLD = 24; // includes decode time
const TOUCH_MAX_HOLD = 8;
const DRAG_STEP = 12;
const HEVC_PENDING = 2; // enough to spread a three-picture burst

const RENDER_NOTE_INTERVAL = 250; // ms between "render" notes to the page

let canvas = null;
let ctx = null;
let decoder = null;
let codec = "";
// Decoder configuration fallback. HEVC: tuned hvc1 -> plain hvc1 -> plain hev1;
// H.264: tuned -> plain. Each refusal moves to the next distinct config; if a
// config that worked earlier is refused, the chain starts over from the top.
// Only refusals in a row count, and any decoded output resets the count, so
// occasional refusals (e.g. a new size after a resize) never add up. At the
// limit (one try per config) HEVC is given up for this worker, and the page
// falls back to H.264; H.264 has no fallback, so it backs off and retries.
// The chain restarts whenever the stream switches between H.264 and HEVC.
const REFUSAL_LIMIT = {hevc: 3, avc: 2};
const AVC_RETRY_AFTER = 5000; // ms of rest after the H.264 configs were all refused
let tuned = true; // false: retry without optimizeForLatency/prefer-hardware
let hevc = false; // the stream is HEVC (set on its first VPS, reset with the renderer)
let hevcTag = "hvc1"; // "hev1" once the browser refuses hvc1 for Annex B input
let refusals = 0; // configuration refusals since the last decoded output
let refusedFamily = ""; // "hevc"/"avc": the family the refusals belong to
let hevcUnsupported = false; // HEVC refused REFUSAL_LIMIT times in a row: HEVC input is dropped, H.264 still plays
let avcUnsupported = false; // H.264 refused at its limit: resting until AVC_RETRY_AFTER, then tried again
let lastError = ""; // last decoder error, for the Video panel and debug overlay
let waitingForKeyFrame = true;
let waitingSince = 0;
let timestamp = 0;
let frameDimen = {w: 0, h: 0};

const arrivals = new Map(); // chunk timestamp -> arrival time, insertion ordered
let lastInput = 0;
let wakePicture = null;
let lastQueued = 0; // arrival time of the newest chunk sent to the decoder
let lastProgress = 0; // last time the decoder consumed input or produced output
let decoderReady = false; // the current decoder has consumed input (configure is done)
let retryTimer = 0;
let lastRenderNote = -Infinity;

let socket = null; // video WebSocket, when the page lets the worker own it
let socketId = 0; // the page's id for it
let lastFrameNote = -Infinity;
let softSince = 0;
let softStartSpan = 0;
let softStartQueue = 0;
let lastResync = 0;

const intervals = [];
let smoothDelay = 90;
let smoothCounter = 0; // frames since the last delay re-evaluation
let smoothFrameMs = 1000 / 60; // median frame interval, refreshed with the delay
let lastShow = -Infinity;
let lastShownStamp = -1; // timestamp of the last frame drawn, to keep display order
const pending = new Map(); // timer -> decoded picture, owned until draw or reset
let renderGeneration = 0;
let previousArrival = -Infinity, regularIntervals = 0, steadyIntervals = 0;
let dragUntil = -Infinity;
let paced = 0, heldMs = 0;

const stats = {inFrames: 0, inBytes: 0, shown: 0, late: 0, dropped: 0, resyncs: 0, decodeMs: 0, gaps: 0, keys: 0,
  params: 0};
// Video socket facts for the debug overlay, counted for every message (JPEG,
// H.264, HEVC or text alike), since lastInput only moves for compressed video.
// videoMsgs: binary messages that were video (diagnostic reports excluded).
const sockInfo = {openedAt: 0, opens: 0, msgs: 0, videoMsgs: 0, bytes: 0, lastClose: ""};
// Any video data (JPEG or compressed, worker or page socket), for the overlay;
// the decoder's own lastInput stays compressed-only for its pause/smooth logic.
let lastData = 0;
let lastJpeg = false;

function sendLog(message) {
  self.postMessage(message);
}

function hex(b) {
  return b.toString(16).padStart(2, "0");
}

// RFC 6381 / ISO 14496-15 codec string from an HEVC SPS (Annex B, starting at
// its 2-byte NAL header): hvc1.<space><profile>.<compat>.<tier><level>.<constraints>.
function hevcCodec(data, at) {
  // Unescape the fixed-size profile_tier_level prefix (00 00 03 -> 00 00).
  const b = [];
  let zeros = 0;
  for (let i = at + 2; i < data.length && b.length < 13; i++) {
    if (zeros >= 2 && data[i] === 3) {
      zeros = 0;
      continue;
    }
    zeros = data[i] === 0 ? zeros + 1 : 0;
    b.push(data[i]);
  }
  if (b.length < 13) return "";
  const space = ["", "A", "B", "C"][b[1] >> 6];
  const tier = b[1] & 0x20 ? "H" : "L";
  const profile = b[1] & 0x1f;
  let compat = 0; // general_profile_compatibility_flags, bit order reversed
  for (let i = 0; i < 32; i++) if (b[2 + (i >> 3)] & (0x80 >> (i & 7))) compat |= 1 << i;
  const constraints = b.slice(6, 12);
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  return [`${hevcTag}.${space}${profile}`, (compat >>> 0).toString(16).toUpperCase(), `${tier}${b[12]}`,
    ...constraints.map(c => c.toString(16).toUpperCase())].join(".");
}

// Exp-Golomb reader over an RBSP that still has emulation-prevention bytes.
function bitReader(data, start, end) {
  let pos = start;
  let bit = 0;
  let zeros = 0;
  function u1() {
    if (pos >= end) throw new RangeError("short NAL");
    if (bit === 0) {
      if (zeros >= 2 && data[pos] === 3) {
        pos++; // emulation prevention
        zeros = 0;
        if (pos >= end) throw new RangeError("short NAL");
      }
      zeros = data[pos] === 0 ? zeros + 1 : 0;
    }
    const v = (data[pos] >> (7 - bit)) & 1;
    if (++bit === 8) {
      bit = 0;
      pos++;
    }
    return v;
  }
  function u(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + u1();
    return v;
  }
  function ue() {
    let lz = 0;
    while (u1() === 0) if (++lz > 31) throw new RangeError("bad ue");
    return (2 ** lz) - 1 + u(lz);
  }
  return {u1, u, ue};
}

// From the SPS: the bit width of frame_num and the colour-plane flag that
// precedes it in slice headers, and whether the encoder may skip frame_num
// values (gapsAllowed 1; -1 unknown). null when the SPS uses scaling lists (not parsed).
function parseSps(data, at, end) {
  const r = bitReader(data, at + 1, end);
  const profile = r.u(8);
  r.u(16); // constraint flags, level
  r.ue(); // sps id
  let separatePlanes = 0;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    if (r.ue() === 3) separatePlanes = r.u1(); // chroma_format_idc
    r.ue(); // bit depth luma
    r.ue(); // bit depth chroma
    r.u1(); // qpprime_y_zero_transform_bypass
    if (r.u1()) return null; // seq_scaling_matrix_present
  }
  const frameNumBits = r.ue() + 4;
  let gapsAllowed = -1;
  const pocType = r.ue();
  if (pocType === 0) r.ue();
  if (pocType !== 1) {
    r.ue(); // max_num_ref_frames
    gapsAllowed = r.u1();
  }
  return {frameNumBits, separatePlanes, gapsAllowed};
}

// Reference-frame continuity: frame_num advances by one after each reference
// picture, so a jump means a picture the following ones depend on never
// arrived (the decoder keeps going and smears until the next IDR).
// The control protocol has no key-frame request, so recovery is a socket
// resync: the box restarts the CarPlay screen, which beats a picture smeared
// until the phone's next IDR (CarPlay sends them rarely).
let sps = null;
let prevRefNum = -1;

function checkFrameNum(data, at, end) {
  if (!sps || sps.gapsAllowed !== 0) return false;
  const r = bitReader(data, at + 1, end);
  if (r.ue() !== 0) return false; // not the first slice of the picture
  r.ue(); // slice_type
  r.ue(); // pps id
  if (sps.separatePlanes) r.u(2);
  const num = r.u(sps.frameNumBits);
  const type = data[at] & 0x1f;
  const isRef = (data[at] & 0x60) !== 0;
  if (type !== 5 && prevRefNum >= 0 && num !== prevRefNum && num !== (prevRefNum + 1) % (2 ** sps.frameNumBits)) {
    stats.gaps++;
    sendLog(`frame_num gap: ${prevRefNum} -> ${num}`);
    prevRefNum = -1;
    return true;
  }
  if (type === 5 || isRef) prevRefNum = num;
  return false;
}

// Walks the Annex B NAL headers up to the first slice. Parameter sets precede
// the picture data, so the slice payload (most of the buffer) is never scanned.
// HEVC is recognised by its VPS (40 01), which is not a valid H.264 NAL header.
function inspect(data) {
  let key = false;
  let gap = false;
  let spsCodec = "";
  const n = data.length;
  for (let i = 0; i + 3 < n; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0) continue;
    let at;
    if (data[i + 2] === 1) at = i + 3;
    else if (data[i + 2] === 0 && data[i + 3] === 1 && i + 4 < n) at = i + 4;
    else continue;
    if (data[at] === 0x40 && data[at + 1] === 0x01) hevc = true;
    // H.264 SPS with any nal_ref_idc (0x07/0x27/0x47/0x67; the bundle's own key
    // test sees 0x27). As HEVC headers these would need layer id >= 32, which a
    // single-layer phone stream never uses.
    else if ((data[at] & 0x9f) === 0x07) hevc = false;
    if (hevc) {
      const type = (data[at] >> 1) & 0x3f;
      if (type === 33) {
        key = true;
        spsCodec = hevcCodec(data, at);
      } else if (type < 32) {
        if (type >= 16 && type <= 21) key = true; // IRAP: BLA, IDR, CRA
        break; // slice data follows
      }
    } else {
      const type = data[at] & 0x1f;
      if (type === 7 && at + 3 < n) {
        key = true;
        spsCodec = `avc1.${hex(data[at + 1])}${hex(data[at + 2])}${hex(data[at + 3])}`;
        try {
          sps = parseSps(data, at, Math.min(n, at + 64));
        } catch (e) {
          sps = null;
        }
      } else if (type >= 1 && type <= 5) {
        if (type === 5) key = true;
        try {
          gap = checkFrameNum(data, at, Math.min(n, at + 32));
        } catch (e) {
          // header cut short: skip the check for this frame
        }
        break; // slice data follows
      }
    }
    i = at;
  }
  return {key, gap, spsCodec};
}

function draw(source, w, h) {
  if (!ctx) return;
  // Track the decoded frame independently of the visible view-area crop.
  stats.frameWidth = w;
  stats.frameHeight = h;
  const cw = frameDimen.w || w;
  const ch = frameDimen.h || h;
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.drawImage(source, 0, 0, cw, ch, 0, 0, cw, ch);
  stats.shown++;
  // The page remembers early paints until STARTED. Notify immediately
  // after each reset, then spare the main thread a task per frame.
  const now = performance.now();
  if (wakePicture && source.timestamp === wakePicture.stamp) {
    self.postMessage({id:"wake", t:performance.timeOrigin + wakePicture.arrival,
      drawMs:now - wakePicture.arrival, generation:renderGeneration, sock:socketId});
    wakePicture = null;
  }
  if (now - lastRenderNote >= RENDER_NOTE_INTERVAL) {
    lastRenderNote = now;
    self.postMessage({id: "render", generation: renderGeneration, sock: socketId});
  }
}

function showFrame(frame) {
  // Never draw a frame older than one already shown (a late timer, an
  // immediate-show under backpressure, or a pacing reset can race).
  if (frame.timestamp < lastShownStamp) {
    stats.dropped++;
    frame.close();
    return;
  }
  lastShownStamp = frame.timestamp;
  draw(frame, frame.displayWidth, frame.displayHeight);
  frame.close();
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

// Smooth mode estimates arrival jitter independently of decoder timing.
function updateSmoothDelay(interval) {
  intervals.push(interval);
  if (intervals.length > WINDOW) intervals.shift();
  // Re-evaluate every 15 frames via a dedicated counter (intervals.length
  // saturates at WINDOW, a multiple of 15, so it can't gate the cadence).
  // Until 15 intervals exist, keep the frame interval current every frame (cheap while short).
  if (intervals.length >= 15 && ++smoothCounter % 15) return;
  const frameMs = smoothFrameMs = Math.min(1000 / 24, Math.max(1000 / 60, median(intervals)));
  if (intervals.length < 15) return;
  const jitter = intervals.map(v => Math.max(0, v - frameMs));
  const goal = Math.min(MAX_DELAY, Math.max(MIN_DELAY, percentile(jitter, 0.9) + MARGIN));
  // move gradually: up at most 15 ms, down at most 7.5 ms per evaluation (15 frames)
  smoothDelay += Math.max(-7.5, Math.min(15, goal - smoothDelay));
}

function showPendingThrough(timer) {
  if (timer !== undefined && !pending.has(timer)) return;
  for (const [id, {frame, since}] of pending) {
    clearTimeout(id);
    pending.delete(id);
    heldMs += performance.now() - since;
    paced++;
    showFrame(frame);
    if (id === timer) break;
  }
}

function scheduleFrame(frame, arrival) {
  const now = performance.now();
  let at;
  if (hevc) {
    // Only hold early pictures. A first picture or a new burst after
    // idle is due immediately. Base the next deadline on the planned
    // time so a late browser timer cannot accumulate delay.
    const gap = arrival - previousArrival;
    previousArrival = arrival;
    const jitter = Math.abs(gap - FRAME_MS);
    regularIntervals = jitter < 2 ? regularIntervals + 1 : 0;
    steadyIntervals = jitter < 4 ? steadyIntervals + 1 : 0;
    // Drain gently after three regular frames. Once the stream has
    // stayed near 60 Hz for 200 ms, also drain through small variations
    // in arrival time instead of carrying the previous burst's delay.
    const step = FRAME_MS - (steadyIntervals >= 12 ? 3 : regularIntervals >= 3 ? 1 : 0);
    at = Math.min(arrival + HEVC_MAX_HOLD, lastShow + step);
    if (now < dragUntil) {
      // During input keep only the newest decoded picture for the next
      // paint. Keep its original deadline so a burst cannot starve the
      // display. All compressed frames still go through the decoder.
      at = Math.min(at, arrival + TOUCH_MAX_HOLD);
      if (gap >= DRAG_STEP) at = Math.min(at, Math.max(arrival, lastShow + DRAG_STEP));
      if (pending.size) {
        for (const [id, slot] of pending) {
          if (frame.timestamp < slot.frame.timestamp) {
            frame.close();
            stats.dropped++;
            return;
          }
          at = Math.min(at, slot.at);
          if (pending.size === 1 && at === slot.at && at - now >= 2 && !decoder?.decodeQueueSize) {
            slot.frame.close();
            slot.frame = frame;
            slot.since = now;
            stats.dropped++;
            return;
          }
          clearTimeout(id);
          pending.delete(id);
          slot.frame.close();
          stats.dropped++;
        }
      }
    }
    if (at - now < 2 || decoder?.decodeQueueSize) at = now;
  } else {
    // Optional jitter buffer for the web-only AVC player.
    at = Math.min(now + MAX_DELAY, Math.max(arrival + smoothDelay, lastShow + smoothFrameMs * 0.9));
    if (at <= now) stats.late++;
  }
  if (at <= now) {
    showPendingThrough();
    lastShow = now;
    showFrame(frame);
    return;
  }
  // Never display a newer picture ahead of a pending one. Under
  // pressure release only the oldest, preserving the order of the rest.
  if (pending.size >= (hevc ? HEVC_PENDING : MAX_PENDING)) showPendingThrough(pending.keys().next().value);
  lastShow = at;
  const timer = setTimeout(() => showPendingThrough(timer), at - now);
  pending.set(timer, {frame, since: now, at});
}

function onDecoded(frame) {
  lastProgress = performance.now();
  decoderReady = true;
  const arrival = arrivals.get(frame.timestamp);
  // Drop this and any earlier chunks that produced no output (e.g. an
  // SPS/PPS-only chunk), so a stale entry can't fake a growing backlog.
  for (const k of arrivals.keys()) {
    if (k <= frame.timestamp) arrivals.delete(k);
    else break;
  }
  if (arrival !== undefined) {
    stats.decodeMs = stats.decodeMs * 0.9 + (performance.now() - arrival) * 0.1;
  }
  if (arrival !== undefined && (hevc || SMOOTH)) {
    scheduleFrame(frame, arrival);
  } else {
    if (pending.size) showPendingThrough();
    showFrame(frame);
  }
}

function closeDecoder() {
  stats.frameWidth = stats.frameHeight = 0;
  for (const [timer, {frame}] of pending) {
    clearTimeout(timer);
    frame.close();
  }
  pending.clear();
  wakePicture = null;
  lastShow = -Infinity;
  previousArrival = -Infinity;
  dragUntil = -Infinity;
  regularIntervals = steadyIntervals = 0;
  smoothDelay = 90;
  smoothCounter = 0;
  smoothFrameMs = FRAME_MS;
  intervals.length = 0;
  if (decoder && decoder.state !== "closed") decoder.close();
  decoder = null;
  codec = "";
  arrivals.clear();
  softSince = 0;
  decoderReady = false;
  lastRenderNote = -Infinity; // tell the page as soon as the picture is back
  clearTimeout(retryTimer); // a reset or newer resync supersedes a pending retry
  retryTimer = 0;
  waitingForKeyFrame = true;
  waitingSince = performance.now();
  prevRefNum = -1; // the next picture used is an IDR
}

const isHevc = c => /^(hvc1|hev1)\./.test(c);

function openDecoder(newCodec) {
  const family = isHevc(newCodec) ? "hevc" : "avc";
  if (family === "hevc" ? hevcUnsupported : avcUnsupported) return;
  if (refusedFamily && refusedFamily !== family) {
    // Switched codec (e.g. HEVC -> H.264 after a phone reconnect): HEVC
    // refusals say nothing about the H.264 decoder.
    tuned = true;
    refusals = 0;
  }
  closeDecoder();
  let d;
  // refused: the configuration was rejected (NotSupportedError, or any
  // synchronous configure exception), as opposed to a mid-stream decode error.
  const onDecoderError = (e, refused = e.name === "NotSupportedError") => {
    if (decoder !== d) return;
    sendLog(`decode error: ${e.name}: ${e.message}`);
    lastError = `${e.name}: ${e.message}`;
    if (refused) {
      refusedFamily = family;
      if (++refusals >= REFUSAL_LIMIT[family]) {
        sendLog(`${family} unsupported by this browser`);
        if (family === "hevc") hevcUnsupported = true;
        else {
          // Possibly temporary (e.g. hardware decoders exhausted): rest, then
          // start the chain over with a fresh socket instead of a black screen.
          avcUnsupported = true;
          setTimeout(() => {
            avcUnsupported = false;
            tuned = true;
            refusals = 0;
            resync("decoder retry");
          }, AVC_RETRY_AFTER);
        }
      } else if (tuned) {
        tuned = false;
      } else if (family === "hevc" && hevcTag === "hvc1") {
        hevcTag = "hev1"; // the next SPS builds an hev1 string
      } else {
        // Reached only when the config that worked before is refused now
        // (refusals restarted at 0 after its output): start over.
        tuned = true;
        hevcTag = "hvc1";
      }
    }
    closeDecoder();
    if (!(family === "hevc" ? hevcUnsupported : avcUnsupported)) resync("decode error", true);
  };
  d = new VideoDecoder({
    output(frame) {
      if (decoder === d) { lastError = ""; refusals = 0; onDecoded(frame); }
      else frame.close(); // late output of a replaced decoder
    },
    error: onDecoderError,
  });
  d.ondequeue = () => {
    lastProgress = performance.now();
    decoderReady = true;
  };
  decoder = d;
  codec = newCodec;
  try {
    d.configure(tuned
      ? {codec: newCodec, optimizeForLatency: true, hardwareAcceleration: "prefer-hardware"}
      : {codec: newCodec});
  } catch (e) {
    // configure may reject synchronously as well as through error(); either
    // way it is a refusal, so it advances the same bounded fallback.
    onDecoderError(e, true);
    return;
  }
  sendLog(`decoder configured: ${newCodec}${tuned ? "" : " (plain)"}${SMOOTH && !hevc ? " (smooth)" : ""}`);
}

// Drop everything queued and ask the page for a fresh video socket (new IDR).
function resync(reason, retry = false) {
  if (hevc ? hevcUnsupported : avcUnsupported) return; // the stream cannot be decoded here
  const now = performance.now();
  // Rate-limit before closing: a resync we requested <1 s ago is still in
  // flight, so closing again here (without re-requesting) would freeze until
  // the keyframe timeout. Leave the current decoder to be replaced by the
  // pending new socket's SPS.
  if (now - lastResync < RESYNC_INTERVAL) {
    // A decode error has already lost the decoder and the IDR it consumed:
    // retry once the limit allows unless a new SPS has reopened a decoder.
    if (retry && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = 0;
        if (!decoder) resync(reason);
      }, RESYNC_INTERVAL - (now - lastResync));
    }
    return;
  }
  lastResync = now;
  closeDecoder();
  stats.resyncs++;
  sendLog(`resync: ${reason}`);
  self.postMessage({id: "resync"});
}

function checkBacklog(now) {
  // Input queued but the decoder neither consumed nor produced anything.
  // Skipped until the decoder first consumes input, so a slow hardware
  // configure is not a stall (a hung one still shows up as backlog below).
  if (decoderReady && decoder.decodeQueueSize > 0 && now - lastProgress > STALL) {
    resync(`decoder stalled ${Math.round(now - lastProgress)} ms`);
    return;
  }
  const oldest = arrivals.values().next();
  if (oldest.done) {
    softSince = 0;
    return;
  }
  const age = now - oldest.value;
  // How much stream is queued behind the oldest frame: a delayed burst that
  // is already draining keeps this short and needs no resync.
  const span = lastQueued - oldest.value;
  if (age <= CLEAR_AGE || span <= CLEAR_SPAN) {
    softSince = 0;
    return;
  }
  if (span < MIN_SPAN) return;
  if (age >= HARD_AGE) {
    resync(`backlog ${Math.round(age)} ms, span ${Math.round(span)} ms`);
  } else if (age > SOFT_AGE) {
    if (!softSince) {
      softSince = now;
      softStartSpan = span;
      softStartQueue = arrivals.size;
    } else if (now - softSince > SOFT_GRACE &&
               (span - softStartSpan >= GROW_SPAN || arrivals.size - softStartQueue >= GROW_FRAMES)) {
      resync(`backlog growing: span ${Math.round(softStartSpan)} -> ${Math.round(span)} ms, ` +
             `queue ${softStartQueue} -> ${arrivals.size}`);
    }
  } else {
    softSince = 0; // the grace period covers one continuous episode only
  }
}

function decodeH264(data, now) {
  stats.inFrames++;
  const afterIdle = lastInput && now - lastInput > PAUSE_GAP;
  if (afterIdle) {
    // Still screen: frames the decoder held during the pause are not a backlog.
    arrivals.clear();
    softSince = 0;
    lastProgress = now; // nor is input a decoder kept until more arrived
  } else if (lastInput && SMOOTH && !hevc) {
    updateSmoothDelay(now - lastInput);
  }
  lastInput = now;

  const {key, gap, spsCodec} = inspect(data);
  // Undecodable stream (inspect() has just updated `hevc`): drop it without
  // resyncing; an H.264 stream after a phone reconnect decodes normally.
  if (hevc ? hevcUnsupported : avcUnsupported) return;
  if (key) stats.keys++;
  if (spsCodec) stats.params++;
  if (spsCodec && spsCodec !== codec) openDecoder(spsCodec);
  // A reference picture never arrived: hold the last good picture until the
  // resync's fresh IDR instead of decoding smears.
  if (gap && !waitingForKeyFrame) {
    resync("frame_num gap");
    waitingForKeyFrame = true;
    // Rate-limited (the last resync's IDR already arrived): the key-frame
    // timeout below resyncs again as soon as the limit allows.
    waitingSince = lastResync === now ? now : lastResync + RESYNC_INTERVAL - KEYFRAME_TIMEOUT;
    return;
  }

  if (waitingForKeyFrame) {
    if (!key || !decoder) {
      if (waitingSince && now - waitingSince > KEYFRAME_TIMEOUT) {
        waitingSince = now;
        resync("no key frame");
      }
      return;
    }
    waitingForKeyFrame = false;
  }
  if (!decoder) return;

  checkBacklog(now);
  if (!decoder) return; // resync closed it

  // CarPlay sends key frames rarely, so deltas are never dropped individually:
  // recovery always goes through a resync to a fresh IDR.
  timestamp += 1;
  if (afterIdle) wakePicture = {stamp:timestamp, arrival:now};
  if (decoder.decodeQueueSize === 0) lastProgress = now; // stall clock starts with queued input
  arrivals.set(timestamp, now);
  lastQueued = now;
  decoder.decode(new EncodedVideoChunk({type: key ? "key" : "delta", timestamp, data}));
}

// Diagnostic native builds report converter events in-band as an HEVC prefix
// SEI (user_data_unregistered) with this UUID and ASCII text; never decoded.
// Same format as tools/native/zq_report.h (ZQ_REPORT_UUID).
const NATIVE_REPORT = "ownice-zq-diag01";
function nativeReport(d) {
  if (d.length < 25 || d[0] || d[1] || d[2] !== 0 || d[3] !== 1 || d[4] !== 0x4e || d[5] !== 1 || d[6] !== 5) return "";
  const end = 8 + d[7];
  if (end + 1 !== d.length || d[end] !== 0x80) return "";
  for (let i = 0; i < 16; i++) if (d[8 + i] !== NATIVE_REPORT.charCodeAt(i)) return "";
  return String.fromCharCode(...d.subarray(24, end));
}

// Experimental suffix SEI from ScreenStream. Keep the original clock
// separate from WebCodecs timestamps until its units are established.
const timeTag = "ownice-zq-time02";
let previousTick, previousUs, tickArrival, clockSummary = "";
const tickGaps = [];
function removeTiming(d, now) {
  const a = d.length - 49;
  if (a < 6 || d[a] || d[a+1] || d[a+2] || d[a+3] !== 1 ||
      d[a+4] !== 80 || d[a+5] !== 1 || d[a+6] !== 5 || d[a+7] !== 40 || d[a+48] !== 128) return d;
  for (let i=0; i<16; i++) if (d[a+8+i] !== timeTag.charCodeAt(i)) return d;
  const hex = String.fromCharCode(...d.subarray(a+24,a+48));
  if (!/^[0-9a-f]{24}$/.test(hex)) return d;
  const tick = BigInt("0x"+hex.slice(0,16));
  const us = parseInt(hex.slice(16),16);
  if (previousTick != null && now - tickArrival <= 250 && tick >= previousTick) {
    tickGaps.push([Number(tick - previousTick), now - tickArrival,
      us && previousUs ? ((us - previousUs) >>> 0)/1000 : NaN]);
    if (tickGaps.length > 360) tickGaps.shift();
  } else {
    tickGaps.length = 0;
    clockSummary = "";
  }
  previousTick = tick;
  previousUs = us;
  tickArrival = now;
  return d.subarray(0,a);
}
function screenTiming() {
  if (tickGaps.length >= 8) {
    const ticks = tickGaps.map(pair=>pair[0]);
    const elapsed = tickGaps.reduce((sum,pair)=>sum+pair[1],0);
    const scale = ticks.reduce((sum,v)=>sum+v,0) / elapsed;
    const native = tickGaps.map(pair=>pair[2]);
    const duration = native.reduce((a,b)=>a+b,0);
    let receiver = "";
    if (duration > 0) {
      // A delay followed by a burst cancels out in the cumulative transit
      // change. Compare the same two frames at each end. This includes
      // sender and browser scheduling as well as the network.
      let shared = 0, downstream = 0;
      for (const [,arrival,converted] of tickGaps) {
        if (arrival <= 33.34) continue;
        if (converted > 33.34) shared++;
        else downstream++;
      }
      receiver = "Receiver "+(1000*native.length/duration).toFixed(1)+
        " fps · p95 "+percentile(native,0.95).toFixed(1)+" ms · transit change "+
        Math.round(elapsed-duration)+" ms\n"+
        "Input gaps >33 ms · also at receiver "+shared+" · only after receiver "+downstream+"\n";
    }
    clockSummary = "Screen ticks p50/p95 " + median(ticks) + "/" + percentile(ticks,0.95) +
      " · ~" + scale.toFixed(1) + " ticks/ms · n=" + ticks.length;
    clockSummary = receiver + clockSummary;
  }
  return clockSummary;
}

function handleData(d) {
  const report = nativeReport(d);
  if (report) {
    stats.nativeReports = (stats.nativeReports || 0) + 1;
    stats.nativeReport = report;
    sendLog(`native: ${report}`);
    return false;
  }
  stats.inBytes += d.length;
  lastData = performance.now();
  d = removeTiming(d, lastData);
  lastJpeg = d.length >= 2 && d[0] === 0xff && d[1] === 0xd8;
  if (lastJpeg) drawJPEG(d);
  else decodeH264(d, lastData);
  return true;
}

// Video socket owned by the worker ("worker" socket mode, see zq-settings.js):
// frames go straight to the decoder instead of through the page's main
// thread. The page only hears open/close/error and a throttled "frame" note.
function socketNote(ev) {
  const needsKey = ev === "frame" && !lastJpeg && waitingForKeyFrame && !hevcUnsupported;
  self.postMessage({id: "ws", sock: socketId, ev, needsKey, generation: renderGeneration});
}

function openSocket(id, url) {
  closeSocket();
  if (socketId && id !== socketId) closeDecoder();
  previousTick = null;
  clockSummary = "";
  tickGaps.length = 0;
  socketId = id;
  lastFrameNote = -Infinity;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch (e) {
    // Report it like a failed connect so the page's stand-in closes and retries.
    sendLog(`video socket: ${e.message}`);
    socketNote("error");
    socketNote("close");
    return;
  }
  socket = ws;
  sockInfo.openedAt = performance.now();
  sockInfo.opens++;
  sockInfo.msgs = sockInfo.videoMsgs = sockInfo.bytes = 0;
  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    if (socket === ws) socketNote("open");
  };
  ws.onmessage = e => {
    if (socket !== ws) return;
    sockInfo.msgs++;
    if (typeof e.data === "string") {
      sockInfo.bytes += e.data.length;
      return;
    }
    sockInfo.bytes += e.data.byteLength;
    // A diagnostic report is not video: the page must not see it as frames arriving.
    if (!handleData(new Uint8Array(e.data))) return;
    sockInfo.videoMsgs++;
    const now = performance.now();
    if (now - lastFrameNote >= RENDER_NOTE_INTERVAL) {
      lastFrameNote = now;
      socketNote("frame");
    }
  };
  ws.onerror = () => {
    if (socket === ws) socketNote("error");
  };
  ws.onclose = e => {
    if (socket !== ws) return;
    sockInfo.lastClose = `${e.code}${e.reason ? ` ${e.reason}` : ""}`;
    socket = null;
    socketNote("close");
  };
}

function closeSocket() {
  if (!socket) return;
  socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
  socket.close();
  socket = null;
}

async function drawJPEG(data) {
  const generation = renderGeneration, id = socketId;
  try {
    const bitmap = await createImageBitmap(new Blob([data], {type: "image/jpeg"}));
    try {
      if (generation === renderGeneration && id === socketId) draw(bitmap, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  } catch (e) {
    sendLog(`jpeg error: ${e.message}`);
  }
}

setInterval(() => {
  self.postMessage({
    id: "stats",
    inFps: stats.inFrames,
    paced, holdMs: stats.shown ? Math.round(heldMs * 10 / stats.shown) / 10 : 0,
    screenTiming: screenTiming(),
    inKbps: Math.round((stats.inBytes * 8) / 1000),
    fps: stats.shown,
    decodeMs: Math.round(stats.decodeMs),
    queue: decoder ? decoder.decodeQueueSize : 0,
    smooth: SMOOTH && !hevc,
    delayMs: SMOOTH && !hevc ? Math.round(smoothDelay) : 0,
    late: stats.late,
    resyncs: stats.resyncs,
    gaps: stats.gaps,
    keys: stats.keys,
    waiting: waitingForKeyFrame,
    inputAgeMs: lastData ? Math.round(performance.now() - lastData) : -1, // -1: nothing received yet
    jpeg: lastJpeg,
    sockState: socket ? socket.readyState : -1,
    sockAgeMs: socket ? Math.round(performance.now() - sockInfo.openedAt) : -1,
    sockOpens: sockInfo.opens,
    sockMsgs: sockInfo.msgs,
    sockVideoMsgs: sockInfo.videoMsgs,
    sockBytes: sockInfo.bytes,
    lastClose: sockInfo.lastClose,
    params: stats.params,
    socket: !!socket,
    codec,
    error: lastError,
    tuned, // decoder configured with optimizeForLatency + prefer-hardware (false: plain)
    nativeReport: stats.nativeReport || "",
    nativeReports: stats.nativeReports || 0,
    hevcUnsupported,
    size: stats.frameWidth ? `${stats.frameWidth}x${stats.frameHeight}` : "",
    canvasSize: canvas ? `${canvas.width}x${canvas.height}` : "",
  });
  stats.inFrames = 0;
  heldMs = paced = 0;
  stats.inBytes = 0;
  stats.shown = 0;
}, 1000);

self.addEventListener("message", ({data: msg}) => {
  switch (msg.id) {
    case "InitRenderer":
      canvas = msg.canvas;
      ctx = canvas.getContext("2d", {alpha: false, desynchronized: true});
      closeDecoder();
      sendLog("renderer ready");
      break;
    case "ClearBuffer":
    case "ResetRenderer":
      if (msg.id === "ClearBuffer" && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      renderGeneration = msg.generation ?? renderGeneration + 1;
      lastFrameNote = -Infinity;
      closeDecoder();
      break;
    case "Data":
      handleData(msg.data);
      break;
    case "Touch":
    case "Drag":
      // Cover the final motion coming back from the phone. Expire
      // automatically even if pointer capture or the page disappears.
      if (msg.generation === renderGeneration) dragUntil = performance.now() + (msg.early ? 120 : 160);
      break;
    case "WsOpen":
      openSocket(msg.sock, msg.url);
      break;
    case "WsSend":
      if (socket && msg.sock === socketId && socket.readyState === WebSocket.OPEN) socket.send(msg.data);
      break;
    case "WsClose":
      if (msg.sock === socketId) closeSocket();
      break;
    case "RetryVideo":
      // The page may have been busy while a frame was already arriving.
      if (msg.sock === socketId && socket?.readyState === WebSocket.OPEN &&
          performance.now() - lastData > 3000) resync("silent socket after session change");
      break;
    case "RetryLayout":
      // A still screen with the requested geometry needs no further work.
      // Only reopen when a confirmed switch has yet to produce a new frame.
      if (msg.generation === renderGeneration && msg.sock === socketId &&
          socket?.readyState === WebSocket.OPEN && canvas && frameDimen.w === msg.w &&
          frameDimen.h === msg.h && (canvas.width !== msg.w || canvas.height !== msg.h) &&
          performance.now() - lastData >= 1200) resync("no video after layout change");
      break;
    case "UpdateFrame":
      if (hevc && (msg.w !== frameDimen.w || msg.h !== frameDimen.h)) {
        showPendingThrough();
        lastShow = previousArrival = -Infinity;
      }
      frameDimen = {w: msg.w, h: msg.h};
      break;
  }
});
