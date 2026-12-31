"""Browser-only session health and resolution controls on the synchronized build."""
from sync_views import (package, once, run, sha, Path, MAIN, VIDEO_JS, SETTINGS_JS, PAGE, CAST)
from play_deadline import home, WEB, WORK


def settings(s):
    s=once(s, '    const draft = {...settings};', '''    const draft = {...settings};
    let savedRes = settings.res;''')
    s=once(s, '      apply.onclick = () => {', '''      const defer = document.createElement("button");
      defer.className = "apply";
      defer.textContent = "Save for next load";
      defer.onclick = () => {
        if (!save(draft)) {
          codecHelp.textContent = "Couldn’t save browser settings.";
          return;
        }
        savedRes = draft.res;
        window.__zq.note("Resolution saved");
        panel.classList.remove("open");
      };
      const liveResize = pairedViews && ctrl.state === 4 && ctrl.phone === 5 &&
        draft.sock === settings.sock && draft.res !== settings.res;
      if (liveResize) apply.textContent = "Apply now and reconnect";
      apply.onclick = () => {''')
    s=once(s,'        if (unchanged) {','''        if (unchanged) {
          if (savedRes !== draft.res) {
            if (!save(draft)) { codecHelp.textContent = "Couldn’t save browser settings."; return; }
            savedRes = draft.res;
          }''')
    s=once(s,'        location.reload();\n      };\n      const info', '''        if (liveResize) window.__zq.note("Resolution reconnect");
        location.reload();
      };
      const info''')
    s=once(s,'        panel.append(codecHelp, advanced, apply, footer);','''        codecHelp.textContent = "Recommended 1.3× · " + (liveResize
          ? (draft.res === savedRes ? "Saved for next load." : "Save without interrupting CarPlay or apply now.")
          : codecHelp.textContent);
        panel.append(codecHelp, advanced);
        if (liveResize && draft.res !== savedRes) panel.append(defer);
        panel.append(apply, footer);''')
    return s


def update(old,new):
    home(old,new)
    s=new[CAST].decode()
    s=once(s,'  const format=/^(Window|Stream|View)',r'''  const metrics=/^(?:(?:Resize acknowledged|Audio first packet|Decoder stalled) \d{1,7} ms|(?:Control|Video|Audio) closed \d{1,4}|Audio startup timeout|Audio socket retry|Resolution saved|Resolution reconnect|Decoder backlog|Decoder error|Missing keyframe|Video data gap|Video socket silent)$/;
  const format=/^(Window|Stream|View)''')
    s=once(s,'names.has(x[1])||format.test(x[1])','names.has(x[1])||format.test(x[1])||metrics.test(x[1])')
    s=once(s,'!names.has(value)&&!format.test(value)','!names.has(value)&&!format.test(value)&&!metrics.test(value)')
    s=once(s,'failed|unconfirmed/i.test(name)','failed|unconfirmed|stalled|backlog|gap|silent|missing/i.test(name)')
    new[CAST]=s.encode()
    new[SETTINGS_JS]=settings(old[SETTINGS_JS].decode()).encode()
    w=old[VIDEO_JS].decode()
    w=once(w,'  self.postMessage({id: "resync"});','''  const stall = /^decoder stalled (\\d{1,7}) ms$/.exec(reason);
  const detail = stall ? "Decoder stalled "+stall[1]+" ms" :
    reason.startsWith("backlog") ? "Decoder backlog" :
    reason==="frame_num gap" ? "Video data gap" :
    reason==="no key frame" ? "Missing keyframe" :
    /silent socket|no video/.test(reason) ? "Video socket silent" : "Decoder error";
  self.postMessage({id: "resync",detail});''')
    new[VIDEO_JS]=w.encode()
    m=old[MAIN].decode()
    start='// The legacy BOX_1189B'
    m=once(m,start,Path(__file__).with_name('initial_health.js').read_text()+'''
const zqHealthMetrics=createSessionHealth(value=>__zq.note(value),()=>performance.now(),
  ()=>window.reconnectCarAudio());
setInterval(()=>zqHealthMetrics.check(t,liveCarAudio,async()=>{
  const r=await fetch("/zq-audio103.txt",{cache:"no-store",signal:AbortSignal.timeout(1800)});
  if(!r.ok)throw Error("Audio status unavailable");
  return r.text();
}),3000);
'''+start)
    m=once(m,'if(!f&&carPCM.push(_.data))return;', '''if(!f&&carPCM.push(_.data)){
  if(_.data.byteLength>=4 && new DataView(_.data).getUint32(0)!==0x43504e41)
    zqHealthMetrics.music(performance.now());
  return;
}''')
    m=once(m,'__zq.note("Audio open")','zqHealthMetrics.open(t),__zq.note("Audio open")')
    m=once(m,'function Mt(){audioRate.reset()', 'function Mt(){zqHealthMetrics.close();audioRate.reset()')
    m=once(m,'report:text=>{__zq.areaStatus=text;', 'report:text=>{zqHealthMetrics.area(text);__zq.areaStatus=text;')
    m=once(m,'__zq.note("Decoder resync")','__zq.note(D.detail||"Decoder resync")')
    for sock,name in [('t','Audio'),('e','Control'),('n','Video')]:
        start=sock+'.onclose=()=>{'+('audioRate.reset();carPCM.stop();mirrorAudio.stop();' if sock=='t' else '')
        label='__zq.note("'+name+' closed")'
        m=once(m,start+label,start.replace('onclose=()=>','onclose=zqClose=>')+
               ('zqHealthMetrics.close();' if sock=='t' else '')+
               '__zq.note("'+name+' closed"+(zqClose?.code?" "+zqClose.code:""))')
    new[MAIN]=m.encode()
    for path,parent in ((VIDEO_JS,MAIN),(MAIN,PAGE),(SETTINGS_JS,PAGE),(PAGE,CAST)):
        prefix=Path(path).name.encode()+b'?v=' if parent!=CAST else b'"audioBuild","'
        new[parent]=once(new[parent],prefix+sha(old[path])[:12].encode(),prefix+sha(new[path])[:12].encode())
    for path in (MAIN,VIDEO_JS,SETTINGS_JS):
        run(['node','--input-type=module','--check'],input=new[path],check=True)
    run(['node','--check'],input=new[CAST].split(b'<script>')[1].split(b'</script>')[0],check=True)
    (WORK/'health-main.js').write_bytes(new[MAIN])
    (WORK/'health-home.html').write_bytes(new[CAST])
    for test in ('guidance','music_format','recover_audio','audio_handoff','session_health'):
        run(['node',WEB/('test_'+test+'.cjs'),WORK/'health-main.js'],check=True)


if __name__=='__main__':
    package('session-health','sync-views.zip',
            'f2980ad7964c1d9dd358d2eb6e245f950e8cb8b0ff8a4c10d64b5b4b42935b4f',
            b'2.9.11-oc28+9bedf9aea029',update)
