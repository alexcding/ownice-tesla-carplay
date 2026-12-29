"""Opt-in Chrome integration test. Uses a live phone. Switching the display can interrupt CarPlay."""
import argparse
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

fixture = b"""<!doctype html><iframe width=1184 height=920 src="/player.html?timing"></iframe>
<script>
const frame = document.querySelector("iframe");
const started = performance.now();
const samples = [], hits = [];
function checkMapping(win,canvas,bounds) {
  const rect = canvas.getBoundingClientRect();
  const points = [[79,bounds.h-80],[bounds.w-2,2],[bounds.w-2,bounds.h-2],
                  [bounds.w/4,Math.floor(bounds.h*0.7)],[bounds.w*3/4,Math.floor(bounds.h*0.7)]];
  return points.every(([x,y]) => {
    const cx=rect.left+rect.width*x/bounds.w, cy=rect.top+rect.height*y/bounds.h;
    const mapped=win.__zq.mapTouch(cx,cy);
    return win.document.elementFromPoint(cx,cy)===canvas && mapped &&
      Math.abs(x-mapped.x)<=1 && Math.abs(y-mapped.y)<=1;
  });
}
let phase = 0, since = 0, ready, previous, init, done = false;
const sizes = [[1184,920],[1920,1080],[1184,920]];
const side = frame.getAttribute("src").endsWith("?viewsside");
const fast = side || frame.getAttribute("src").endsWith("?views");
setInterval(() => {
  if (done) return;
  const win = frame.contentWindow, z = win.__zq, canvas = win.document.querySelector("canvas");
  const now = Math.round(performance.now()-started);
  const visible = canvas && win.document.elementFromPoint(frame.width/2,frame.height/2)===canvas;
  const size = visible ? canvas.width+"x"+canvas.height : "-";
  const bounds=z?.touchBounds?.();
  const touch=bounds ? bounds.w+"x"+bounds.h : "-";
  const state = [phase,win.usbSession,z?.lastInit?.w,z?.lastInit?.h,z?.areaStatus,size,
    z?.stats?.size,z?.stats?.resyncs,z?.kicks,touch];
  if (init!==z?.lastInit || previous!==state.join()) {
    samples.push([now,...state,now-since,init!==z?.lastInit]);
    init=z?.lastInit;
    previous=state.join();
  }
  const goal=side && phase===1 ? "1184x666" : sizes[phase].join("x");
  const decoded=side ? "1184x920" : fast ? "1920x1080" : goal;
  if (size===goal && touch===goal && win.usbSession===4 && z.stats?.size===decoded &&
      (!fast || z.areaStatus===(phase===1?(side?"Full confirmed":"Full submitted"):"Side confirmed"))) ready??=now;
  else ready=null;
  if (ready!=null && now-ready>200) hits[phase]=checkMapping(win,canvas,bounds);
  const rejected = fast && /rejected|unconfirmed|unsent/.test(z?.areaStatus);
  if (ready!=null && now-ready>2200 && phase<2) {
    since=now;
    [frame.width,frame.height]=sizes[++phase];
    ready=null;
  } else if ((ready!=null && phase===2 && now-ready>2000) || rejected || now>95000) {
    done=true;
    const polls=win.performance.getEntriesByType("resource").filter(r=>r.name.includes("/zq-video-area.txt"))
      .map(r=>[Math.round(r.startTime),Math.round(r.duration)]);
    const passed=ready!=null && phase===2 && now-ready>2000;
    fetch(location.pathname,{method:"POST",body:JSON.stringify({samples,polls,passed,hits})});
  }
},40);
</script>"""


def check_player():
    # An isolated Chrome profile cannot see other profiles' Web Locks.
    # Check the actual adapter connections before starting another player.
    check = subprocess.run(
        ["lsof", "-nP", "-a", "-iTCP@3.3.3.3:5002,7002,9002", "-sTCP:ESTABLISHED", "-Fn"],
        text=True, capture_output=True, timeout=5)
    if check.returncode == 0:
        raise SystemExit("Adapter already in use. Close the other live player before measuring resize.")
    if check.returncode != 1 or check.stderr or check.stdout:
        raise SystemExit("Unable to check for competing adapter connections.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock")
    parser.add_argument("package")
    parser.add_argument("--live-wifi", action="store_true", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--fast", action="store_true")
    mode.add_argument("--side-first", action="store_true")
    args = parser.parse_args()
    check_player()
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import web
    web.configure(args.stock, args.package, ["--wifi"])

    settings = web.patch.read("usr/z-loader/zjinnova/web/zq-settings.js")
    if b"const PAIRED_RECEIVER = true;" in settings and b"const FAST_SIZES =" not in settings:
        if args.side_first:
            parser.error("--side-first requires an earlier player with the side-sized preset")
        args.fast = True

    token = "/" + secrets.token_hex(16)
    result = {}
    class Trial(web.Handler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            if self.path == token:
                self.send_response(200)
                self.send_header("Content-Type","text/html")
                self.end_headers()
                self.wfile.write(page)
            else:
                super().do_GET()

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if self.path != token or not 0 < length < 65536 or self.headers.get("Origin") != origin:
                return self.send_error(403)
            data = json.loads(self.rfile.read(length))
            self.send_response(204)
            self.end_headers()
            result.update(data)


    if args.side_first:
        page = fixture.replace(b"?timing",b"?viewsside")
    elif args.fast:
        page = fixture.replace(b"?timing",b"?views")
    else:
        page = fixture
    with ThreadingHTTPServer(("127.0.0.1",0),Trial) as server, TemporaryDirectory() as profile:
        web.port = server.server_port
        origin = f"http://127.0.0.1:{web.port}"
        server.timeout = 0.5
        chrome = os.environ.get("CHROME","/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        with subprocess.Popen([chrome, "--headless=new","--no-first-run","--disable-background-networking",
                               "--window-size=1980,1200","--user-data-dir="+profile,
                               "--no-proxy-server","--host-resolver-rules=MAP www.zbox.link 3.3.3.3",
                               origin+token],stderr=subprocess.DEVNULL) as browser:
            until = time.monotonic()+105
            try:
                while not result and time.monotonic()<until and browser.poll() is None:
                    server.handle_request()
            finally:
                if browser.poll() is None:
                    browser.terminate()
    print("View status GETs (iframe ms, duration ms)",result.get("polls",[]))
    hits=result.get("hits",[])
    print("Touch mapping by phase", hits)
    passed=result.get("passed")
    result=result.get("samples",[])
    print("ms phase state initW initH area visible decoded resyncs kicks touch phaseMs newInit")
    for row in result:
        print(*row)
    expanded = "1184x666" if args.side_first else "1920x1080"
    for phase, size in enumerate(["1184x920", expanded, "1184x920"]):
        decoded = "1184x920" if args.side_first else "1920x1080" if args.fast else size
        if not any(r[1:3]==[phase,4] and r[6:8]==[size,decoded] and r[10]==size for r in result):
            raise SystemExit(f"Incomplete live resize at phase {phase}")
    if (args.fast or args.side_first) and any(r[1] and (r[2]!=4 or r[-1] or r[9] or r[8]) for r in result):
        raise SystemExit("Session, INIT or video continuity changed during fast resize")
    if hits != [True, True, True]:
        raise SystemExit("Launcher, edges or slider mapping failed")
    if not passed:
        raise SystemExit("Layout did not stay ready after returning to the side view")


if __name__ == "__main__":
    main()
