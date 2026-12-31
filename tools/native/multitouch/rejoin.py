"""Recover stale CarPlay sockets and settle the Tesla side layout."""
from pathlib import Path
from subprocess import run
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, MAIN, WORK, check, once, player_update, sha

BASE = ('two-channel.zip','d74f27a71eacd17e42250998100fab88b0923b99dc2724d67096172e2d41c688')
PLAYER = HERE.parents[2]/'player'


def settings(data):
    start = b'  function closestArea('
    end = b'  for (const profile of DISPLAYS)'
    source = b'''  function closestArea(w,h) {
    // The geometric mean is where both rectangles fill equal viewport area.
    const ratio = w/h, middle = this.wide.w/this.wide.h;
    if (ratio >= Math.sqrt(middle * this.w/this.h)) return 0;
    // Preserve the full grid height in the default Tesla side window.
    if (this.key === "auto" && ratio <= 4/3) return 1;
    return ratio < Math.sqrt(middle * this.side/this.h) ? 1 : 2;
  }
'''
    result = once(data, data[data.index(start):data.index(end)],
                  source)
    run(['node','--check'],input=result,check=True)
    return result


def player(data):
    check(sha(data)=='55c5f2e5bc33f5345e4d3822a8b38fce5a8b0fe1b4d21f681e04d8137693ed47')
    old = data[data.index(b'// Included only in the experimental'):data.index(b'const zqAreas=')]
    check(sha(old)=='5ba0ab8f6d87a14cc0c402de93fb23c9a8a9dc4466025aa62d7a070a914f7204')
    # Preserve the three-area input used by lean and later pinned deltas.
    controller = (HERE/'rejoin-views.js').read_bytes()
    check(sha(controller)=='e6de527ae94d8ed649152233ce9f2927950db06505ab4beb225885b6c5b24ace')
    data = once(data,old,controller)
    data = once(data,b'e.onmessage=_=>{te("ctrlWs message",_.data)',
                b'e.onmessage=_=>{zqHealth.received(e,performance.now());te("ctrlWs message",_.data)')
    data = once(data,b'wn>3&&(wt(),wn=0)',b'(wn>3&&wt(),wn=0)')
    data = once(data,b'f=!1,te("visible"),Zo()',b'f=!1,te("visible"),Zo(),zqSettle()')
    data = once(data,b'zqAreas.schedule(size.w,size.h);else',
                b'{zqAreas.schedule(size.w,size.h);zqSettle()}else')
    old = data[data.index(b'setInterval(async()=>{const _=new XMLHttpRequest;_.timeout=3e3,_.ontimeout=Jo'):data.index(b'function gf(_){if(!e)')]
    check(len(old) < 260)
    # This archived stage predates the wake API. Do not bake the current
    # wake policy into rejoin.zip or it won't match the pinned lean input.
    control=(PLAYER/'control-recovery.js').read_bytes()
    control=once(control,b'probes, waking;',b'probes;')
    control=once(control,b'    waking = false;\n',b'')
    control=once(control,control[control.index(b'    wake(ws,'):control.index(b'    tick(ws,')],b'')
    control=once(control,b'(waking ? 0 : 6000)',b'6000')
    check(sha(control.strip())=='258eb3ce902c961c693b0bdd75b360ad2d1610c66895cce194023181e6e163b8')
    data = once(data,old,control+b"""
const zqHealth=createControlRecovery(
  ()=>He({message_id:me.MESSAGE_REQUEST_RUNTIME}),
  ()=>{__zq.note("Control timeout");ln();ou()});
let zqSettleTimer;
function zqSettle(){
  clearTimeout(zqSettleTimer);
  zqSettleTimer=setTimeout(()=>{
    if(f||document.hidden||!ms||!__zq.pairedViews||gs!==ft.CARPLAY_WIRELESS)return;
    const {w,h}=a7();
    if(w<320||h<240)return;
    if(w!==Fn||h!==yt){Fn=w;yt=h;zqFit?.();Y.value=h>=1100}
    zqAreas.schedule(w,h);
  },420)
}
setInterval(()=>{
  const active=!f&&!document.hidden;
  const paired=ms&&__zq.mode===2&&V.value===re.LINK;
  zqHealth.tick(active&&paired?e:null,performance.now());
  if(!active||paired){wn=0;return}
  const request=new XMLHttpRequest;
  request.timeout=3000;
  request.onload=df;
  request.ontimeout=request.onerror=request.onabort=Jo;
  request.open("GET",hf());
  request.send();
},3000);
""")
    run(['node','--input-type=module','--check'],input=data,check=True)
    out=WORK/'rejoin-main.js'
    out.write_bytes(data)
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs'):
        run(['node',HERE.parents[1]/'cast_device'/test,out],check=True)
    return data


if __name__=='__main__':
    player_update(*BASE,b'2.9.11-oc28+bf3efac71ec2','rejoin',MAIN,player,settings=settings)
