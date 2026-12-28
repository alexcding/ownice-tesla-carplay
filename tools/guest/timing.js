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
      if (typeof data==="string") {
        try {
          const m=JSON.parse(data);
          if(m.message_id===5) log("Focus "+m.video_focus_request+" @"+stamp());
          if(m.message_id===2) log("INIT "+m.width+"×"+m.height+" mode "+m.is_h264_mode);
        } catch {}
      }
      return super.send(data);
    }
  };
  // Worker samples cover one second. Keep the last few moving intervals so
  // an idle screen after a swipe doesn't immediately hide the measurement.
  let previousStats;
  const moving = [];
  setInterval(()=>{
    const t = window.usbStartup || {};
    const picture = unsupported ? "Sampling unavailable" : visible ? "Picture "+ms(visible) : "Waiting "+ms(stamp());
    const black = visible ? (firstBlack == null ? "No black frame detected" : "Black canvas ~"+ms(visible-firstBlack)) : "";
    const lines = window.__zq?.receiverLines?.() || [];
    let text = lines.join("\n") + "\nFrom reload  ·  Session "+ms(window.usbStarted)+"  ·  Video "+ms(t.input)+"  ·  Draw "+ms(t.draw)
      +"  ·  Window "+innerWidth+"×"+innerHeight+"  ·  Box internet "+internet
      +"\n"+picture+(black ? "  ·  "+black : "");
    if (visible) text += "\nWindow resizes "+resizes+"  ·  Stream resizes "+changes+
      "  ·  Black runs "+bursts+"  ·  Longest "+ms(Math.max(longest,blackSince==null?0:stamp()-blackSince));
    const s = window.__zq?.stats;
    if (s) {
      const mbps = (s.inKbps / 1000).toFixed(2);
      if (s !== previousStats && (s.inFps || s.fps)) {
        moving.push(s.inFps+"/"+s.fps+"/"+mbps);
        if (moving.length > 8) moving.shift();
      }
      previousStats = s;
      text += "\nTarget "+window.__zq.fps+" fps  ·  "+s.inFps+" in / "+s.fps+" drawn  ·  "+mbps+
        " Mbps  ·  Decode "+s.decodeMs+" ms  ·  Queue "+s.queue+"  ·  Resyncs "+s.resyncs;
      if (moving.length) text += "\nActive seconds (in/drawn/Mbps)  "+moving.join("  ");
      if (s.paced) text += "  ·  "+s.paced+" paced, mean hold "+s.holdMs+" ms";
      if (s.cadence?.[0]) text = "Latest motion (median/p95/max, long >33 ms)\nInput "+s.cadence[0]+
        "\nDraw "+s.cadence[1]+"\n"+text;
      if (s.screenTiming) text = s.screenTiming+"\n"+text;
    }
    if (location.search === "?miss") text += "\nTest skipped "+(window.skippedKeys||0)+" HEVC starts · retries "+window.__zq.pictureRequests;
    if (resizes) text += "\nWindow "+resizeEvents.join(" → ");
    text += "\n"+history.join(" → ");
    if (label.textContent !== text) label.textContent = text;
  },100);
})();
