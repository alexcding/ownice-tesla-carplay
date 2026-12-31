// Verify the actual package, including each embedded fixture. No browser or
// network is used. The real browser reports its own results on the car.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const fs=require("node:fs");
const home=process.argv[2];
const shell=home.endsWith(".zip")?execFileSync("unzip",["-p",home,"payload/cast.html"],{encoding:"utf8"}):fs.readFileSync(home,"utf8");
const scripts=Array.from(shell.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g),m=>m[1]);
assert.equal(scripts.length,1);
new Function(scripts[0]);
const code=fs.readFileSync(__dirname+"/audio_check.js","utf8");
assert.ok(scripts[0].includes(code));
assert.ok(!code.includes("pcm-s24"));
const stream=new Function(code+"\nreturn audio24Stream")();
const samples=JSON.parse(scripts[0].split("\nattachAudioChecks(")[1].split(");\nstartPlayer();")[0]);
assert.equal(samples.length,12);
const {audio24Markers,audio24File,audio24Compare,audio24Bounded}=new Function(code+"\nreturn {audio24Markers,audio24File,audio24Compare,audio24Bounded}")();
for(const rate of [44100,48000,96000])for(const channels of [2,6]){
  const tests=samples.filter(t=>t.rate===rate && t.channels===channels);
  assert.deepEqual(tests.map(t=>t.codec),["flac","alac"]);
  for(const test of [...tests,{codec:"pcm",channels,rate}]){
    const file=audio24File(test);
    const data=execFileSync("ffmpeg",["-v","error","-i","pipe:0","-c:a","pcm_f32le","-f","f32le","pipe:1"],{input:file});
    const float=new Float32Array(data.buffer,data.byteOffset,data.length/4);
    assert.equal(float.length,channels*4096);
    const planes=Array.from({length:channels},(_,c)=>float.filter((_,i)=>i%channels===c));
    const check=audio24Compare(test);
    const packets=test.packets || [[68,file.length-68,4096]];
    let start=0;
    for(const [p,n,duration] of packets){
      assert.ok(n>0 && p+n<=file.length);
      check.add(channels,rate,duration,c=>planes[c].subarray(start,start+duration));
      start+=duration;
    }
    assert.equal(start,4096);
    assert.equal(check.result(),"24-bit",test.codec+" "+rate+" "+channels);
    if(test.codec==="flac")assert.equal(Buffer.from(file.slice(0,4)).toString(),"fLaC");
    if(test.codec==="alac")assert.equal(file[test.config[0]+5],24);
    const verify=(ch,hz,n,plane)=>{
      const v=audio24Compare(test);v.add(ch,hz,n,plane);return v.result();
    };
    assert.equal(verify(channels,rate,4096,c=>planes[c].map(v=>Math.round(v*32768)/32768)),"Changed");
    assert.equal(verify(channels,rate,4096,c=>planes[(c+1)%channels]),"Changed");
    assert.equal(verify(channels,rate,4096,()=>new Float32Array(4096)),"Silent");
    assert.equal(verify(channels,rate,4000,c=>planes[c]),"Length");
    assert.equal(verify(1,rate,4096),"1 ch");
    assert.equal(verify(channels,32000,4096),"Rate");
  }
}
console.log("All 18 embedded audio files match at 24 bits. Precision, layout, order, silence, length and rate mismatches detected.");
(async()=>{
  for(const channels of [2,6])assert.equal(await stream({codec:"pcm",channels,rate:48000,packets:[]}),"Skipped");
  const parent=new AbortController();
  const pending=audio24Bounded(()=>new Promise(()=>{}),parent.signal);
  parent.abort();
  assert.equal(await pending,"Stopped");
  assert.equal(await audio24Bounded(()=>Promise.reject(new DOMException("","NotSupportedError")),new AbortController().signal),"No");
  console.log("Cancellation and unsupported-format handling passed.");
})().catch(e=>{console.error(e);process.exitCode=1});
