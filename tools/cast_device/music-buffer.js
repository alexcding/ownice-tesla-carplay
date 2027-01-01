// BOX_1189B delivers packed 1024-frame stereo blocks. Keep the sender's
// media clock intact between boundaries, starvation and transport overruns.
function createPlayoutTarget(initial=96){
  const recent=new Uint16Array(40);
  let slot=0,count=0,goal=initial,start=null,base,minimum,maximum;
  function boundary(){start=null}
  function observe(frame){
    if(start===null){
      start=base=frame;
      maximum=minimum=0;
    }
    // Measure the range of arrival delays relative to media time, so
    // batches of on-time packets do not count as separate late arrivals.
    const offset=frame-base;
    base+=1024;
    maximum=Math.max(maximum,offset);
    minimum=Math.min(minimum,offset);
    if(frame-start<24000)return;
    const jitter=Math.min(250,Math.ceil((maximum-minimum)/48)+24);
    recent[slot]=jitter;
    slot=(slot+1)%recent.length;
    count=Math.min(count+1,recent.length);
    // High percentile of half-second windows. Ignore isolated outliers
    // once warm. Scan only twice a second, without sorting or allocations.
    let first=0,second=0;
    for(let i=0;i<count;i++){
      if(recent[i]>=first){second=first;first=recent[i]}
      else second=Math.max(second,recent[i]);
    }
    goal=Math.max(count>=20?second:first,count<8?Math.min(initial,96):64,goal-4);
    start=frame;base=frame+1024;maximum=minimum=0;
  }
  function gap(){goal=Math.min(250,goal+40);boundary()}
  return {boundary,observe,gap,get ms(){return goal}};
}

// Serialized into a self-contained AudioWorklet module. The socket already
// validates the header and 1024-sample progression. No per-quantum allocation.
function registerStereoQueue(){
  class StereoQueue extends AudioWorkletProcessor {
    constructor(options){
      super();
      this.target=createPlayoutTarget(options?.processorOptions?.targetMs);
      this.left=new Float32Array(65536);
      this.right=new Float32Array(65536);
      this.rendered=this.gaps=this.overflows=this.peak=0;
      this.active=true;
      this.clear();
      this.port.onmessage=({data})=>{
        if(data===null){this.active=false;return}
        if(data.clear){this.clear();return}
        this.append(data);
      };
    }
    clear(){
      this.target.boundary();
      this.read=this.write=this.nextReport=0;
      this.recoverUntil=0;
      this.start=null;
      this.starved=false;
    }
    append({packet,after}){
      if(this.starved){
        this.gaps++;
        this.target.gap();
        this.starved=false;
      }
      this.target.observe(currentFrame);
      // Normal USB bursts can contain 18 blocks on top of the preroll.
      // A stalled reader can return seconds of already-buffered packets.
      // Keep the newest preroll through that burst instead of replaying
      // the arbitrary remainder of a full ring for the rest of the song.
      const keep=Math.ceil(this.target.ms*48/1024)*1024;
      const queued=this.write-this.read+1024;
      const overflow=queued>keep+20*1024;
      if(overflow)this.overflows++;
      if((overflow || currentFrame<this.recoverUntil) && queued>keep){
        this.read=this.write+1024-keep;
        // Only trim packets arriving in the same fast catch-up burst.
        // Half a packet of quiet ends recovery before a normal batch.
        this.recoverUntil=currentFrame+512;
        this.target.boundary();
      }
      if(this.start===null){
        // Join a packet already scheduled while addModule was pending.
        // Otherwise preload against a fixed deadline, even for a short tail.
        this.joining=after>currentFrame;
        this.start=this.joining?after:currentFrame+this.target.ms*48;
      }
      const pos=this.write&65535;
      unpackMusicPCM(new DataView(packet),24,this.left.subarray(pos,pos+1024),
        this.right.subarray(pos,pos+1024),16);
      this.write+=1024;
      // A burst can already contain the entire preroll. Never overlap
      // the scheduled fallback or move a deadline once playback starts.
      if(!this.joining && currentFrame<this.start && this.write-this.read>=this.target.ms*48)
        this.start=currentFrame;
      this.peak=Math.max(this.peak,this.write-this.read);
    }
    process(inputs,outputs){
      if(!this.active)return false;
      const out=outputs[0];
      if(this.start===null || !out[1] || currentFrame+out[0].length<=this.start)return true;
      const offset=Math.max(0,this.start-currentFrame);
      const n=Math.min(out[0].length-offset,this.write-this.read);
      for(let i=0;i<n;++i){
        const j=(this.read+i)&65535;
        out[0][offset+i]=this.left[j];
        out[1][offset+i]=this.right[j];
      }
      this.read+=n;
      this.rendered+=n;
      if(n+offset<out[0].length){
        this.starved=true;
        this.start=null;
      }
      if(currentFrame>=this.nextReport || this.starved){
        this.nextReport=currentFrame+12000;
        this.port.postMessage({rendered:this.rendered,leadMs:Math.round((this.write-this.read)/48),
          targetMs:this.target.ms,maxLeadMs:Math.round(this.peak/48),underruns:this.gaps,resets:this.overflows});
      }
      return true;
    }
  }
  registerProcessor("ownice-s24-v1",StereoQueue);
}

// Home owns the context across iframe reloads. Load once per context,
// and disconnect only this player's node on idle, unload or route change.
function createStereoQueue(ctx,stats){
  if(ctx.sampleRate!==48000 || !ctx.audioWorklet || typeof AudioWorkletNode!=="function")return;
  let ready=false,node,failed=false,learnedAt=-Infinity,learnedMs;
  async function load(){
    const source=[unpackMusicPCM,createPlayoutTarget,registerStereoQueue].join("\n")+"\nregisterStereoQueue();";
    const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
    try{await ctx.audioWorklet.addModule(url)}
    finally{URL.revokeObjectURL(url)}
  }
  function close(){
    if(!node)return;
    node.port.onmessage=node.onprocessorerror=null;
    node.port.postMessage(null);
    node.disconnect();
    node.port.close();
    node=null;
  }
  function fail(){
    failed=true;
    stats.renderer="scheduled";
    stats.workletErrors=(stats.workletErrors||0)+1;
    close();
  }
  (ctx.owniceStereoV1??=load()).then(()=>{ready=true},fail);
  function push(packet,next){
    if(!ready || failed)return false;
    try{
      if(!node){
        // Idle disconnects the node. Reuse only a recent estimate on this
        // same output, including increased headroom after a network stall.
        const targetMs=performance.now()-learnedAt<15000?learnedMs:96;
        node=new AudioWorkletNode(ctx,"ownice-s24-v1",
          {numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{targetMs}});
        node.onprocessorerror=fail;
        node.port.onmessage=({data})=>{
          learnedAt=performance.now();
          learnedMs=data.targetMs;
          Object.assign(stats,data);
        };
        node.connect(ctx.destination);
      }
      // Preserve the socket buffer for the connection monitor after push.
      node.port.postMessage({packet,after:Math.round(next*48000)});
      return true;
    }catch{fail();return false}
  }
  return {push,clear(){node?.port.postMessage({clear:true})},close};
}
