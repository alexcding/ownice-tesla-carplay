// Local preview only. Keep the latest continuous burst, up to 360 intervals.
// A pause above 250 ms starts a new burst, including any prolonged stalls.
function measureGaps() {
  let last, gaps = [], summary = "", pauses = 0, longest = 0;
  return {
    note(now) {
      if (last != null && now - last <= 250) {
        gaps.push(now - last);
        if (gaps.length > 360) gaps.shift();
      } else {
        if (last != null) { pauses++; longest = Math.max(longest, now-last); }
        gaps = [];
      }
      last = now;
    },
    read() {
      const idle = pauses ? " · pauses >250 ms "+pauses+" (max "+Math.round(longest)+" ms)" : "";
      // A single swipe at 30 fps may only contain ten pictures. Label
      // the last measured burst so a still screen can't masquerade as it.
      if (gaps.length < 8) return summary && summary+idle;
      const sorted = gaps.slice().sort((a,b) => a-b);
      const quantile = p => sorted[Math.ceil(p * sorted.length)-1].toFixed(1);
      const rate = gaps.length * 1000 / gaps.reduce((a,b) => a+b, 0);
      const sample = gaps.length < 30 ? " short burst" : "";
      summary = rate.toFixed(1)+" fps"+sample+" #"+pauses+" · "+quantile(.5)+"/"+quantile(.95)+"/"+quantile(1)+
        " ms · "+gaps.filter(g=>g>33.34).length+"/"+gaps.length+" long";
      return summary+idle;
    },
  };
}
const inputGaps = measureGaps(), drawGaps = measureGaps();
