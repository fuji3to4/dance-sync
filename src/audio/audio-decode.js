// Browser audio decode: any container/codec the browser supports -> mono Float32Array at 44.1 kHz.
export const SR = 44100;

/**
 * Downmix an AudioBuffer to mono at 44.1 kHz by rendering it through a 1-channel OfflineAudioContext
 * (speaker rules: mono = average of the channels for stereo). Resamples if the buffer is not 44.1 kHz.
 * @param {AudioBuffer} decoded
 * @returns {Promise<Float32Array>}
 */
export async function renderMono44k(decoded) {
  const length = Math.round(decoded.duration * SR);
  if (length < 1) throw new Error('empty audio track');
  const ctx = new OfflineAudioContext(1, length, SR);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.connect(ctx.destination);
  src.start(0);
  const rendered = await ctx.startRendering();
  return rendered.getChannelData(0).slice();
}

/**
 * @param {ArrayBuffer} arrayBuffer encoded audio (or a video file with an audio track); detached by decoding, so pass a buffer you do not reuse
 * @returns {Promise<Float32Array>} mono (channel average) at 44100 Hz
 */
export async function decodeToMono44k(arrayBuffer) {
  const decodeCtx = new OfflineAudioContext(1, 1, SR);
  // decodeAudioData detaches its input (callers pass a fresh file.arrayBuffer() each time).
  const decoded = await decodeCtx.decodeAudioData(arrayBuffer);
  return renderMono44k(decoded);
}
