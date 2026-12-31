// Check the installed player callbacks through the vendor touch serializer.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = path => readFileSync(path,'utf8');
const settings = read(process.argv[2] || 'build/multitouch/settings.js');
const main = read(process.argv[3] || 'build/carplay-audio/touch/installed-cast-main.js');
const au = main.match(/function au\(_,R,Q\)\{.*?\}\)\}/)[0];
for (const raw of [false,true]) {
  const events = {}, sent = [];
  const on = (k,v)=>events[k]=v;
  class Socket {
    addEventListener(k,v){this[k]=v}
    start(phone=5,state=4){this.message({data:JSON.stringify({message_id:11,phone_type:phone,session_state:state})})}
  }
  const window = {addEventListener:on,PointerEvent:class{},WebSocket:Socket,onpointerrawupdate:null};
  window.top=raw?window:{};
  const document = {addEventListener:on,documentElement:{},body:null};
  const c=vm.createContext({window,document,URL,location:{href:'https://box/cast-player.html'},
    navigator:{maxTouchPoints:5},localStorage:{getItem:()=>null},setInterval(){},
    performance:{now:()=>1,timeOrigin:10},me:{TOUCH_INPUT:8},He:m=>sent.push([m.touch_x,m.touch_y,m.is_touch_down])});
  vm.runInContext(settings,c);
  vm.runInContext(au+';window.__zq.touchSender(({x,y})=>({x:x*2,y:y*2}),au)',c);
  const ws=new window.WebSocket('wss://box:9002/');
  const target={closest:s=>s==='.player-box',setPointerCapture(){}};
  function fire(name,id=1,x=20,y=25,extra={}){
    events[name]({type:name,target,pointerId:id,pointerType:'touch',isPrimary:id===1,
      clientX:x,clientY:y,buttons:1,button:0,timeStamp:1,...extra});
  }
  const second=(x,y,on=1)=>[0x40000000+x*131072+40,0x40000000+y*131072+50,on];
  ws.start();
  fire('pointerdown');
  fire('pointerdown',2,120,125);
  assert.deepEqual(sent,[[40,50,1],second(120,125)]);
  fire('pointerdown',3);
  fire('pointermove',3);
  fire('pointerup',3);
  assert.equal(sent.length,2);
  fire(raw?'pointerrawupdate':'pointermove',2,150,155);
  if(raw)fire('pointermove',2,120,125);
  assert.deepEqual(sent.at(-1),second(150,155));
  fire('pointerup');
  fire('lostpointercapture');
  assert.deepEqual(sent.at(-1),second(150,155,0));
  fire('pointermove',1,21,25);
  fire('pointerdown',4);
  assert.deepEqual(sent.at(-1),second(150,155));
  fire('pointercancel',2,0,0);
  assert.deepEqual(sent.at(-1),[0x40000000+150*131072+40,155*131072+50,1]);
  fire('pointerup',4);
  assert.equal(sent.at(-1)[2],0);
  for(const event of ['resize','blur','pagehide','visibilitychange']){
    sent.length=0;
    fire('pointerdown');fire('pointerdown',2,150,155);
    document.hidden=true;
    fire(event,1,0,0,{isTrusted:true});
    fire('pointerup');fire('pointerup',2);
    assert.deepEqual(sent[2],[0x40000000+150*131072+40,155*131072+50,0]);
    assert.equal(sent.length,3);
    document.hidden=false;
  }
  sent.length=0;
  ws.start(7);
  fire('pointerdown');fire('pointerdown',2);fire('pointerup',2);fire('pointerup');
  assert.deepEqual(sent,[[40,50,1],[40,50,0]]);
  ws.start();
  fire('pointerdown');fire('pointerdown',2);
  ws.close();
  fire('pointerdown');
  assert.deepEqual(sent.at(-1),[40,50,1]);
}
console.log('Both pointer modes passed two contacts, rejoin, cancellation, reset, third finger and single-contact fallback');
