"""Patches for the vendor CarPlay player (web/player.html + web/assets/index.*.js, firmware 2.9.11).

Shared by tools/dev_player.py (live proxy) and the firmware build. Each entry is
(description, original, replacement, expected count or None for "at least one").
"""

import hashlib
import sys
from pathlib import Path

SETTINGS_SCRIPT = "/zq-settings.js"

PLAYER_HTML_PATCHES = [
    # Keep the vendor's optional artwork out of the startup request queue.
    # The bundle requests the actual images it displays on demand.
    ("defer the stock image preload list",
     '<title>TESLA</title>\n\n  <link rel="preload" href="/images/ic_hu_hs.webp"',
     '<title>TESLA</title>\n\n  <template><link rel="preload" href="/images/ic_hu_hs.webp"', 1),
    ("end the inert artwork list before loading player scripts",
     '<link rel="preload" href="/images/bg_cl_big_disabled.webp" as="image" />\n  <script',
     '<link rel="preload" href="/images/bg_cl_big_disabled.webp" as="image" /></template>\n  <script', 1),
    ("load in-car settings before the bundle",
     '<script type="module" crossorigin src="/assets/',
     f'<script src="{SETTINGS_SCRIPT}"></script>\n  <script type="module" crossorigin src="/assets/', 1),
]

# Reuse the vendor's geometry calculation for both UPDATE_INFO and local
# window changes. Keep the stream dimensions and touch offsets in sync.
_FIT = ('Fn/R.width<yt/R.height?(s.value=R.width,o.value=0):(s.value=0,o.value=R.height);'
        'const Q=et.value===ft.IP_WIRELESS?R.width:R.content_width,ae=et.value===ft.IP_WIRELESS?R.height:R.content_height;')
_SCALE = ('r.value=1/Math.max(Q/Fn,ae/yt),ls=Math.max(Q/Fn,ae/yt),'
          'cs={ver:Math.abs(yt-ae*r.value)/2,hor:Math.abs(Fn-Q*r.value)/2}')

HEVC_BUNDLE_PATCHES = [
    # The native focus hook requests a new keyframe. Reuse that path without
    # releasing focus, replacing the video socket or sending another INIT.
    ("allow a bounded first-picture retry on a connected CarPlay control socket",
     'n=__zq.videoSocket(`${i7}?_t=${new Date().getTime()}`,A)',
     'n=__zq.videoSocket(`${i7}?_t=${new Date().getTime()}`,A,()=>{'
     'if(f||e?.readyState!==lt.OPEN||g.value!==Se.STARTED||gs!==ft.CARPLAY_WIRELESS)return false;'
     'Xn(!0);return true})', 1),
    ("cache the live picture geometry for Tesla window changes",
     _FIT + '__zq.streamFrame(Q,ae),A.postMessage({id:"UpdateFrame",w:Q,h:ae}),' + _SCALE,
     'const fit=()=>{' + _FIT + _SCALE + ';return {w:Q,h:ae}};'
     'const {w:Q,h:ae}=fit();zqFit=Q>0&&ae>0?fit:null;'
     '__zq.streamFrame(Q,ae),A.postMessage({id:"UpdateFrame",w:Q,h:ae})', 1),
    ("discard old stream geometry when the session ends",
     'function an(_){g.value=_,',
     'function an(_){if(_===Se.END||_===Se.WAIT_INIT||_===Se.VIDEO_LOST)zqFit=null;g.value=_,', 1),
    # Control-open owns the initial INIT, even during an animated expansion.
    # UPDATE_INFO may arrive after the last resize. Keep the new viewport
    # for it without replacing an in-flight initial or recovery timer.
    ("fit immediately and request a settled CarPlay aspect change after paint",
     'function wt(){te("--- send init msg ---"),',
     'let zqFit=null;function wt(event){'
     'if(ms&&__zq.mode===2&&event?.zqRecovery===true){clearTimeout(uu);rf();return;}'
     'if(event?.isTrusted&&ms&&__zq.carPlayLayout){'
     'const size=a7();if(size.w>0&&size.h>0){Fn=size.w;yt=size.h;zqFit?.();Y.value=yt>=1100;'
     '}__zq.resizeLayout(size,()=>!f&&e?.readyState===lt.OPEN&&g.value===Se.STARTED&&'
     'gs===ft.CARPLAY_WIRELESS&&n?.zqPainted,rf);return;}te("--- send init msg ---"),', 1),
    # Stock sends initial INIT through the 500 ms resize debounce. Keep that
    # fallback if no session report arrives. Once the box tells us its state,
    # initSize can choose the size without waiting for the rest of the timer.
    ("remember the HEVC control-open INIT only",
     'le.value=!1,wt(),yn(),tu(),nf(),',
     'le.value=!1,wt(),zqOpenInit=ms&&__zq.mode===2?uu:null,yn(),tu(),nf(),', 1),
    ("disarm the early send when INIT runs",
     'let uu=-1;let zqFit=null;', 'let zqOpenInit=null,uu=-1;let zqFit=null;', 1),
    ("clear initial timer marker before sending INIT",
     'function rf(){({w:Fn,h:yt}=a7()),',
     'function rf(){zqOpenInit=null,({w:Fn,h:yt}=a7()),', 1),
    ("send the initial HEVC INIT as soon as session state is known",
     'an(R.session_state),R.session_state===Se.STARTING?',
     'an(R.session_state),zqOpenInit===uu&&(clearTimeout(uu),rf()),R.session_state===Se.STARTING?', 1),

]

# Values come from window.__zq, defined by player/zq-settings.js.
BUNDLE_PATCHES = [
    # Stock reads the window size once at load, then fits every later stream
    # (UPDATE_INFO: picture size, touch scale/offsets) into that size. Opening in
    # the side window and expanding left a high-res picture in the old small box
    # with touches mapped for the old window. Re-read it with each resize INIT.
    ("window size is live, not fixed at load",
     "const{w:Fn,h:yt}=a7(),l7=6e3;", "let{w:Fn,h:yt}=a7();const l7=6e3;", 1),
    ("re-read the window size when a resize resends INIT",
     'function rf(){te("--- send init msg delay ---"),',
     'function rf(){({w:Fn,h:yt}=a7()),te("--- send init msg delay ---"),', 1),
    # INIT size policy (zq-settings.js __zq.initSize): reuse a running session's
    # size so opening the player does not restart the phone session; a real
    # resize or the no-video recovery asks for a different size on purpose.
    ("INIT size from __zq.initSize",
     "ae%16!=0&&(ae=ae-ae%16+16);", "ae%16!=0&&(ae=ae-ae%16+16);({w:ae,h:at}=__zq.initSize(ae,at,Fn,yt));", 1),
    ("picture scale factor (stock 0.8)", "Ue=.8", "Ue=__zq.scale", 8),
    ("max stream height (stock 720)", "at>720){var Wf=720*ae/at,$f=720",
     "at>__zq.maxh){var Wf=__zq.maxh*ae/at,$f=__zq.maxh", 1),
    ("frame rate (stock 30)", "fps:30", "fps:__zq.fps", 1),
    # Video mode sent as is_h264_mode: 0 JPEG, 1 H.264, 2 HEVC (zq-settings.js vmode).
    ("H.264 mode (stock JPEG)", "var Mf=0;", "var Mf=__zq.mode|0;", 1),
    # Bind only one input path. Pointer Events cover the whole gesture on
    # modern browsers, including mice on devices with a touchscreen.
    ("ignore hover on the fallback mouse path",
     "onMousemove:t[3]||(t[3]=l=>{e.handleMouseEvt(l,!0)})",
     "onMousemove:__zq.rawTouch?null:t[3]||(t[3]=l=>{l.buttons&1&&e.handleMouseEvt(l,!0)})", 1),
    *[(f"automatic pointer input for {event}", f"on{event}:{handler}",
       f"on{event}:__zq.rawTouch?null:{handler}", 1)
      for event, handler in [
          ("Mousedown", "t[2]||(t[2]=l=>{e.handleMouseEvt(l,!0)})"),
          ("Mouseup", "t[4]||(t[4]=l=>{e.handleMouseEvt(l,!1)})"),
          ("Touchstart", "t[5]||(t[5]=l=>{e.handleTouchEvt(l,!0)})"),
          ("Touchmove", "t[6]||(t[6]=l=>{e.handleTouchEvt(l,!0)})"),
          ("Touchend", "t[7]||(t[7]=l=>{e.handleTouchEvt(l,!1)})"),
      ]],
    ("__zq gets the stock touch mapping and sender",
     "return{handleMouseEvt:wf,handleTouchEvt:yf,",
     "return{zqTouch:__zq.touchSender(ka,au),handleMouseEvt:wf,handleTouchEvt:yf,", 1),
    ("worker gets the smooth-mode flag",
     'A=new Worker("./worker.js")', 'A=new Worker("./worker.js?smooth="+(__zq.smooth?1:0)),A.zqGeneration=0', 1),
    # ClearBuffer already closes the decoder. Advance the generation on the
    # page first so an in-flight worker note cannot restore the old picture.
    ("clear the ended session in a single renderer reset",
     'A==null||A.postMessage({id:"ClearBuffer"}),A.postMessage({id:"ResetRenderer"})',
     'A?.postMessage({id:"ClearBuffer",generation:++A.zqGeneration})', 1),
    ("identify subsequent renderer resets",
     'A.postMessage({id:"ResetRenderer"})',
     'A.postMessage({id:"ResetRenderer",generation:++A.zqGeneration})', 2),
    ("worker can request a video-socket resync and report stats",
     'A.onmessage=R=>{R.data.id=="render"&&g.value==Se.STARTED&&(l.value=!0)}',
     'A.onmessage=R=>{const D=R.data||{};D.id=="resync"&&(cn(),lu());D.id=="stats"&&(__zq.stats=D);'
     'D.id=="ws"&&__zq.onWorkerSocket(D);'
     'D.id=="render"&&R.currentTarget===A&&D.generation===A.zqGeneration&&'
     'D.sock===(n?.zqSock??0)&&(n&&n.readyState===lt.OPEN&&(n.zqPainted=!0),'
     'g.value==Se.STARTED&&(__zq.mode!==2||n?.zqPainted)&&(l.value=!0))}', 1),
    # STARTED can precede the first picture by seconds. Keep the home UI until
    # draw(), including when a still frame beats STARTED on the control socket.
    # A new socket has no paint history. END clears the canvas on an old one.
    ("show HEVC only once a picture is drawn",
     'l.value=_===Se.STARTED,_!=Se.STARTED&&',
     'n&&(_===Se.END||_===Se.VIDEO_LOST)&&(n.zqPainted=!1),'
     'l.value=_===Se.STARTED&&(!ms||__zq.mode!==2||!!n?.zqPainted),_!=Se.STARTED&&', 1),
    # Socket recovery must not tell the phone to stop compressed video. The
    # native socket-close guard cannot suppress this separate control message.
    # Keep stock JPEG cleanup and all explicit focus controls unchanged.
    ("retain compressed video focus during player cleanup",
     'n=null,j.value="",l.value=!1,C.value=!1,Xn(!1)}function cu()',
     'n=null,j.value="",l.value=!1,C.value=!1,__zq.h264||Xn(!1)}function cu()', 1),
    # Keep the six-second heartbeat. Retry only closed sockets. Give the
    # receiver two early chances during boot, then return to 1 Hz. Never
    # open another socket while a previous handshake is still in flight.
    ("retry closed HEVC sockets without waiting for the heartbeat",
     'function cu(){clearInterval(p),p=setInterval(',
     'let zqRetry;function cu(){clearTimeout(zqRetry);'
     'if(ms&&__zq.mode===2){let delay=250;const retry=()=>{'
     'zqRetry=setTimeout(retry,delay=Math.min(delay*2,1000));'
     'if(f||__zq.mode!==2)return;'
     'if(!e||e.readyState===lt.CLOSED)ou();'
     'if(e?.readyState===lt.OPEN&&(!n||n.readyState===lt.CLOSED))lu()};'
     'zqRetry=setTimeout(retry,delay)}'
     'clearInterval(p),p=setInterval(', 1),
    ("stop HEVC retries on unmount",
     'function ff(){clearInterval(p),p=null}',
     'function ff(){clearTimeout(zqRetry),clearInterval(p),p=null}', 1),
    # Worker-owned video socket (zq-settings.js videoSocket): frames skip the main thread.
    ("video socket opened through __zq (worker-owned unless set to Page)",
     "n=new WebSocket(`${i7}?_t=${new Date().getTime()}`)",
     "n=__zq.videoSocket(`${i7}?_t=${new Date().getTime()}`,A)", 1),
    ("worker-owned socket only reports that frames arrive",
     "n.onmessage=R=>{const Q=new Uint8Array(R.data);",
     "n.onmessage=R=>{if(R.zq){C.value=!0;return}const Q=new Uint8Array(R.data);", 1),
    ("a terminated worker closes its sockets",
     "A==null||A.terminate()", "A==null||(__zq.workerGone(A),A.terminate())", 1),
    # Hot path: runs on every touch move (Pc() logs 3 lines, plus one here).
    # The clamp bounds are the stream size from this page's UPDATE_INFO
    # (__zq.touchBounds): with a reused or higher-resolution session the stream
    # is larger than window x scale, and stock bounds cut off the bottom/right
    # (e.g. the CarPlay home button). Stock window x scale until it arrives.
    # CarLife wireless keeps stock bounds (its mapping divides by Ue instead).
    ("touch mapping without per-move console logging, clamped to the stream",
     "function ka(e){const{w:t,h:n}=Pc();te(`getViewDimensions:= ${t} X ${n}`);",
     "function ka(e){const Pd=document.documentElement,Zb=gs!=ft.CARLIFE_WIRELESS&&__zq.touchBounds(),"
     "t=Zb?Zb.w:en((Pd.clientWidth||document.body.clientWidth)*Ue),"
     "n=Zb?Zb.h:en((Pd.clientHeight||document.body.clientHeight)*Ue);", 1),
    # Ra returns viewport coordinates. Undo the centered picture's margins
    # before scaling to phone pixels. Keep the other projection modes intact.
    ("subtract letterbox and pillarbox offsets for CarPlay taps and drags",
     'const s=e.x+(gs==ft.CARLIFE_WIRELESS?-cs.hor:cs.hor),o=e.y+(gs==ft.CARLIFE_WIRELESS?-cs.ver:cs.ver),',
     'const inset=gs==ft.CARPLAY_WIRELESS||gs==ft.CARLIFE_WIRELESS,'
     's=e.x+(inset?-cs.hor:cs.hor),o=e.y+(inset?-cs.ver:cs.ver),', 1),
    # The stream size the bundle derives from UPDATE_INFO (content size for
    # some phone types): the same values its touch scale ls uses.
    ("touch bounds follow the bundle's own UPDATE_INFO stream size",
     'A.postMessage({id:"UpdateFrame",w:Q,h:ae})', '__zq.streamFrame(Q,ae),A.postMessage({id:"UpdateFrame",w:Q,h:ae})', 1),
    # Hot path: runs once per video frame.
    ("no reactive debug label per frame", ':j.value="frame..."+_++,', ":_++,", 1),
    ("transfer frame buffer to worker instead of copying",
     'A.postMessage({id:"Data",data:Q})', 'A.postMessage({id:"Data",data:Q},[Q.buffer])', 1),
]


VIEW_SETTINGS_PATCHES = [
    ("enable automatic CarPlay view switching",
     'const PAIRED_RECEIVER = false;', 'const PAIRED_RECEIVER = true;', 1),
    ("report view command status in the overlay",
     'NATIVE_HEVC ? nativeReport : "", "Session "',
     'NATIVE_HEVC ? nativeReport : "", z.areaStatus, "Session "', 1),
]


def view_area_patches():
    controller = (Path(__file__).resolve().parents[1] / "player/view-areas.js").read_text()
    return [
        ("wake a silent paired display even before the first UPDATE_INFO",
         'Xn(!0);return true})',
         'if(__zq.pairedViews&&!zqFit&&!n.receivedVideo&&n.retries===0&&__zq.lastInit)'
         'zqAreas.wake(Fn,yt,__zq.lastInit);Xn(!0);return true})', 1),
        ("connect the layout controller to this player instance", 'let zqFit=null;',
         'let zqFit=null,zqAttach=null;' + controller +
         'const zqAreas=createViewAreas({viewProfile:__zq.viewProfile,'
         'ready:()=>!f&&e?.readyState===lt.OPEN&&g.value===Se.STARTED&&'
         # A pending layout may wake a silent receiver. Only attach() after
         # a supported UPDATE_INFO allows the controller to call zqFit.
         'gs===ft.CARPLAY_WIRELESS&&n?.readyState===lt.OPEN&&'
         '(n.zqPainted||n.retries>0),'
         'submitted:()=>{n.zqLayoutAccepted=!0},'
         'send:word=>He({message_id:me.REQUEST_VIDEO_FOCUS,video_focus_request:word}),'
         'report:text=>{__zq.areaStatus=text},refresh:(focus=true)=>{const {w,h}=zqFit();'
         '__zq.streamFrame(w,h);A.postMessage({id:"UpdateFrame",w,h});if(focus)Xn(!0)}});', 1),
        ("clear pending switches when the old screen is gone",
         '||_===Se.VIDEO_LOST)zqFit=null;', '||_===Se.VIDEO_LOST){zqFit=zqAttach=null;zqAreas.reset()}', 1),
        # The 500 ms fallback can yield UPDATE_INFO before the phone type arrives.
        # Recheck that same geometry once STARTED identifies CarPlay.
        ("attach early display info once the phone type is known",
         'R.session_state===Se.STARTED?(et.value=R.phone_type,gs=R.phone_type,',
         'R.session_state===Se.STARTED?(et.value=R.phone_type,gs=R.phone_type,'
         'zqFit&&zqAttach?.(),', 1),
        ("select the visible frame and use it for both canvas fit and input",
         'const fit=()=>{' + _FIT,
         # An iPhone can retain the side area across browser reloads.
         # Never issue a switch on the old stream while changing resolution.
         'zqAttach=()=>{if(gs===ft.CARPLAY_WIRELESS&&__zq.mode===2&&'
         '__zq.lastInit?.w===R.width&&__zq.lastInit.h===R.height)'
         'zqAreas.attach(R.width,R.height,Fn,yt);'
         'else zqAreas.reset()};zqAttach();const fit=()=>{'
         'const Q=gs===ft.CARPLAY_WIRELESS?zqAreas.width(R.width):'
         'et.value===ft.IP_WIRELESS?R.width:R.content_width,'
         'ae=gs===ft.CARPLAY_WIRELESS?zqAreas.height(R.height):et.value===ft.IP_WIRELESS?R.height:R.content_height;'
         'Fn/Q<yt/ae?(s.value=Q,o.value=0):(s.value=0,o.value=ae);', 1),
        ("switch CarPlay areas without another INIT",
         '__zq.resizeLayout(size,',
         'if(__zq.pairedViews&&gs===ft.CARPLAY_WIRELESS)zqAreas.schedule(size.w,size.h);'
         'else __zq.resizeLayout(size,', 1),
    ]


def apply(text, patches, strict=True):
    """Apply patches; on a count mismatch exit (strict) or warn and skip."""
    for desc, old, new, expected in patches:
        count = text.count(old)
        if count == 0 or (expected is not None and count != expected):
            msg = f"patch '{desc}': found {count} matches"
            if strict:
                sys.exit(msg)
            print(f"!! {msg}, skipped", file=sys.stderr)
            continue
        text = text.replace(old, new)
    return text


def version_scripts(files, web=""):
    """Refresh cached JS after an update, including the worker loaded by the bundle."""
    def digest(path):
        return hashlib.sha256(files[web + path].encode()).hexdigest()[:12]

    bundle = "/assets/index.0917c25d.js"
    files[web + bundle] = apply(files[web + bundle], [
        ("version video worker", "./worker.js?smooth=", f"./worker.js?v={digest('/worker.js')}&smooth=", 1),
    ])
    html = web + "/player.html"
    files[html] = apply(files[html], [
        (f"version {path}", f'src="{path}"', f'src="{path}?v={digest(path)}"', 1)
        for path in (SETTINGS_SCRIPT, bundle)
    ])


def preview_files(stock):
    """Read only browser assets and apply the paired player patches in memory."""
    root = Path(__file__).resolve().parents[1] / "player"
    bundle = "/assets/index.0917c25d.js"

    def web(path):
        return stock.read("usr/z-loader/zjinnova/web" + path).decode()

    files = {
        "/player.html": apply(web("/player.html"), PLAYER_HTML_PATCHES),
        bundle: apply(web(bundle), BUNDLE_PATCHES + HEVC_BUNDLE_PATCHES + view_area_patches()),
        "/worker.js": (root / "worker.js").read_text(),
        SETTINGS_SCRIPT: apply((root / "zq-settings.js").read_text(), [
            ("native", "const NATIVE_HEVC = false;", "const NATIVE_HEVC = true;", 1),
        ] + VIEW_SETTINGS_PATCHES),
    }
    version_scripts(files)
    return files
