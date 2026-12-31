// Exercise the packaged service picker without opening a second session on the box.
const assert=require("node:assert/strict"),fs=require("node:fs");
const html=fs.readFileSync(process.argv[2],"utf8");
assert.doesNotMatch(html,/T3 Music|ownice-music|music-settings|music-toggle|music\.active|openMusic|19443\/music|createAudioRate\(/);
assert.ok(html.indexOf('id="carplay-audio"')>0 && html.indexOf('id="cast-settings"')>html.indexOf('id="carplay-audio"'));
assert.match(html,/Wireless projection[\s\S]*Video casting[\s\S]*id="cast-resolution"/);
let network=fs.readFileSync(__dirname+"/network.js","utf8");
if(!html.includes(network)){
  // Test archived builds only with their own pinned network script.
  const start=html.indexOf("// Do not contact the local service");
  const diagnostic=html.indexOf("// Only the fixed event names",start);
  const end=diagnostic>=0?diagnostic:html.indexOf("startPlayer();</script>",start);
  const history=html.indexOf("// Log only known state names",start);
  network=html.slice(start,history>=0?history:end).trimEnd()+"\n";
  const digest=require("node:crypto").createHash("sha256").update(network).digest("hex");
  if(history>=0 && !network.includes("pin.nva")){
    assert.ok([
      "f0591bd7bd3cf4ac590a071ed9a7acfbecaac122792c6728d74cc39eecd37bb9", // standard DLNA
      "43ac48bc82b86d795b327f2ec95362907b49fa5d9c1b7fb6fcefd8f194220826"  // wake recovery
    ].includes(digest),digest);
  }else assert.equal(digest,history>=0?
    "8bc6cdbda77e7d5211a18f96a129c0c50e720f7e4cb14a95b1b578a4d0200908":
    "86599897d25cd59379de2ad7d25cc84dafcb9bec4381ec08d8356b4184ce9af5");
}
const start=html.indexOf("function update(){\n  const active=player();");
assert.ok(start>0);
const update=html.slice(start,html.indexOf("async function chooseService(",start));
const nodes={};
const $=key=>nodes[key]??={style:{},classList:{toggle(){}},dataset:{},append(){}};
const options=[...html.matchAll(/<option value="(off|dlna|auto|cast|youtube|miracast)"([^>]*)>/g)]
  .map(([,value,attrs])=>({value,disabled:attrs.includes("disabled")}));
const selection={options,selectedOptions:[options[0]],querySelector:q=>options.find(o=>q==='[value="'+o.value+'"]')};
const choose=Function(network.slice(network.indexOf("  function currentLeaf"),network.indexOf("  function retryDiscovery"))+";return currentLeaf")();
const pins={sha256:"a".repeat(64),expires:10000000,windows:[{sha256:"b".repeat(64),expires:10000000+12*86400}]};
assert.equal(choose(pins,pins.expires-1),pins);
assert.equal(choose(pins,pins.expires),pins.windows[0]);
assert.equal(choose(pins,pins.windows[0].expires),undefined);
const calls=[];
let response="404 page not found";
const fetch=async path=>{calls.push(path);return {ok:true,json:async()=>JSON.parse(response)}};
$("#cast-status").textContent="Offline";
const api=Function("$","selection","fetch",`
  const window={isSecureContext:true,WebTransport:true,addEventListener(){}},location={hostname:"www.zbox.link"};
  const document={createElement:()=>$("stage")},frame={contentWindow:{castWireless:16},contentDocument:{querySelector(){}}};
  const native={mode:"home",selection:"link"},player=()=>native,nativePlayer=player,casting=()=>false;
  const picker=$("#receiver-picker"),closeCast={},returnCar={},gear=$("#gear"),receiverSwitch=$("#switch"),
    dialog={},modes=[],hideOverlay=()=>{},changing=false,localMode="",pendingCast="";
  ${update}
  ${network}
  return {update,native,picker,network};
`)($,selection,fetch);
(async()=>{
  await new Promise(resolve=>setImmediate(resolve));
  api.update();
  assert.equal(api.picker.hidden,false);
  assert.equal(selection.disabled,true);
  assert.equal($("#cast-status").textContent,"Offline");
  assert.equal($("#cast-connect").textContent,"Check again");
  api.native.selection="airPlay";api.update();
  assert.equal($("#cast-settings").hidden,true);
  api.native.selection="link";api.update();
  assert.equal($("#cast-settings").hidden,false);
  response=JSON.stringify({sha256:"a".repeat(64),expires:Math.floor(Date.now()/1000)+600,unified:true,youtube:true});
  await $("#cast-connect").onclick();
  assert.deepEqual(calls,["/cast-dlna.json","/cast-dlna.json"]);
  assert.equal(selection.disabled,false);
  for(const key of ["dlna","auto","cast","youtube"])assert.ok(api.network.available(key));
  assert.equal(api.network.available("miracast"),false);
  console.log("Receiver controls, offline retry, AirPlay exclusion and service discovery passed");
})().catch(e=>{console.error(e);process.exitCode=1});
