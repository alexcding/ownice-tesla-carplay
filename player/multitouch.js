  // Installed only with the paired two-contact CarPlay receiver. The stock
  // sender still writes x, y and down. Keep slot 0 in the original low bits.
  function sendContacts() {
    const [a,b] = gesture.slots;
    let x = a.x, y = a.y;
    if (b) {
      x += 0x40000000 + b.x * 65536;
      y += (b.down ? 0x40000000 : 0) + b.y * 65536;
    }
    touchSend(x, y, a.down);
  }

  function onPointerDown(e) {
    const start = performance.now();
    const t = e.target;
    if (!touchSend || e.button !== 0 || !t.closest?.(".player-box") ||
        t.closest("#zq-btn, #zq-panel, button, input, a")) return;
    if (!gesture) {
      if (!e.isPrimary) return;
      wake.down = performance.timeOrigin + start;
      wake.dispatchMs = Math.max(0, start - e.timeStamp);
      gesture = {slots: [], started:e.timeStamp, nextHint:e.timeStamp + 80,
        dual:e.pointerType === "touch" && ctrl.phone === 5 && ctrl.state === 4};
    } else if (!gesture.dual || e.pointerType !== "touch" || ctrl.phone !== 5 ||
               ctrl.state !== 4 || (gesture.slots[0].down && gesture.slots[1]?.down) ||
               gesture.slots.some(p => p.down && p.id === e.pointerId)) return;
    if (e.cancelable) e.preventDefault();
    const {x,y} = mapTouch(e.clientX,e.clientY);
    // Never renumber the remaining finger. Reuse only a vacant slot.
    const slot = gesture.slots[0]?.down ? 1 : 0;
    gesture.slots[slot] = {id:e.pointerId,x,y,down:true,raw:false,started:e.timeStamp};
    sendContacts();
    hintTouch();
    try { t.setPointerCapture(e.pointerId); } catch {}
  }

  function contact(e) {
    return gesture?.slots.find(p => p.down && p.id === e.pointerId && e.timeStamp >= p.started);
  }

  function sendMove(e,p) {
    const {x,y} = mapTouch(e.clientX,e.clientY);
    if (x === p.x && y === p.y) return;
    p.x = x;
    p.y = y;
    touchStats.sent++;
    sendContacts();
    if (NATIVE_HEVC && videoWorker && e.type !== "pointerup" && e.timeStamp >= gesture.nextHint) {
      const early = e.timeStamp - gesture.started < 200;
      gesture.nextHint = e.timeStamp + (early ? 120 : 80);
      videoWorker.postMessage({id:"Drag", early, generation:videoWorker.zqGeneration ?? 0});
    }
  }

  function onPointerMove(e) {
    const p = contact(e);
    if (!p) return;
    if (e.pointerType === "mouse" && !(e.buttons & 1)) return release();
    if (e.type === "pointerrawupdate") p.raw = true;
    else if (p.raw) return;
    touchStats.event = e.type;
    countMove(e);
    sendMove(e,p);
  }

  function release() {
    if (!gesture) return;
    for (const p of gesture.slots) p.down = false;
    sendContacts();
    gesture = null;
    hintTouch();
  }

  function onPointerEnd(e) {
    const p = contact(e);
    if (!p) return;
    if (e.type === "pointerup") sendMove(e,p);
    p.down = false;
    sendContacts();
    if (!gesture.slots.some(c => c.down)) gesture = null;
    hintTouch();
  }

