// Execute the packaged worker and page close path without an actual disconnect.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const read=file=>execFileSync("unzip",["-p",process.argv[2],"usr/z-loader/zjinnova/web/cast-"+file+".js"],{encoding:"utf8"});
const worker=read("worker"), settings=read("settings"), main=read("main");
function part(text,a,b){
  const i=text.indexOf(a),j=text.indexOf(b,i);
  assert.ok(i>=0 && j>i);
  return text.slice(i,j);
}
const log=[];
const onclose=Function("__zq","return "+part(main,"n.onclose=zqClose=>",',te("videoWs disconnected")').slice("n.onclose=".length)+"}")({note:x=>log.push(x)});
const target={onclose};
const sockets=new Map([[7,target]]);
const receive=Function("sockets",part(settings,"function onWorkerSocket(","function workerGone(")+";return onWorkerSocket")(sockets);
const close=Function("self",`
  const socketId=7,renderGeneration=3,ws={},sockInfo={};
  let socket=ws;
  ${part(worker,"function socketNote(","function openSocket(")}
  ${part(worker,"ws.onclose = e =>","\n}")};
  return ws.onclose;
`)({postMessage(msg){
  assert.equal(msg.code,1006);
  assert.ok(!JSON.stringify(msg).includes("private detail"));
  receive(msg);
}});
close({code:1006,reason:"private detail"});
assert.deepEqual(log,["Video closed 1006"]);
assert.equal(sockets.size,0);
console.log("Worker close code reached video history without reason text");
