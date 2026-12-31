const $=selector=>document.querySelector(selector);
const frame=$("#screen"),dialog=$("dialog"),gear=$("#gear");
const nav=[...document.querySelectorAll("[data-view]")];
const nativePlayer=()=>frame.contentWindow.adapter;
const casting=()=>!$("#cast-stage").hidden || !$("#yt-panel").hidden;
const player=()=>casting()?localPlayer:nativePlayer();
const nameField={get value(){return player()?.name || "Ownice T3"}};
let page="receivers",release,revision=0;
const content=$("#content");
const scrollbar=attachScrollRail(content,$("#rail"));
protectCardTaps($("#themes"),content);
const selection=$("#service"),picker=$("#receiver-picker"),receiverSwitch=$("#receiver-switch");
const modes=[...receiverSwitch.querySelectorAll("button")];
const closeCast=$("#cast-close");
const returnCar=$("#return-carplay");
returnCar.onclick=()=>{
  if(!changing && !casting() && nativePlayer()?.selection==="link")nativePlayer().choose("link");
};
const carAudio=$("#carplay-audio");
if(!$("#carplay-audio-row").hidden){
  const help=$("#carplay-audio-help");
  help.hidden=false;
  function describeAudio(){
    help.textContent=(carAudio.value==="phone"?
      "Uses the iPhone’s output. Select Tesla on your phone for Bluetooth.":
      "Plays CarPlay audio through the browser.")+" Applies on the next CarPlay connection.";
  }
  carAudio.value=localStorage.getItem("ownice.carplay.audio")==="phone"?"phone":"receiver";
  carAudio.onchange=()=>{
    localStorage.setItem("ownice.carplay.audio",carAudio.value);
    describeAudio();
  };
  describeAudio();
}else{
  carAudio.value="phone";
  carAudio.querySelector('[value="receiver"]').disabled=true;
  $("#carplay-audio-row").hidden=false;
  $("#carplay-audio-help").hidden=false;
  $("#carplay-audio-help").textContent="This firmware uses iPhone audio. Receiver requires the CarPlay audio firmware update.";
}
const localPlayer={mode:"home",get streaming(){return !$("#cast-stage").hidden || $("#yt-panel").classList.contains("playing")},
  get selection(){return localMode},get name(){return network.name}};
let localMode="",overlayTimer,changing=false,pendingCast="auto",resumeAuto=true;
function hideOverlay(){
  clearTimeout(overlayTimer);
  overlayTimer=undefined;
  closeCast.hidden=true;
  if(player()?.streaming) gear.hidden=receiverSwitch.hidden=true;
}
function toggleOverlay(){
  if(overlayTimer) hideOverlay();
  else revealOverlay();
}
function revealOverlay(){
  if(!player()?.streaming) return;
  if(casting()){
    // Use the projected image's edges, including any letterboxing. The
    // Home icon in the bottom dock sits about 1/18 of a frame height in.
    const rect=frame.contentDocument?.querySelector(".player-box canvas")?.getBoundingClientRect();
    const visible=rect?.height>0 && rect.width>0;
    const inset=visible?Math.min(rect.height/18,rect.width/12):0;
    closeCast.style.setProperty("--home-x",(visible?rect.left+inset:0)+"px");
    closeCast.style.setProperty("--home-y",(visible?innerHeight-rect.bottom+inset:0)+"px");
  }
  clearTimeout(overlayTimer);
  overlayTimer=setTimeout(()=>{
    if(CSS.supports("selector(:open)") && selection.matches(":open")) return revealOverlay();
    hideOverlay();
  },3000);
  update();
}
selection.onblur=()=>{if(overlayTimer)revealOverlay()};
dialog.addEventListener("close",hideOverlay);
function update(){
  const active=player();
  const available=active?.mode==="home";
  const live=active?.streaming;
  const native=nativePlayer();
  const air=native?.selection==="airPlay";
  returnCar.hidden=changing || casting() || !available || native?.selection!=="link" ||
    frame.contentDocument.querySelector("#instr .sim-art")?.dataset.return!=="CarPlay";
  const linked=native?.selection==="link" && frame.contentWindow.castWireless===16;
  const supported=["dlna","cast","youtube","miracast"].some(network.available);
  const overCarPlay=casting() && (native?.mode==="projecting" ||
    frame.contentDocument.querySelector("#instr .sim-art")?.dataset.return==="CarPlay");
  $("#cast-settings").hidden=air;
  if(air && localMode && !changing)return chooseService("off");
  if(!changing && linked && pendingCast && network.available(pendingCast)){
    const requested=pendingCast;
    pendingCast="";
    return chooseService(requested);
  }
  if(!live) hideOverlay();
  for(const control of [gear,receiverSwitch]) control.classList.toggle("video-control",!!live);
  const hidden=!available || (live && !overlayTimer);
  gear.hidden=receiverSwitch.hidden=hidden || overCarPlay;
  closeCast.hidden=hidden || !casting() || air;
  closeCast.disabled=changing;
  picker.hidden=air;
  selection.disabled=changing || !supported;
  selection.querySelector('[value="off"]').textContent=supported?"Cast off":"Offline";
  selection.value=localMode || "off";
  const title=selection.selectedOptions[0]?.textContent || "Cast";
  if(!available && dialog.open) dialog.close();
  if(!available) return;
  gear.disabled=changing;
  $("#box-name").textContent=active.name;
  const mode=air?"airPlay":"link";
  receiverSwitch.dataset.active=mode;
  for(const button of modes){
    button.disabled=changing;
    button.setAttribute("aria-pressed",String(mode===button.dataset.mode));
  }
  $("#current-service").textContent=air?"AirPlay":localMode?"CarPlay · "+title:"CarPlay";
}
async function chooseService(value){
  if(changing)return;
  const projection=value==="link" || value==="airPlay";
  const native=nativePlayer();
  if(!projection && value!=="off" && (native?.selection==="airPlay" ||
    !network.available(value) || localMode===value))return update();
  changing=true;
  pendingCast="";
  update();
  try{
    if(projection || value==="off"){
      const wasCasting=casting();
      if(value==="off")resumeAuto=false;
      if(localMode && (value!=="link" || wasCasting)){
        await network.select("off");
        localMode="";
      }
      if(value==="link" && native?.selection==="airPlay" && resumeAuto)pendingCast="auto";
      if(projection && !(wasCasting && value==="link"))native?.choose(value);
    }else{
      // The Apple frame keeps its sockets and touch surface. The network
      // player covers it only while media or the YouTube pairing UI is up.
      resumeAuto=value==="auto";
      localMode=value;
      await network.select(value);
    }
  }catch(error){
    network.disconnect("Cast unavailable. Check the adapter Wi-Fi and close other receiver tabs.");
  }finally{
    changing=false;
    update();
  }
}
for(const button of modes)button.onclick=()=>chooseService(button.dataset.mode);
closeCast.onclick=async()=>{
  if(changing || !casting())return;
  // Release the current sender without navigating the CarPlay frame.
  const listen=localMode==="auto" || localMode==="dlna";
  const mode=localMode;
  await chooseService("off");
  if(listen && !localMode && nativePlayer()?.selection==="link")await chooseService(mode);
};
selection.onchange=()=>{
  const value=selection.value;
  selection.blur();
  if(dialog.open)dialog.close();
  chooseService(value);
};
$("#refresh").onclick=()=>{dialog.close();frame.contentWindow.location.reload()};
let watch;
function monitorAudioRate(){
  showAudioOutput();
  const field=$("#audio-bitrate");
  function refreshRate(){
    const rate=frame.contentWindow.readAudioRate?.();
    const value=rate==null?"Idle":rate===0?"Measuring…":rate>=1000?(rate/1000).toFixed(2)+" Mbps":rate.toLocaleString()+" kbps";
    if(field.textContent!==value)field.textContent=value;
    const input=$("#audio-input-info");
    const stats=frame.contentWindow.carAudioStats;
    input.hidden=!stats?.sourceRate || rate==null || nativePlayer()?.selection!=="link";
    $("#audio-output-info").hidden=!frame.contentWindow.carAudioOutput || nativePlayer()?.selection!=="link";
    if(!input.hidden){
      const description=stats.codec==="AAC-LC"?"CarPlay AAC-LC · 48 kHz stereo · Browser decode":
        stats.codec==="AAC unavailable"?"AAC unavailable · Reconnect CarPlay audio":
        "CarPlay PCM · "+stats.sourceRate/1000+" kHz ("+stats.origin+") · "+stats.bits+"-bit "+(stats.channels===6?"5.1":"stereo");
      const timing=(stats.channels===6 || stats.codec==="AAC-LC") && Number.isFinite(stats.leadMs)
        ?" · Buffer "+stats.leadMs+" ms · Gaps "+stats.underruns:"";
      if(input.textContent!==description+timing)input.textContent=description+timing;
    }
  }
  refreshRate();
  const timer=setInterval(refreshRate,500);
  release=()=>clearInterval(timer);
}
function showAudioOutput(){
  const info=$("#audio-output-info");
  const out=frame.contentWindow.carAudioOutput;
  info.hidden=!out || nativePlayer()?.selection!=="link";
  if(out)info.textContent="Browser output · "+out.channels+" channels at "+out.rate/1000+
    " kHz · "+out.maxChannels+" channels available";
}
frame.onload=()=>{
  watch?.disconnect();
  if(!player()) return;
  frame.contentWindow.addEventListener("cast-init",update);
  frame.contentWindow.addEventListener("car-audio-output",showAudioOutput);
  showAudioOutput();
  gear.disabled=false;
  frame.contentDocument.addEventListener("click",event=>{
    if(event.target.id==="mirror-tap") toggleOverlay();
  });
  watch=new MutationObserver(update);
  watch.observe(frame.contentDocument.getElementById("app"),{subtree:true,childList:true,
    attributes:true,attributeFilter:["data-name","data-mode","data-return"]});
  frame.contentWindow.addEventListener("pagehide",()=>{
    returnCar.hidden=true;
    hideOverlay();
    gear.hidden=receiverSwitch.hidden=true;
    watch.disconnect();unmount();dialog.close();
  },{once:true});
  update();
};
function startPlayer(){
  const url=new URL(location.href);
  if(url.hash==="#dlna" && window.top===window && !document.referrer){
    pendingCast="dlna";
    localStorage.setItem("connection_type","link");
  }
  if(!url.searchParams.has("design")){
    url.searchParams.set("design",localStorage.getItem("cast.design")||"7");
    if(url.searchParams.get("design")==="7") {
      const saved=new URLSearchParams(localStorage.getItem("sim.tesla")||"");
      for(const [key,value] of Object.entries({model:"3",background:"night",paint:"silver"}))
        if(!url.searchParams.has(key)) url.searchParams.set(key,saved.get(key)||value);
      Object.assign(carOptions,teslaOptions(url.searchParams));
    }
    history.replaceState(null,"",url);
  }
  frame.src="/cast-player.html"+url.search;
}
