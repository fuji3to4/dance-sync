import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePoseFrames } from './helpers/synth.js';
import { preprocessPoses } from '../src/core/pose-preprocess.js';
import { computeDanceFeatures, detectHits } from '../src/core/dance-features.js';
import { median } from '../src/core/signal.js';
import { DEFAULTS } from '../src/core/config.js';

const W = 640, H = 480, TORSO = 100;
const run = (duration, fn) => {
  const frames = makePoseFrames({ duration, fps: 30, width: W, height: H, fn });
  return computeDanceFeatures(preprocessPoses(frames, { width: W, height: H, duration }));
};
const base = { hip: [320, 300], torso: TORSO };

test('constant-velocity wrist has speed ~1 torso/s', () => {
  const r = run(4, (t) => ({ ...base, overrides: { r_wrist: [320 + 50 + 100 * t, 300] } }));
  const v = r.grid.r_wrist_speed.slice(10, -10);
  for (const x of v) assert.ok(Math.abs(x - 1) < 0.05, `speed ${x}`);
});

test('move-then-freeze (0.3 s moving, 0.2 s still) yields a hit at each freeze onset', () => {
  const pos = (t) => {
    const c = Math.floor(t / 0.5 + 1e-9), ph = t - c * 0.5;
    return (c * 0.3 + Math.min(ph, 0.3)) * 100;   // px; 1 torso/s
  };
  const dur = 6;
  const r = run(dur, (t) => ({ hip: [50 + pos(t), 300], torso: TORSO }));
  const onsets = [];
  for (let c = 0; c < dur / 0.5; c++) onsets.push(c * 0.5 + 0.3);
  const expected = onsets.filter((o) => o > 0.5 && o < dur - 0.5);
  for (const o of expected) {
    const near = r.hits.find((h) => Math.abs(h.t - o) <= 1 / 30 + 1e-9);
    assert.ok(near, `no hit near ${o}; hits=${r.hits.map((h) => h.t.toFixed(3))}`);
  }
  assert.ok(Math.abs(r.hits.length - dur / 0.5) <= 1, `count ${r.hits.length}`);
});

test('1 Hz vertical bobbing gives ~120 bpm body tempo', () => {
  const r = run(20, (t) => ({ hip: [320, 300 + 30 * Math.sin(2 * Math.PI * t)], torso: TORSO }));
  const m = median(r.tempo.body_tempo_bpm);
  assert.ok(Math.abs(m - 120) <= 3, `median ${m}`);
  assert.ok(Math.abs(r.stats.median_body_tempo_bpm - 120) <= 3);
});

test('body tempo is not quantized to integer-lag BPM (107.7 bpm)', () => {
  const r = run(20, (t) => ({ hip: [320, 300 + 30 * Math.sin(2 * Math.PI * (107.7 / 120) * t)], torso: TORSO }));
  const m = median(r.tempo.body_tempo_bpm);
  assert.ok(Math.abs(m - 107.7) <= 1, `median ${m}`);
});

test('all low_conf yields no hits, NaN tempo, no throw', () => {
  const r = run(8, () => null);
  assert.deepEqual(r.hits, []);
  assert.ok(r.tempo.t.length > 0);
  assert.ok(r.tempo.body_tempo_bpm.every(Number.isNaN));
  assert.ok(r.grid.body_speed.every(Number.isNaN));
});

test('detectHits reports the descending half-drop crossing, linearly interpolated', () => {
  const s = [0, 2, 2, 2, 1.5, 0.5, 0, 0];
  const t = s.map((_, i) => i / 30);
  const hits = detectHits(t, s, DEFAULTS);
  assert.equal(hits.length, 1);
  // prePeak 2, s_min 0 (first plateau sample, index 6) -> half level 1, crossed midway between idx 4 and 5.
  assert.ok(Math.abs(hits[0].t - 4.5 / 30) < 1e-9, `t=${hits[0].t}`);
  assert.ok(Math.abs(hits[0].strength - 2) < 1e-9);
});

test('detectHits ignores a stair-step plateau that is followed by a lower value', () => {
  // 1-plateau (10 frames > hit_min_interval_s) is not a minimum: the series drops to 0.2 afterwards.
  const s = [2, 2, 2, ...new Array(10).fill(1), 0.2, 0.2, 0.2, 0.4];
  const t = s.map((_, i) => i / 30);
  const hits = detectHits(t, s, DEFAULTS);
  assert.equal(hits.length, 1);
  // true minimum at index 13, prePeak 1 -> half level 0.6, crossed midway between idx 12 and 13.
  assert.ok(Math.abs(hits[0].t - 12.5 / 30) < 1e-9, `t=${hits[0].t}`);
});

test('stats carries the segment count from preprocessing', () => {
  const r = run(4, () => ({ ...base }));
  assert.equal(r.stats.segments, 1);
});
