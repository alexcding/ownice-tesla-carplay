from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
import zipfile,mimetypes,sys,subprocess
from pathlib import Path

def configure(stock_path, package, options):
    global stock, source, patch, simulation, usb, wifi, port, preview, control
    stock = zipfile.ZipFile(stock_path)
    source = package == "--source"
    patch = None if source else zipfile.ZipFile(package)
    simulation = options == ["--simulate"]
    usb = options == ['--usb']
    wifi = options == ["--wifi"]
    port = 19116 if wifi else 19115 if usb else 19114 if simulation else 19113
    if source:
        if not (wifi or usb):
            raise SystemExit("Use --source with --wifi or --usb and the paired native receiver")
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from player_patches import preview_files
        preview = preview_files(stock)
        if wifi:
            port = 19117
    control = 19002 if usb else 9112 if simulation else 19112

def replace_once(data, old, new):
    if data.count(old) != 1:
        raise ValueError(f"Expected one {old!r}")
    return data.replace(old, new)

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if (usb or wifi) and self.headers.get('Host') != f'127.0.0.1:{port}':
            return self.send_error(403)
        path=self.path.split('?')[0]
        if (simulation and path == '/resize.html') or ((wifi or usb) and path == '/layouts.html'):
            self.send_response(200)
            self.send_header("Content-Type","text/html")
            self.end_headers()
            self.wfile.write(Path(__file__).with_name(path[1:]).read_bytes())
            return
        if (wifi or usb) and path in ('/zq-native.txt', '/zq-video-area.txt', '/zq-dpi.txt', '/zq-video-size.txt'):
            # Only the fixed read-only diagnostic endpoint. No client-supplied
            # host/path, credentials or redirects. Validate the adapter certificate.
            local = None
            try:
                if usb:
                    local = int(subprocess.check_output(["adb", "-d", "forward", "tcp:0", "tcp:443"], timeout=3))
                route = ["--connect-to", f"www.zbox.link:443:127.0.0.1:{local}"] if usb else [
                    "--resolve", "www.zbox.link:443:3.3.3.3"]
                response = subprocess.check_output(["curl", "--noproxy", "*", "-sS", "-m", "2",
                              "-w", "%{http_code}", *route, "https://www.zbox.link" + path], timeout=3)
                if response[-3:] != b"200":
                    return self.send_error(404 if response[-3:] == b"404" else 503)
                log = response[:-3]
            except (OSError, ValueError, subprocess.SubprocessError):
                return self.send_error(503)
            finally:
                if local:
                    subprocess.run(["adb", "-d", "forward", "--remove", f"tcp:{local}"], timeout=3)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(log)
            return
        if path.startswith('/cgi-bin/'):
            self.send_response(503)
            self.send_header("Content-Type","application/json")
            self.end_headers()
            self.wfile.write(b'{"code":-1,"data":{}}')
            return
        name='usr/z-loader/zjinnova/web'+path
        if '..' in path or not path.startswith(('/offline/offline.html','/player.html','/assets/','/images/','/worker.js','/zq-settings.js','/favicon.ico','/DIN_Condensed_Bold.ttf')):
            return self.send_error(404)
        try:
            if source and path in preview:
                data = preview[path].encode()
            else:
                data = (patch if patch and name in patch.namelist() else stock).read(name)
        except KeyError: return self.send_error(404)
        if wifi and path == '/assets/index.0917c25d.js':
            data=replace_once(data,b'st=window.location.protocol==="https:"',b'st=window.isSecureContext')
            data=replace_once(data,b'Bs=window.location.hostname',b'Bs="www.zbox.link"')
        elif usb and path == '/assets/index.0917c25d.js':
            data=replace_once(data,b'st=window.location.protocol==="https:",Gi=st?"wss":"ws"',
                              b'st=window.isSecureContext,Gi="ws"')
            for pair, local in [(b'9002:9112',b'19002'),(b'5002:5112',b'15002'),(b'7002:7112',b'17002')]:
                data=replace_once(data,b'${st?'+pair+b'}',local)
        elif simulation and path == '/assets/index.0917c25d.js':
            # The browser treats loopback as a secure context. Use real WebCodecs
            # with local simulated sockets, leaving the packaged JS untouched on disk.
            data=replace_once(data, b'st=window.location.protocol==="https:",Gi=st?"wss":"ws"',
                              b'st=window.isSecureContext,Gi="ws",zqRun=crypto.randomUUID(),zqScenario=["?avc","?fast","?late","?reconnect","?retry"].includes(location.search)?location.search.slice(1):"silent"')
            for pair, stream in [(b'9002:9112',b'control'),(b'5002:5112',b'video'),(b'7002:7112',b'audio')]:
                data=replace_once(data,b'${st?'+pair+b'}',b'9112/'+stream+b'/${zqScenario}/${zqRun}')
            data=replace_once(data, b'function rf(){', b'function rf(){window.initCount=(window.initCount||0)+1;window.firstInit??=Math.round(performance.now());')
            data=replace_once(data, b'const D=R.data||{};', b'const D=R.data||{};if(D.id==="render")window.firstDraw??=Math.round(performance.now());')
        elif path == '/assets/index.0917c25d.js':
            data=replace_once(data,b'st?9002:9112',b'st?9002:19112')
        if (usb or wifi) and path == '/worker.js':
            # Measure worker arrival and canvas submission intervals separately.
            data += b"\n" + Path(__file__).with_name('cadence.js').read_bytes()
            data = replace_once(data, b'stats.inFrames++;', b'stats.inFrames++; inputGaps.note(now);')
            data = replace_once(data, b'stats.shown++;', b'stats.shown++; drawGaps.note(performance.now());')
            data = replace_once(data, b'inFps: stats.inFrames,',
                b'inFps: stats.inFrames, cadence: [inputGaps.read(), drawGaps.read()],')
        # Optional first-keyframe loss, local test only. The normal player
        # and firmware archives never discard video to run this experiment.
        if wifi and path == '/assets/index.0917c25d.js':
            data=replace_once(data,b'smooth="+(__zq.smooth?1:0))',
                b'smooth="+(__zq.smooth?1:0)+(location.search==="?miss"?"&miss=1":""))')
            data=replace_once(data,b'Xn(!0);return true})',
                b'if(location.search==="?miss")A.postMessage({id:"testResume"});Xn(!0);return true})')
            data=replace_once(data,b'const D=R.data||{};',
                b'const D=R.data||{};if(D.id==="testSkip")window.skippedKeys=(window.skippedKeys||0)+1;')
        if wifi and path == '/worker.js' and self.path.endswith('&miss=1'):
            data=replace_once(data,b'function openSocket(id, url) {',
                b'let skipUntil;self.addEventListener("message",e=>{if(e.data?.id==="testResume")skipUntil=0});function openSocket(id, url) {')
            data=replace_once(data,b'if (socket === ws) socketNote("open");',
                b'if (socket === ws) { skipUntil ??= performance.now()+4000; socketNote("open"); }')
            data=replace_once(data,b'if (!handleData(new Uint8Array(e.data))) return;',b"""
                if (performance.now() < skipUntil) {
                  const d = new Uint8Array(e.data);
                  if (d[0]===0 && d[1]===0 && d[2]===0 && d[3]===1 && d[4]===0x40)
                    self.postMessage({id:"testSkip"});
                  return;
                }
                if (!handleData(new Uint8Array(e.data))) return;""")
        if not simulation and path=='/zq-settings.js':
            if not wifi:
                data=replace_once(data,b'9002|9112',f'9002|{control}'.encode())
            if usb or wifi:
                data=replace_once(data,b'const startup = {};',b'const startup = window.usbStartup = {};')
                # Local A/B test only. Do not save a resolution choice or
                # change the browser settings used by the next normal load.
                if b'const PAIRED_RECEIVER = true;' in data and b'const FAST_SIZES =' in data:
                    data=replace_once(data,b'const settings = load();',
                        b'const settings = load();if(["?views","?views720","?viewsside"].includes(location.search))'
                        b'Object.assign(settings,{res:location.search.slice(1),resolutionChosen:true});')
        if path=='/player.html':
            data=replace_once(data,b'<head>',b'''<head><script>
            /* simulator codec override */
            window.WebSocket=class extends WebSocket {
                constructor(...args) {
                    super(...args);
                    if(!this.url.includes(":19112/"))return;
                    this.addEventListener("message",e=>{try{
                            const m=JSON.parse(e.data);
                            if(m.message_id===11)document.title="ARM Linux | session "+m.session_state;
                    }catch{}});
                    this.addEventListener("close",()=>document.title="ARM Linux | disconnected");
                }
            };
            </script>''')
            if usb or wifi:
                data=replace_once(data,b'if(m.message_id===11)document.title="ARM Linux | session "+m.session_state;',
                                  b'if(m.message_id===11){window.usbSession=m.session_state;if(m.session_state===4)window.usbStarted??=Math.round(performance.now());}')
                data=replace_once(data,b'</head>',b"""<script>
                setInterval(()=>{
                    const s=window.__zq?.stats;
                    const codec=s?.jpeg?"JPEG":s?.codec||"waiting for video";
                    document.title="USB | session "+(window.usbSession??"...")+" | "+codec+" "+(s?.size||"");
                },500);
                </script></head>""")
                data=replace_once(data,b'document.title="ARM Linux | disconnected"',b'window.usbSession="disconnected"')
                data=replace_once(data,b":19112/",b":9002/" if wifi else b":19002/")
                if wifi:
                    data=replace_once(data,b"USB | session",b"Wi-Fi | session")
                if self.path.endswith(('?timing','?views','?views720','?viewsside')) or (wifi and self.path.endswith('?miss')):
                    script=Path(__file__).with_name('timing.js').read_bytes()
                    data=replace_once(data,b'</body>',b'<script>'+script+b'</script></body>')
            if simulation:
                data=replace_once(data, b'/* simulator codec override */',
                                   b'localStorage.setItem("zq.settings",JSON.stringify(location.search==="?avc"?{vmode:1}:{}));')
                data=replace_once(data,b"ARM Linux | session",b"Simulated | session")
                data=replace_once(data,b":19112/",b":9112/control/")
                # Observe only the loopback simulator's outgoing control messages.
                # Measure browser dispatch to socket send, excluding the phone.
                data=replace_once(data,b'window.WebSocket=class extends WebSocket {',b"""
                window.simTouch={down:0,moves:0,up:0,start:0,point:"",delay:"-",samples:[]};
                window.addEventListener("pointerdown",()=>{window.simTouch.start=performance.now()},true);
                window.WebSocket=class extends WebSocket {
                send(data) {
                    super.send(data);
                    if(!this.url.includes(":9112/control/") || typeof data!=="string")return;
                    let m;
                    try { m=JSON.parse(data); } catch { return; }
                    if(m.is_touch_down==null)return;
                    const t=window.simTouch;
                    if(m.is_touch_down) {
                        if(t.active)t.moves++;
                        else {
                            t.down++;
                            t.samples.push(performance.now()-t.start);
                            if(t.samples.length>20)t.samples.shift();
                            const a=t.samples.slice().sort((a,b)=>a-b);
                            t.delay=((a[(a.length-1)>>1]+a[a.length>>1])/2).toFixed(2);
                        }
                    } else t.up++;
                    t.active=!!m.is_touch_down;
                    t.point=m.touch_x+","+m.touch_y;
                }""")
                data=replace_once(data,b"</head>",b"""<script>
                const t=window.simTouch;
                setInterval(()=>document.title="Simulated | INIT "+(window.firstInit??"...")+
                   " ms | draw "+(window.firstDraw??"...")+" ms | INITs "+(window.initCount||0)+" | restarts "+window.__zq.kicks+" | requests "+window.__zq.pictureRequests+
                   " | mode "+window.__zq.mode+" | down/move/up "+t.down+"/"+t.moves+"/"+t.up+" @ "+t.point+" | median dispatch "+t.delay+" ms",100);
                </script></head>""")
        self.send_response(200)
        self.send_header('Content-Type',mimetypes.guess_type(path)[0] or 'application/octet-stream')
        sockets = " ".join(f"ws://127.0.0.1:{n}" for n in ([19002,15002,17002] if usb else [control]))
        if wifi:
            sockets = " ".join(f"wss://www.zbox.link:{n}" for n in (9002,5002,7002))
        self.send_header('Content-Security-Policy'  ,f"default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' {sockets}")
        self.end_headers()
        self.wfile.write(data)
if __name__ == "__main__":
    configure(sys.argv[1], sys.argv[2], sys.argv[3:])
    ThreadingHTTPServer(('127.0.0.1',port),Handler).serve_forever()
