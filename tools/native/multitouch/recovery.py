"""Recheck independent display transports on wake without restarting the phone."""
from pathlib import Path
from subprocess import run
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from overlay import MAIN, HERE, WORK, once, player_update, check, sha
from cast_device.build import between

BASE=('standard-dlna.zip','feeaf1d1d488bfe8876e89512ad0ec607aee6ce3fe9f3641bebf0cd6aad279ff')
WEB=HERE.parents[1]/'cast_device'
PLAYER=HERE.parents[2]/'player'


def historical_network():
    # The playback deadline belongs after the pinned recovery build.
    data=(WEB/'network.js').read_bytes()
    block=between(data,b"            // Both attempts share one budget",b"            if(pin &&")
    data=once(data,block,b'''            try{await video.play()}catch(e){
              if(e.name!=="NotAllowedError" || active!==item) throw e;
              item.autoplayMuted=true;
              item.applyMute();
              await video.play();
            }
''')
    check(sha(data)=='43ac48bc82b86d795b327f2ec95362907b49fa5d9c1b7fb6fcefd8f194220826')
    return data


def home(data):
    prior=between(data,b'// Do not contact the local service',b'// Log only known state names')
    check(sha(prior.rstrip()+b'\n')=='f0591bd7bd3cf4ac590a071ed9a7acfbecaac122792c6728d74cc39eecd37bb9')
    data=once(data,prior,historical_network()+b'\n')
    run(['node','--check'],input=data.split(b'<script>')[1].split(b'</script>')[0],check=True)
    out=WORK/'recovery.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs','test_media_controls.cjs','test_discovery_wake.cjs'):
        run(['node',WEB/test,out],check=True)
    return data


def player(data):
    old=between(data,b'// Keep one deadline per control connection.',b'const zqHealth=')
    check(sha(old.strip())=='258eb3ce902c961c693b0bdd75b360ad2d1610c66895cce194023181e6e163b8')
    data=once(data,old,(PLAYER/'control-recovery.js').read_bytes()+(PLAYER/'control-wake.js').read_bytes())
    data=once(data,b'let zqSettleTimer;',b'''const zqWakeControl=createControlWake(zqHealth,ou,()=>He({message_id:me.MESSAGE_REQUEST_RUNTIME}));
function zqWake(){
  if(f||document.hidden||!ms||__zq.mode!==2||V.value!==re.LINK)return;
  zqWakeControl(e,performance.now());
}
window.addEventListener("online",zqWake);
window.addEventListener("pageshow",event=>{if(event.persisted)zqWake()});
let zqSettleTimer;''')
    data=once(data,b'te("visible"),Zo(),zqSettle()',b'te("visible"),Zo(),zqSettle(),zqWake()')
    run(['node','--input-type=module','--check'],input=data,check=True)
    out=WORK/'recovery-main.js'
    out.write_bytes(data)
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs'):
        run(['node',WEB/test,out],check=True)
    return data


if __name__=='__main__':
    player_update(*BASE,b'2.9.11-oc28+9dc24987c869','recovery',MAIN,player,home=home)
