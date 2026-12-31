// Restricted loopback peers. Neither endpoint advertises itself on the LAN.
// All successful transport responses follow a browser acknowledgement.
const tls = require("node:tls");
const {once} = require("node:events");
const {readFileSync} = require("node:fs");
const assert = require("node:assert/strict");
const ports=require("./ports.cjs");
const host="127.0.0.1";
const avt="urn:schemas-upnp-org:service:AVTransport:1";
const soap="http://schemas.xmlsoap.org/soap/envelope/";
const envelope=body=>'<s:Envelope xmlns:s="'+soap+'"><s:Body>'+body+'</s:Body></s:Envelope>';

async function dlnaPeer() {
  const endpoint="http://"+host+":"+ports.receiver;
  const description=await (await fetch(endpoint+"/device.xml")).text();
  assert.ok(description.includes(avt) && description.includes("<controlURL>/AVTransport</controlURL>"));
  assert.ok((await (await fetch(endpoint+"/AVTransport.xml")).text()).includes("<name>Seek</name>"));
  async function call(method,args="",expected=200) {
    const request=envelope('<u:'+method+' xmlns:u="'+avt+'"><InstanceID>0</InstanceID>'+args+'</u:'+method+'>');
    const reply=await fetch(endpoint+"/AVTransport",{
      method:"POST",headers:{"Content-Type":"text/xml",SOAPAction:'"'+avt+'#'+method+'"'},body:request});
    assert.equal(reply.status,expected,method);
    const xml=await reply.text();
    assert.ok(xml.includes(expected===200?method+"Response":"Fault"));
    return xml;
  }
  return call;
}
async function dlna(client) {
  const call=await dlnaPeer();
  await call("SetAVTransportURI","<CurrentURI>file:///invalid</CurrentURI>",500);
  await call("SetAVTransportURI","<CurrentURI>"+client.url+"</CurrentURI><CurrentURIMetaData/>");
  await call("Play","<Speed>1</Speed>");
  await client.checkView(true);
  await client.checkSound("file");
  assert.match(await call("GetTransportInfo"),/>PLAYING</);
  await call("Pause");
  await client.checkSound("silence");
  assert.match(await call("GetTransportInfo"),/>PAUSED_PLAYBACK</);
  await call("Seek","<Unit>REL_TIME</Unit><Target>00:00:01</Target>");
  assert.match(await call("GetPositionInfo"),/<RelTime>00:00:01<\/RelTime>/);
  await call("Play","<Speed>1</Speed>");
  await call("Stop");
  await client.checkView(false);
  await client.checkSound("CarPlay");
  assert.match(await call("GetTransportInfo"),/>STOPPED</);
  console.log("ARM DLNA: description, load, play, pause, seek, position, resume, stop; off-fixture URI rejected");
  return call;
}

// CastMessage protobuf subset: protocol version 0, UTF-8 JSON, bounded fields.
const prefix="urn:x-cast:com.google.cast.";
function field(number,value) {
  const b=Buffer.from(value);
  assert.ok(b.length<16384);
  const len=b.length<128?[b.length]:[128|(b.length&127),b.length>>7];
  return Buffer.concat([Buffer.from([number*8+2,...len]),b]);
}
function message(socket,from,to,namespace,payload) {
  const msg=Buffer.concat([Buffer.from([8,0]),field(2,from),field(3,to),
    field(4,prefix+namespace),Buffer.from([40,0]),field(6,JSON.stringify(payload))]);
  const size=Buffer.alloc(4);
  size.writeUInt32BE(msg.length);
  socket.write(Buffer.concat([size,msg]));
}
async function* messages(socket) {
  let buf=Buffer.alloc(0);
  for await(const data of socket) {
    buf=Buffer.concat([buf,data]);
    while(buf.length>=4) {
      const size=buf.readUInt32BE();
      if(!size || size>65536) throw Error("Invalid Cast length");
      if(buf.length<4+size) break;
      const b=buf.subarray(4,4+size);
      buf=buf.subarray(4+size);
      const fields={};
      for(let i=0;i<b.length;) {
        const tag=b[i++];
        if(tag===8 || tag===40) {assert.equal(b[i++],0);continue}
        assert.ok([18,26,34,50].includes(tag));
        let n=b.readUInt8(i++);
        if(n&128) n=(n&127)+128*b.readUInt8(i++);
        assert.ok(n<16384 && i+n<=b.length);
        fields[tag>>3]=b.toString("utf8",i,i+n);
        i+=n;
      }
      assert.ok(fields[4].startsWith(prefix));
      yield {from:fields[2],to:fields[3],ns:fields[4].slice(prefix.length),body:JSON.parse(fields[6])};
    }
  }
}

async function castPeer(tmp,cleanup,testing=false) {
  const cert=readFileSync(tmp+"/test.crt");
  let transport;
  const receiver="receiver-0", sender="sender-0";
  const ns="media", app="CC1AD845";
  const socket=tls.connect({host,port:ports.cast,ca:cert});
  cleanup.push(()=>socket.destroy());
  await once(socket,"secureConnect");
  assert.ok(socket.authorized);
  const input=messages(socket);
  let id=0;
  async function call(channel,type,extra={}) {
    message(socket,sender,channel===ns?transport:receiver,channel,{type,requestId:++id,...extra});
    const {value}=await input.next();
    assert.equal(value.to,sender);
    assert.equal(value.ns,channel);
    assert.equal(value.body.requestId,id);
    return value.body;
  }
  message(socket,sender,receiver,"tp.connection",{type:"CONNECT"});
  assert.equal((await call("tp.heartbeat","PING")).type,"PONG");
  if(testing) assert.equal((await call("receiver","LAUNCH",{appId:"invalid"})).type,"LAUNCH_ERROR");
  transport=(await call("receiver","LAUNCH",{appId:app})).status.applications[0].transportId;
  assert.ok(transport);
  assert.equal((await call("receiver","GET_STATUS")).status.applications[0].appId,app);
  if(testing) assert.equal((await call(ns,"LOAD",{media:{contentId:"file:///invalid"}})).type,"LOAD_FAILED");
  message(socket,sender,transport,"tp.connection",{type:"CONNECT"});
  return {socket,call,input,ns};
}

async function cast(client,tmp,cleanup,soapCall) {
  const {socket,call,input,ns}=await castPeer(tmp,cleanup,true);
  const load=await call(ns,"LOAD",{autoplay:true,media:{contentId:client.url,contentType:"video/mp4",streamType:"BUFFERED"}});
  assert.equal(load.status[0].playerState,"PLAYING");
  await client.checkView(true);
  await client.checkSound("file");
  const mediaSessionId=load.status[0].mediaSessionId;
  assert.equal((await call(ns,"STOP",{mediaSessionId:0})).type,"INVALID_REQUEST");
  assert.equal((await call(ns,"PAUSE",{mediaSessionId})).status[0].playerState,"PAUSED");
  await client.checkSound("silence");
  await call(ns,"SEEK",{mediaSessionId,currentTime:1});
  assert.equal((await call(ns,"GET_STATUS")).status[0].currentTime,1);
  for(const [cmd,state] of [["PLAY","PLAYING"],["STOP","IDLE"]])
    assert.equal((await call(ns,cmd,{mediaSessionId})).status[0].playerState,state);
  await client.checkView(false);
  await client.checkSound("CarPlay");
  const next=await call(ns,"LOAD",{autoplay:false,media:{contentId:client.url}});
  assert.equal(next.status[0].playerState,"PAUSED");
  await soapCall("SetAVTransportURI","<CurrentURI>"+client.url+"</CurrentURI>");
  assert.equal((await call(ns,"STOP",{mediaSessionId:next.status[0].mediaSessionId})).type,"INVALID_REQUEST");
  assert.match(await soapCall("GetTransportInfo"),/>PAUSED_PLAYBACK</);
  await soapCall("Stop");
  await client.checkView(false);
  await client.checkSound("CarPlay");
  const end=await call(ns,"LOAD",{media:{contentId:client.url}});
  await client.checkView(true);
  await client.checkSound("file");
  await call(ns,"SEEK",{mediaSessionId:end.status[0].mediaSessionId,currentTime:2.6});
  await client.checkView(false);
  await client.checkSound("CarPlay");
  assert.deepEqual((await call(ns,"GET_STATUS")).status,[]);
  console.log("HEVC CarPlay kept drawing through cast playback, stop and natural end without new INIT");
  await call(ns,"LOAD",{media:{contentId:client.url}});
  await client.checkView(true);
  await client.checkSound("file");
  socket.end();
  assert.ok((await input.next()).done);
  await client.checkView(false);
  await client.checkSound("CarPlay");
  console.log("ARM Cast V2 TLS: heartbeat, launch, load, pause, seek, resume, stop; stale and superseded sessions rejected");
}

module.exports=async (client,tmp,cleanup)=>{
  const soapCall=await dlna(client);
  await cast(client,tmp,cleanup,soapCall);
};

// The interactive sender uses the same restricted URI and browser acknowledgements.
module.exports.play=async function play(mode,tmp) {
  const url="http://127.0.0.1:"+ports.web+"/clip.mp4";
  if(mode==="dlna") {
    const call=await dlnaPeer();
    await call("SetAVTransportURI","<CurrentURI>"+url+"</CurrentURI>");
    await call("Play","<Speed>1</Speed>");
    return ()=>call("Stop");
  }
  const cleanup=[];
  const disconnect=()=>cleanup.forEach(fn=>fn());
  try {
    const {ns,call,socket}=await castPeer(tmp,cleanup);
    socket.setTimeout(10000,()=>socket.destroy());
    const load=await call(ns,"LOAD",{autoplay:true,media:{contentId:url,contentType:"video/mp4",streamType:"BUFFERED"}});
    assert.equal(load.status?.[0]?.playerState,"PLAYING","Browser rejected Cast LOAD: "+load.type);
    return async ()=>{
      try {await call(ns,"STOP",{mediaSessionId:load.status[0].mediaSessionId})}
      finally {disconnect()}
    };
  } catch(error) {disconnect();throw error}
};
