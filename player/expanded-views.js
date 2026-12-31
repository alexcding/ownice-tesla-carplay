  // Generated from the same rectangles as the receiver declaration.
  const DISPLAYS = /*LAYOUTS*/[];
  function closestArea(w,h) {
    let best = 0, coverage = 0;
    for (const [index,[width,height]] of this.areas.entries()) {
      const scale = Math.min(w/width,h/height);
      const pixels = width*height*scale*scale;
      if (pixels > coverage) { best=index; coverage=pixels; }
    }
    return best;
  }
  for (const profile of DISPLAYS) profile.area = closestArea;
  const PAIRED_RESOLUTIONS = DISPLAYS.filter(p=>p.key!=="high").map(p=>[p.key,p.label,p.h+"p"]);
