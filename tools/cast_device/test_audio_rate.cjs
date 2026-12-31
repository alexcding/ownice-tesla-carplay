const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync(__dirname + "/audio-rate.js", "utf8");
const rate = new Function(source + "\nreturn createAudioRate()")();
assert.equal(rate.read("link", 0), null);
// 44,100 stereo 16-bit frames/s, including the ring wrap.
for (let t = 0; t < 10000; t += 250) {
  rate.add(44100, "link", t);
  assert.equal(rate.read("link", t), t < 1000 ? 0 : 1411);
}
assert.equal(rate.read("airPlay", 10000), null);
rate.add(16000, "airPlay", 10000);
assert.equal(rate.read("airPlay", 11000), 128);
assert.equal(rate.read("airPlay", 11200), null);
rate.add(4096, "airPlay", 15000);
assert.equal(rate.read("airPlay", 15000), 0);
rate.reset();
assert.equal(rate.read("airPlay", 15001), null);
// 17-packet bursts with gaps leave empty buckets, never stale bytes.
for (let t = 0; t < 12000; t += 400) {
  for (let j = 0; j < 17; j++) rate.add(4096, "link", t);
  if (t >= 4000) assert.equal(rate.read("link", t), 1393);
}
console.log("Audio rate, bursts, idle, mode switch and reset passed");
