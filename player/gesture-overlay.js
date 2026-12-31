  // Paired CarPlay player only. Keep controls outside .player-box so
  // selecting, dragging or dismissing a tool never touches the phone.
  function mountGestureOverlay() {
    const tools = document.createElement("div");
    tools.id = "cp-gestures";
    tools.hidden = true;
    tools.innerHTML = `
      <style>
        #cp-gestures {position:fixed;inset:0;z-index:90;pointer-events:none;user-select:none;
          font:500 15px system-ui,sans-serif;color:#17202d}
        #cp-gestures [hidden],#cp-gestures[hidden]{display:none!important}
        #cp-gestures button,#cp-gestures .shield,#cp-gestures .choices {
          pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent}
        #cp-gestures .shield {position:absolute;inset:0;cursor:crosshair}
        #cp-gestures .glass {border:1px solid #ffffffbf;background:#fffffff0;
          box-shadow:inset 0 1px 1px white,0 3px 15px #00163636;backdrop-filter:blur(12px)}
        #cp-gestures button {appearance:none;cursor:pointer;margin:0;padding:0 14px;min-height:44px;
          font:inherit;color:inherit;border-radius:25px;display:flex;align-items:center;justify-content:center;gap:7px}
        #cp-gestures button:active {background:#dcecff}
        #cp-gestures .toggle {position:absolute;right:14px;top:14px;font-weight:600}
        #cp-gestures svg {color:#007aff;width:21px;height:21px}
        #cp-gestures .choices {position:absolute;display:grid;grid-template-columns:repeat(2,1fr);
          width:min(280px,calc(100% - 20px));max-height:calc(100% - 74px);overflow:auto;
          border-radius:22px;gap:5px;padding:8px;box-sizing:border-box;touch-action:pan-y}
        #cp-gestures .choices button {background:#527ba010;border:none;border-radius:15px;padding:0 5px;
          touch-action:pan-y;font-size:14px;white-space:nowrap}
        #cp-gestures .choices button:active {background:#007aff;color:white}
        #cp-gestures .choices b {font:600 20px system-ui;color:#007aff}
        #cp-gestures .hint {position:absolute;left:50%;bottom:14px;transform:translateX(-50%);
          border-radius:30px;padding:10px 18px;max-width:85%;white-space:nowrap}
        #cp-gestures i {position:absolute;left:-12px;top:-12px;width:20px;height:20px;border-radius:50%;
          background:#007affaa;border:2px solid white;box-shadow:0 2px 7px #00163652}
      </style>
      <div class="shield" hidden></div>
      <div class="choices glass" hidden></div>
      <div role="status" class="hint glass" hidden></div>
      <i hidden></i><i hidden></i>
      <button type="button" class="toggle glass" aria-expanded="false" title="Drag to move">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 9V4h5M4 4l6 6m10 5v5h-5m5 0-6-6"/><circle cx="17" cy="7" r="3"/><circle cx="7" cy="17" r="3"/>
        </svg><span>Gestures</span>
      </button>`;
    const get = s => tools.querySelector(s);
    const toggle = get(".toggle"), menu = get(".choices"), shield = get(".shield"), hint = get(".hint");
    const dots = [...tools.querySelectorAll("i")];
    const actions = [
      ["＋","Zoom in"],["−","Zoom out"],["↶","Rotate left"],["↷","Rotate right"],
      ["↑","Tilt up"],["↓","Tilt down"]
    ];
    let drag, moved = false, choice = null, animation = 0, owner = null;
    const clamp = (n,lo,hi) => Math.max(lo,Math.min(hi,n));
    const active = () => !document.hidden && ctrl.state === 4 && ctrl.phone === 5 &&
      window.adapter?.mode === "projecting" && window.adapter.selection === "link" &&
      !window.__zq.atHome?.();
    function move(x,y) {
      toggle.style.left = clamp(x,8,innerWidth-toggle.offsetWidth-8)+"px";
      toggle.style.top = clamp(y,8,innerHeight-toggle.offsetHeight-8)+"px";
      toggle.style.right = "auto";
    }
    function reset() {
      cancelAnimationFrame(animation);
      animation = 0;
      if (owner && owner === gesture) release();
      owner = choice = null;
      menu.hidden = shield.hidden = hint.hidden = true;
      for (const dot of dots) dot.hidden = true;
      get("span").textContent = "Gestures";
      toggle.setAttribute("aria-expanded","false");
    }
    function sync() {
      const show = active();
      if (show === !tools.hidden) return;
      if (!show) { reset(); drag = null; }
      tools.hidden = !show;
      if (show && toggle.style.left) move(toggle.offsetLeft,toggle.offsetTop);
    }
    function open() {
      get("span").textContent = "Cancel";
      toggle.setAttribute("aria-expanded","true");
      shield.hidden = menu.hidden = false;
      const b = toggle.getBoundingClientRect();
      menu.style.left = clamp(b.right-menu.offsetWidth,8,innerWidth-menu.offsetWidth-8)+"px";
      menu.style.top = (b.bottom+menu.offsetHeight+14 <= innerHeight ?
        b.bottom+6 : Math.max(8,b.top-menu.offsetHeight-6))+"px";
    }
    for (const [index,[icon,name]] of actions.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = "<b aria-hidden='true'>"+icon+"</b>"+name;
      button.onclick = () => {
        choice = index;
        hint.textContent = name+" · Tap a spot";
        menu.hidden = true;
        hint.hidden = false;
      };
      menu.append(button);
    }
    toggle.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      moved = false;
      if (!shield.hidden) return;
      drag = {id:e.pointerId,x:e.clientX,y:e.clientY,left:toggle.offsetLeft,top:toggle.offsetTop};
      toggle.setPointerCapture(e.pointerId);
    };
    toggle.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (!moved && Math.hypot(dx,dy)<6) return;
      moved = true;
      move(drag.left+dx,drag.top+dy);
    };
    toggle.onpointerup = toggle.onlostpointercapture = toggle.onpointercancel = () => {drag=null};
    toggle.onclick = e => {
      if (moved && e.detail) return;
      if (!shield.hidden) reset();
      else if (active() && !gesture) open();
    };
    shield.onclick = e => {
      if (owner) return;
      if (choice === null || gesture || !active()) return reset();
      const canvas = document.querySelector(".player-box canvas");
      if (!canvas) return reset();
      const b = canvas.getBoundingClientRect();
      const left = Math.max(0,b.left), top = Math.max(0,b.top);
      const right = Math.min(innerWidth,b.right), bottom = Math.min(innerHeight,b.bottom);
      const r = Math.min(150,(right-left)*.21,(bottom-top)*.27);
      if (r < 24 || e.clientX<left || e.clientX>right || e.clientY<top || e.clientY>bottom) return reset();
      const cx = clamp(e.clientX,left+r,right-r);
      const cy = clamp(e.clientY,top+r,bottom-r);
      const start = performance.now(), session = ctrl.starts;
      hint.hidden = true;
      function send(type,t) {
        const direction = choice%2 ? 1 : -1;
        const radius = choice<2 ? r*(choice===0 ? .36+.64*t : 1-.64*t) : r*.55;
        const angle = choice===2 || choice===3 ? direction*t*Math.PI/4 : 0;
        const slide = choice>=4 ? direction*r*(t-.5) : 0;
        for (let i=0; i<2; i++) {
          const d = i ? radius : -radius;
          const x = cx+Math.cos(angle)*d, y = cy+Math.sin(angle)*d+slide;
          dots[i].hidden = false;
          dots[i].style.transform = "translate("+x+"px,"+y+"px)";
          canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:"touch",
            pointerId:50001+i,isPrimary:i===0,button:type==="pointermove"?-1:0,
            buttons:type==="pointerup"?0:1,clientX:x,clientY:y}));
        }
      }
      function step(now) {
        if (!owner || owner!==gesture || session!==ctrl.starts || !canvas.isConnected ||
            !active() || now-start>950) return reset();
        const t = clamp((now-start)/480,0,1);
        send("pointermove",t*t*(3-2*t));
        if (t<1) animation = requestAnimationFrame(step);
        else { send("pointerup",1); reset(); }
      }
      send("pointerdown",0);
      owner = gesture;
      if (owner?.slots.length!==2) return reset();
      animation = requestAnimationFrame(step);
    };
    window.addEventListener("keydown",e=>{if(e.key==="Escape" && !shield.hidden) reset()});
    for (const type of ["blur","pagehide"]) window.addEventListener(type,reset);
    document.addEventListener("visibilitychange",sync);
    window.addEventListener("resize",()=>{
      reset();
      if (!tools.hidden) move(toggle.offsetLeft,toggle.offsetTop);
    });
    document.body.append(tools);
    sync();
    return sync;
  }
