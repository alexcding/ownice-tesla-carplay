// Keep one deadline per control connection. Never count time spent asleep.
function createControlRecovery(probe, reconnect) {
  let socket, state, since, previous, probes, waking;
  function reset(ws, now) {
    socket = ws;
    state = ws?.readyState;
    since = previous = now;
    probes = 0;
    waking = false;
  }
  return {
    received(ws, now) { reset(ws, now); },
    wake(ws, now) {
      if (ws === socket && waking && now - previous <= 6000) return;
      reset(ws, now);
      waking = true;
      probes = 1;
    },
    tick(ws, now) {
      if (!ws || ws !== socket || state !== ws.readyState || now - previous > 6000) {
        reset(ws, now);
        return;
      }
      previous = now;
      if (state === 0 && now - since >= 12000) reconnect();
      if (state !== 1 || now - since < (waking ? 0 : 6000) + probes * 3000) return;
      if (probes === 3) {
        reconnect();
        return;
      }
      probes++;
      try { probe(); } catch { /* Wait through the same grace period. */ }
    }
  };
}
