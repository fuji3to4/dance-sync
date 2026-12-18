import test from 'node:test';
import assert from 'node:assert/strict';
import { alignOffset } from '../src/core/align.js';
import { onsetEnvelope } from '../src/audio/audio-analysis.js';
import { getEssentia } from './helpers/essentia-node.js';
import { seededRandom } from './helpers/synth.js';

const essentia = getEssentia();
const SR = 44100;

// Aperiodic "music": decaying tone bursts at random times, random pitch.
function music(seconds, seed) {
  const rnd = seededRandom(seed);
  const out = new Float32Array(seconds * SR);
  let t = 0.2;
  while (t < seconds - 0.5) {
    const f = 100 + rnd() * 1500, n = Math.round((0.05 + rnd() * 0.15) * SR), s0 = Math.round(t * SR);
    for (let i = 0; i < n && s0 + i < out.length; i++) out[s0 + i] += 0.6 * Math.sin(2 * Math.PI * f * i / SR) * Math.exp(-i / (0.4 * n));
    t += 0.15 + rnd() * 0.9;
  }
  return out;
}
const rms = (x) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);

test('alignOffset recovers a 2.37 s delay under 10 dB noise', () => {
  const m = music(25, 11);
  const delay = Math.round(2.37 * SR);
  const rec = new Float32Array(m.length + delay);
  rec.set(m, delay);
  const rnd = seededRandom(5);
  const sigma = rms(rec) / Math.sqrt(10);
  for (let i = 0; i < rec.length; i++) rec[i] += sigma * (rnd() + rnd() + rnd() + rnd() - 2) * Math.sqrt(3);
  const { offset, r } = alignOffset(onsetEnvelope(essentia, rec, 30), onsetEnvelope(essentia, m, 30), 30);
  assert.ok(Math.abs(offset - 2.37) <= 0.01, `offset ${offset}`);
  assert.ok(r > 0.5, `r ${r}`);
});

test('unrelated noise gives weak r', () => {
  const rnd = seededRandom(9), rnd2 = seededRandom(10);
  const a = Float32Array.from({ length: 25 * SR }, () => rnd() * 2 - 1);
  const b = Float32Array.from({ length: 25 * SR }, () => rnd2() * 2 - 1);
  const { r } = alignOffset(onsetEnvelope(essentia, a, 30), onsetEnvelope(essentia, b, 30), 30);
  assert.ok(r < 0.3, `r ${r}`);
});

test('alignOffset handles a negative offset (music starts before recording)', () => {
  const m = music(25, 12);
  const rec = m.slice(Math.round(1.5 * SR));
  const { offset, r } = alignOffset(onsetEnvelope(essentia, rec, 30), onsetEnvelope(essentia, m, 30), 30);
  assert.ok(Math.abs(offset + 1.5) <= 0.02, `offset ${offset}`);
  assert.ok(r > 0.8);
});
