// Browser audio decode: any container/codec the browser supports -> mono Float32Array at 44.1 kHz.
const SR = 44100;

/**
 * @param {ArrayBuffer} arrayBuffer encoded audio (or a video file with an audio track); detached by decoding, so pass a buffer you do not reuse
 * @returns {Promise<Float32Array>} mono (channel average) at 44100 Hz
 */
export async function decodeToMono44k(arrayBuffer) {
  const decodeCtx = new OfflineAudioContext(1, 1, SR);
  // decodeAudioData detaches its input (callers pass a fresh file.arrayBuffer() each time).
  const decoded = await decodeCtx.decodeAudioData(arrayBuffer);
  const length = Math.round(decoded.duration * SR);
  if (length < 1) throw new Error('empty audio track');
  // Rendering into a 1-channel destination downmixes (speaker rules: mono = average of L and R).
  const ctx = new OfflineAudioContext(1, length, SR);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.connect(ctx.destination);
  src.start(0);
  const rendered = await ctx.startRendering();
  return rendered.getChannelData(0).slice();
}
