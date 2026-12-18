import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudio, onsetEnvelope } from '../src/audio/audio-analysis.js';
import { getEssentia, newEssentia } from './helpers/essentia-node.js';
import { clickTrack, seededRandom } from './helpers/synth.js';
import { median } from '../src/core/signal.js';

const essentia = getEssentia();
const HOP_S = 1470 / 44100;

test('120 BPM click track: bpm, beats, frame grid, low band on beats', () => {
  const r = analyzeAudio(essentia, clickTrack({ bpm: 120, seconds: 30 }));
  assert.ok(Math.abs(r.bpm - 120) <= 1, `bpm ${r.bpm}`);
  const ivs = r.beats.slice(1).map((b, i) => b - r.beats[i]);
  assert.ok(Math.abs(median(ivs) - 0.5) <= 0.01, `interval ${median(ivs)}`);
  assert.ok(Math.abs(r.frames.t.length - Math.floor(30 * 30)) <= 1, `rows ${r.frames.t.length}`);
  assert.ok(Math.abs(r.frames.t[10] - 10 * HOP_S) < 1e-9);
  for (const c of ['rms', 'onset', 'low', 'high', 'centroid', 'music_active', 'chroma_0', 'chroma_11']) {
    assert.equal(r.frames[c].length, r.frames.t.length, c);
  }
  const on = [], off = [];
  r.frames.t.forEach((t, i) => {
    const ph = (t % 0.5) / 0.5; // 0 at kick
    if (ph < 0.1) on.push(r.frames.low[i]);
    else if (ph > 0.4 && ph < 0.6) off.push(r.frames.low[i]);
  });
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  assert.ok(mean(on) > mean(off) * 2, `low on ${mean(on)} off ${mean(off)}`);
  assert.equal(typeof r.key, 'string');
  assert.ok(['major', 'minor'].includes(r.scale));
});

test('leading silence gives music_active 0 then 1', () => {
  const sig = clickTrack({ bpm: 120, seconds: 20, leadSilence: 3 });
  // quiet noise bed after the lead-in, so only the lead-in is digitally silent
  const rnd = seededRandom(4);
  for (let i = 3 * 44100; i < sig.length; i++) sig[i] += 0.01 * (rnd() * 2 - 1);
  const r = analyzeAudio(essentia, sig);
  r.frames.t.forEach((t, i) => {
    if (t < 2.9) assert.equal(r.frames.music_active[i], 0, `t=${t}`);
    if (t > 3.5) assert.equal(r.frames.music_active[i], 1, `t=${t}`);
  });
});

test('3 s of noise: no throw, no tempo', () => {
  const rnd = seededRandom(3);
  const noise = Float32Array.from({ length: 3 * 44100 }, () => (rnd() * 2 - 1) * 0.3);
  const r = analyzeAudio(essentia, noise);
  assert.equal(r.bpm, null);
  assert.deepEqual(r.beats, []);
  assert.equal(r.beatConfidence, null);
  assert.ok(r.frames.t.length > 80);
});

test('onsetEnvelope at 30 Hz matches the frame onset column', () => {
  const sig = clickTrack({ bpm: 120, seconds: 6 });
  const env = onsetEnvelope(essentia, sig, 30);
  const r = analyzeAudio(essentia, sig);
  assert.equal(env.length, r.frames.onset.length);
  assert.ok(Math.abs(env[20] - r.frames.onset[20]) < 1e-6 * (1 + Math.abs(env[20])));
});

test('analyzeAudio is exactly reproducible (same and fresh essentia instance)', () => {
  const sig = clickTrack({ bpm: 120, seconds: 30 });
  const a = analyzeAudio(essentia, sig);
  const b = analyzeAudio(essentia, sig);
  const c = analyzeAudio(newEssentia(), sig);
  assert.deepStrictEqual(b, a);
  assert.deepStrictEqual(c, a);
});
