"""Build an opt-in Chrome page without replacing any installed player or receiver files."""
import argparse
import hashlib
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIM = HERE.parent / 'cast_sim'
sys.path.insert(0, str(HERE.parent))
import build_patch as bp
from player_patches import apply, preview_files


def once(text, before, after):
    return apply(text, [('Chrome test page', before, after, 1)])


def between(text, start, end):
    if text.count(start) != 1 or text.count(end) != 1 or text.index(start) >= text.index(end):
        raise ValueError(f'Unexpected shared template markers {start!r}, {end!r}')
    return text[text.index(start):text.index(end)]


def render(stock, *, carplay_audio=False):
    source = preview_files(stock)
    def read(name):
        return (SIM / name).read_text()

    # Include the shared visual components without the simulator token,
    # transports, mock sender, synthetic audio or synthetic session state.
    home = read('home.js')
    home = between(home, 'function ensurePlayerLanguage', '// The guest owns')
    home = once(home, 'location.pathname==="/player.html"', 'location.pathname==="/cast-player.html"')
    home = once(home, 'Tesla Cast', 'Ownice T3')
    css = '<style>' + read('home.css') + '</style>'
    art = '<script>' + read('tesla.js') + '\n' + home + '</script>'
    preview = once(read('preview.html'), '<link rel="stylesheet" href="/home.css">', css)
    preview = once(preview, '<script src="/tesla.js"></script>\n<script src="/home.js"></script>', art)
    # Preview cards and the local simulator retain their original controls.
    art = once(art, 'id="sim-car" aria-label="Start CarPlay" aria-describedby="sim-name"',
               'id="sim-car" hidden disabled aria-label="Return to CarPlay"')
    art = once(art, '<span id="sim-name">Ownice T3</span>', '')
    art = once(art, '  const name=document.getElementById("sim-name")?.textContent;', '')
    art = once(art, '    if(name) art.querySelector("#sim-name").textContent=name;', '')
    css = once(css, '#sim-car:active{opacity:.7}', """#sim-car[hidden]{display:none!important}
#mirror-controls,#mirror-tap{position:fixed;inset:0;width:100%;height:100%;z-index:10;background:transparent;border:0;touch-action:manipulation}
@media(max-width:480px){#sim-car{width:48px;padding:0;gap:0;font-size:0;justify-content:center}}
@media(max-width:315px){#instr .sim-bar{top:76px}}
#sim-car:enabled:active{opacity:.7}""")
    theme = once(read('themes.js'), '/preview.html?', '/cast-preview.html?')
    panel = between(read('settings.js'), 'function unmount()', 'route.onchange=')
    panel = once(panel, 'Return to Home in Simulator', 'Return to Home')
    panel = once(panel, '  } else loadPlayer();', '    localStorage.setItem("cast.design",String(value));\n  }')
    panel = once(panel, '  dialog.classList.toggle("playing",player()?.mode!=="home");',
                 '  if(player()?.mode!=="home") return;')
    panel = once(panel, 'show(player()?.mode==="home"?page:"simulator");', 'show(page);')
    panel = once(panel, '  if(page==="appearance") showThemes();',
                 '  if(page==="receivers") monitorAudioRate();\n  if(page==="appearance") showThemes();')
    shell = read('live.html')
    shell = once(shell, '<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="referrer" content="no-referrer">')
    shell = once(
        shell, 'Ownice T3 · Local simulator', 'Ownice T3 · Receiver preview')
    shell = once(shell, 'CarPlay simulator', 'Live player')
    shell = once(shell, between(shell, '      <button data-view="simulator"', '    </nav>'), '')
    shell = once(shell, between(shell, '        <form>', '      <section id="video"'), (HERE/'receivers.html').read_text())
    shell = once(shell, between(shell, '<p>The simulator uses', '</p></section>'), '<p>Changes apply to the connected adapter')
    shell = once(shell, between(shell, '        <h3>Connection</h3>', '      <section id="appearance"'),
                 '        <div class="group"><button id="refresh">Reconnect player</button></div>\n      </section>\n')
    shell = once(shell, between(shell, '<p hidden>Return to Home', '<div id="themes"'), '')
    shell = once(shell, between(shell, '      <section id="simulator"', '    </div>\n    <div id="rail"'), '')
    shell = once(shell, 'aria-haspopup="dialog" disabled', 'aria-haspopup="dialog" hidden disabled')
    shell = once(shell, '  <button id="gear"', (HERE/'switch.html').read_text()+'  <button id="gear"')
    styles = once(read('settings.css'), 'repeat(5,1fr)', 'repeat(4,1fr)')
    styles += (HERE/'switch.css').read_text()
    styles = once(styles, 'width:20%;height:100%', 'width:25%;height:100%')
    shell = once(shell, between(shell, '<link rel="stylesheet" href="/home.css">', '<main>'),
                 css+'<style>'+styles+'main{inset:0;border-radius:0}</style>\n')
    shell = once(shell, between(shell, '<script src="/tesla.js">', '</html>'),
                 '<script>\n'+'\n'.join([read('tesla.js'),theme,(HERE/'device.js').read_text(),panel,
                     (HERE/'youtube.js').read_text(),(HERE/'network.js').read_text(),
                     'startPlayer();'])+'</script>\n')

    # The Tesla house requests head-unit focus while the phone stays active.
    # Keep Home mounted while the previous session ends or Wi-Fi cycles.
    # Gate the return action separately on the session that actually has video.
    bundle = source['/assets/index.0917c25d.js']
    if carplay_audio:
        shell = once(shell, 'id="carplay-audio-row" hidden', 'id="carplay-audio-row"')
        bundle = once(bundle, 'is_use_phone_audio:1,',
                      'is_use_phone_audio:R===16&&localStorage.getItem("ownice.carplay.audio")!=="phone"?0:1,')
    # Report a sent INIT, not just the optimistic selection in the UI.
    bundle = once(bundle, 'function He(_){e&&e.readyState==lt.OPEN&&e.send(JSON.stringify(_))}',
        'function He(_){if(e&&e.readyState==lt.OPEN){e.send(JSON.stringify(_));'
        'if(_.message_id===me.INIT){window.castWireless=_.apple_wireless;'
        'window.dispatchEvent(new Event("cast-init"))}}}')
    car = 'e.currentLinkType===e.PhoneType.CARPLAY_WIRELESS&&e.currentConnectionType===e.ConnectionType.LINK'
    air = 'e.currentLinkType===e.PhoneType.AIRPLAY_WIRELESS&&e.currentConnectionType===e.ConnectionType.AIRPLAY'
    video = 'e.currentSessionState===e.SessionState.STARTED&&e.showPlayer&&!e.ctrlWsDisconnect&&!e.hotspotWillDisable'
    apple = 'e.currentConnectionType===e.ConnectionType.LINK||e.currentConnectionType===e.ConnectionType.AIRPLAY'
    # Overlay the same toolbar on the stream. Taps never request video focus.
    bundle = once(bundle, '],32),!e.showPlayer||e.huUiRequested?(k(),P("div",{key:0,id:"instr"',
        '],32),'+air+'&&'+video+'&&!e.huUiRequested?'
        '(k(),P("div",{key:4,id:"mirror-controls","data-name":e.btName},['
        'c("button",{id:"mirror-tap","aria-label":"Show receiver controls"}),'
        'c("button",{id:"choose-link",hidden:true,onClick:()=>{e.huUiRequested=!0;e.changeLinkType(e.ConnectionType.LINK)}})'
        '],8,["data-name"])):'+car+'&&'+video+'&&!e.huUiRequested?'
        '(k(),P("button",{key:5,id:"choose-airPlay",hidden:true,onClick:()=>{e.huUiRequested=!0;e.changeLinkType(e.ConnectionType.AIRPLAY)}})):N("",!0),'
        '!e.showPlayer||e.huUiRequested?(k(),P("div",{key:0,id:"instr"')
    bundle = once(bundle, 'c("div",S7,[e.showPinCode',
        'c("div",S7,[!e.showPinCode&&('+apple+'||!e.hotspotWillDisable&&!e.exitFromLink)&&window.simScene?'
        'c("div",{class:"sim-art","data-mode":e.currentConnectionType,"data-name":e.btName,'
        '"data-state":e.hotspotWillDisable?"wifi":e.ctrlWsDisconnect?"offline":'
        'e.huUiRequested&&e.showPlayer&&!('+car+')&&!('+air+')?"switching":"idle",'
        '"data-return":'+video+'&&e.huUiRequested?('+car+'?"CarPlay":'+air+'?"AirPlay":""):"",'
        'innerHTML:window.simScene},null,8,["data-mode","data-name","data-state","data-return","innerHTML"]):null,'
        'c("button",{id:"choose-link",hidden:true,onClick:()=>e.changeLinkType(e.ConnectionType.LINK)}),'
        'c("button",{id:"choose-airPlay",hidden:true,onClick:()=>e.changeLinkType(e.ConnectionType.AIRPLAY)}),e.showPinCode')
    bundle = once(bundle, 'function Sf(){Qe=1e4,',
        'function Sf(){if(Me.value&&g.value===Se.STARTED&&gs===ft.CARPLAY_WIRELESS&&V.value===re.LINK){'
        'Me.value=!1;Xn(!0)}Qe=1e4,')
    # Use one ordered AAC queue for AirPlay only. The CarPlay route and
    # its audio element remain under the original receiver's control.
    bundle = once(bundle, 'function Zo(){', (HERE/'audio-rate.js').read_text() +
        '\nconst audioRate=createAudioRate();window.readAudioRate=()=>audioRate.read(V.value);\n' +
        (HERE/'airplay-audio.js').read_text() +
        '\nconst mirrorAudio=createMirrorAudio(()=>V.value===re.AIRPLAY);function Zo(){')
    pcm = 'if(!f&&carPCM.push(_.data))return;' if carplay_audio else ''
    bundle = once(bundle, 't.onmessage=_=>{qo.value=!0',
        't.onmessage=_=>{audioRate.add(_.data.byteLength,V.value);' + pcm +
        'if(V.value===re.AIRPLAY&&'
        '(f||mirrorAudio.push(_.data)))return;qo.value=!0')
    bundle = once(bundle, 'function Mt(){t&&', 'function Mt(){mirrorAudio.stop();t&&')
    bundle = once(bundle, 't.onclose=()=>{te("audioWs disconnected")',
        't.onclose=()=>{audioRate.reset();mirrorAudio.stop();te("audioWs disconnected")')
    bundle = once(bundle, 'function Ff(_){if(te("changeLinkType() type="+_)',
                  'function Ff(_){if(_===re.AIRPLAY)mirrorAudio.prime();else if(_!==V.value)mirrorAudio.release();'
                  'if(te("changeLinkType() type="+_)')
    bundle = once(bundle, 'function an(_){if(_===Se.END',
                  'function an(_){if(_===Se.END||_===Se.WAIT_INIT){audioRate.reset();mirrorAudio.stop();}if(_===Se.END')
    bundle = once(bundle, 'if(e?.readyState===lt.OPEN&&(!n||n.readyState===lt.CLOSED))lu()',
        'if(e?.readyState===lt.OPEN){if(!n||n.readyState===lt.CLOSED)lu();'
        'if(V.value===re.AIRPLAY&&(!t||t.readyState===lt.CLOSED))Zo()}')
    if carplay_audio:
        bundle = once(bundle, 'function Zo(){',
            (HERE/'music-buffer.js').read_text() +
            (HERE/'carplay-audio.js').read_text() +
            '\nconst carPCM=createCarAudio(()=>V.value===re.LINK);function Zo(){')
        bundle = once(bundle, 'if(R.message_id===me.AUDIO_INFO)u={bits:R.bits,channel:R.channel,sample:R.sample};',
            'if(R.message_id===me.AUDIO_INFO){u={bits:R.bits,channel:R.channel,sample:R.sample};carPCM.report(u)}')
        bundle = once(bundle, 'if(_===Se.END||_===Se.WAIT_INIT){audioRate.reset();mirrorAudio.stop();}',
            'if(_===Se.END||_===Se.WAIT_INIT){audioRate.reset();carPCM.stop();mirrorAudio.stop();}')
        bundle = once(bundle, 'if(V.value===re.AIRPLAY&&(!t||t.readyState===lt.CLOSED))Zo()',
            'if((V.value===re.AIRPLAY||V.value===re.LINK)&&(!t||t.readyState===lt.CLOSED))Zo()')
        bundle = once(bundle, 'function Mt(){mirrorAudio.stop();',
            'function Mt(){carPCM.stop();mirrorAudio.stop();')
        bundle = once(bundle, 't.onclose=()=>{audioRate.reset();mirrorAudio.stop();',
            't.onclose=()=>{audioRate.reset();carPCM.stop();mirrorAudio.stop();')
    bundle = once(bundle, 'function Mt(){', 'function Mt(){audioRate.reset();')
    # A worker can outlive the receiver switch. Send the selection both on
    # creation and on change, before the next session's parameter sets.
    bundle = once(bundle, 'A.zqGeneration=0,A.postMessage(".?.?")',
        'A.zqGeneration=0,A.postMessage({id:"MirrorMode",active:V.value===re.AIRPLAY})')
    bundle = once(bundle, 'V.value=_,Gs(_),Os(),wt()',
        'V.value=_,A?.postMessage({id:"MirrorMode",active:_===re.AIRPLAY}),Gs(_),Os(),wt()')
    # Re-check on session start as startup preferences can be read after
    # the worker is constructed. CarPlay and HEVC retain the stock preference.
    bundle = once(bundle, 'if(R.message_id===me.SESSION_STATE)an(R.session_state)',
        'if(R.message_id===me.SESSION_STATE)R.phone_type&&A?.postMessage({id:"MirrorMode",'
        'active:R.phone_type===ft.AIRPLAY_WIRELESS}),an(R.session_state)')
    worker = once(source['/worker.js'], 'let tuned = true;',
        'let mirrorMode = false, softwarePreferred = false;\nlet tuned = true;')
    worker = once(worker, 'case "InitRenderer":',
        'case "MirrorMode": mirrorMode = msg.active; break;\n    case "InitRenderer":')
    # An AVC access-unit delimiter can precede the first SPS after HEVC.
    # Skip it so it cannot be mistaken for an HEVC picture.
    worker = once(worker, 'if (data[at] === 0x40 && data[at + 1] === 0x01)',
        'if (data[at] === 9 && (data[at+1] & 31) === 16) { i = at; continue; }\n'
        '    if (data[at] === 0x40 && data[at + 1] === 0x01)')
    # Some Mac hardware AVC configurations buffer several frames even
    # with optimizeForLatency. Keep the existing plain-config retry.
    worker = once(worker, 'd.configure(tuned',
        'softwarePreferred = tuned && family === "avc" && mirrorMode && self.navigator.platform === "MacIntel";\n'
        '    d.configure(tuned')
    worker = once(worker, 'hardwareAcceleration: "prefer-hardware"',
        'hardwareAcceleration: softwarePreferred ? "prefer-software" : "prefer-hardware"')
    worker = once(worker, '    tuned, // decoder configured', '    softwarePreferred, tuned, // decoder configured')
    settings = once(source['/zq-settings.js'], 's.tuned ? "hardware-preferred"',
        's.softwarePreferred ? "software-preferred" : s.tuned ? "hardware-preferred"')
    if carplay_audio:
        from cast_device.continuity import protect_player, protect_settings, track_route
        bundle = protect_player(track_route(bundle))
        settings = protect_settings(settings)
    def tag(body):
        return hashlib.sha256(body.encode()).hexdigest()[:12]
    bundle = once(bundle, './worker.js?v='+tag(source['/worker.js']), './cast-worker.js?v='+tag(worker))
    digest = hashlib.sha256(bundle.encode()).hexdigest()[:12]
    prior = hashlib.sha256(source['/assets/index.0917c25d.js'].encode()).hexdigest()[:12]
    html = once(source['/player.html'], '/assets/index.0917c25d.js?v='+prior, '/cast-main.js?v='+digest)
    html = once(html, '/zq-settings.js?v='+tag(source['/zq-settings.js']), '/cast-settings.js?v='+tag(settings))
    html = once(html, '</head>', css + art + '</head>')
    html = once(html, '</body>', '''<style>
#mirror-sound{position:fixed;z-index:15;bottom:max(24px,env(safe-area-inset-bottom));right:24px;
 min-height:48px;padding:0 20px;border-radius:25px;border:1px solid white;color:#141417;
 background:#fffffff2;box-shadow:0 3px 15px #0003;font:600 16px system-ui;touch-action:manipulation}
#mirror-sound[hidden]{display:none!important}
</style><button type="button" id="mirror-sound" hidden>Tap for sound</button>'''
        +'<script>'+(HERE/'adapter.js').read_text()+'</script></body>')
    return {'cast.html':shell, 'cast-preview.html':preview, 'cast-player.html':html,
            'cast-main.js':bundle, 'cast-worker.js':worker, 'cast-settings.js':settings}


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('stock',type=Path)
    ap.add_argument('base',help='Installed paired oc28 build, including content hash')
    ap.add_argument('--out',type=Path,default=bp.ROOT/'build/cast-device')
    args=ap.parse_args()
    if not re.fullmatch(re.escape(bp.CUSTOM_VERSION)+r'\+[a-f0-9]{12}', args.base):
        ap.error('Expected a paired oc28 build ID')
    if hashlib.md5(args.stock.read_bytes()).hexdigest()!=bp.BASE_MD5:
        ap.error('Stock firmware mismatch')
    with zipfile.ZipFile(args.stock) as stock:
        files=render(stock)
    installer=once((HERE/'install.sh').read_text(), '@BASE@', args.base)
    entries={'update.sh':(installer,0o755)}
    for name, body in sorted(files.items()):
        entries['payload/'+name]=(body,0o644)
    # This add-on has an independent identity so it cannot reset native boot
    # retry counters or misreport the installed CarPlay package.
    ident=bp.build_identity(bp.CUSTOM_VERSION,entries,'Chrome test page')[bp.BUILD_ID_PATH][0].strip()
    files['cast-build.txt']=f'{ident}\nbase {args.base}\n'
    entries['payload/cast-build.txt']=(files['cast-build.txt'],0o644)
    manifest=''.join(f'{hashlib.md5(files[name].encode()).hexdigest()}  {name}\n'
                     for name in sorted(files,key=lambda n:n=='cast.html'))
    entries['manifest']=(manifest,0o644)
    args.out.mkdir(parents=True,exist_ok=True)
    for kind,items in [('install',entries),('remove',{'update.sh':((HERE/'remove.sh').read_text(),0o755),
                                                   'manifest':(manifest,0o644)})]:
        path=args.out/f'{kind}-{ident}.zip'
        with zipfile.ZipFile(path,'w') as archive:
            for name,(body,mode) in items.items():
                info=zipfile.ZipInfo(name)
                info.external_attr=mode<<16
                archive.writestr(info,body,compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(path) as archive:
            if archive.namelist()!=list(items) or any(archive.read(n)!=b.encode() or
                   archive.getinfo(n).external_attr>>16!=m for n,(b,m) in items.items()):
                raise ValueError('Archive verification failed')
        print(path,path.stat().st_size)
