"""Pinned BOX_1189B stereo player and connection history update."""
from pathlib import Path
from subprocess import run
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha
from cast_device.build import between

WEB=HERE.parents[1]/'cast_device'
BASE=('lean.zip','b7b51f38fc82c558768a418882a314c8417d64fcaaaaa90e158f737aedd88c94')
CAST=('qnet-cast.zip','e1caf2ad9af4374cc585957776365ca850a1dc0397f0f50912004b9e51666e82')


def replace(text,start,end,new):
    return once(text,between(text,start,end),new)


def script(data):
    run(['node','--input-type=module','--check'],input=data.encode(),check=True)
    return data.encode()


def home(data):
    s=data.decode()
    s=once(s,'    </nav>','''      <button data-view="connections"><i><svg viewBox="0 0 24 24"><path d="M2 12h5l3-8 4 16 3-8h5"/></svg></i>Logs</button>
    </nav>''')
    s=once(s,'repeat(4,1fr);grid-auto-rows:60px','repeat(5,1fr);grid-auto-rows:60px')
    s=once(s,'nav::before{width:25%','nav::before{width:20%')
    s=once(s,'</style>\n<main>', '''.log-actions{display:flex;justify-content:space-between;gap:12px}
.log-actions button{min-height:46px;border-radius:24px;padding:0 18px;background:#fffd;color:var(--blue)}
#log-clear{color:#b12a20}
.log-list{background:#ffffff91;border-radius:20px;padding:4px 16px;font-size:15px;line-height:1.4}
.log-list div{padding:10px 0;overflow-wrap:anywhere}
.log-list div+div{border-top:1px solid var(--rule)}
.log-list small{display:block;color:var(--sub);font-variant-numeric:tabular-nums}
.log-warn{color:#a4311d}
</style>
<main>''')
    anchor='      <section id="video" hidden>'
    s=once(s,anchor,(WEB/'connections.html').read_text()+anchor)
    s=once(s,'if(!available && dialog.open) dialog.close();','if(!available && dialog.open && page!=="connections") dialog.close();')
    s=once(s,'  if(page==="receivers") monitorAudioRate();','''  if(page==="receivers") monitorAudioRate();
  if(page==="connections") release=historyPanel.open();''')
    s=replace(s,'      const description=stats.codec===','      if(input.textContent', '''      const description="CarPlay PCM · "+stats.sourceRate/1000+" kHz · "+stats.bits+"-bit stereo";
      const timing="";
''')
    # Recreate this older TV player from its pinned Home, independent of
    # the single-renderer network.js currently used by new builds.
    net=between(s,'// Do not contact the local service','startPlayer();</script>').rstrip()+'\n'
    check(sha(net.encode())=='86599897d25cd59379de2ad7d25cc84dafcb9bec4381ec08d8356b4184ce9af5')
    net=once(net,'      pin=info;', '      window.connectionNote?.("Cast ready");\n      pin=info;')
    net=once(net,'    status.textContent=message;\n    devices',
             '    if(!leaving)window.connectionNote?.("Cast offline");\n    status.textContent=message;\n    devices')
    net=once(net,'  return {get name(){return name}',(WEB/'clear_connections.js').read_text()+
             '  return {clearConnections,get name(){return name}')
    check(sha(net.encode())=='8bc6cdbda77e7d5211a18f96a129c0c50e720f7e4cb14a95b1b578a4d0200908')
    s=replace(s,'// Do not contact the local service','startPlayer();</script>',
              net+'\n'+(WEB/'connections.js').read_text()+'\n')
    script(s.split('<script>')[1].split('</script>')[0])
    out=WORK/'connection-home.html'
    out.write_text(s)
    run(['node',WEB/'test_receivers.cjs',out],check=True)
    return s.encode()


def settings(data):
    s=data.decode()
    s=once(s,'  window.__zq.note = () => {};','''  window.__zq.note = value => {
    try { window.frameElement?.ownerDocument.defaultView.connectionNote?.(value); } catch {}
  };''')
    s=once(s,'      touchSize = {w, h};','''      if(changed || !touchSize)window.__zq.note("View "+w+"×"+h);
      touchSize = {w, h};''')
    s=replace(s,'    setInterval(() => {\n      if (panel.classList.contains("open"))','    // Keep taps', '''    // The same panel is moved into Home while open.
    let infoTimer;
    const watchPanel=()=>{
      clearInterval(infoTimer);
      const open=panel.classList.contains("open");
      videoWorker?.postMessage({id:"Stats",enabled:open});
      if(open)infoTimer=setInterval(updateInfo,1000);
    };
    new MutationObserver(watchPanel).observe(panel,{attributes:true,attributeFilter:["class"]});
    window.__zq.statsOpen=()=>panel.classList.contains("open");

''')
    s=once(s,'      worker.zqWake = true;', '''      worker.zqWake = true;
      if(window.__zq.statsOpen?.())worker.postMessage({id:"Stats",enabled:true});''')
    return script(s)


def player(data):
    s=data.decode()
    s=replace(s,'// The legacy BOX_1189B','\nconst carPCM=createCarAudio(',(WEB/'carplay-audio.js').read_text())
    for prefix,label in [('ctrl','Control'),('audio','Audio'),('video','Video')]:
        old='te("'+prefix+'Ws error",'
        s=once(s,old,'__zq.note("'+label+' error"),'+old)
    s=once(s,'D.id=="stats"&&(__zq.stats=D);','''D.id=="size"&&R.currentTarget===A&&(__zq.decoded=D.size,__zq.note("Stream "+D.size.replace("x","×")));D.id=="stats"&&(__zq.stats=D);''')
    s=once(s,'report:text=>{__zq.areaStatus=text}', '''report:text=>{__zq.areaStatus=text;if(/unconfirmed|unsent|rejected/.test(text))__zq.note("Layout unconfirmed")}''')
    # Avoid running the slow vendor retry loop alongside HEVC's bounded retry.
    s=once(s,'zqRetry=setTimeout(retry,delay)}clearInterval(p),p=setInterval','zqRetry=setTimeout(retry,delay);clearInterval(p);p=null;return}clearInterval(p),p=setInterval')
    s=once(s,'if(!e||e.readyState===lt.CLOSED)ou();','if(!e||e.readyState===lt.CLOSED||e.readyState===lt.CLOSING)ou();')
    out=WORK/'connection-main.js'
    out.write_bytes(script(s))
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs','test_music_format.cjs'):
        run(['node',WEB/test,out],check=True)
    return s.encode()


def bundle(worker,service):
    check(sha(service)=='b9d094f38cd1ef98c117608dd957909365c3cad30a395ade7089027b1ed6775a')
    archived=WORK.parent/'nva/connections-dlna'
    arm=(archived if archived.exists() else WORK.parent/'live-cast/arm/dlna').read_bytes()
    check(sha(arm)=='492e65cf3eb276710022d240df759a18414423941b1f63162df16641fc2124ce')
    s=worker.decode()
    s=once(s,'  stats.frameWidth = w;', '''  if(stats.frameWidth!==w||stats.frameHeight!==h)self.postMessage({id:"size",size:w+"x"+h});
  stats.frameWidth = w;''')
    s=once(s,'  const hex = String.fromCharCode(...d.subarray(a+24,a+48));','''  if(!statsTimer)return d.subarray(0,a);
  const hex = String.fromCharCode(...d.subarray(a+24,a+48));''')
    s=once(s,'setInterval(() => {\n  self.postMessage({\n    id: "stats",','''let statsTimer;
function reportStats(){
  self.postMessage({
    id: "stats",''')
    s=once(s,'}, 1000);','}')
    s=once(s,'    case "InitRenderer":','''    case "Stats":
      clearInterval(statsTimer);
      stats.inFrames=stats.inBytes=stats.shown=heldMs=paced=0;
      tickGaps.length=0;previousTick=null;clockSummary="";
      statsTimer=msg.enabled?setInterval(reportStats,1000):null;
      break;
    case "InitRenderer":''')
    return script(s),arm,(HERE.parent/'connections.sh').read_bytes()


if __name__=='__main__':
    player_update(*BASE,b'2.9.11-oc28+f405daeab234','connections',MAIN,player,
                  settings=settings,home=home,bundle=bundle,installed_cast=CAST)
