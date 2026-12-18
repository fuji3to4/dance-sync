import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectTarget } from '../src/core/pose-select.js';
import { preprocessPoses } from '../src/core/pose-preprocess.js';
import { makePoseFrames, makeLandmarks } from './helpers/synth.js';

const W = 1000, H = 1000;
const det = (hip, torso) => ({ image: makeLandmarks({ hip, torso }, W, H), world: [] });
const info = (duration, width = W, height = H) => ({ width, height, duration, codec: '', rotation: 0 });

test('selectTarget: largest without prev, nearest with prev, -1 when empty', () => {
  const small = det([200, 200], 10), big = det([700, 700], 20);
  const r = selectTarget([small, big], null, W, H);
  assert.equal(r.index, 1);
  assert.ok(r.center);
  const smallNear = det([710, 700], 10), bigFar = det([200, 200], 20);
  const r2 = selectTarget([bigFar, smallNear], r.center, W, H);
  assert.equal(r2.index, 1);
  const e = selectTarget([], null, W, H);
  assert.equal(e.index, -1);
  assert.equal(e.center, null);
});

test('portrait aspect: wrist 400 px right of hip is 1.0 torso', () => {
  const frames = makePoseFrames({ duration: 1, fps: 30, width: 1080, height: 1920,
    fn: () => ({ hip: [540, 960], torso: 400, overrides: { l_wrist: [940, 960] } }) });
  const { grid } = preprocessPoses(frames, info(1, 1080, 1920));
  assert.ok(Math.abs(grid.l_wrist_x[10] - 1) < 1e-6);
  assert.ok(Math.abs(grid.l_wrist_y[10]) < 1e-6);
  assert.ok(Math.abs(grid.hip_c_ax[10] - 540 / 400) < 1e-6);
  assert.ok(Math.abs(grid.hip_c_ay[10] + 960 / 400) < 1e-6);
  assert.equal(grid.low_conf[10], 0);
});

const visFrames = (gapEnd) => makePoseFrames({ duration: 3, fps: 30, width: W, height: H,
  fn: (t) => ({ hip: [500, 500], torso: 300, visibility: t >= 1 && t < gapEnd ? 0.2 : 1 }) });

test('short low-visibility gap is interpolated, long one is low_conf', () => {
  const a = preprocessPoses(visFrames(1.1), info(3)).grid;
  const i = 32; // t = 1.0667
  assert.equal(a.low_conf[i], 0);
  assert.ok(Number.isFinite(a.nose_x[i]));
  const b = preprocessPoses(visFrames(1.5), info(3));
  const j = 30; // t = 1.0
  assert.equal(b.grid.low_conf[j + 5], 1);
  assert.ok(Number.isNaN(b.grid.nose_x[j + 5]));
  assert.ok(b.stats.low_conf_ratio > 0 && b.stats.low_conf_ratio < 1);
});

test('hip jump creates a new segment with its own torso scale', () => {
  const frames = makePoseFrames({ duration: 2, fps: 30, width: W, height: H,
    fn: (t) => t < 1 ? { hip: [200, 500], torso: 300 } : { hip: [800, 500], torso: 150 } });
  const { grid, stats } = preprocessPoses(frames, info(2));
  assert.equal(stats.segments, 2);
  assert.equal(grid.segment[0], 0);
  assert.equal(grid.segment[grid.segment.length - 1], 1);
  assert.ok(Math.abs(grid.hip_c_ax[5] - 200 / 300) < 1e-6);
  assert.ok(Math.abs(grid.hip_c_ax[50] - 800 / 150) < 1e-6);
  assert.ok(Math.abs(grid.l_wrist_x[50] + 0.5) < 1e-6);
});

test('no person at all: all low_conf, no throw', () => {
  const frames = makePoseFrames({ duration: 1, fps: 30, width: W, height: H, fn: () => null });
  const { grid, stats } = preprocessPoses(frames, info(1));
  assert.ok(grid.t.length > 0);
  assert.ok(grid.low_conf.every((v) => v === 1));
  assert.equal(stats.low_conf_ratio, 1);
});
