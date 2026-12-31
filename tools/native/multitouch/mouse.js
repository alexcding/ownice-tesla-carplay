// Chrome DevTools Snippet. Run in the Home tab after opening Maps.
// Right-drag vertically to pinch. Shift + right-drag to rotate.
// Option/Alt + right-drag to slide both fingers. Reload to remove.
(() => {
  const w = document.querySelector('iframe#screen')?.contentWindow || window;
  const surface = w.document.querySelector('.player-box');
  if (!surface || !w.__zq?.rawTouch) throw Error('Open CarPlay on the adapter first.');
  w.removeMouseGestures?.();
  const stop = new w.AbortController();
  const listen = (el, type, fn) => el.addEventListener(type, fn, {capture:true, signal:stop.signal});
  let drag;
  function send(type) {
    const {x,y,r,theta} = drag;
    for (const i of [0,1]) {
      const d = i ? r : -r;
      surface.dispatchEvent(new w.PointerEvent(type, {
        bubbles:true, cancelable:true, pointerId:50001+i, pointerType:'touch',
        isPrimary:i===0, button:type==='pointermove' ? -1 : 0,
        buttons:type==='pointerup' ? 0 : 1,
        clientX:x+d*Math.cos(theta), clientY:y+d*Math.sin(theta)
      }));
    }
  }
  function end() {
    if (!drag) return;
    send('pointerup');
    drag = null;
  }
  listen(surface,'contextmenu',e=>e.preventDefault());
  listen(surface,'pointerdown',e=>{
    if (drag || e.pointerType!=='mouse' || e.button!==2 || !e.isTrusted) return;
    const b=surface.getBoundingClientRect(), x=e.clientX, y=e.clientY;
    const limit=Math.min(x-b.left,b.right-x,y-b.top,b.bottom-y)-6;
    if (limit<42) return;
    e.preventDefault();
    const start=Math.min(limit/2,100);
    drag={x,y,x0:x,y0:y,limit,start,r:start,theta:0,id:e.pointerId,
          mode:e.altKey?'slide':e.shiftKey?'rotate':'zoom'};
    try {surface.setPointerCapture(e.pointerId)} catch {}
    send('pointerdown');
  });
  listen(w,'pointermove',e=>{
    if (!drag || e.pointerType!=='mouse' || e.pointerId!==drag.id) return;
    if (!(e.buttons&2)) return end();
    const {x0,y0,limit,start,mode}=drag;
    const dy=e.clientY-y0;
    if (mode==='zoom') drag.r=Math.max(12,Math.min(limit,start-dy));
    if (mode==='rotate') drag.theta=(e.clientX-x0)/110;
    if (mode==='slide') drag.y=y0+Math.max(-limit,Math.min(limit,dy));
    send('pointermove');
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    listen(w,type,e=>{if (drag?.id===e.pointerId) end()});
  }
  for (const type of ['blur','pagehide','resize']) listen(w,type,end);
  listen(w.document,'visibilitychange',end);
  w.removeMouseGestures=()=>{end(); stop.abort(); delete w.removeMouseGestures};
  console.info('CarPlay mouse gestures ready. Right-drag near the center of the map.');
})();
