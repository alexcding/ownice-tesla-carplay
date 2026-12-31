"""Update the installed browser and matching recorder pin, without touching native playback."""
import sys,subprocess
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from field_update import NEW,BASE,OUT,AUDIO,sha,create,test,archive,checked,once,PIN
from routes import bp,HERE,package,scratch
from music_update import revise
from cast_device.continuity import track_route

def recover_player(s):
    s=track_route(s)
    s=once(s,'function Zo(){',(HERE/'recover_audio.js').read_text()+'function Zo(){')
    s=once(s,'te("audioWs disconnected")','te("audioWs disconnected");retryAudio()')
    return once(s,'te("audioWs error",_),Mt()', 'te("audioWs error",_),Mt(),retryAudio()')

def recover_home(s):
    slot='        <p id="audio-output-info" hidden></p>'
    s=once(s,slot,slot+'''
        <p id="ac-sound-state" role="status" hidden></p>
        <div class="group" id="ac-sound-actions" hidden>
          <button type="button" id="ac-reconnect" style="color:var(--blue)">Reconnect CarPlay audio</button>
        </div>''')
    s=once(s,'w.__zq?.kicks,w.__zq?.pictureRequests);',
           'w.__zq?.kicks,w.__zq?.pictureRequests,w.carAudioHealth?.().socket,'
           '["suspended","running","interrupted","closed"].indexOf(w.carAudioHealth?.().state),a?.frames,a?.peakDb??-201);')
    s=once(s,'function monitorAudioRate(){',(HERE/'recover_home.js').read_text()+'function monitorAudioRate(){')
    return once(s,'  function refreshRate(){','  function refreshRate(){\n    refreshSound();')

if __name__=='__main__':
    with checked(OUT/'field.zip','c97504116dac1abd9b5bbf728ab9132328a58bf31e8e069902bdc318e9fc716c') as z:
        old={k:z.read('payload/'+k) for k in ['cast.html','cast-build.txt']}
        start=z.read('payload/start')
    with checked(AUDIO/'home-2.9.11-oc28+e9c33ad04964.zip','6f1a7c26edf683209096255214c54bacdbc08794c9df31883b86989e6d4ea2b6') as z:
        for n in ['cast-main.js','cast-player.html']:old[n]=z.read('payload/'+n)
        settings=z.read('payload/cast-settings.js')
    orig=old['cast-main.js']
    player=revise(orig,b'// The legacy BOX_1189B stream',b'\nconst carPCM=createCarAudio',
                  '7c08800a973db662e0a0494fe7685c02f64ec928830275d5a5f10bda5ee6668c','carplay-audio.js')
    player=recover_player(player.decode()).encode()
    page=once(old['cast-player.html'],('cast-main.js?v='+sha(orig)[:12]).encode(),('cast-main.js?v='+sha(player)[:12]).encode())
    new={'cast-main.js':player,'cast-player.html':page,'cast.html':recover_home(old['cast.html'].decode()).encode()}
    script=once((HERE/'routes.sh').read_text(),'@BASE@',BASE).encode()
    inputs={k:(v,0o644) for k,v in new.items()}
    inputs['update.sh']=(script,0o755)
    ident=bp.build_identity(bp.CUSTOM_VERSION,inputs,'Home')[bp.BUILD_ID_PATH][0].strip()
    new['cast-build.txt']=f'{ident}\nbase {BASE}\n'.encode()
    paths=[AUDIO/f'{kind}-{ident}.zip' for kind in ['home','restore-home']]
    package(paths[0],script,dict(old,**{'cast-settings.js':settings}),dict(new,**{'cast-settings.js':settings}))
    package(paths[1],script,new,old)
    scratch(paths,(BASE+'\n').encode(),old,new)
    old['start']=start
    new['start']=once(start,NEW.encode(),ident.encode())
    subprocess.run(['sh','-n'],input=new['start'],check=True)
    with checked(OUT/'install.zip',PIN) as z:logger=z.read('payload/logger')
    pair=[create('sound',old,new),create('restore-sound',new,old)]
    test(old,new,pair,logger)
    for n,h in [('export','c7b92637b38f0190f41cadb0a88cb3c5b7806b9a60c939b2026dc69db61bac7c'),
                ('clear-export','5d04d1bb943a64be85ecb44482a86f243ae1f2a97f9f52d213474d43067a869e')]:
        from field_update import HOME,BOOT
        with checked(OUT/(n+'.zip'),h) as z:
            code=once(once(z.read('update.sh').decode(),HOME,ident),BOOT,sha(new['start']))
            archive('sound-'+n,code,header='',folder=OUT)
    print(ident)
