// Use the actual packaged pointer handler and sender. The DOM fixture
// substitutes only for browser layout and the presentation clock.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
function fixture(window,document,events) {
  const nodes={}, frames=new Map(), dots=[{},{}].map(()=>({style:{}}));
  let id=0;
  function element(){
    return {style:{},children:[],offsetWidth:128,offsetHeight:46,offsetTop:14,offsetLeft:624,
      getBoundingClientRect(){return {top:14,right:752,bottom:60}},
      setPointerCapture(){},setAttribute(k,v){this[k]=v},
      querySelector(k){return nodes[k]??={...element(),hidden:k===".shield"||k===".hint"||k===".choices"}},querySelectorAll(){return dots},
      append(child){this.children.push(child)}};
  }
  const surface={isConnected:true,closest:s=>s==='.player-box',setPointerCapture(){},
    getBoundingClientRect:()=>({left:0,top:0,right:768,bottom:432}),
    dispatchEvent(e){events[e.type]({...e,target:surface,preventDefault(){}})}};
  const body=element();
  window.adapter={mode:'projecting',selection:'link'};
  document.createElement=element;
  document.querySelector=s=>s==='.player-box canvas'?surface:null;
  document.body=body;
  const api={innerWidth:768,innerHeight:432,PointerEvent:class {
    constructor(type,props){Object.assign(this,props,{type,timeStamp:performance.now()})}
  },requestAnimationFrame(fn){frames.set(++id,fn);return id},
  cancelAnimationFrame(id){frames.delete(id)}};
  return {nodes,dots,body,api,frames,
    choose(index,x=382,y=215){
      nodes['.toggle'].onclick({detail:1});
      assert.equal(nodes['.choices'].hidden,false);
      nodes['.choices'].children[index].onclick();
      nodes['.shield'].onclick({clientX:x,clientY:y});
    },
    frame(time){
      const [key,fn]=frames.entries().next().value;
      frames.delete(key);
      fn(time);
    }};
}

function test(){
  const read=path=>fs.readFileSync(path,'utf8');
  const settings=read(process.argv[2]||'build/multitouch/overlay.js');
  const main=read(process.argv[3]||'build/multitouch/boot-cast-main.js');
  const sent=[],events={},on=(k,v)=>events[k]=v;
  class Wire {addEventListener(k,v){this[k]=v}}
  const window={addEventListener:on,PointerEvent:class{},WebSocket:Wire,top:{}};
  const document={addEventListener:on,documentElement:{},body:null};
  const context=vm.createContext({window,document,URL,location:{href:'https://box/cast-player.html'},
    navigator:{maxTouchPoints:2},localStorage:{getItem:()=>null},setInterval(){},
    performance,me:{TOUCH_INPUT:8},He:m=>sent.push([m.touch_x,m.touch_y,m.is_touch_down])});
  vm.runInContext(settings.replace('  function buildUI() {','  window.mount = mountGestureOverlay; function buildUI() {'),context);
  const au=main.match(/function au\(_,R,Q\)\{.*?\}\)\}/)[0];
  vm.runInContext(au+';window.__zq.touchSender(({x,y})=>({x:Math.round(x),y:Math.round(y)}),au)',context);
  const wire=new window.WebSocket('wss://box:9002/');
  const f=fixture(window,document,events);
  Object.assign(context,f.api);
  const sync=window.mount(),root=f.body.children[0],toggle=f.nodes['.toggle'];
  assert(root.hidden);
  wire.message({data:JSON.stringify({message_id:11,session_state:4,phone_type:5})});
  sync();
  assert(!root.hidden);
  toggle.onpointerdown({isPrimary:true,button:0,pointerId:9,clientX:672,clientY:40});
  toggle.onpointermove({pointerId:9,clientX:472,clientY:60});
  toggle.onpointerup();
  toggle.onclick({detail:1});
  assert.equal(toggle.style.left,'424px');
  assert.equal(f.nodes['.choices'].hidden,true);
  assert.equal(sent.length,0);
  toggle.onpointerdown({isPrimary:true,button:0,pointerId:9,clientX:472,clientY:60});
  toggle.onpointerup();
  for(let i=0;i<6;i++){
    sent.length=0;
    f.choose(i);
    const t=performance.now();
    for(let k=1;k<=24;k++) f.frame(t+20*k);
    const unpack=([x,y])=>[x&65535,y&65535,(x>>>16)&16383,(y>>>16)&16383];
    const [x,y,u,v]=unpack(sent[1]);
    const [X,Y,U,V]=unpack(sent.at(-3));
    assert(sent[1][2] && (sent[1][1]>>>30)===1);
    assert.equal(sent.at(-1)[2],0);
    assert.equal(sent.at(-1)[1]>>>30,0);
    if(i<2)assert(i===0?U-X>u-x:U-X<u-x);
    else if(i<4)assert(i===2?Y>V:Y<V);
    else assert(i===4?Y<y && V<v:Y>y && V>v);
    assert(f.nodes['.shield'].hidden && f.dots.every(d=>d.hidden));
  }
  f.choose(0,3,3);
  assert(sent.at(-1)[0]%65536>0);
  window.adapter.mode='home';sync();
  assert(root.hidden && !f.frames.size && !sent.at(-1)[2] && (sent.at(-1)[1]>>>30)===0);
  window.adapter.mode='projecting';window.adapter.selection='airPlay';sync();
  assert(root.hidden);
  console.log('Overlay passed six gestures, drag, edge bounds, release, Home cancellation and AirPlay exclusion');
}
if(require.main===module)test();
module.exports=fixture;
