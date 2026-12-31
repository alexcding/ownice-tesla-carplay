// The current display owns this login. Only QR pixels and state cross the
// second WebTransport stream. Closing Home discards the adapter's session.
function installBiliLogin(link,signal,status){
  if(!status.after || signal.aborted)return;
  const button=document.createElement("button");
  button.type="button";
  button.style.cssText="width:100%;border:0;border-radius:20px;background:#fff;color:#0064c8;font:inherit;min-height:48px";
  button.textContent="Sign in to Bilibili";
  status.after(button);
  const box=document.createElement("dialog");
  box.id="bili-signin";
  box.style.cssText="position:fixed;inset:0;margin:auto;padding:20px;border:0;border-radius:26px;background:#fff;color:#172132;width:min(90vw,420px);height:fit-content;max-height:94dvh;overflow:auto;text-align:center;box-sizing:border-box;box-shadow:0 16px 60px #142e5744";
  box.innerHTML='<strong style="font-size:22px">Bilibili · Web sign-in</strong><img hidden alt="Scan with Bilibili" style="margin:auto;width:min(52dvh,100%,320px);image-rendering:pixelated"><p role="status"></p><small>Only for this display session. Anyone on adapter Wi-Fi can request playback. Close Home to sign out.</small><div style="display:flex;gap:10px;margin-top:16px"><button type="button">Close</button><button type="button">New code</button></div>';
  document.body.append(box);
  const img=box.querySelector("img"),hint=box.querySelector("p");
  const [close,renew]=box.querySelectorAll("button");
  for(const b of [close,renew])b.style.cssText="flex:1;border:none;border-radius:24px;background:#eef3fa;color:#005bbd;font:inherit;min-height:46px";
  let timer,epoch=0,signed=false;
  async function exchange(action){
    const stream=await link.createBidirectionalStream();
    const writer=stream.writable.getWriter();
    await writer.write(new TextEncoder().encode(action));
    await writer.close();
    return new Response(stream.readable).json();
  }
  function reset(){
    clearTimeout(timer);
    epoch++;
    img.hidden=true;img.style.display="none";
    img.removeAttribute("src");
  }
  async function step(action){
    const current=++epoch;
    try{
      const {state,png}=await exchange(action);
      if(current!==epoch || signal.aborted)return;
      signed=state==="signed";
      button.textContent=signed?"Bilibili · Sign out":"Sign in to Bilibili";
      if(state==="scan" || state==="confirm"){
        if(png){img.src="data:image/png;base64,"+png;img.hidden=false;img.style.display="block"}
        hint.textContent=state==="scan"?"Scan with the Bilibili app on your phone.":"Confirm sign-in on your phone.";
        timer=setTimeout(()=>step("poll"),2200);
        return;
      }
      reset();
      renew.hidden=signed;
      hint.textContent=signed?"Signed in. Cast to 我的小电视.":state==="expired"?"Code expired.":state==="idle"?"Signed out.":"Sign-in unavailable · "+state;
    }catch{
      if(current!==epoch || signal.aborted)return;
      reset();renew.hidden=false;
      hint.textContent="Sign-in connection lost. Close Home to clear this session.";
    }
  }
  function start(){
    reset();renew.hidden=true;
    hint.textContent="Requesting a code…";
    if(!box.open)box.showModal();
    step(signed?"logout":"start");
  }
  button.onclick=renew.onclick=start;
  close.onclick=()=>box.close();
  box.onclose=()=>{reset();if(!signed && !signal.aborted)exchange("cancel").then(r=>{
    if(r.state==="signed"){signed=true;button.textContent="Bilibili · Sign out"}
  }).catch(()=>{})};
  signal.addEventListener("abort",()=>{reset();button.remove();box.remove()},{once:true});
  if(new URLSearchParams(location.search).get("biliLogin")==="1" && !window.biliPromptShown){
    window.biliPromptShown=true;start();
  }
}
window.installBiliLogin=installBiliLogin;
