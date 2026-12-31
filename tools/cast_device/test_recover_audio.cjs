// Deterministic lifecycle checks for the functions embedded in the package.
const fs=require("node:fs"),assert=require("node:assert/strict");
const code=fs.readFileSync(__dirname+"/recover_audio.js","utf8");
assert.ok(fs.readFileSync(process.argv[2],"utf8").includes(code));
const api=Function(`
  const window={carAudioOnPhone:false},document={hidden:false},lt={OPEN:1,CLOSED:3},V={value:1},re={LINK:1},Se={STARTED:4},g={value:4};
  let e={readyState:1},t=null,f=false,now=500,route="receiver",calls=[],timers=[];
  const performance={now:()=>now},localStorage={getItem:()=>route},setTimeout=(fn,delay)=>timers.push([fn,delay]);
  const Zo=()=>calls.push("open"),Mt=()=>calls.push("close"),carPCM={prime:()=>calls.push("prime")};
  ${code}
  return {window,document,V,g,calls,timers,retryAudio,advance(){now+=7000},phone(){route="phone"},reconnected(){t={readyState:1}}};
`)();
api.retryAudio();api.retryAudio();
assert.equal(api.timers.length,1);
assert.equal(api.timers[0][1],350);
api.timers.shift()[0]();
assert.deepEqual(api.calls,["open"]);
api.advance();api.retryAudio();api.reconnected();api.timers.shift()[0]();
assert.equal(api.calls.length,1);
api.document.hidden=true;
assert.equal(api.window.reconnectCarAudio(),false);
api.document.hidden=false;
assert.equal(api.window.reconnectCarAudio(),true);
assert.deepEqual(api.calls,["open","close","open","prime"]);
api.phone();
assert.equal(api.window.reconnectCarAudio(),true);
api.window.carAudioOnPhone=true;
api.advance();api.retryAudio();
assert.equal(api.timers.length,0);
assert.equal(api.window.reconnectCarAudio(),false);
console.log("Bounded retry, already connected, hidden display, manual audio-only recovery and phone routing passed");
