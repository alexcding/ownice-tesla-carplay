// Runs in the real player frame. Keep the phone session in the vendor
// player and route mode changes through its own changeLinkType handler.
function mountAdapter() {
  let lastArt;
  const art=()=>document.querySelector("#instr .sim-art");
  const mirror=()=>document.getElementById("mirror-controls");
  function refresh() {
    const node=art();
    if(node && node!==lastArt) homeClock();
    lastArt=node;
    if(!node) return;
    const session=node.dataset.return;
    const message=node.querySelector(".waiting,.ev-status,p");
    const mode=node.dataset.mode==="airPlay"?"AirPlay":"CarPlay";
    const text=node.dataset.state==="wifi"?"Reconnect via Bluetooth":
      node.dataset.state==="offline"?"Reconnecting to adapter…":
      node.dataset.state==="switching"?"Switching to "+mode+"…":
      session?session+" connected":mode==="AirPlay"?
      "Waiting for AirPlay":"Waiting for your phone";
    if(message && message.textContent!==text) message.textContent=text;
  }
  const observer=new MutationObserver(refresh);
  observer.observe(document.getElementById("app"),{childList:true,subtree:true,attributes:true,
    attributeFilter:["data-name","data-mode","data-state","data-return"]});
  window.adapter={
    get mode(){return art() || mirror()?"home":"projecting"},
    get streaming(){return !!mirror()},
    get selection(){return mirror()?"airPlay":art()?.dataset.mode || (window.castWireless===16?"link":undefined)},
    get name(){return (art() || mirror())?.dataset.name || "Ownice T3"},
    choose(mode){
      if(!["link","airPlay"].includes(mode)) return;
      if(mode===this.selection){
        if(art()?.dataset.return===(mode==="link"?"CarPlay":"AirPlay"))
          document.querySelector("#instr .hu-device")?.click();
        return;
      }
      document.getElementById("choose-"+mode)?.click();
    }
  };
  refresh();
}
mountAdapter();
