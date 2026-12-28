// Included only in the experimental paired player/receiver build.
// A successful status means that the receiver submitted the request.
// It does not prove which rectangle iOS drew.
function createViewAreas({ready, send, submitted, refresh, report}) {
  let timer, generation = 0, current = null, requested = null;
  let counter = Math.floor(Math.random() * 16384);
  let source = "waiting";
  const valid = id => generation === id && ready() && !document.hidden;
  function reset() {
    clearTimeout(timer);
    generation++;
    current = requested = null;
    source = "waiting";
    report("");
  }
  function schedule(width, height) {
    if (source === "waiting" || source === "unsupported" || width < 320 || height < 240) return;
    const index = width / height < 1.4 ? 1 : 0;
    if (requested === index) return;
    clearTimeout(timer);
    requested = index;
    const id = ++generation;
    // Restore both canvas and touch bounds immediately. A hidden tab or
    // transient loss of readiness may interrupt polling after submission.
    if (index === 0 && current === 1) {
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
      let word = 0x5a000000 + ((++counter & 16383) << 9) + (index << 8);
      const name = index ? "Side" : "Full";
      report(name + " requested");
      // Tag both the request and status. The device may still serve an older
      // report or a partially written file when the control message arrives.
      try { send(word); } catch { unconfirmed(name + " unsent"); return; }
      // A 300 ms iOS animation can outlast the first few status replies.
      // Retry only the read-only query. Never issue the switch twice.
      const waits = [55, 100, 180, 240, 360, 500, 650];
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
          if (token !== word || area !== index) continue;
          // Submission proves a control round trip, even when the iPhone
          // never sends a new VideoConfig. It cannot authorize a crop.
          if (!(word & 0x800000) && code === 0) submitted();
          // The receiver can queue a command that iOS ignores. Only crop
          // after the native VideoConfig reader reports the side rectangle.
          if (index && !(word & 0x800000) && code === 0) {
            word |= 0x800000;
            send(word);
            continue;
          }
          if (index && (word & 0x800000) && code !== 1168) {
            if (code === 1 && attempt + 1 < waits.length) { send(word); continue; }
            unconfirmed("Side unconfirmed");
            return;
          }
          if (!(word & 0x800000) && code !== 0) {
            unconfirmed(name + " rejected " + (code | 0));
            return;
          }
          current = index;
          report(index ? "Side confirmed" : "Full submitted");
          if (source === "attached") refresh();
          return;
        } catch { /* bounded retry on missing/late status */ }
      }
      if (id === generation) unconfirmed(name + " unconfirmed");
    }
    timer = setTimeout(submit, 120);
  }
  return {
    reset, schedule,
    // UPDATE_INFO may itself be waiting for the first picture. Request
    // the intended view once, but leave geometry alone until attach().
    wake(width, height) {
      if (source !== "waiting") return;
      source = "pending";
      schedule(width, height);
    },
    attach(w, h, width, height) {
      if (w !== 1920 || (h !== 1080 && h !== 1078)) {
        reset();
        source = "unsupported";
        return;
      }
      source = "attached";
      schedule(width, height);
    },
    width(w) { return source === "attached" && current === 1 ? 1168 : w; }
  };
}
