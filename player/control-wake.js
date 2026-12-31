// Probe the browser-to-adapter link only. A responsive adapter waiting for
// a phone is not a failed socket, even if its session state is END.
function createControlWake(health, open, probe) {
  let last = -Infinity;
  return function wake(ws, now) {
    if (!ws || ws.readyState >= 2) {
      open();
      return;
    }
    if (ws.readyState !== 1 || now - last < 1000) return;
    last = now;
    health.wake(ws, now);
    try { probe(); } catch { /* Same deadline as a lost response. */ }
  };
}
