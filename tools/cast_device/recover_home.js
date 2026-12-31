const restoreSound=$("#ac-reconnect"),soundState=$("#ac-sound-state");
let retryUntil=0;
function refreshSound(){
  const w=frame.contentWindow,health=w?.carAudioHealth?.();
  const show=!!health?.live && !casting();
  $("#ac-sound-actions").hidden=soundState.hidden=!show;
  if(!show)return;
  restoreSound.disabled=performance.now()<retryUntil;
  const receiving=w.readAudioRate?.()!=null;
  const state=health.socket!==1?(health.socket===0?"Connecting audio…":"Audio disconnected"):
    !receiving?"Connected · waiting for audio":
    health.state!=="running"?"Receiving audio · tap to resume":
    "Receiving CarPlay audio";
  if(soundState.textContent!==state)soundState.textContent=state;
}
restoreSound.onclick=event=>{
  if(!event.isTrusted || restoreSound.disabled || casting())return;
  if(frame.contentWindow?.reconnectCarAudio?.()){
    retryUntil=performance.now()+2500;
    refreshSound();
  }
};
