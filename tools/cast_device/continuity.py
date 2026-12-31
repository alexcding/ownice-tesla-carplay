"""Guard CarPlay focus and video recovery in the paired Home player."""
from cast_device.build import once


def track_route(bundle):
    # He() runs this branch only after an INIT was sent on the open socket.
    sent = 'window.castWireless=_.apple_wireless;'
    return once(bundle, sent, sent+'window.carAudioOnPhone=_.is_use_phone_audio===1;')


def protect_player(bundle):
    # Xn(true) is also called on socket open, layout and first-picture retry.
    # The explicit return button clears Me before calling Xn(true).
    bundle = once(bundle, 'function Xn(_){He({message_id:me.REQUEST_VIDEO_FOCUS',
        '''__zq.atHome=()=>Me.value&&V.value===re.LINK&&gs===ft.CARPLAY_WIRELESS;
function Xn(_){if(_&&__zq.atHome())return;He({message_id:me.REQUEST_VIDEO_FOCUS''')
    bundle = once(bundle, 'if(f||e?.readyState!==lt.OPEN||g.value!==Se.STARTED||gs!==ft.CARPLAY_WIRELESS)return false;',
        'if(f||__zq.atHome()||e?.readyState!==lt.OPEN||g.value!==Se.STARTED||gs!==ft.CARPLAY_WIRELESS)return false;')
    # A socket reset clears showPlayer. Keep the intentional Home exit usable
    # in that case so the user can request a new picture.
    bundle = once(bundle, '"data-return":e.currentSessionState===e.SessionState.STARTED&&e.showPlayer&&',
        '"data-return":e.currentSessionState===e.SessionState.STARTED&&(e.showPlayer||__zq.atHome())&&')
    bundle = once(bundle, '{Me.value=!1;Xn(!0)}Qe=1e4,',
        '{__zq.note("Return tapped");Me.value=!1;Xn(!0)}Qe=1e4,')
    bundle = once(bundle, 'function an(_){if(_===Se.END||_===Se.WAIT_INIT){audioRate.reset();',
        '''function an(_){if(g.value!==_)__zq.note(["Waiting","Authenticating","Waiting for phone","Starting","Started","Failed","Session ended","Resize","Video lost"][_]||"Session changed");
if(_===Se.END||_===Se.WAIT_INIT){audioRate.reset();''')
    bundle = once(bundle, 'Me.value=Z.value,Xn(!Z.value)',
        'Me.value=Z.value,__zq.note(Z.value?"Home focus":"Phone focus"),Xn(!Z.value)')
    for label, event in [('ctrlWs connected','Control open'),('ctrlWs disconnected','Control closed'),
                         ('videoWs connected','Video open'),('videoWs disconnected','Video closed'),
                         ('audioWs connected','Audio open'),('audioWs disconnected','Audio closed')]:
        call = 'te("'+label+'")'
        bundle = once(bundle, call, '__zq.note("'+event+'"),'+call)
    bundle = once(bundle, 'D.id=="resync"&&(cn(),lu())',
        'D.id=="resync"&&(__zq.note("Decoder resync"),cn(),lu())')
    return bundle


def protect_settings(settings):
    settings = once(settings, '  let retriedSession = 0;', '''  let retriedSession = 0;
  let protectedSession = 0, audioUntil = 0;
  window.__zq.note = event => {
    try { window.frameElement?.ownerDocument.defaultView.recordCarEvent?.(event); } catch {}
  };''')
    settings = once(settings, '    if (!window.__zq.carPlayLayout || ctrl.state !== 4) return;',
        '''    if (!window.__zq.carPlayLayout || ctrl.state !== 4 || window.__zq.atHome?.()) return;''')
    settings = once(settings, '      retriedSession = ctrl.starts;',
        '''      retriedSession = ctrl.starts;
      window.__zq.note("Retry video");''')
    # INIT with changed dimensions tears down audio too. Allow keyframe and
    # socket recovery, but never force a new phone session over live music.
    settings = once(settings, '    lastKick = now;', '''    if (window.readAudioRate?.() != null) audioUntil = now + 4000;
    if (now < audioUntil) {
      if (protectedSession !== ctrl.starts) {
        protectedSession = ctrl.starts;
        window.__zq.note("Keep audio · retry video");
        sock.worker.postMessage({id: "RetryVideo", sock: nextSocket});
      }
      return;
    }
    window.__zq.note("No video · restart requested");
    lastKick = now;''')
    return settings
