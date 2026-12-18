// decodeVideoAudio glue with a fake Web Audio API: chunked sample reading, ADTS framing, priming trim.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { decodeVideoAudio, AudioCodecError } from '../src/audio/video-audio.js';
import { probeMedia } from '../src/video/frame-source.js';

const CLICK = 'samples/click_1s.mp4';
const PCM = 'samples/fmt_pcm.mov';

// Fake decoder: counts ADTS frames; output = ramp (value = native sample index) of
// frames*1024 - dropped samples, "resampled" by index scaling to the context rate.
let dropped = 0, decodeCalls = [], failDecode = false;
function countAdtsFrames(u8) {
  let n = 0, p = 0;
  while (p < u8.length) {
    assert.equal(u8[p], 0xff); assert.equal(u8[p + 1] & 0xf6, 0xf0);
    p += ((u8[p + 3] & 3) << 11) | (u8[p + 4] << 3) | (u8[p + 5] >> 5);
    n++;
  }
  assert.equal(p, u8.length);
  return n;
}
class FakeBuffer {
  constructor({ length, numberOfChannels, sampleRate }) {
    this.length = length; this.numberOfChannels = numberOfChannels; this.sampleRate = sampleRate;
    this.ch = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration() { return this.length / this.sampleRate; }
  getChannelData(c) { return this.ch[c]; }
  copyToChannel(src, c) { this.ch[c].set(src); }
}
class FakeCtx {
  constructor(ch, length, rate) { this.length = length; this.sampleRate = rate; }
  async decodeAudioData(ab) {
    if (failDecode) throw new Error('Decoding failed');
    const u8 = new Uint8Array(ab);
    const native = 44100; // click_1s.mp4 track rate
    const frames = countAdtsFrames(u8);
    decodeCalls.push({ rate: this.sampleRate, frames });
    const nNative = frames * 1024 - dropped;
    const len = Math.round(nNative * this.sampleRate / native);
    const b = new FakeBuffer({ length: len, numberOfChannels: 1, sampleRate: this.sampleRate });
    for (let i = 0; i < len; i++) b.ch[0][i] = dropped + i * native / this.sampleRate;
    return b;
  }
  createBufferSource() { const ctx = this; return { connect() {}, start() {}, set buffer(b) { ctx.src = b; } }; }
  async startRendering() {
    const out = new FakeBuffer({ length: this.length, numberOfChannels: 1, sampleRate: this.sampleRate });
    out.ch[0].set(this.src.getChannelData(0).subarray(0, this.length));
    return out;
  }
}
before(() => { globalThis.OfflineAudioContext = FakeCtx; globalThis.AudioBuffer = FakeBuffer; });
after(() => { delete globalThis.OfflineAudioContext; delete globalThis.AudioBuffer; });

const blobOf = (path) => new Blob([readFileSync(path)]);

test('adts path: untrimming decoder -> media_time (1024) dropped by us', { skip: !existsSync(CLICK) && 'sample not present' }, async () => {
  dropped = 0; decodeCalls = []; failDecode = false;
  const file = blobOf(CLICK);
  const r = await decodeVideoAudio(file, await probeMedia(file), { mode: 'auto' });
  assert.equal(r.path, 'adts');
  assert.deepEqual(decodeCalls, [{ rate: 44100, frames: 64 }, { rate: 44100, frames: 131 }]);
  assert.equal(r.mediaTime, 1024);
  assert.equal(r.decoderTrimmed, 0);
  assert.equal(r.trim, 1024);
  assert.equal(r.mono[0], 1024); // index 0 = media_time
  assert.equal(r.mono.length, 131 * 1024 - 1024);
});

test('adts path: decoder already dropped the priming -> no extra trim', { skip: !existsSync(CLICK) && 'sample not present' }, async () => {
  dropped = 1024; decodeCalls = []; failDecode = false;
  const file = blobOf(CLICK);
  const r = await decodeVideoAudio(file, null, { mode: 'adts' });
  assert.equal(r.decoderTrimmed, 1024);
  assert.equal(r.trim, 0);
  assert.equal(r.mono[0], 1024);
});

test('adts path: decoder dropped 2112 (more than media_time) -> nothing more, never negative', { skip: !existsSync(CLICK) && 'sample not present' }, async () => {
  dropped = 2112; decodeCalls = []; failDecode = false;
  const r = await decodeVideoAudio(blobOf(CLICK), null);
  assert.equal(r.trim, 0);
  assert.equal(r.mono[0], 2112);
});

test('whole mode bypasses ADTS', { skip: !existsSync(CLICK) && 'sample not present' }, async () => {
  dropped = 0; decodeCalls = []; failDecode = false;
  // the fake decoder only understands ADTS, so feed it a fake that accepts anything
  const orig = FakeCtx.prototype.decodeAudioData;
  FakeCtx.prototype.decodeAudioData = async function () { return new FakeBuffer({ length: 4410, numberOfChannels: 2, sampleRate: 44100 }); };
  try {
    const r = await decodeVideoAudio(blobOf(CLICK), null, { mode: 'whole' });
    assert.equal(r.path, 'whole');
    assert.equal(r.mono.length, 4410);
  } finally { FakeCtx.prototype.decodeAudioData = orig; }
});

test('non-AAC audio that the browser cannot decode -> AudioCodecError naming the codec', { skip: !existsSync(PCM) && 'sample not present' }, async () => {
  failDecode = true;
  try {
    await assert.rejects(decodeVideoAudio(blobOf(PCM), null), (e) => {
      assert.ok(e instanceof AudioCodecError);
      assert.equal(e.message, '音声の形式（sowt）をこのブラウザで読み込めません。ffmpeg -i 入力 -c:v copy -c:a aac 出力.mp4 で変換してください');
      assert.match(e.detail, /adts: not an AAC track/);
      return true;
    });
  } finally { failDecode = false; }
});

test('AAC whose ADTS and whole decode both fail -> AudioCodecError', { skip: !existsSync(CLICK) && 'sample not present' }, async () => {
  failDecode = true;
  try {
    await assert.rejects(decodeVideoAudio(blobOf(CLICK), null), (e) => e instanceof AudioCodecError && /mp4a\.40\.2/.test(e.message));
    await assert.rejects(decodeVideoAudio(blobOf(CLICK), null, { mode: 'adts' }), (e) => !(e instanceof AudioCodecError));
  } finally { failDecode = false; }
});
