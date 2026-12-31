// One floating preferences window for the interactive, same-origin simulator.
const $=selector=>document.querySelector(selector);
const frame=$("#screen"),dialog=$("dialog"),gear=$("#gear"),form=$("form");
const player=()=>frame.contentWindow.sim;
const nav=[...document.querySelectorAll("[data-view]")];
const remote=new WebSocket("ws://"+location.host+"/sender");
let page="receivers",release,revision=0;
const notice=$("[role=status]");
const saved="Saved until the simulator restarts.";
const nameField=form.elements.namedItem("name");
const route=$("#route"),sender=$("#sender"),sound=$("#sound");
const content=$("#content");
const scrollbar=attachScrollRail(content,$("#rail"));
protectCardTaps($("#themes"),content);

function displayConfig({settings,deviceId,appId}) {
  nameField.value=settings.name;
  for(const field of form.querySelectorAll("input[role=switch]")) field.checked=settings[field.name];
  form.elements.policy.value=settings.approval?"ask":settings.automatic?"auto":"busy";
  $("#device-id").textContent=deviceId;
  $("#app-id").textContent=appId;
  notice.textContent=saved;
}
let queue=Promise.resolve();
form.onsubmit=event=>{event.preventDefault();nameField.blur()};
form.onchange=()=>{
  const policy=form.elements.policy.value;
  const next={name:nameField.value.trim(),automatic:policy==="auto",approval:policy==="ask"};
  if(!next.name) {notice.textContent="Enter a device name.";return}
  for(const field of form.querySelectorAll("input[role=switch]")) next[field.name]=field.checked;
  const receiver=player()?.receiver;
  notice.textContent="Saving…";
  queue=queue.then(async()=>{
    const config=await receiver.configure(next);
    if(receiver===player()?.receiver) {
      if(document.activeElement!==nameField && nameField.value.trim()===next.name) nameField.value=config.settings.name;
      notice.textContent=saved;
      update();
    }
  }).catch(()=>{notice.textContent="Couldn’t save. Check the simulator connection."});
};

// Reuse the archived controls and their event handlers. Return the original
// node to its owner before leaving the page or switching projection.
function unmount() {
  revision++;
  release?.();
  release=null;
}
async function displayControls(view) {
  const slot=$("#"+view+"-controls"),doc=frame.contentDocument;
  const video=view==="video",id=revision;
  const fallback=message=>{const p=document.createElement("p");p.textContent=message;slot.replaceChildren(p)};
  if(player()?.mode!=="home") return fallback("Return to Home in Simulator to edit these settings.");
  const open=doc.querySelector(video?"#zq-btn":".settings-btn");
  if(!open) return fallback("Waiting for the player. Reopen this page to retry.");
  open.click();
  const close=()=>video?doc.querySelector("#zq-panel")?.classList.remove("open"):doc.querySelector(".settings-page-land .back-btn")?.click();
  release=close;
  if(!video) {
    await Promise.resolve();
    if(id!==revision) return;
    doc.querySelector(".settings-nav-item.ic-car")?.click();
    await Promise.resolve();
    if(id!==revision) return;
  }
  const node=doc.querySelector(video?"#zq-panel":".car-settings-land");
  if(!node) {close();return fallback("Controls unavailable in this session.")}
  const anchor=doc.createComment("simulator settings");
  node.before(anchor);
  slot.replaceChildren(node);
  let actions;
  if(video) {
    // The paired panel rebuilds its action after every selection. The dialog
    // already has Done, but Save & reload must stay available for edits.
    const syncAction=()=>{
      const action=node.querySelector(".apply");
      if(action) action.hidden=action.textContent==="Done";
    };
    actions=new MutationObserver(syncAction);
    actions.observe(node,{childList:true});
    syncAction();
  } else {
    const labels={
      ".driver-pos-settings-desc":"Driver side",
      ".driver-pos-settings-btn .driver-pos-left":"Left",
      ".driver-pos-settings-btn .driver-pos-right":"Right",
      ".privacy-mode-settings-desc":"Connection mode",
      ".language-settings-desc":"Player language"
    };
    for(const [selector,label] of Object.entries(labels)) {
      const field=node.querySelector(selector);
      if(field) field.textContent=label;
    }
    // The stock controls are clickable spans. Give them keyboard support
    // while hosted in this dialog. Only the vehicle options are mounted.
    for(const choice of node.querySelectorAll('[class$="-btn"]>span')) {
      choice.tabIndex=0;
      choice.setAttribute("role","button");
      choice.onkeydown=e=>{
        if(e.key==="Enter" || e.key===" "){e.preventDefault();choice.click()}
      };
    }
  }
  release=()=>{
    actions?.disconnect();
    if(video) node.querySelector(".apply")?.removeAttribute("hidden");
    if(anchor.isConnected) anchor.replaceWith(node);
    else node.remove();
    close();
  };
}
function show(view) {
  unmount();
  page=view;
  $("nav").style.setProperty("--selected",nav.findIndex(item=>item.dataset.view===page));
  for(const item of nav) {
    const active=item.dataset.view===page;
    if(active) {
      item.setAttribute("aria-current","page");
      $("h2").textContent=item.textContent;
    } else item.removeAttribute("aria-current");
    $("#"+item.dataset.view).hidden=!active;
  }
  content.scrollTop=0;
  if(page==="video" || page==="device") displayControls(page);
  if(page==="appearance") showThemes();
  scrollbar.refresh();
  update();
}
for(const item of nav) item.onclick=()=>{
  if(item.dataset.view!==page) show(item.dataset.view);
};
gear.onclick=()=>{
  dialog.classList.toggle("playing",player()?.mode!=="home");
  dialog.showModal();
  show(player()?.mode==="home"?page:"simulator");
  $("#done").focus({preventScroll:true});
};
function dismissSettings() {
  if(!dialog.open || dialog.classList.contains("leaving")) return;
  if(matchMedia("(prefers-reduced-motion: reduce)").matches) return dialog.close();
  dialog.classList.add("leaving");
  const exit=dialog.getAnimations().find(animation=>animation.animationName==="settings-out");
  if(!exit) dialog.close();
  else exit.finished.then(()=>dialog.close(),()=>{});
}
dialog.addEventListener("cancel",event=>{event.preventDefault();dismissSettings()});
dialog.addEventListener("close",()=>dialog.classList.remove("leaving"));
$("#done").onclick=dismissSettings;
dialog.addEventListener("close",unmount);
dialog.onclick=event=>{
  if(event.target!==dialog) return;
  const r=dialog.getBoundingClientRect();
  if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) dismissSettings();
};

const carOptions=savedTeslaOptions();
function selectedTheme() {
  const id=Number(new URLSearchParams(location.search).get("design"));
  if(!id) return 1;
  if([8,9,10].includes(id)) return 7;
  return homeThemes.some(([key])=>key===id)?id:4;
}
function markSelection() {
  const id=selectedTheme();
  for(const item of $("#themes").querySelectorAll("[data-theme]"))
    item.setAttribute("aria-pressed",String(Number(item.dataset.theme)===id));
}
function showThemes() {
  if(!$("#themes").children.length) {
    for(const [id,label] of homeThemes) {
      const card=document.createElement("div");
      card.className="theme";
      $("#themes").append(card);
      const button=previewCard(card,"button",id,label,()=>nameField.value,id===7?carOptions:null);
      button.dataset.theme=id;
      button.onclick=()=>changeOption("design",id);
      if(id===7) teslaEditor(card,carOptions,button.onclick);
    }
  }
  markSelection();
  if(selectedTheme()===7) content.scrollTop=content.scrollHeight;
}
function writeCarOptions(url) {
  for(const [key,value] of Object.entries(carOptions)) url.searchParams.set(key,value);
}
function changeOption(key,value) {
  if(player()?.mode!=="home") return;
  const url=new URL(location.href);
  url.searchParams.set(key,value);
  if(key==="design" && value===7) writeCarOptions(url);
  history.replaceState(null,"",url);
  if(key==="design") {
    // Keep the running receiver, audio selection and scroll position intact.
    frame.contentWindow.setHomeDesign(value,carOptions);
    markSelection();
  } else loadPlayer();
}
route.onchange=()=>changeOption("audio",route.value);
$("#refresh").onclick=()=>{dialog.close();loadPlayer()};
function project(source) {
  player()?.switchTo(source);
  dialog.close();
}
$("#car").onclick=()=>project("car");
$("#home").onclick=()=>project("home");
sound.onchange=()=>player()?.sound(sound.checked);
function send(source) {
  if(source && remote.readyState===1) remote.send(source);
  dialog.close();
}
sender.onchange=()=>{send(sender.value);sender.value=""};
$("#stop").onclick=()=>send("stop");
function update() {
  const sim=player();
  if(!sim || gear.disabled) return;
  const idle=sim.mode==="home",offline=remote.readyState!==1;
  for(const option of sender.options) if(option.value) option.disabled=!sim.enabled(option.value);
  $("#car").disabled=sender.disabled=offline;
  $("#car").hidden=!idle;
  $("#home").hidden=idle;
  $("#stop").hidden=idle || sim.mode==="car";
  $("#route-row").hidden=!idle;
  $("#refresh").disabled=!idle;
  $("#themes").inert=!idle;
  $("#appearance p").hidden=idle;
  if(document.activeElement!==route) route.value=frame.contentWindow.simPhoneAudio?"phone":"receiver";
  if(dialog.open && page==="simulator") {
    const status=sim.status()+(offline?" · Sender offline":"");
    if($("footer").textContent!==status) $("footer").textContent=status;
  }
}
async function loadPlayer() {
  unmount();
  gear.disabled=true;
  $("#content").inert=true;
  sound.checked=false;
  await queue;
  const url=new URL(location.href);
  if(url.searchParams.has("design")) {
    if(selectedTheme()===7) writeCarOptions(url);
    url.searchParams.set("design",selectedTheme());
    history.replaceState(null,"",url);
  }
  frame.src="/player.html"+url.search;
}
frame.onload=async()=>{
  const sim=player();
  if(!sim) return;
  frame.contentWindow.addEventListener("incoming-cast",()=>dialog.close());
  const config=await sim.receiver.ready;
  if(player()!==sim) return;
  if(config) displayConfig(config);
  else notice.textContent="Receiver unavailable. Reconnect from Device.";
  $("#content").inert=false;
  gear.disabled=false;
  if(dialog.open) show(page);
  else update();
};
setInterval(()=>{if(dialog.open && page==="simulator") update()},200);
loadPlayer();
