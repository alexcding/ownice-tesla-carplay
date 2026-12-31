// AirPlay supplies ADTS AAC without a timestamp shared with the video.
// Decode complete frames in order and keep a small Web Audio playout queue.
// Return false to retain the stock AAC player on unsupported browsers/streams.
function createMirrorAudio(selected) {
  const rates = [96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350];
  let context, decoder, format, stats, tail, next, timestamp, failed = false;
  const playing = new Set();

  const sound = document.getElementById("mirror-sound");
  const owner = window.frameElement?.ownerDocument;
  let promptTimer, idleTimer;
  function stateChanged() {
    clearTimeout(promptTimer);
    const blocked = decoder && context && context.state !== "running";
    if (stats) stats.running = context?.state === "running";
    if (!blocked) sound.hidden = true;
    else promptTimer = setTimeout(() => { sound.hidden = false; }, 350);
  }
  function prime() {
    clearTimeout(idleTimer);
    if (failed || !window.AudioContext || !window.AudioDecoder || !window.EncodedAudioChunk) return;
    try {
      // Open synchronously during the user's selection. Web Audio converts
      // the individual 44.1/48 kHz buffers to the device's output rate.
      if (!context || context.state === "closed") {
        context = new AudioContext({latencyHint:"interactive"});
        context.onstatechange = stateChanged;
      }
      if (context.state !== "running") context.resume().catch(() => {});
    } catch {
      fallback();
    }
  }
  function activate(event) {
    if (event.isTrusted && selected() && !event.target?.closest?.("#audio-check")) prime();
  }
  document.addEventListener("click", activate, true);
  // The receiver switch and settings belong to the same-origin parent.
  owner?.addEventListener("click", activate, true);
  window.addEventListener("pagehide", () => {
    owner?.removeEventListener("click", activate, true);
    release();
  });
  window.addEventListener("pageshow", () => owner?.addEventListener("click", activate, true));
  function clear() {
    for (const node of playing) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    playing.clear();
    next = 0;
  }
  function stop() {
    clear();
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = format = tail = stats = null;
    timestamp = 0;
    failed = false;
    delete __zq.mirrorAudio;
    stateChanged();
    // Format changes and short track gaps reset the AAC decoder only.
    // Keep the activated output clock running across these transitions.
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!decoder && context?.state === "running") context.suspend().catch(() => {});
    }, 5000);
  }
  function release() {
    stop();
    clearTimeout(idleTimer);
    if (!context) return;
    context.onstatechange = null;
    context.close().catch(() => {});
    context = null;
  }
  function fallback() {
    release();
    failed = true;
  }
  function output(frame) {
    try {
      const pcm = context.createBuffer(frame.numberOfChannels, frame.numberOfFrames, frame.sampleRate);
      for (let ch = 0; ch < frame.numberOfChannels; ++ch)
        frame.copyTo(pcm.getChannelData(ch), {planeIndex:ch, format:"f32-planar"});
      const now = context.currentTime;
      // A delayed burst or a blocked autoplay prompt must not leave the
      // picture permanently ahead. Only discard audio that is backed up.
      if (next - now > .145) {
        clear();
        stats.catchups++;
      }
      if (next < now + .004) next = now + .030;
      const node = context.createBufferSource();
      node.buffer = pcm;
      node.connect(context.destination);
      node.onended = () => { playing.delete(node); node.disconnect(); };
      playing.add(node);
      node.start(next);
      next += pcm.duration;
      stats.frames++;
      stats.queuedMs = Math.round((next - now) * 1000);
      stats.running = context.state === "running";
    } catch {
      fallback();
    } finally {
      frame.close();
    }
  }
  function open(index, channels) {
    const rate = rates[index];
    prime();
    if (!context) throw Error("Cannot start Web Audio");
    stats = __zq.mirrorAudio = {frames:0, catchups:0};
    const instance = decoder = new AudioDecoder({
      output:frame => instance === decoder ? output(frame) : frame.close(),
      error:() => { if (instance === decoder) fallback(); }
    });
    // MPEG-4 AudioSpecificConfig for AAC-LC. The decoder receives raw
    // access units with the transport header and optional CRC removed.
    format = index * 8 + channels;
    timestamp = 0;
    next = 0;
    decoder.configure({codec:"mp4a.40.2", sampleRate:rate, numberOfChannels:channels,
      description:new Uint8Array([0x10 | (index >> 1), (index << 7) | (channels << 3)])});
    stateChanged();
  }
  function push(data) {
    if (failed || !window.AudioContext || !window.AudioDecoder || !window.EncodedAudioChunk) return false;
    try {
      let bytes = new Uint8Array(data);
      if (tail?.length) {
        bytes = new Uint8Array(tail.length + data.byteLength);
        bytes.set(tail);
        bytes.set(new Uint8Array(data), tail.length);
      }
      while (bytes.length >= 7) {
        const index = (bytes[2] >> 2) & 15;
        const channels = ((bytes[2] & 1) << 2) | (bytes[3] >> 6);
        const header = bytes[1] & 1 ? 7 : 9;
        const size = ((bytes[3] & 3) << 11) | (bytes[4] << 3) | (bytes[5] >> 5);
        if (bytes[0] !== 255 || (bytes[1] & 246) !== 240 || (bytes[2] >> 6) !== 1 ||
            !rates[index] || channels < 1 || channels > 2 || (bytes[6] & 3) || size <= header) {
          fallback();
          return false;
        }
        if (bytes.length < size) break;
        if (decoder && format !== index * 8 + channels) stop();
        if (!decoder) open(index, channels);
        decoder.decode(new EncodedAudioChunk({type:"key", timestamp:Math.round(timestamp),
          data:bytes.subarray(header, size)}));
        timestamp += 1024000000 / rates[index];
        bytes = bytes.subarray(size);
      }
      tail = bytes.slice();
      return true;
    } catch {
      fallback();
      return false;
    }
  }
  return {push, stop, prime, release};
}
