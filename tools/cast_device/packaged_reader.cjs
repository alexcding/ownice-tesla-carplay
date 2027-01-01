// Archived base packages still include the old level meter. Only exercise
// reader code matching the current source or the pinned prior release.
const fs=require("node:fs"),assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const main=fs.readFileSync(process.argv[2],"utf8");
const current=fs.readFileSync(__dirname+"/carplay-audio.js","utf8");
const start=main.indexOf("// The legacy BOX_1189B");
const end=main.indexOf("\nconst carPCM=createCarAudio(",start);
assert.ok(start>=0 && end>start);
const reader=main.slice(start,end);
const digest=createHash("sha256").update(reader).digest("hex");
const activeRoute=digest==="b4cd3b78a79169e3fbd6074bd679e4248ebd97922ab842901a4ee7f49a7772c5";
const legacy=reader!==current && digest!==
  "6fdac95562df4bcfba40376419d98625ae8d0cbf8408fc4b00d4129fa87955ce";
if(legacy)assert.ok(activeRoute || ["c43ae5ae637fff91b000a5818380fb8f33b61c3888528e83529d873978f11e03",
  "574aae4ccaae5c6e5c816f699dc4dba04ea45a3bc1502c14e0c9874d8d4d6a9d"].includes(digest));
module.exports={main,reader,legacy,activeRoute};
