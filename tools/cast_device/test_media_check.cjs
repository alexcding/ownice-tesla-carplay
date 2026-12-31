// Validate the exact direct-play assets on disk or retrieved from the box.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {execFileSync}=require("node:child_process");
const src=process.argv[2];
const html=src.endsWith(".zip")?execFileSync("unzip",["-p",src,"payload/cast.html"],{encoding:"utf8"}):fs.readFileSync(src,"utf8");
const tests=JSON.parse(html.split("const channelTests=")[1].split(";\n")[0]);
const code=["media_check.js","audio_check.js"].map(n=>fs.readFileSync(__dirname+"/"+n,"utf8")).join("\n");
assert.ok(html.includes(code));
const {mediaBytes}=new Function(code+"\nreturn {mediaBytes}")();
for(const [,id] of code.matchAll(/\$\("#(ac-[a-z-]+)"\)/g)){
  assert.equal(html.split('id="'+id+'"').length,2,id);
}
assert.ok(html.includes("if(openAudioPage())return;"));
assert.doesNotMatch(code,/createMediaElementSource|window.open\(|location\.(assign|replace)|fetch\(/);
(async()=>{
  for(const n of [2,6,8]){
    const test=tests[n];
    const wav=await mediaBytes("wav",n,test);
    const raw=Buffer.from(wav.subarray(68));
    assert.equal(raw.length,n*n*48000*3);
    for(let i=0;i<n*48000;i++)for(let c=0;c<n;c++){
      const v=raw.readIntLE((i*n+c)*3,3);
      if(i%48000<9600 || i%48000>=28800 || Math.floor(i/48000)!==c)assert.equal(v,0);
      if(i%48000===11520 && Math.floor(i/48000)===c)assert.ok(Math.abs(v)>230000);
      assert.ok(Math.abs(v)<260000);
    }
    for(const path of ["wav","flac","mp4","mse"]){
      const bytes=await mediaBytes(path,n,test);
      if(path==="mse"){
        assert.equal(test.parts.length,n+1);assert.equal(test.parts.at(-1),bytes.length);
        for(const at of test.parts.slice(0,-1))assert.equal(Buffer.from(bytes.subarray(at+4,at+8)).toString(),"moof");
      }
      const decoded=execFileSync("ffmpeg",["-v","error","-i","pipe:0","-f","s24le","pipe:1"],{input:bytes,maxBuffer:12*1024*1024});
      assert.ok(decoded.equals(raw),n+" channel "+path);
    }
    console.log(n+" ch WAV, raw FLAC, MP4 FLAC, MSE boundaries, 24-bit precision and channel order passed");
  }
})().catch(error=>{console.error(error);process.exitCode=1});
