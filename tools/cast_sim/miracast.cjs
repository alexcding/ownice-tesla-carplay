// Local Wi-Fi Display session after peer discovery. The source listens;
// the sink connects and advertises the QEMU guest's forwarded RTP port.
const net = require("node:net");
const dgram = require("node:dgram");
const {once} = require("node:events");
const {setTimeout: delay} = require("node:timers/promises");
const assert = require("node:assert/strict");
const {rtp}=require("./ports.cjs");
const host = "127.0.0.1";
const uri = "rtsp://localhost/wfd1.0";
const stream = "rtsp://127.0.0.1/wfd1.0/streamid=0";
const ok = "RTSP/1.0 200 OK";
// Fixed 720p30 fixtures. Wi-Fi Display 2.1 §6.1.22, Tables 76–78:
// H.265 Main, Level 3.1, CEA bit 5. Retain the original R1 AVC peer.
const formats={
  hevc:{video:"wfd2_video_formats",audio:"wfd2_audio_codecs",
    caps:"28 02 01 0001 000000000020 000000000000 000000000000 00 0000 0000 00 00"},
  h264:{video:"wfd_video_formats",audio:"wfd_audio_codecs",
    caps:"28 00 02 02 00000021 00000000 00000000 00 0000 0000 00 none none",
    selected:"28 00 02 02 00000020 00000000 00000000 00 0000 0000 00 none none"}
};

function peer(socket) {
  let buffer = "";
  socket.setEncoding("ascii");
  const input = socket.iterator({destroyOnReturn:false});
  return {
    send(line, seq, headers="", body="") {
      if (body) headers += "Content-Type: text/parameters\r\nContent-Length: "+body.length+"\r\n";
      socket.write(line+"\r\nCSeq: "+seq+"\r\n"+headers+"\r\n"+body);
    },
    async read(line, seq) {
      for (;;) {
        const end=buffer.indexOf("\r\n\r\n");
        if(end>=0) {
          const head=buffer.slice(0,end);
          const length=Number(head.match(/\r\nContent-Length: (\d+)/i)?.[1] || 0);
          if (buffer.length>=end+4+length) {
            assert.equal(head.split("\r\n")[0],line);
            assert.equal(Number(head.match(/\r\nCSeq: (\d+)/i)?.[1]),seq);
            const body=buffer.slice(end+4,end+4+length);
            buffer=buffer.slice(end+4+length);
            return {head,body};
          }
        }
        if (buffer.length>16384) throw Error("Oversized RTSP message");
        const chunk=await input.next();
        if(chunk.done) throw Error("RTSP closed early");
        buffer+=chunk.value;
      }
    }
  };
}

async function negotiate(sink) {
  await sink.read("OPTIONS * RTSP/1.0",1);
  sink.send(ok,1,"Public: org.wfa.wfd1.0, GET_PARAMETER, SET_PARAMETER\r\n");
  sink.send("OPTIONS * RTSP/1.0",101,"Require: org.wfa.wfd1.0\r\n");
  await sink.read(ok,101);
  const query=await sink.read("GET_PARAMETER "+uri+" RTSP/1.0",2);
  const format=query.body.split("\r\n").includes(formats.hevc.video)?formats.hevc:formats.h264;
  const caps={
    [format.video]:format.caps,
    [format.audio]:"AAC 00000001 00", wfd_content_protection:"none",
    wfd_client_rtp_ports:"RTP/AVP/UDP;unicast "+rtp+" 0 mode=play"
  };
  const response=query.body.split("\r\n").filter(k=>Object.hasOwn(caps,k)).map(k=>k+": "+caps[k]+"\r\n");
  sink.send(ok,2,"",response.join(""));
  const config=await sink.read("SET_PARAMETER "+uri+" RTSP/1.0",3);
  const params=config.body.split("\r\n");
  assert.ok(params.includes(format.audio+": AAC 00000001 00"));
  assert.ok(params.includes(format.video+": "+(format.selected || format.caps)));
  assert.match(config.body,/wfd_content_protection: none\r\n/);
  const url=config.body.match(/wfd_presentation_URL: (\S+)/)?.[1];
  assert.equal(url,stream);
  sink.send(ok,3);
  const trigger=await sink.read("SET_PARAMETER "+uri+" RTSP/1.0",4);
  assert.equal(trigger.body,"wfd_trigger_method: SETUP\r\n");
  sink.send(ok,4);
  sink.send("SETUP "+url+" RTSP/1.0",102,"Transport: RTP/AVP/UDP;unicast;client_port="+rtp+"\r\n");
  const setup=await sink.read(ok,102);
  const session=setup.head.match(/\r\nSession: ([\w-]+)/)?.[1];
  assert.ok(session);
  sink.send("PLAY "+url+" RTSP/1.0",103,"Session: "+session+"\r\n");
  await sink.read(ok,103);
}

async function source(p,format,expectedPort=rtp) {
  p.send("OPTIONS * RTSP/1.0",1,"Require: org.wfa.wfd1.0\r\n");
  await p.read(ok,1);
  await p.read("OPTIONS * RTSP/1.0",101);
  p.send(ok,101,"Public: org.wfa.wfd1.0, SETUP, PLAY, TEARDOWN, GET_PARAMETER, SET_PARAMETER\r\n");
  p.send("GET_PARAMETER "+uri+" RTSP/1.0",2,"",format.video+"\r\nwfd_client_rtp_ports\r\nwfd_content_protection\r\n"+format.audio+"\r\n");
  const {body}=await p.read(ok,2);
  const port=Number(body.match(/unicast (\d+) 0 mode=play/)?.[1]);
  if(expectedPort===null) assert.ok(port>1023 && port<=65535);
  else assert.equal(port,expectedPort);
  assert.ok(body.split("\r\n").includes(format.audio+": AAC 00000001 00"));
  assert.ok(body.split("\r\n").includes(format.video+": "+format.caps));
  p.send("SET_PARAMETER "+uri+" RTSP/1.0",3,"","wfd_presentation_URL: "+stream+" none\r\n"+
    format.audio+": AAC 00000001 00\r\nwfd_content_protection: none\r\n"+format.video+": "+(format.selected || format.caps)+"\r\n");
  await p.read(ok,3);
  p.send("SET_PARAMETER "+uri+" RTSP/1.0",4,"","wfd_trigger_method: SETUP\r\n");
  await p.read(ok,4);
  const request=await p.read("SETUP "+stream+" RTSP/1.0",102);
  assert.equal(Number(request.head.match(/client_port=(\d+)/)?.[1]),port);
  p.send(ok,102,"Session: local-1;timeout=30\r\nTransport: RTP/AVP/UDP;unicast;client_port="+port+"\r\n");
  assert.match((await p.read("PLAY "+stream+" RTSP/1.0",103)).head,/Session: local-1/);
  p.send(ok,103,"Session: local-1\r\n");
  return port;
}

function pictures(ts) {
  const starts=[0];
  let first=true;
  assert.equal(ts.length%188,0);
  for(let i=0;i<ts.length;i+=188) {
    assert.equal(ts[i],0x47);
    if ((ts.readUInt16BE(i+1)&0x5fff)!==0x4100) continue;
    if(!first) starts.push(i);
    first=false;
  }
  return starts.map((offset,i)=>ts.subarray(offset,starts[i+1]));
}

// Keep sequence numbers advancing on the guest's persistent RTP socket.
let sequence=65520;
module.exports=async function mirror(ts,cleanup,dropPacket,codec,signal) {
  const listener=net.createServer().listen(0,host);
  cleanup.push(()=>listener.close());
  await once(listener,"listening");
  const inbound=once(listener,"connection");
  const sink=net.connect(listener.address().port,host);
  const [sender]=await inbound;
  const udp=dgram.createSocket("udp4");
  cleanup.push(()=>{sink.destroy();sender.destroy();udp.close()});
  const sinkPeer=peer(sink), sourcePeer=peer(sender);
  const [,port]=await Promise.all([negotiate(sinkPeer),source(sourcePeer,formats[codec])]);
  console.log("Miracast RTSP M1–M7 complete",codec);
  const frames=pictures(ts);
  assert.equal(frames.length,90);
  sequence++; // mark the new stream so the guest waits for a fresh IDR
  const start=performance.now();
  for(const [i,frame] of frames.entries()) {
    await delay(Math.max(0,start+i*1000/30-performance.now()));
    if(signal?.aborted) break;
    for(let offset=0;offset<frame.length;offset+=1316) {
      const header=Buffer.alloc(12);
      header[0]=128;header[1]=33;
      header.writeUInt16BE(sequence++ & 65535,2);
      header.writeUInt32BE(i*3000,4);
      header.writeUInt32BE(1234,8);
      if(dropPacket && i===37 && offset===0) continue; // recover only at next IDR (frame 60)
      const packet=Buffer.concat([header,frame.subarray(offset,offset+1316)]);
      await new Promise((resolve,reject)=>udp.send(packet,port,host,e=>e?reject(e):resolve()));
    }
  }
  sinkPeer.send("TEARDOWN "+stream+" RTSP/1.0",104,"Session: local-1\r\n");
  await sourcePeer.read("TEARDOWN "+stream+" RTSP/1.0",104);
  sourcePeer.send(ok,104);
  await sinkPeer.read(ok,104);
};

// Reuse just the sender half for integration tests of the native LAN sink.
module.exports.sender={peer,source,formats,pictures};
