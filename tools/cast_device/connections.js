// Log only known state names and dimensions. Never keep socket payloads.
function createConnectionHistory(){
  const key="ownice.connection.v1",limit=96;
  const names=new Set(["Waiting","Authenticating","Waiting for phone","Starting","Started","Failed",
    "Session ended","Resize","Video lost","Session changed","Control open","Control closed","Control timeout",
    "Audio open","Audio closed","Video open","Video closed","Decoder resync","Retry video",
    "Keep audio · retry video","No video · restart requested","Browser offline","Browser online",
    "Page opened","Display resumed","Display hidden","Control error","Audio error","Video error",
    "Cast offline","Cast ready","Layout unconfirmed","Playback error","Page error"]);
  const format=/^(Window|Stream|View) [1-9]\d{1,3}×[1-9]\d{1,3}$/;
  let events=[],saved=true,request=0,armed=0,latest=[],active=false;
  const message=$("#log-state"),button=$("#log-clear");
  try{
    const old=JSON.parse(localStorage.getItem(key)||"[]");
    if(Array.isArray(old)) events=old.filter(x=>Array.isArray(x)&&Number.isSafeInteger(x[0])&&
      (names.has(x[1])||format.test(x[1]))).slice(-limit);
  }catch{saved=false}
  function store(){
    try{localStorage.setItem(key,JSON.stringify(events));saved=true}catch{saved=false}
  }
  function note(value){
    if(!names.has(value)&&!format.test(value))return;
    const now=Date.now();
    if(events.at(-1)?.[1]===value && now-events.at(-1)[0]<5000)return;
    events.push([now,value]);
    if(events.length>limit)events.shift();
    store();
    if(active)display();
  }
  function render(node,lines){
    node.replaceChildren(...lines.map(([time,text,warn])=>{
      const row=document.createElement("div"),label=document.createElement("small");
      label.textContent=time;
      if(warn)row.className="log-warn";
      row.append(label,document.createTextNode(text));return row;
    }));
    if(!lines.length)node.textContent="No entries";
    scrollbar.refresh();
  }
  function display(){
    render($("#display-log"),events.slice().reverse().map(([at,name])=>[
      new Date(at).toLocaleString(),name,/error|closed|lost|timeout|offline|failed|unconfirmed/i.test(name)]));
  }
  function parse(text){
    const lines=[];
    for(const line of text.trim().split("\n").slice(-64)){
      if(!/^[0-9a-f]{8} \d+ [012] [01] [01] (-1|0|1) \d+ -?\d+( [0-9a-f]{1,8}){3} (-|[0-9]{1,3})$/.test(line))continue;
      const [id,t,bt,link,sender,ap,ch,n,w,h,a,exit]=line.split(" ");
      const area=parseInt(a,16);
      const summary=["Wi-Fi "+(ap==="1"?"on · ch "+ch:ap==="0"?"off":"unknown")+
        (+n>=0?" · "+n+" joined":""),"Bluetooth "+["stopped","starting","ready"][bt],
        "CarPlay service "+(+link?"up":"down"),"Player service "+(+sender?"up":"down")];
      if(parseInt(w,16))summary.push(parseInt(w,16)+"×"+parseInt(h,16));
      if(area>=320 && area<=4096)summary.push("Side "+area+" px");
      if(exit!=="-")summary.push(+exit?"Receiver exited · code "+exit:"Receiver stopped cleanly");
      lines.push(["Boot "+id.slice(0,4)+" · +"+Math.floor(t/60)+"m "+t%60+"s",
        summary.join(" · "),bt!=="2"||!+sender||!+link||ap==="0"||+exit>0]);
    }
    return lines.reverse();
  }
  async function refresh(){
    const id=++request;
    display();
    message.textContent="Reading adapter…";
    try{
      const res=await fetch("/connection-history.txt",{cache:"no-store",signal:AbortSignal.timeout(4000)});
      if(!res.ok)throw Error();
      const text=await res.text();
      if(id!==request)return;
      const parsed=parse(text);
      if(text.trim()&&!parsed.length)throw Error();
      latest=parsed;
      message.textContent=saved?"Adapter history loaded.":"Browser storage unavailable. Display history is temporary.";
    }catch{
      if(id!==request)return;
      message.textContent="Adapter history unavailable. Showing cached entries only.";
    }
    render($("#box-log"),latest);
  }
  $("#log-refresh").onclick=refresh;
  button.onclick=async()=>{
    if(!armed){
      button.textContent="Confirm clear";
      message.textContent="Erase the adapter history and this display’s entries?";
      armed=setTimeout(disarm,6000);
      return;
    }
    disarm();button.disabled=true;$("#log-refresh").disabled=true;
    ++request;
    events=[];store();display();
    message.textContent="Clearing adapter history…";
    try{
      await network.clearConnections();
      latest=[];render($("#box-log"),latest);
      message.textContent=saved?"History cleared.":"Adapter cleared. Browser storage unavailable.";
    }catch{
      message.textContent="Adapter clear unconfirmed. Connect to adapter Wi-Fi and refresh.";
    }finally{button.disabled=false;$("#log-refresh").disabled=false}
  };
  function disarm(){clearTimeout(armed);armed=0;button.textContent="Clear logs"}
  let resize;
  function size(){
    clearTimeout(resize);
    resize=setTimeout(()=>note("Window "+innerWidth+"×"+innerHeight),450);
  }
  window.addEventListener("resize",size);
  window.addEventListener("offline",()=>note("Browser offline"));
  window.addEventListener("online",()=>note("Browser online"));
  window.addEventListener("error",()=>note("Page error"));
  document.addEventListener("visibilitychange",()=>note(document.hidden?"Display hidden":"Display resumed"));
  note("Page opened");size();
  return {note,open(){
    active=true;refresh();
    return ()=>{active=false;disarm();request++};
  }};
}
const historyPanel=createConnectionHistory();
window.connectionNote=historyPanel.note;
