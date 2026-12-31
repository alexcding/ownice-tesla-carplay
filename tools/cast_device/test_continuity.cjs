// Offline assertions on the exact packaged focus and recovery branches.
// No browser, player connection or simulated audio.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {createHash}=require("node:crypto");
const integrated=process.argv[3]==="--integrated";
const read=name=>execFileSync("unzip",["-p",integrated||name==="cast.html"?process.argv[2]:process.argv[3]||process.argv[2],"payload/"+name],{encoding:"utf8"});
const main=read("cast-main.js"),settings=read("cast-settings.js"),page=read("cast-player.html"),home=read("cast.html");
for(const [name,data] of [["cast-main.js",main],["cast-settings.js",settings]]){
  const tag=createHash("sha256").update(data).digest("hex").slice(0,12);
  assert.ok(page.includes(name+"?v="+tag));
}
function section(src,from,to){
  const start=src.indexOf(from),end=src.indexOf(to,start);
  assert.ok(start>=0 && end>start,from);
  return src.slice(start,end);
}
const focus=section(main,"__zq.atHome=()=>","function au(");
const resume=section(main,"function Sf(){if(Me.value","Qe=1e4,");
const commands=[];
const homeButton=new Function("He",`
  const Me={value:true},g={value:4},V={value:"link"},ft={CARPLAY_WIRELESS:5},gs=5,
    re={LINK:"link"},Se={STARTED:4},me={REQUEST_VIDEO_FOCUS:5},__zq={note(){}};
  ${focus}
  ${resume}}
  return {Xn,Sf};
`)(m=>commands.push(m.video_focus_request));
homeButton.Xn(true);
assert.deepEqual(commands,[]);
homeButton.Xn(false);
homeButton.Sf();
assert.deepEqual(commands,[1,0]);
assert.ok(settings.includes("ctrl.state !== 4 || window.__zq.atHome?.()) return;"));
const guard=section(settings,"    if (window.readAudioRate?.()","    lastKick = now;");
const events=[];
const recover=new Function("send",`
  let protectedSession=0,audioUntil=0;
  const sock={worker:{postMessage:send}},nextSocket=1;
  return (now,rate,starts)=>{
    const ctrl={starts},window={readAudioRate:()=>rate,__zq:{note(){}}};
    ${guard}
    send({id:"restart"});
  };
`)(e=>events.push(e.id));
recover(8100,0,1);
recover(16000,6918,1);
recover(17000,null,1);
assert.deepEqual(events,["RetryVideo"]);
recover(21000,null,1);
recover(40000,6918,2);
assert.deepEqual(events,["RetryVideo","restart","RetryVideo"]);
if(integrated){
  assert.ok(main.includes("window.carAudioOnPhone=_.is_use_phone_audio===1;"));
  console.log("Integrated focus, explicit return, live audio protection, silent recovery and cache tags passed.");
  process.exit(0);
}
const checks=section(home,"function attachAudioChecks(","\nattachAudioChecks(");
assert.doesNotMatch(checks,/location\.|window.open\(|history\.|fetch\(/);
assert.doesNotMatch(section(checks,"  run.onclick=","  outputs.onclick="),/new AudioContext\(/);
assert.equal((main.match(/closest\?\.\("#audio-check"\)/g)||[]).length,2);
for(const [,id] of checks.matchAll(/\$\("#(ac-[a-z-]+)"\)/g))assert.ok(home.includes('id="'+id+'"'),id);
console.log("Focus, explicit return, live audio protection, silent recovery, diagnostics and cache tags passed.");
