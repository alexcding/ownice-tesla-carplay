// Optional localhost diagnostics. Only timing and counters leave the sampler.
(() => {
  const stamp = () => Math.round(performance.now());
  const ms = n => n == null ? "…" : n + " ms";
  const probe = document.createElement("canvas");
  probe.width = 32;
  probe.height = 18;
  const ctx = probe.getContext("2d", {willReadFrequently:true});
  const label = document.createElement("div");
  label.style.cssText = "position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#102032ef;color:white;padding:6px 12px;border-radius:9px;font:600 13px/1.4 system-ui;text-align:center;white-space:pre-wrap;max-width:95vw;width:max-content";
  document.body.append(label);
  // Keep the startup and motion readings independently readable by
  // accessibility tools even when the event history gets long.
  const stages = document.createElement("div"), details = document.createElement("div");
  stages.id = "preview-stages";
  details.id = "preview-details";
  const ratesBlock = document.createElement("div"), historyBlock = document.createElement("div");
  details.append(ratesBlock, historyBlock);
  label.append(stages, details);
  let controlStart, controlOpen, initSent, attempts = 0;
  let lastDown, sendDelay, queuedBytes, releaseAt, touches = 0;
  let visible, firstBlack, unsupported = false, blackSince, longest = 0, bursts = 0;
  let lastSample = -Infinity, lastSize = "", changes = 0, resizes = 0;
  const resizeEvents = [];
  window.addEventListener("resize", e => {
    if (!e.isTrusted) return;
    resizes++;
    resizeEvents.push(innerWidth+"×"+innerHeight+" @"+stamp());
    if (resizeEvents.length>4) resizeEvents.shift();
  });
  const tick = () => {
    const video = document.querySelector("canvas");
    const at = stamp();
    if (!unsupported) requestAnimationFrame(tick);
    if (visible && at-lastSample < 45) return;
    lastSample = at;
    if (video && document.visibilityState === "visible" && video.getBoundingClientRect().width > 0 &&
        document.elementFromPoint(innerWidth/2, innerHeight/2) === video) {
      try {
        ctx.drawImage(video,0,0,32,18);
        const pixels = ctx.getImageData(0,0,32,18).data;
        let lit = 0;
        for (let i=0;i<pixels.length;i+=4) {
          if (Math.max(pixels[i],pixels[i+1],pixels[i+2])>24) lit++;
        }
        const size = video.width+"×"+video.height;
        if (visible && lastSize && size !== lastSize) changes++;
        lastSize = size;
        if (lit >= 6) {
          visible ??= at;
          if (blackSince != null) longest = Math.max(longest, at-blackSince);
          blackSince = null;
        } else if (!visible) firstBlack ??= at;
        else if (blackSince == null) { blackSince = at; bursts++; }
      } catch { unsupported = true; }
    } else blackSince = null;
  };
  requestAnimationFrame(tick);
  const history = [];
  let internet = "unknown";
  const log = event => {history.push(event); if(history.length>10)history.shift();};
  const socket = window.WebSocket;
  window.WebSocket = class extends socket {
    constructor(...args) {
      super(...args);
      if (!/:(9002|19002)\//.test(this.url)) return;
      attempts++;
      controlStart ??= stamp();
      this.addEventListener("open", () => { controlOpen ??= stamp(); });
      this.addEventListener("message", e=>{
        try {
          const m = JSON.parse(e.data);
          if (m.is_net_online != null) internet = Number(m.is_net_online) === 1 ? "online" : "offline";
          if (m.message_id===11) log("S"+m.session_state+" @"+stamp());
          if (m.message_id===14) log("Box "+m.width+"×"+m.height);
        } catch {}
      });
    }
    send(data) {
      // Measure the browser queue before the write. Do all parsing after
      // send so the preview doesn't hold up a gesture to measure it.
      const queued = this.bufferedAmount;
      const result = super.send(data);
      const at = performance.now();
      if (typeof data==="string") {
        try {
          const m=JSON.parse(data);
          if(m.message_id===5) log("Focus "+m.video_focus_request+" @"+stamp());
          if(m.message_id===2) {
            initSent ??= Math.round(at);
            log("INIT "+m.width+"×"+m.height+" mode "+m.is_h264_mode);
          }
          if (m.message_id===8 && !m.is_touch_down) releaseAt = performance.timeOrigin + at;
          if (m.message_id===8 && m.is_touch_down) {
            const down = window.__zq?.wake?.down;
            if (down && down !== lastDown) {
              lastDown = down;
              releaseAt = null;
              touches++;
              queuedBytes = queued;
              sendDelay = Math.max(0,performance.timeOrigin+at-down).toFixed(1);
            }
          }
        } catch {}
      }
      return result;
    }
  };
  // Worker samples cover one second. Keep the last few moving intervals so
  // an idle screen after a swipe doesn't immediately hide the measurement.
  let previousStats, previousGeometry;
  const moving = [];
  setInterval(()=>{
    const t = window.usbStartup || {};
    const picture = unsupported ? "Sampling unavailable" : visible ? "Picture "+ms(visible) : "Waiting "+ms(stamp());
    const black = visible ? (firstBlack == null ? "No black frame detected" : "Black canvas ~"+ms(visible-firstBlack)) : "";
    const lines = window.__zq?.receiverLines?.() || [];
    let stage = "Control ×"+attempts+"  ·  Start "+ms(controlStart)+"  ·  Open "+ms(controlOpen)+"  ·  INIT "+ms(initSent)
      +"\nFrom reload  ·  Session "+ms(window.usbStarted)+"  ·  Video "+ms(t.input)+"  ·  Draw "+ms(t.draw)
      +"\n"+picture+(black ? "  ·  "+black : "");
    if (visible) stage += "\nWindow resizes "+resizes+"  ·  Stream resizes "+changes+
      "  ·  Black runs "+bursts+"  ·  Longest "+ms(Math.max(longest,blackSince==null?0:stamp()-blackSince));
    if (touches) {
      const wake = window.__zq?.wake;
      stage += "\nTouch #"+touches+"  ·  Event → handler "+ms(wake?.dispatchMs?.toFixed(1))+
        "  ·  Handler → send "+ms(sendDelay)+"  ·  Queued "+queuedBytes+" B";
      if (wake?.sampleDown === lastDown) {
        const afterUp = lastDown + wake.last - releaseAt;
        stage += "\nDown → input "+ms(Math.round(wake.last))+
          (releaseAt && afterUp>=0 ? "  ·  Release → input "+ms(Math.round(afterUp)) : "")+
          "  ·  Input → draw "+ms(wake.drawMs?.toFixed(1));
      }
    }
    if (stages.textContent !== stage) stages.textContent = stage;
    let text = lines.join("\n")+"  ·  Box internet "+internet;
    const s = window.__zq?.stats;
    if (s) {
      const mbps = (s.inKbps / 1000).toFixed(2);
      const geometry = [s.sockOpens, s.size, s.canvasSize].join("/");
      if (geometry !== previousGeometry) {
        moving.length = 0;
        previousGeometry = geometry;
      } else if (s !== previousStats && (s.inFps || s.fps)) {
        moving.push(s.inFps+"/"+s.fps+"/"+mbps);
        if (moving.length > 8) moving.shift();
      }
      previousStats = s;
      const active = s.inFps || s.fps;
      const live = active ? "Last second" : visible ? "No new frames in the last second" : "Waiting for video";
      let rates = live+"  ·  "+s.inFps+" in / "+s.fps+" drawn  ·  "+mbps+" Mbps  ·  Target "+window.__zq.fps+" fps"+
        (active ? "  ·  Decode "+s.decodeMs+" ms" : "")+"  ·  Queue "+s.queue+"  ·  Resyncs "+s.resyncs;
      if (s.paced) rates += "  ·  "+s.paced+" paced, mean hold "+s.holdMs+" ms";
      if (s.socket && s.canvasSize) rates += "\nDecoded "+(s.size || "…")+" · Canvas "+s.canvasSize+
        " · Video socket #"+s.sockOpens+" · "+s.sockVideoMsgs+" frames · "+s.sockBytes+" B";
      if (s.cadence?.[0] || s.screenTiming) {
        rates += "\nLast measured motion · history (median/p95/max, long >33 ms)";
        if (s.screenTiming) rates += "\n"+s.screenTiming;
        if (s.cadence?.[0]) rates += "\nInput "+s.cadence[0]+"\nDraw "+(s.cadence[1] || "…");
      }
      text = rates+"\n"+text;
      if (moving.length) text += "\nActive seconds (in/drawn/Mbps)  "+moving.join("  ");
    }
    if (location.search === "?miss") text += "\nTest skipped "+(window.skippedKeys||0)+" HEVC starts · retries "+window.__zq.pictureRequests;
    if (resizes) text += "\nWindow "+resizeEvents.join(" → ");
    text += "\n"+history.join(" → ");
    // Chrome truncates long accessibility labels. Keep both motion rates
    // and the request/session history readable without a screenshot.
    const split = text.indexOf("\nLast measured motion");
    const rates = split < 0 ? text : text.slice(0, split);
    const rest = split < 0 ? "" : text.slice(split + 1);
    if (ratesBlock.textContent !== rates) ratesBlock.textContent = rates;
    if (historyBlock.textContent !== rest) historyBlock.textContent = rest;
  },100);
})();
