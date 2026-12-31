"""Web-only 24-bit tests, pinned to the live adaptive music player."""
from pathlib import Path
import json
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from routes import HERE, bp, checked, once, package, scratch
from audio_fixtures import fixtures
from media_fixtures import media_fixtures

OUT=bp.ROOT/"build/carplay-audio"
HOME="2.9.11-oc28+77ffb907d4f7"
PLAYER="2.9.11-oc28+43a2fce7c958"
HOME_PIN="1b533ef5a8bbc45a06b730607a70cbc31d2e19b079816416aec4d7c1ba8c5446"
BASE="2.9.11-oc28+47d2226d7c4a"
PIN="1f712f0e785e8cf5c4824e838e86d60a105d5e15a5a69ea238f8ebc28762a87a"


def inject(shell):
    # Keep the log visible if the phone reconnects while it is being read.
    shell=once(shell, 'if(!available && dialog.open) dialog.close();',
               'if(!available && dialog.open && !(page==="receivers" && $("#audio-check").open)) dialog.close();')
    shell=once(shell, '  const available=active?.mode==="home";',
               '  const available=active?.mode==="home";\n  window.logPlayerView?.(active?.mode);')
    slot='        <p id="audio-output-info" hidden></p>\n'
    shell=once(shell,slot,slot+(HERE/'audio_check.html').read_text())
    shell=once(shell,'<main>','<style>\n'+(HERE/'audio_check.css').read_text()+'</style>\n<main>')
    data=json.dumps(fixtures(),separators=(',',':'))
    shell=once(shell,'function startPlayer(){','function startPlayer(){\n  if(openAudioPage())return;')
    media=json.dumps(media_fixtures(),separators=(',',':'))
    script=((HERE/'probe_log.js').read_text()+'\nconst channelTests='+media+';\n'+(HERE/'media_check.js').read_text()+
            '\n'+(HERE/'audio_check.js').read_text())
    if '</script' in (data+script).lower():
        raise ValueError("Unexpected script terminator")
    return once(shell,'startPlayer();</script>',script+'\nattachAudioChecks('+data+');\nstartPlayer();</script>')


def main():
    with checked(OUT/f'home-{HOME}.zip',HOME_PIN) as z:
        old={n:z.read('payload/'+n) for n in ('cast.html','cast-build.txt')}
    if old['cast-build.txt']!=f'{HOME}\nbase {BASE}\n'.encode():
        raise ValueError("Unexpected Home/native pair")
    with checked(OUT/f'home-{PLAYER}.zip',PIN) as z:
        shell=inject(z.read('payload/cast.html').decode())
    new={'cast.html':shell.encode()}
    installer=once((HERE/'routes.sh').read_text(),'@BASE@',BASE).encode()
    inputs={k:(v,0o644) for k,v in new.items()}
    inputs['update.sh']=(installer,0o755)
    ident=bp.build_identity(bp.CUSTOM_VERSION,inputs,'Home')[bp.BUILD_ID_PATH][0].strip()
    new['cast-build.txt']=f'{ident}\nbase {BASE}\n'.encode()
    paths=[OUT/f'{kind}-{ident}.zip' for kind in ('home','restore-home')]
    package(paths[0],installer,old,new)
    package(paths[1],installer,new,old)
    scratch(paths,(BASE+'\n').encode(),old,new)
    print('Home',ident,'adds',len(new['cast.html'])-len(old['cast.html']),'bytes')


if __name__=="__main__":
    main()
