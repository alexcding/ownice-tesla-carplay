"""Publish accepted audio intent and preserve video close codes."""
from sync_views import (package, once, run, sha, Path, MAIN, VIDEO_JS, SETTINGS_JS, PAGE,
                        CAST, PLUGIN, RESTORE, OUT, check)
from play_deadline import WEB, WORK
from historical import prior_script


def update(old,new,*,display_ports=False):
    plugin=(OUT/'rate-events/libownice103.so').read_bytes()
    check(sha(old[PLUGIN])=='ed3f3311a57ec87575918ad7f0bbac0878154c0a1146ce555931ca2b5a289ccf')
    check(sha(plugin)=='38e1e7ec0a5b0d8d99c8f08f510e3e59fbc6d5dcfa2f258fe0289c80b70ed431')
    if display_ports:
        plugin=(OUT/'display-ports/libownice103.so').read_bytes()
        check(sha(plugin)=='6f0e7d157e6bbaf531da519221650bf23799557a208f1ba3bff843ae772adfd6')
    new[PLUGIN]=plugin
    new[RESTORE]=once(old[RESTORE],sha(old[PLUGIN]).encode(),sha(plugin).encode())
    m=once(old[MAIN],Path(__file__).with_name('initial_health.js').read_bytes(),
           prior_script('session_health.js')).decode()
    m=once(m,'setInterval(()=>zqHealthMetrics.check(t,liveCarAudio,async()=>{',
           'async function readAudioEvents(){')
    m=once(m,'  return r.text();\n}),3000);','''  return r.text();
}
setInterval(()=>zqHealthMetrics.check(t,liveCarAudio,readAudioEvents),3000);''')
    m=once(m,'t.onopen=()=>{zqHealthMetrics.open(t),','zqHealthMetrics.open(t,readAudioEvents),t.onopen=()=>{')
    if not display_ports:
        # Older capped logs never rolled over.
        m=once(m,'if(at===null)', 'if(at===null || at>cursor)')
        m=once(m,'text.slice(at>cursor?0:at,cursor)', 'text.slice(at,cursor)')
    new[MAIN]=m.encode()
    w=once(old[VIDEO_JS].decode(),'function socketNote(ev) {','function socketNote(ev, code) {')
    w=once(w,'sock: socketId, ev, needsKey,','sock: socketId, ev, code, needsKey,')
    w=once(w,'socket = null;\n    socketNote("close");','socket = null;\n    socketNote("close", e.code);')
    new[VIDEO_JS]=w.encode()
    s=once(old[SETTINGS_JS].decode(),'function onWorkerSocket({sock: id, ev, needsKey,',
           'function onWorkerSocket({sock: id, ev, code, needsKey,')
    s=once(s,'else if (ev === "close") {\n      sock.readyState = 3;\n      sockets.delete(id);\n      if (sock.onclose) sock.onclose({});',
           'else if (ev === "close") {\n      sock.readyState = 3;\n      sockets.delete(id);\n      if (sock.onclose) sock.onclose({code});')
    new[SETTINGS_JS]=s.encode()
    for path,parent in ((VIDEO_JS,MAIN),(MAIN,PAGE),(SETTINGS_JS,PAGE),(PAGE,CAST)):
        prefix=Path(path).name.encode()+b'?v=' if parent!=CAST else b'"audioBuild","'
        new[parent]=once(new[parent],prefix+sha(old[path])[:12].encode(),prefix+sha(new[path])[:12].encode())
    for path in (MAIN,VIDEO_JS,SETTINGS_JS):
        run(['node','--input-type=module','--check'],input=new[path],check=True)
    out=WORK/'rate-events-main.js'
    out.write_bytes(new[MAIN])
    for test in ('guidance','music_format','recover_audio','audio_handoff','session_health'):
        run(['node',WEB/('test_'+test+'.cjs'),out],check=True)


if __name__=='__main__':
    package('rate-events','saved-resolution.zip',
            'fc93dd03cedeccc945b9a0c5e8087d59ed0f4a5012d41e5e4e8f8b1a7d7dfda6',
            b'2.9.11-oc28+8a4f53bb2ccb',update)
