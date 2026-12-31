// Only the fixed event names and integer values defined below leave this tab.
const probeViews=["Page opened","Page reloaded","Player loaded","Player hidden","Home shown",
  "Player shown","Home focus","Phone focus","Return tapped","INIT","Waiting","Authenticating",
  "Waiting for phone","Starting","Started","Failed","Session ended","Resize","Video lost",
  "Control open","Control closed","Video open","Video closed","Audio open","Audio closed",
  "Decoder resync","Retry video","Keep audio · retry video","No video · restart requested","Diagnostics opened"];
const mediaPaths=["wav","flac","mp4","mse","bridge","worklet"];
const formatNames=["pcm","flac","alac"];
const probeOutcomes=["No","24-bit","Changed","Rate","Length","Silent","Error","Timeout","Stopped","Skipped"];
const probeErrors=["NotSupportedError","IndexSizeError","InvalidStateError","NotAllowedError","TypeError","EncodingError","AbortError","SecurityError","RangeError"];
const probeLog=(()=>{
  const field=$("#ac-saved"),key="ownice.audio.field.v2",legacy="ownice.audio.pendingEvents.v1";
  const Chromium=Number(navigator.userAgent.match(/(?:Chrome|Chromium)\/(\d+)/)?.[1]||0);
  const kinds=["view","audio","codec","output","format","format-start","play","result","heard",
    "worklet","bridge","sweep","interrupted","media-info","error"];
  const supported=location.origin==="https://www.zbox.link" && window.WebTransport && window.TextDecoderStream;
  const toggle=$("#ac-backup-toggle"),backup=$("#ac-backup");
  let history=[],queue=[],connection,sending=false,alarm,blocked=false,saved=0,failures=0;
  let durable=false,session=false,stage="Recorder",reason="",trimmed=false;
  // Keep only the fixed numeric schema, even when importing a previous tab's queue.
  function read(storage,name){
    try{
      const data=JSON.parse(window[storage].getItem(name));
      if(Array.isArray(data))return data.slice(-512).filter(e=>e && kinds.includes(e.Kind) &&
        Number.isInteger(e.At) && e.At>=1700000000000 && e.At<=2500000000000 &&
        Number.isInteger(e.Chromium) && e.Chromium>=0 && e.Chromium<=999 &&
        Array.isArray(e.Values) && e.Values.length<=16 && e.Values.every(n=>n===(n|0)))
        .map(({At,Chromium,Kind,Values,sent})=>({At,Chromium,Kind,Values,sent:name===key && sent===true}));
    }catch{}
    return [];
  }
  const wire=({At,Chromium,Kind,Values})=>({At,Chromium,Kind,Values});
  const id=e=>JSON.stringify(wire(e));
  function merge(events){
    const byID=new Map(history.map(e=>[id(e),e]));
    for(const e of events){
      const prior=byID.get(id(e));
      if(!prior)history.push(e);
      else if(e.sent)prior.sent=true;
    }
    if(history.length>512){
      history.sort((a,b)=>Number(a.sent===false)-Number(b.sent===false)||a.At-b.At);
      if(history.slice(0,-512).some(e=>!e.sent))trimmed=true;
      history=history.slice(-512);
    }
    queue=history.filter(e=>!e.sent);
  }
  merge(read("localStorage",key));
  merge(read("sessionStorage",legacy));
  function persist(){
    durable=session=false;
    try{
      localStorage.setItem(key,JSON.stringify(history));
      durable=true;
    }catch{}
    try{
      if(durable)sessionStorage.removeItem(legacy);
      else{sessionStorage.setItem(legacy,JSON.stringify(queue.map(wire)));session=true}
    }catch{}
  }
  function describe(e){
    const [a,b,c,d,f]=e.Values;
    switch(e.Kind){
      case "format":return [a/1000+" kHz",b+"ch",formatNames[c]?.toUpperCase(),d?"file":"stream",probeOutcomes[f]||"Error"].join(" ");
      case "output":return a/1000+" kHz · max "+b+"ch · "+c+" → "+d+"ch"+(f?" rejected":"");
      case "codec":return a+"ch "+["PCM","FLAC","MP4 FLAC","ALAC","AAC","Opus","AC-3","E-AC-3","E-AC-3 spatial","AC-4","APAC"][b]+
        " · "+[c,d,f].map(i=>["no","yes","maybe","probably","?","—"][i]).join("/");
      case "heard":return mediaPaths[a]+" "+b+"ch · "+["Separate","Mixed","Missing"][c];
      case "audio":return a+" kbps · "+b+"ch "+c+" bit → "+f+"ch";
      case "view":case "format-start":return "";
      default:return e.Kind+" · "+e.Values.join(" ");
    }
  }
  function draw(){
    if(backup.hidden)return;
    const rows=[];
    for(const e of history.slice().sort((a,b)=>b.At-a.At)){
      const line=describe(e);
      if(line)rows.push(new Date(e.At).toISOString().slice(5,16).replace("T"," ")+" "+line);
    }
    backup.textContent=rows.length?"UTC · Codec order HTML / MSE / decode\n"+rows.join("\n"):"No test results on this display yet.";
  }
  toggle.onclick=()=>{
    backup.hidden=!backup.hidden;
    toggle.setAttribute("aria-expanded",String(!backup.hidden));
    draw();scrollbar.refresh();
  };
  function status(){
    field.dataset.pending=String(!!queue.length || trimmed);
    const local=durable?"Saved on display":session?"This tab only":"Memory only";
    const state=!supported?"WebTransport unavailable":reason||"Saving on adapter…";
    field.textContent=(queue.length?local+" · "+queue.length+" pending\n"+state:
      "Saved on adapter · "+saved+" events"+(durable?" · Display copy saved":""))+
      (trimmed?"\nOlder unsent events dropped at 512":"");
    draw();
  }
  function schedule(ms){
    if(supported && !blocked && !sending && !alarm && queue.length)alarm=setTimeout(flush,ms);
  }
  function disconnect(){
    try{connection?.link.close()}catch{}
    connection=null;
  }
  async function open(){
    stage="Recorder startup";
    const res=await fetch("/zq-audio-log.json",{cache:"no-store",signal:AbortSignal.timeout(4000)});
    if(!res.ok)throw Error();
    const info=await res.json();
    stage="Recorder certificate or clock";
    if(!/^[a-f0-9]{64}$/.test(info.sha256) || info.expires*1000<=Date.now())throw Error();
    const value=Uint8Array.from(info.sha256.match(/../g),x=>parseInt(x,16));
    const host=failures%2?"www.zbox.link":"3.3.3.3";
    stage="WebTransport "+host;
    const link=new WebTransport("https://"+host+":19449/audio-log",{serverCertificateHashes:[{algorithm:"sha-256",value}]});
    const c=connection={link};
    link.closed.catch(()=>{}).finally(()=>{if(connection===c)connection=null});
    await link.ready;
    const stream=await link.createBidirectionalStream();
    c.write=stream.writable.getWriter();
    c.read=stream.readable.pipeThrough(new TextDecoderStream()).getReader();
    return c;
  }
  async function upload(batch){
    const c=connection || await open();
    stage="Adapter acknowledgement";
    await c.write.write(new TextEncoder().encode(JSON.stringify(batch.map(wire))+"\n"));
    let ack="";
    while(!ack.includes("\n")){
      const chunk=await c.read.read();
      if(chunk.done || ack.length>32)throw Error();
      ack+=chunk.value;
    }
    return ack.trim();
  }
  async function flush(){
    alarm=null;
    if(blocked || sending || !queue.length)return;
    sending=true;
    let wait=550,timer;
    const batch=queue.slice(0,16);
    try{
      const ack=await Promise.race([upload(batch),new Promise((_,reject)=>{timer=setTimeout(reject,9000)})]);
      if(ack==="saved"){
        failures=0;saved+=batch.length;reason="";
        for(const e of batch)e.sent=true;
        merge(read("localStorage",key));persist();
      }else if(ack==="full"){
        blocked=true;reason="Adapter log full";disconnect();
      }else if(ack!=="wait"){stage="Adapter write "+(ack==="invalid"?"rejected":"failed");throw Error()}
    }catch{
      disconnect();wait=Math.min(15000,1500*2**Math.min(failures++,4));
      reason=stage+" · retrying";
    }finally{clearTimeout(timer);sending=false;status();schedule(wait)}
  }
  window.addEventListener("online",()=>schedule(50));
  window.addEventListener("pageshow",()=>schedule(50));
  window.addEventListener("pagehide",disconnect);
  function record(Kind,...values){
    const event={At:Date.now(),Chromium,Kind,Values:values.map(x=>Number.isFinite(x)?Math.round(x)|0:-1),sent:false};
    history.push(event);
    merge(read("localStorage",key));
    persist();status();schedule(150);
  }
  let active=false,at=0;
  setInterval(()=>{
    const w=frame.contentWindow;
    const rate=w?.readAudioRate?.();
    if((rate!=null)===active && (!active || Date.now()-at<20000))return;
    active=rate!=null;at=Date.now();
    const a=w.carAudioStats,o=w.carAudioOutput;
    record("audio",rate,a?.channels,a?.bits,a?.sourceRate,o?.channels,o?.maxChannels,o?.rate,
      a?.leadMs,a?.underruns,a?.resets,w.__zq?.kicks,w.__zq?.pictureRequests);
  },1500);
  return record;
})();
