// Keep decoding reference frames during a phone layout change. Retain just
// the newest frame, including the final frame of a stationary launcher.
let layoutHeld = false, layoutFrame = null, layoutDeadline;
function endLayout(paint) {
  clearTimeout(layoutDeadline);
  layoutHeld = false;
  const frame = layoutFrame;
  layoutFrame = null;
  if (frame) {
    try {
      if (paint) draw(frame, frame.displayWidth, frame.displayHeight);
    } finally { frame.close(); }
  }
}
function holdLayout() {
  layoutHeld = true;
  clearTimeout(layoutDeadline);
  // A lost controller or backgrounded page must never wedge playback.
  layoutDeadline = setTimeout(() => endLayout(true), 4000);
}
