// Exercise the command loop and the overlay handler with both old and new wire formats.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const src=fs.readFileSync(process.argv[2]||__dirname+"/network.js","utf8");
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const create=Function("localMode","document","AudioContext","deny","performance","clock",`
  const stage={},sound={hidden:true},pin={},signal={aborted:false,addEventListener(){}};
  const setTimeout=clock?.setTimeout??(()=>1),clearTimeout=clock?.clearTimeout??(()=>{});
  ${section("function createReceiverOutput()","const receiverOutput=")}
  const receiverOutput=createReceiverOutput();
  let active;
  function toggleOverlay(){}
  function show(){clock?.show()}
  function hide(){active=null}
  async function waitFor(video){
    await Promise.resolve();
    if(video.src==="broken"){
      video.error={code:4};
      throw Error("Unplayable source");
    }
    if(deny && video.crossOrigin==="anonymous"){
      video.error={code:4};
      throw Error("CORS denied");
    }
  }
  ${section("  stage.onclick=","  function show(")}
  ${section("  async function commands(","  async function mirrors(")}
  return {stage,sound,signal,commands,receiverOutput};
`);
async function check(mode,deny=false){
  let position=1,blocked=true,writes=0;
  let video,bindings=0,connected=0,nextFrame;
  const panel={hidden:true,querySelector(){return this}};
  const errorPanel={hidden:true};
  let notice;
  class Context {
    state="running";
    destination={};
    addEventListener(){}
    removeEventListener(){}
    createMediaElementSource(element){
      assert.equal(element.crossOrigin,"anonymous");
      bindings++;
      return {connect:dst=>{assert.equal(dst,this.destination);connected++},disconnect(){connected--}};
    }
  }
  const prototype={
    paused:true,duration:10,
    requestVideoFrameCallback(fn){nextFrame=fn;return 1},
    cancelVideoFrameCallback(){nextFrame=null},
    get currentTime(){return position},
    set currentTime(n){
      if(!Number.isFinite(n))throw TypeError();
      writes++;
      // The first jump is clamped once. A second target stays unavailable.
      position=n===7 && writes===1 || n===8?3:n;
    },
    async play(){
      if(blocked&&!this.muted){blocked=false;throw {name:"NotAllowedError"}}
      this.paused=false;
    },
    pause(){this.paused=true},
    setAttribute(k,v){this[k]=v;if(k==="aria-label")video=this},load(){this.error=null},removeAttribute(){},remove(){}
  };
  let created=0;
  const {commands,stage,sound,signal,receiverOutput}=create(mode,{
    getElementById:key=>key==="cast-error"?errorPanel:panel,
    body:{append(el){notice=el}},
    createElement:tag=>{if(tag==="div")return {style:{},setAttribute(){}};created++;return Object.create(prototype)}
  },Context,deny,performance);
  const actions=[
    ["load"],["seek",0],["seek",1],["seek"],["play"],
    ["volume",50],["audio",1],["audio",0],["load",0,"broken"],["play"],
    ["mute",1],["audio",1],["mute",0],["seek",7],["seek",8],["status"],
    ["seek",2],["seek",2],["reject"],["stop"],["load"],["play"]
  ];
  let i=0;
  await commands(async(path,options)=>{
    const [action,time,source]=actions[i];
    if(!options){writes=0;return {json:async()=>({id:i,action,time,url:action==="reject"?"port":source,backup:source?"alternate":undefined})}}
    const ack=JSON.parse(options.body);
    if(source){
      assert.equal(ack.backup,true);
      assert.equal(video.src,"alternate");
      assert.equal(ack.state,"PAUSED");
    }
    const missed=action==="seek" && time===8;
    assert.equal(ack.state==="ERROR",missed);
    assert.equal(connected,deny||action==="stop"?0:1);
    assert.equal(receiverOutput.casting,connected===1);
    if(action==="reject"){
      assert.equal(ack.state,"PLAYING");
      assert.match(notice.textContent,/unsupported port/);
      assert.equal(errorPanel.hidden,false);
    }
    if(action==="load" && notice)assert.ok(notice.hidden && errorPanel.hidden);
    if(action==="seek" && time>=7)assert.equal(writes,2);
    if(action==="status"){
      assert.equal(ack.state,"PLAYING");
      assert.equal(ack.position,3);
    }
    if(action==="seek" && !missed){
      assert.equal(ack.position,time??0);
      assert.equal(ack.state,time>=2?"PLAYING":"PAUSED");
      if(time===2 && actions[i-1][1]===2){
        assert.equal(writes,0);
        assert.match(panel.textContent,/already there/);
        assert.match(panel.textContent,/frame 2\.0/);
        assert.equal(panel.hidden,false);
      }else{
        assert.ok(nextFrame);
        nextFrame(0,{mediaTime:position});
        nextFrame=null;
      }
    }
    if(action==="volume"){
      assert.equal(video.muted,true);
      assert.equal(sound.hidden,false);
      assert.equal(ack.mute,1);
    }
    if(action==="play" && !sound.hidden){
      assert.equal(video.muted,true);
    }else if(action==="play"){
      assert.equal(video.muted,false);
      assert.equal(video.volume,0.5);
    }
    if(action==="mute"){
      stage.onclick({target:video});
      assert.equal(video.muted,!!time);
      assert.equal(ack.mute,time);
    }
    if(action==="audio"){
      assert.equal(ack.mute,time);
      if(!sound.hidden){
        stage.onclick({target:sound});
        assert.equal(video.muted,false);
        assert.equal(sound.hidden,true);
      }
    }
    signal.aborted=++i===actions.length;
  },signal);
  assert.equal(created,2);
  assert.equal(bindings,deny?0:1);
}
async function startup(mode){
  let now=0,writes=0,position=0;
  const video={
    paused:true,duration:891,load(){position=0},removeAttribute(){},remove(){},setAttribute(){},
    get currentTime(){return position},
    set currentTime(value){writes++;position=value},
    async play(){this.paused=false},pause(){this.paused=true}
  };
  class Context{
    state="running";
    addEventListener(){}
    removeEventListener(){}
    createMediaElementSource(){return {connect(){},disconnect(){}}}
  }
  const {commands,signal}=create(mode,{
    createElement:()=>video,getElementById:()=>null
  },Context,false,{now:()=>now});
  const steps=[];
  const load=()=>steps.push(["load"],["play"]);
  const jump=(delay,from,to,repeat=false)=>steps.push(["seek",delay,from,to,repeat && mode!=="cast"]);
  load();
  jump(600,0.6,0);
  jump(1400,1.4,0,true);
  jump(1000,2.4,0,true);
  jump(120,2.52,352);
  jump(100,352.1,0);
  load();
  jump(400,0.4,0);
  jump(2000,2,0);
  load();
  jump(400,0.4,0);
  steps.push(["pause"]);
  jump(500,0.5,0);
  load();
  jump(200,0.2,0);
  for(let n=1;n<=7;n++)jump(1000,n,0,true);
  jump(1000,8,0);
  let i=0;
  await commands(async(path,options)=>{
    const [action,delay,from,time,repeat]=steps[i];
    if(!options){
      if(action==="seek"){now+=delay;position=from;writes=0}
      return {json:async()=>({action,time,id:i})};
    }
    const ack=JSON.parse(options.body);
    assert.notEqual(ack.state,"ERROR");
    if(action==="seek"){
      assert.equal(writes,repeat?0:1,mode+" startup step "+i);
      assert.equal(ack.position,repeat?from:time);
    }
    signal.aborted=++i===steps.length;
  },signal);
}
async function stalledPlay(mutedRetry){
  let expire,resolvePlay,timers=0,shown=0,attempts=0,removed=false;
  const clock={
    setTimeout(fn,ms){assert.ok(ms>0 && ms<5000);expire=fn;return ++timers},
    clearTimeout(){expire=null},show(){shown++}
  };
  const video={
    paused:true,load(){},removeAttribute(){},remove(){removed=true},setAttribute(){},
    pause(){this.paused=true},
    play(){
      attempts++;
      if(mutedRetry && !this.muted)return Promise.reject({name:"NotAllowedError"});
      this.paused=false;
      queueMicrotask(()=>expire());
      return new Promise(resolve=>{resolvePlay=resolve});
    }
  };
  class Context{
    state="running";
    addEventListener(){}
    removeEventListener(){}
    createMediaElementSource(){return {connect(){},disconnect(){}}}
  }
  const {commands,signal,receiverOutput}=create("dlna",{
    createElement:()=>video,getElementById:()=>null
  },Context,false,performance,clock);
  const actions=["load","play","stop"];
  let i=0;
  await commands(async(path,options)=>{
    if(!options)return {json:async()=>({id:i,action:actions[i]})};
    assert.equal(JSON.parse(options.body).state,["PAUSED","ERROR","IDLE"][i]);
    signal.aborted=++i===actions.length;
  },signal);
  assert.equal(timers,1);
  assert.equal(expire,null);
  assert.equal(attempts,mutedRetry?2:1);
  resolvePlay();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(video.paused && removed && !receiverOutput.casting);
  assert.equal(shown,0);
}
const deadlineTests=src.includes('Error("Playback timeout")')?[stalledPlay(false),stalledPlay(true)]:[];
if(!process.argv[2])assert.equal(deadlineTests.length,2);
Promise.all([...deadlineTests,check("dlna"),check("cast"),check("dlna",true),...["dlna","auto","cast"].map(startup)])
  .then(()=>console.log("Web Audio reuse, direct fallback, seek, startup repeats, autoplay, mute and volume passed"));
