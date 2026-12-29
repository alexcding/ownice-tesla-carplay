// Run from the repository root. All servers in these fixtures bind to loopback.
const {spawnSync} = require("node:child_process");
const {accessSync,constants} = require("node:fs");
const {join,delimiter} = require("node:path");

const mode=process.argv[2];
if (process.argv.length>3 || ![undefined,"--boot","--show-boot","--full"].includes(mode)) {
  console.error("Usage: node tools/test_chrome.cjs [--boot | --show-boot | --full]");
  process.exit(2);
}
const root = join(__dirname,"..");
const env = {...process.env};
env.NODE_PATH = [join(root,"build/chrome/node_modules"),env.NODE_PATH].filter(Boolean).join(delimiter);
env.CHROME ||= "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
env.STOCK_FIRMWARE ||= "build/runtime/stock.zip";
process.chdir(root);
function requireFile(path,mode,hint) {
  try { accessSync(path,mode); }
  catch { console.error("Cannot access "+path+". "+hint); process.exit(2); }
}
requireFile(env.CHROME,constants.X_OK,"Set CHROME to your Chrome executable.");
requireFile(env.STOCK_FIRMWARE,constants.R_OK,"Set STOCK_FIRMWARE to your private stock 2.9.11 zip.");
if (spawnSync(process.execPath,["-e","require('ws')"],{env,stdio:"ignore"}).status!==0) {
  console.error("Install the fixture dependency with npm install --prefix build/chrome --no-save --ignore-scripts ws@8");
  process.exit(2);
}

const cases = mode==="--boot" || mode==="--show-boot" ? [] : [
  ["Stale CarPlay report before another phone connects","--stale-phone"],
  ["Save and reload through Native, Medium, High and Native","--switch --fresh"],
  ["Native wide side view and fullscreen","--fresh"],
  ["Legacy settings and a narrow side window","--unaligned --warm --dark"],
  ["Medium wide side view and fullscreen","--medium"],
  ["High wide side view and fullscreen","--high"],
];
if (mode==="--show-boot") cases.push(
  ["Cold boot, Wi-Fi join, first picture and reconnect","--fresh --cold-boot --wifi-drop --headed"],
);
else if (mode) cases.push(
  ["Cold boot with a late receiver and slow phone","--fresh --cold-boot"],
  ["Wi-Fi and CarPlay already connected","--fresh --connected"],
  ["Wi-Fi interruption and a fresh picture after rejoin","--fresh --wifi-drop"],
);
if (mode==="--full") cases.push(
  ["Medium narrow side view and recovery height","--medium --unaligned --other-browser"],
  ["High narrow side view on a slow reload","--high --unaligned --slow-state"],
  ["Silent connection recovery","--recover"],
  ["Second restart after a silent reconnect","--recover-twice"],
  ["Cold video socket retry","--cold-socket"],
  ["Regular 60 fps and touch timing","--fps60 --timing"],
  ["Burst pacing and idle timing","--burst --timing"],
  ["HEVC first pictures and reconnects",null],
);

// Run serially so each Chrome process has the decoder to itself.
let failures=0;
for (const [name,flags] of cases) {
  const args = flags===null ? ["tools/test_hevc_browser.cjs"] :
    ["tools/test_view_areas.cjs","--source",...flags.split(" ")];
  const start=Date.now();
  const result=spawnSync(process.execPath,args,{env,encoding:"utf8"});
  const ok=result.status===0;
  console.log((ok?"PASS ":"FAIL ")+name+" ("+((Date.now()-start)/1000).toFixed(1)+"s)");
  if (!ok) {
    failures++;
    console.error("node "+args.join(" "));
    console.error(result.stderr || result.error || result.signal);
  }
}
console.log((cases.length-failures)+"/"+cases.length+" Chrome checks passed");
process.exitCode=failures ? 1 : 0;
