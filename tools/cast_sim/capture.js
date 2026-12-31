// Record only the simulated video surfaces and the Web Audio mix. No mic,
// desktop capture, browser chrome or unrelated audio is included.
function recordOutput(audio,layer,send) {
  const canvas=document.createElement("canvas");
  canvas.width=1024;canvas.height=656;
  const g=canvas.getContext("2d");
  const stream=canvas.captureStream(25);
  const out=audio.analyser.context.createMediaStreamDestination();
  audio.analyser.connect(out);
  stream.addTrack(out.stream.getAudioTracks()[0]);
  const recorder=new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8,opus"});
  let track="",id;
  const samples=new Float32Array(256);
  function draw() {
    const visible=layer();
    const src=visible || document.querySelector("#app canvas");
    const scale=Math.min(1024/src.width,576/src.height);
    const width=src.width*scale,height=src.height*scale;
    g.fillStyle="#000";g.fillRect(0,0,1024,576);
    g.drawImage(src,(1024-width)/2,(576-height)/2,width,height);
    g.fillStyle="#10161d";g.fillRect(0,576,1024,80);
    g.font="600 22px system-ui";
    g.fillStyle="#f4f7fb";
    g.fillText(visible?"AirPlay mirror":track?"AirPlay audio over CarPlay":"CarPlay",24,610);
    g.font="16px system-ui";
    g.fillStyle="#bdcbd7";
    g.fillText(visible?"H.264   /   AAC-ELD":track || "HEVC   /   Receiver AAC",24,636);
    g.fillText("Ownice T3 simulator",845,622);
    audio.analyser.getFloatTimeDomainData(samples);
    g.strokeStyle="#77e6c3";g.lineWidth=2;g.beginPath();
    samples.forEach((v,i)=>g.lineTo(440+i*1.35,616+v*225));
    g.stroke();
    id=requestAnimationFrame(draw);
  }
  recorder.ondataavailable=e=>send(e.data);
  recorder.onstop=()=>{
    audio.analyser.disconnect(out);
    stream.getTracks().forEach(t=>t.stop());
    send(JSON.stringify({recorded:true}));
  };
  draw();recorder.start(300);
  return label=>{
    if(label==="stop") {cancelAnimationFrame(id);recorder.stop()}
    else track=label;
  };
}
