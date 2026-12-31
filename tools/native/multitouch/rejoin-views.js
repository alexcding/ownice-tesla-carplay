// Included only in the experimental paired player/receiver build.
// A successful status means that the receiver submitted the request.
// It does not prove which rectangle iOS drew.
function createViewAreas({ready, send, submitted, refresh, report, viewProfile}) {
  let timer, generation = 0, current = null, requested = null;
  let profile, sourceHeight, lastSwitch = -Infinity;
  let counter = Math.floor(Math.random() * 16384);
  let source = "waiting";
  const valid = id => generation === id && ready() && !document.hidden;
  function reset() {
    clearTimeout(timer);
    generation++;
    current = requested = null;
    lastSwitch = -Infinity;
    profile = null;
    source = "waiting";
    report("");
  }
  function schedule(width, height) {
    if (source === "waiting" || source === "unsupported" || width < 320 || height < 240) return;
    const index = profile.area(width, height);
    if (requested === index) return;
    const initial = requested === null && lastSwitch === -Infinity;
    clearTimeout(timer);
    requested = index;
    const id = ++generation;
    // Restore both canvas and touch bounds immediately. A hidden tab or
    // transient loss of readiness may interrupt polling after submission.
    if (current && current !== index) {
      current = null;
      if (source === "attached") refresh(false);
    }
    const deadline = performance.now() + 12000;
    function unconfirmed(message) {
      requested = null;
      report(message);
    }
    async function submit() {
      if (id !== generation) return;
      if (!valid(id)) {
        if (performance.now() < deadline) timer = setTimeout(submit, 120);
        else requested = null;
        return;
      }
      let word = 0x5a000000 + ((++counter & 16383) << 9) + (index === 2 ? 0x800000 : index << 8);
      // The two-bit operation is split between bits 23 and 8. Operation
      // 3 is the read-only phone configuration query for any area.
      const expected = index === 2 ? profile.wide.w : profile.side;
      let querying = false;
      const name = index ? "Side" : "Full";
      report(name + " requested");
      // Tag both the request and status. The device may still serve an older
      // report or a partially written file when the control message arrives.
      try { send(word); lastSwitch = performance.now(); } catch { unconfirmed(name + " unsent"); return; }
      // A 300 ms iOS animation can outlast the first few status replies.
      // Retry only the read-only query. Never issue the switch twice.
      const waits = [30, 40, 60, 90, 140, 220, 350, 500, 650];
      for (const [attempt, ms] of waits.entries()) {
        await new Promise(resolve => setTimeout(resolve, ms));
        if (!valid(id)) break;
        try {
          const response = await fetch("/zq-video-area.txt?id=" + word, {
            cache: "no-store", signal: AbortSignal.timeout(500)
          });
          if (!response.ok) continue;
          const line = (await response.text()).trim();
          if (!valid(id)) break;
          if (!/^[0-9a-f]{8} [0-9a-f]{8} [0-9a-f]{8}$/.test(line)) continue;
          const [token, area, code] = line.split(" ").map(x => parseInt(x, 16));
          if (token !== word || area !== ((word >> 8) & 1)) continue;
          // Submission proves a control round trip, even when the iPhone
          // never sends a new VideoConfig. It cannot authorize a crop.
          if (!querying && code === 0) submitted();
          // The receiver can queue a command that iOS ignores. Only crop
          // after the native VideoConfig reader reports the exact rectangle.
          if (index && !querying && code === 0) {
            querying = true;
            word |= 0x800100;
            send(word);
            continue;
          }
          if (querying && code !== expected) {
            // iOS can report the previous side rectangle during a switch.
            const pending = code === 1 || code === profile.side || code === profile.wide?.w;
            if (pending && attempt + 1 < waits.length) { send(word); continue; }
            unconfirmed(name + " unconfirmed");
            return;
          }
          if (!querying && code !== 0) {
            unconfirmed(name + " rejected " + (code | 0));
            return;
          }
          current = index;
          report(name + (querying ? " confirmed" : " submitted"));
          if (source === "attached") refresh();
          return;
        } catch { /* bounded retry on missing/late status */ }
      }
      if (id === generation) unconfirmed(name + " unconfirmed");
    }
    // Skip intermediate Tesla window sizes and let the previous 300 ms
    // phone animation finish before submitting the final rectangle.
    const delay = Math.max(initial ? 40 : 160, lastSwitch + 360 - performance.now());
    timer = setTimeout(submit, delay);
  }
  return {
    reset, schedule,
    // UPDATE_INFO may itself be waiting for the first picture. Request
    // the intended view once, but leave geometry alone until attach().
    wake(width, height, init) {
      if (source !== "waiting") return;
      sourceHeight = init.h;
      profile = viewProfile(init.w,init.h);
      if (!profile) return;
      source = "pending";
      schedule(width, height);
    },
    attach(w, h, width, height) {
      const next = viewProfile(w,h);
      if (!next) {
        reset();
        source = "unsupported";
        return;
      }
      if (profile && (profile !== next || sourceHeight !== h)) reset();
      sourceHeight = h;
      profile = next;
      source = "attached";
      schedule(width, height);
    },
    width(w) {
      if (source !== "attached" || !current) return w;
      return current === 2 ? profile.wide.w : profile.side;
    },
    height(h) {
      if (source !== "attached" || !current) return h;
      return current === 2 ? profile.wide.h : h;
    }
  };
}
