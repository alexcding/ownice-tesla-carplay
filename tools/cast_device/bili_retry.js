// The current display owns this login. Only QR pixels and state cross the
// second WebTransport stream. The browser stores only its own random key.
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
  box.innerHTML='<strong style="font-size:22px">Bilibili · Web sign-in</strong><img hidden alt="Scan with Bilibili" style="margin:auto;width:min(52dvh,100%,320px);image-rendering:pixelated"><p role="status"></p><small>Saved on this display until sign-out or expiry. Anyone on adapter Wi-Fi can request playback.</small><div style="display:flex;gap:10px;margin-top:16px"><button type="button">Close</button><button type="button">New code</button></div>';
  document.body.append(box);
  const img=box.querySelector("img"),hint=box.querySelector("p");
  const [close,renew]=box.querySelectorAll("button");
  for(const b of [close,renew])b.style.cssText="flex:1;border:none;border-radius:24px;background:#eef3fa;color:#005bbd;font:inherit;min-height:46px";
  let timer,epoch=0,signed=false,failures=0,validUntil=0;
  const slot="ownice.bili.display.v1";
  function displayKey(create){
    try{
      let key=localStorage.getItem(slot);
      if(/^[0-9a-f]{64}$/.test(key||""))return key;
      if(create){
        key=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");
        localStorage.setItem(slot,key);
        if(localStorage.getItem(slot)===key)return key;
      }
    }catch{}
    return "";
  }
  async function exchange(action){
    if(action==="start" || action==="restore"){
      const key=displayKey(action==="start");
      if(key)action+=" "+key;
      else if(action==="restore")return {state:"idle"};
    }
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
  function retryPoll(action){
    if(action!=="poll" || img.hidden || !box.open || Date.now()>=validUntil)return false;
    hint.textContent="Connection interrupted. Checking the same code again…";
    timer=setTimeout(()=>step("poll"),Math.min(8000,2000*++failures));
    return true;
  }
  async function step(action){
    const current=++epoch;
    try{
      const {state,png}=await exchange(action);
      if(current!==epoch || signal.aborted)return;
      signed=state==="signed" || state==="temporary" || state==="delete-error";
      if(action==="logout" && state==="idle"){
        try{localStorage.removeItem(slot)}catch{}
      }
      button.textContent=signed?"Bilibili · Sign out":"Sign in to Bilibili";
      if(action==="restore")return;
      if(["lookup-timeout","lookup-network","lookup-dns"].includes(state)){
        if(retryPoll(action))return;
        reset();renew.hidden=false;
        hint.textContent="The adapter couldn't reach Bilibili. Check its internet connection, then tap New code.";
        return;
      }
      if(state==="scan" || state==="confirm"){
        failures=0;
        if(png)validUntil=Date.now()+180000;
        if(png){img.src="data:image/png;base64,"+png;img.hidden=false;img.style.display="block"}
        hint.textContent=state==="scan"?"Scan with the Bilibili app on your phone.":"Confirm sign-in on your phone.";
        timer=setTimeout(()=>step("poll"),2200);
        return;
      }
      reset();
      renew.hidden=signed;
      hint.textContent=state==="delete-error"?"Could not remove the saved login. Retry sign out.":state==="temporary" || (signed && !displayKey(false))?"Signed in for this session only. Storage unavailable.":signed?"Signed in and saved. Cast to 我的小电视.":state==="expired"?"Code expired.":state==="idle"?"Signed out.":"Sign-in unavailable · "+state;
    }catch{
      if(current!==epoch || signal.aborted)return;
      if(retryPoll(action))return;
      reset();renew.hidden=signed;
      hint.textContent="Connection lost. Check the adapter and try again.";
    }
  }
  function start(){
    reset();renew.hidden=true;
    hint.textContent=signed?"Signing out…":"Requesting a code…";
    if(!box.open)box.showModal();
    step(signed?"logout":"start");
  }
  button.onclick=renew.onclick=start;
  close.onclick=()=>box.close();
  box.onclose=()=>{reset();if(!signed && !signal.aborted)exchange("cancel").then(r=>{
    if(r.state==="signed"){signed=true;button.textContent="Bilibili · Sign out"}
  }).catch(()=>{})};
  signal.addEventListener("abort",()=>{reset();button.remove();box.remove()},{once:true});
  button.disabled=true;
  step("restore").finally(()=>{button.disabled=false});
}
window.installBiliLogin=installBiliLogin;
