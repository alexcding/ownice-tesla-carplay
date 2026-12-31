"""Remove the trial diagnostics and sample scanning from the installed T3 UI."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha
from cast_device.build import between
from historical import reader as historical_reader

WEB = HERE.parents[1]/'cast_device'
BASE = ('rejoin.zip','0239c10aee0da3167aa1cb59500aa6d8a223beab05a32d91c555ae6e93b43575')


def home(data):
    check(sha(data)=='3f51e6108509785d0d5ad6a47708e8076a55b41efde8a3b18aab07beb1f70d59')
    text=data.decode()
    for start,end in [('<style>\n#audio-check','<main>'),
                      ('        <details id="audio-check">','        <section id="cast-settings">'),
                      ('// Only the fixed event names','startPlayer();</script>')]:
        text=once(text,between(text,start,end),'')
    text=once(text,'  if(openAudioPage())return;\n','')
    text=once(text,'  window.logPlayerView?.(active?.mode);\n','')
    text=once(text,' && !(page==="receivers" && $("#audio-check").open)','')
    text=once(text,between(text,'const restoreSound=', 'function monitorAudioRate()'),
              (WEB/'recover_home.js').read_text())
    check(not any(word in text for word in ('probeLog','audio-check','channelTests','attachAudioChecks','peakDb')))
    run(['node','--check'],input=text.split('<script>')[1].split('</script>')[0].encode(),check=True)
    output=WORK/'lean-home.html'
    output.write_text(text)
    run(['node',WEB/'test_receivers.cjs',output],check=True)
    print('Home bytes',len(data),'->',len(text.encode()))
    return text.encode()


def player(data):
    check(sha(data)=='38b7f40bdf397dc7dde0f602472c0db397e973bb07a198de7e280575b74b9fba')
    reader=between(data,b'// The legacy BOX_1189B',b'\nconst carPCM=createCarAudio(')
    data=once(data,reader,historical_reader('lean'))
    run(['node','--input-type=module','--check'],input=data,check=True)
    out=WORK/'lean-main.js'
    out.write_bytes(data)
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs','test_music_format.cjs'):
        run(['node',WEB/test,out],check=True)
    return data


def settings(data):
    check(sha(data)=='993b91ae48b540f2b710d817db2c5e19e69aadfc48ebc4232695fc5fe19c91dc')
    data=once(data,between(data,b'  window.__zq.note = event =>',b'  let initialDeadline'),
              b'  window.__zq.note = () => {};\n')
    run(['node','--check'],input=data,check=True)
    return data


if __name__=='__main__':
    player_update(*BASE,b'2.9.11-oc28+ca16352dd54b','lean',MAIN,player,settings=settings,home=home)
