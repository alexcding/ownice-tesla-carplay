// Only retry an unexpected close. An intentional Mt() removes the handlers.
let nextAudioRetry=0;
function liveCarAudio(){
  return !f && !document.hidden && V.value===re.LINK && g.value===Se.STARTED &&
    e?.readyState===lt.OPEN && window.carAudioOnPhone===false;
}
function retryAudio(){
  const now=performance.now();
  if(!liveCarAudio() || now<nextAudioRetry)return;
  nextAudioRetry=now+6000;
  const control=e;
  setTimeout(()=>{
    if(e===control && liveCarAudio() && (!t || t.readyState===lt.CLOSED))Zo();
  },350);
}
window.carAudioHealth=()=>{
  const a=carPCM.status;
  return {live:liveCarAudio(),socket:t?.readyState??3,state:a.state,frames:a.frames};
};
window.reconnectCarAudio=()=>{
  if(!liveCarAudio())return false;
  // Reopen only the audio socket. Never send INIT or change the video focus.
  Mt();Zo();carPCM.prime();
  return true;
};
