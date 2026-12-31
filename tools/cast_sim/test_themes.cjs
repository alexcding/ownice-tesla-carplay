// Exercise the Home script against a local clock without changing system time.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const props={},dataset={};
const page=vm.createContext({
  URLSearchParams,location:{search:"?design=2"},localStorage:{getItem(){return null}},window:{addEventListener(){}},
  document:{hidden:false,addEventListener(){},querySelector(){return null},getElementById(){return null},
    documentElement:{dataset,style:{setProperty(k,v){props[k]=v}}}},
  setTimeout(){},clearTimeout(){}
});
for(const name of ["themes","tesla","home"]) vm.runInContext(fs.readFileSync(__dirname+"/"+name+".js","utf8"),page);
const run=code=>vm.runInContext(code,page);
for(const saved of [null,"","en-US","fr","en","zh","ko","tw"]) {
  const writes=[];
  page.ensurePlayerLanguage({
    getItem(key){assert.equal(key,"Lang");return saved},
    setItem(key,value){writes.push([key,value])}
  });
  assert.deepEqual(writes,[null,"","en-US","fr"].includes(saved)?[["Lang","en"]]:[]);
}
console.log("English fallback and saved player languages passed");
assert.equal(dataset.home,4);
assert.equal(run("homeThemes.map(([id])=>id).join(',')"),"4,1,7");
const options=(query,saved)=>page.teslaOptions(new URLSearchParams(query),new URLSearchParams(saved));
assert.deepEqual({...options("design=9")},{model:"3",background:"studio",paint:"gray"});
assert.equal(options("design=8").background,"night");
assert.equal(options("design=10").model,"y");
assert.equal(options("paint=invalid").paint,"gray");
assert.equal(options("","paint=red").paint,"red");
const colors=run("Object.keys(paints)");
assert.equal(colors.length,7);
const images=new Set();
for(const model of ["3","y"]) for(const background of ["studio","night"]) for(const paint of colors) {
  const car=options({model,background,paint});
  const scene=page.teslaScene(car);
  assert.ok(scene.includes(run("paints['"+paint+"'][1][4]")));
  assert.ok(scene.includes(background==="studio"?"vehicle profile":"vehicle rear"));
  assert.doesNotMatch(scene,/undefined|NaN|desert/i);
  images.add(scene);
}
assert.equal(images.size,28);
console.log("Tesla model, paint, background and legacy bookmarks passed");
for(const id of [2,3,5,6]) assert.equal(page.setHomeDesign(id),false);
for(const id of [4,1,7]) {
  assert.equal(page.setHomeDesign(id),true);
  assert.equal(dataset.home,id);
  assert.ok(page.window.simScene.includes("Waiting for your phone"));
  const shades=new Set();
  for(let minute=0;minute<1440;minute++){
    page.homeClock(new Date(2026,0,1,0,minute));
    const amount=parseFloat(props["--light"]);
    assert.ok(amount>=0 && amount<=100);
    if(minute<300 || minute>=1200) assert.equal(amount,0);
    if(minute>=480 && minute<=1020) assert.equal(amount,100);
    shades.add(amount);
    assert.equal(dataset.home,id);
  }
  assert.ok(shades.size>100);
}
console.log("Three wallpapers passed 24-hour lighting and theme selection checks");

// Exercise one pointer at a time. A swipe must not trigger a theme change.
function target() {
  const events={};
  return {addEventListener(type,fn){events[type]=fn},fire(type,e){events[type](e)},setPointerCapture(){}};
}
const list=target(),content={...target(),scrollTop:0,scrollHeight:1500,clientHeight:500,children:[]};
page.protectCardTaps(list,content);
const touch={button:0,isPrimary:true,pointerId:1,clientY:200,clientX:20,pointerType:"touch",buttons:1};
function clicked(detail=1) {
  let allowed=true;
  list.fire("click",{detail,preventDefault(){allowed=false},stopImmediatePropagation(){}});
  return allowed;
}
list.fire("pointerdown",touch);
list.fire("pointermove",{...touch,clientY:197});
list.fire("pointerup",touch);
assert.ok(clicked());
list.fire("pointerdown",touch);
list.fire("pointermove",{...touch,clientY:60});
assert.equal(content.scrollTop,0);
list.fire("pointercancel",touch);
assert.ok(!clicked());
list.fire("pointerdown",touch);
list.fire("pointermove",{...touch,clientY:70,pointerType:"mouse"});
assert.equal(content.scrollTop,130);
list.fire("pointerup",touch);
assert.ok(!clicked());
assert.ok(clicked(0));
const rail={...target(),clientHeight:300,firstElementChild:{style:{}},setAttribute(){},getBoundingClientRect:()=>({top:0})};
page.ResizeObserver=class {observe(){}};
page.requestAnimationFrame=fn=>fn();
content.scrollTop=0;
const control=page.attachScrollRail(content,rail);
control.refresh();
assert.equal(rail.hidden,false);
rail.fire("pointerdown",{...touch,clientY:50});
rail.fire("pointermove",{...touch,clientY:250});
assert.equal(content.scrollTop,1000);
rail.fire("lostpointercapture",touch);
rail.fire("pointermove",{...touch,clientY:50});
assert.equal(content.scrollTop,1000);
content.scrollHeight=500;
control.refresh();
assert.ok(rail.hidden);
console.log("Tap, swipe, drag, keyboard click and scrollbar checks passed");
