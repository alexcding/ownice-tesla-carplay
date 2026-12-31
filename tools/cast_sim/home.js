// The archived player compares the saved value literally. Its translation
// fallback can display English for "en-US" without selecting the EN button.
function ensurePlayerLanguage(storage) {
  const lang=storage.getItem("Lang");
  if(!["en","zh","ko","tw"].includes(lang)) storage.setItem("Lang","en");
}
if(location.pathname==="/player.html") ensurePlayerLanguage(localStorage);

// The simulator and the scrollable cards use the same local clock.
const requestedTheme=Number(new URLSearchParams(location.search).get("design"));
const ripple='<div class="ripple" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>'+
  '<h1>Ready to connect</h1><p>Waiting for your phone</p>';
const daybreak='<div class="hills"><i></i><i></i><i></i><i></i></div>'+
  '<div class="today"></div><div class="clock"></div><div class="waiting">Waiting for your phone</div>';

function localLight(hour) {
  // Fixed local hours avoid location access. Ease the edges of each transition.
  const ease=x=>x*x*(3-2*x);
  const clamp=x=>Math.max(0,Math.min(1,x));
  const light=ease(clamp(Math.min(hour-5,20-hour)/3));
  const warmth=ease(clamp(1-Math.min(Math.abs(hour-7),Math.abs(hour-18))/2.5));
  const arc=Math.sin(Math.PI*clamp((hour-5)/15));
  return {light,warmth,arc};
}
function homeClock(now=new Date()) {
  const root=document.documentElement;
  const hour=now.getHours()+now.getMinutes()/60;
  const {light,warmth,arc}=localLight(hour);
  root.style.setProperty("--light",(light*100).toFixed(2)+"%");
  root.style.setProperty("--day-factor",light.toFixed(5));
  root.style.setProperty("--warmth",(warmth*100).toFixed(2)+"%");
  root.style.setProperty("--elevation",arc.toFixed(4));
  root.style.setProperty("--azimuth",(Math.cos((hour-6)*Math.PI/12)).toFixed(4));
  root.dataset.sky=light>=.5?"day":"night";
  const time=document.querySelector(".sim-art .clock");
  if(!time) return;
  const clockText=now.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}).replace(/\s*[AP]M/,"");
  const dateText=now.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"});
  if(time.textContent!==clockText) time.textContent=clockText;
  if(time.previousElementSibling.textContent!==dateText) time.previousElementSibling.textContent=dateText;
}


let timer;
function refreshWallpaper() {
  clearTimeout(timer);
  if(document.hidden) return;
  const now=new Date();
  homeClock(now);
  timer=setTimeout(refreshWallpaper,60000-now.getSeconds()*1000-now.getMilliseconds()+30);
}
document.addEventListener("visibilitychange",refreshWallpaper);
window.addEventListener("pageshow",refreshWallpaper);

const carPlayIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">'+
  '<rect x="2" y="4" width="20" height="16" rx="4"/><path d="M10 9v6l5-3Z" fill="currentColor"/></svg>';
const protocols=[["airplay","AirPlay"],["miracast","Miracast"],["cast","Chromecast"],["dlna","DLNA"]];
function setHomeDesign(id,car=savedTeslaOptions()) {
  const scene=id===1?ripple:id===4?daybreak:id===7?teslaScene(car):null;
  if(!scene) return false;
  const art=document.querySelector(".sim-art");
  const name=document.getElementById("sim-name")?.textContent;
  document.documentElement.dataset.home=id!==7?id:car.background==="night"?8:car.model==="y"?10:7;
  window.simScene='<div class="sim-bar"><button type="button" id="sim-car" aria-label="Start CarPlay" aria-describedby="sim-name">'+
    carPlayIcon+'CarPlay<span id="sim-name">Tesla Cast</span></button></div>'+scene;
  if(art) {
    art.innerHTML=window.simScene;
    if(name) art.querySelector("#sim-name").textContent=name;
  }
  refreshWallpaper();
  return true;
}
if(!setHomeDesign([8,9,10].includes(requestedTheme)?7:requestedTheme)) setHomeDesign(requestedTheme ? 4 : 1);

// The guest owns the configuration. The parent only gets the settings and
// read-only identifiers, never the private player token.
function mountReceiverSettings(headers,select) {
  const approval=document.createElement("dialog");
  approval.id="sim-approval";
  approval.setAttribute("aria-labelledby","incoming-title");
  approval.innerHTML='<h2 id="incoming-title"></h2><button>Decline</button><button>Allow</button>';
  document.body.append(approval);
  let settings,request,timer;
  // Home is rebuilt after a theme change or a return from projection.
  // Bind once to the live document, never to the wallpaper previews.
  document.addEventListener("click",event=>{
    if(event.target.closest("#sim-car") && window.sim.mode==="home" && !approval.open) select("car");
  });
  const protocol=source=>["alac16","alac24","aace","pcm","audio"].includes(source)?"airplay":source;
  function enabled(source) {return source==="home" || source==="car" || !!settings?.[protocol(source)]}
  let lastClock;
  function sync() {
    const name=document.getElementById("sim-name");
    if(name && settings && name.textContent!==settings.name) name.textContent=settings.name;
    // Vue can rebuild Home between minute ticks.
    const clock=document.querySelector(".sim-art .clock");
    if(clock && clock!==lastClock) {
      lastClock=clock;
      homeClock();
    }
  }
  new MutationObserver(sync).observe(document.getElementById("app")||document.body,{childList:true,subtree:true});
  sync();
  function dismiss() {
    clearTimeout(timer);
    request=null;
    approval.close();
  }
  approval.oncancel=dismiss;
  approval.firstElementChild.nextElementSibling.onclick=dismiss;
  approval.lastElementChild.onclick=()=>{
    const source=request;
    dismiss();
    if(source && enabled(source)) select(source);
  };
  async function configure(input) {
    const response=await fetch("http://127.0.0.1:"+(Number(location.port)-3)+"/receiver",
      input?{headers,method:"POST",body:JSON.stringify(input)}:{headers});
    if(!response.ok) throw Error("Settings unavailable");
    const result=await response.json();
    settings=result.settings;
    sync();
    return result;
  }
  const ready=configure().catch(()=>null);
  return {ready,configure,enabled,dismiss,incoming(source,mode){
    dismiss();
    if(source==="stop") return select("stop");
    if(!enabled(source) || source===mode) return;
    window.dispatchEvent(new Event("incoming-cast"));
    if(!settings.approval && (settings.automatic || mode==="home")) return select(source);
    const label=protocols.find(([key])=>key===protocol(source))?.[1];
    approval.querySelector("h2").textContent="Allow "+label+" to play?";
    request=source;
    approval.showModal();
    timer=setTimeout(dismiss,15000);
  }};
}
