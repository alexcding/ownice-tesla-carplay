// Measure audio WebSocket payload only. The phone's source bitrate is unknown.
// Use complete quarter-seconds to smooth the box's ~395 ms PCM bursts.
function createAudioRate(){
  const bytes=new Float64Array(17);
  let first,last,mode;
  function reset(){
    bytes.fill(0);
    first=last=mode=undefined;
  }
  function add(size,source,now=performance.now()){
    if(!size)return;
    const tick=Math.floor(now/250);
    if(source!==mode || last===undefined || now-last>=1200){
      reset();
      first=tick;
      mode=source;
    }else{
      for(let i=Math.floor(last/250)+1;i<=tick;i++)bytes[i%17]=0;
    }
    bytes[tick%17]+=size;
    last=now;
  }
  function read(source,now=performance.now()){
    if(source!==mode || last===undefined || now-last>=1200)return null;
    const end=Math.floor(now/250);
    const start=Math.max(first,end-16);
    if(end-start<4)return 0;
    let sum=0;
    for(let i=start;i<end && i<=Math.floor(last/250);i++)sum+=bytes[i%17];
    return Math.round(sum*8/((end-start)*250));
  }
  return {add,read,reset};
}
