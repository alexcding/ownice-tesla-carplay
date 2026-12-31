// Stable URL values let bookmarked designs survive reordering the picker.
const homeThemes=[
  [4,"Daybreak"],[1,"Ripple"],[7,"Tesla"]
];

// Only the Home markup and styles run here. No player, worker or receiver sockets.
function previewCard(container,tag,id,label,readName,car) {
  const item=document.createElement(tag),card=document.createElement("div");
  card.className="preview";
  const title=document.createElement("span");
  title.textContent=label;
  item.append(card,title);
  container.append(item);
  const resize=new ResizeObserver(()=>{
    if(card.firstChild) card.firstChild.style.transform="scale("+card.clientWidth/960+")";
  });
  const visibility=new IntersectionObserver(([entry])=>{
    if(!entry.isIntersecting) {
      card.replaceChildren();
      return;
    }
    if(card.firstChild) return;
    const preview=document.createElement("iframe");
    preview.tabIndex=-1;
    preview.setAttribute("aria-hidden","true");
    preview.title=label+" preview";
    preview.onload=()=>{
      if(car) preview.contentWindow.setHomeDesign?.(id,car);
      const receiver=preview.contentDocument.getElementById("sim-name");
      if(readName && receiver) receiver.textContent=readName();
    };
    preview.src="/preview.html?design="+id+(car?"&"+new URLSearchParams(car):"");
    preview.style.transform="scale("+card.clientWidth/960+")";
    card.append(preview);
  },{root:container.closest("#content"),rootMargin:"200px"});
  resize.observe(card);
  visibility.observe(card);
  return item;
}

// Keep the paint controls beside the preview button, never nested inside it.
function teslaEditor(container,car,apply) {
  const editor=document.createElement("div");
  editor.className="tesla-editor";
  const name=document.createElement("span");
  name.setAttribute("aria-live","polite");
  function group(key,label,values) {
    const row=document.createElement("div");
    row.className="car-"+key;
    row.setAttribute("role","group");
    row.setAttribute("aria-label",label);
    for(const [value,text] of Object.entries(values)) {
      const choice=document.createElement("button");
      choice.type="button";
      choice.setAttribute("aria-label",text);
      choice.setAttribute("aria-pressed",String(car[key]===value));
      if(key==="paint") {
        const [,shades]=paints[value];
        choice.style.setProperty("--finish","linear-gradient(150deg,"+shades[1]+","+shades[4]+" 52%,"+shades[5]+")");
      } else choice.textContent=text;
      choice.onclick=()=>{
        car[key]=value;
        for(const other of row.children) other.setAttribute("aria-pressed",String(other===choice));
        name.textContent=paints[car.paint][0];
        localStorage.setItem("sim.tesla",new URLSearchParams(car).toString());
        container.querySelector("iframe")?.contentWindow.setHomeDesign?.(7,car);
        apply();
      };
      row.append(choice);
    }
    editor.append(row);
  }
  group("model","Tesla model",{"3":"Model 3",y:"Model Y"});
  group("background","Background",{studio:"Studio",night:"Night Drive"});
  group("paint","Paint",Object.fromEntries(Object.entries(paints).map(([id,[label]])=>[id,label])));
  name.textContent=paints[car.paint][0];
  editor.append(name);
  container.append(editor);
}

// Touch scrolling is native. Some displays instead report a held mouse
// button. In that case scroll the list explicitly and suppress its click.
function protectCardTaps(list,content) {
  let start=null,dragged=false;
  list.addEventListener("pointerdown",e=>{
    if(!e.isPrimary || e.button!==0) return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY,top:content.scrollTop};
    dragged=false;
  });
  list.addEventListener("pointermove",e=>{
    if(!start || start.id!==e.pointerId || !e.buttons) return;
    const dy=e.clientY-start.y;
    if(!dragged && Math.hypot(e.clientX-start.x,dy)<10) return;
    if(!dragged && e.pointerType==="mouse") list.setPointerCapture(e.pointerId);
    dragged=true;
    if(e.pointerType==="mouse") content.scrollTop=start.top-dy;
  });
  for(const type of ["pointerup","pointercancel","lostpointercapture"]) {
    list.addEventListener(type,e=>{
      if(start?.id!==e.pointerId) return;
      if(type==="pointercancel" || Math.abs(content.scrollTop-start.top)>5) dragged=true;
      start=null;
    });
  }
  list.addEventListener("click",e=>{
    if(dragged && e.detail>0) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    dragged=false;
  },true);
}

function attachScrollRail(content,rail) {
  const thumb=rail.firstElementChild;
  let range=0,travel=0,position=0,size=0,drag=null,scheduled=false;
  function draw() {
    position=range?Math.max(0,Math.min(1,content.scrollTop/range)):0;
    thumb.style.transform="translateY("+Math.round(position*travel)+"px)";
    rail.setAttribute("aria-valuenow",Math.round(position*100));
  }
  function refresh() {
    if(scheduled) return;
    scheduled=true;
    requestAnimationFrame(()=>{
      scheduled=false;
      range=Math.max(0,content.scrollHeight-content.clientHeight);
      rail.hidden=range<2;
      if(rail.hidden) return;
      size=Math.max(44,rail.clientHeight*content.clientHeight/content.scrollHeight);
      travel=rail.clientHeight-size;
      thumb.style.height=size+"px";
      draw();
    });
  }
  const resize=new ResizeObserver(refresh);
  resize.observe(content);
  for(const section of content.children) resize.observe(section);
  content.addEventListener("scroll",draw,{passive:true});
  function move(e) {
    if(e.pointerId!==drag?.id || travel<=0) return;
    content.scrollTop=(e.clientY-drag.origin)*range/travel;
  }
  rail.addEventListener("pointerdown",e=>{
    if(!e.isPrimary || e.button!==0 || !range) return;
    const top=rail.getBoundingClientRect().top;
    const offset=e.clientY-top-position*travel;
    drag={id:e.pointerId,origin:top+(offset>=0 && offset<=size?offset:size/2)};
    rail.setPointerCapture(e.pointerId);
    move(e);
  });
  rail.addEventListener("pointermove",move);
  rail.addEventListener("lostpointercapture",()=>{drag=null});
  rail.addEventListener("keydown",e=>{
    const keys={ArrowUp:-48,ArrowDown:48,PageUp:-content.clientHeight,PageDown:content.clientHeight,Home:-range,End:range};
    if(!Object.hasOwn(keys,e.key)) return;
    e.preventDefault();
    content.scrollTop+=keys[e.key];
  });
  return {refresh};
}
