import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeGrid, resampleLinear, fillShortGaps, savgol, derivative, median, percentile,
  pearson, xcorrLag, autocorrPeak, rollingMedian, circularStats,
} from '../src/core/signal.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (tol ${tol})`);

test('makeGrid length', () => {
  const g = makeGrid(1, 30);
  assert.equal(g.length, 31);
  near(g[30], 1, 1e-12);
});

test('resampleLinear interpolates', () => {
  assert.deepEqual(resampleLinear([0, 1], [0, 10], [0.5]), [5]);
});

test('resampleLinear NaN outside range, across NaN, and across big gaps', () => {
  const r = resampleLinear([0, 1], [0, 10], [-0.1, 1.1]);
  assert.ok(Number.isNaN(r[0]) && Number.isNaN(r[1]));
  const n = resampleLinear([0, 0.5, 1], [0, NaN, 2], [0.25, 0.75]);
  assert.ok(Number.isNaN(n[0]) && Number.isNaN(n[1]));
  const g = resampleLinear([0, 0.1, 0.6, 0.7], [0, 1, 6, 7], [0.05, 0.35, 0.65], 0.2);
  near(g[0], 0.5, 1e-12);
  assert.ok(Number.isNaN(g[1]));
  near(g[2], 6.5, 1e-12);
});

test('fillShortGaps', () => {
  assert.deepEqual(fillShortGaps([0, NaN, NaN, 3], 2), [0, 1, 2, 3]);
  const k = fillShortGaps([0, NaN, NaN, 3], 1);
  assert.ok(Number.isNaN(k[1]) && Number.isNaN(k[2]));
  const e = fillShortGaps([NaN, 1, NaN], 5);
  assert.ok(Number.isNaN(e[0]) && Number.isNaN(e[2]));
});

test('savgol exact on quadratic', () => {
  const v = Array.from({ length: 40 }, (_, i) => 0.3 * i * i - 2 * i + 5);
  const s = savgol(v, 7, 2);
  for (let i = 0; i < v.length; i++) near(s[i], v[i], 1e-9);
});

test('savgol per-run, short runs copied, NaN kept', () => {
  const v = [1, 2, 3, NaN, 5, 6, 7, 8, 9, 10, 11, 12, 13, NaN];
  const s = savgol(v, 7, 2);
  assert.ok(Number.isNaN(s[3]) && Number.isNaN(s[13]));
  assert.deepEqual(s.slice(0, 3), [1, 2, 3]);
  for (let i = 4; i < 13; i++) near(s[i], v[i], 1e-9);
});

test('derivative of sin', () => {
  const hz = 30;
  const t = makeGrid(2, hz);
  const v = t.map((x) => Math.sin(2 * Math.PI * x));
  const d = derivative(v, hz);
  for (let i = 1; i < t.length - 1; i++) near(d[i], 2 * Math.PI * Math.cos(2 * Math.PI * t[i]), 0.05);
});

test('derivative NaN handling', () => {
  const d = derivative([1, 2, NaN, 4, 5, NaN], 1);
  assert.equal(d[0], 1);
  assert.equal(d[1], 1);
  assert.ok(Number.isNaN(d[2]));
  assert.equal(d[3], 1);
  assert.equal(d[4], 1);
  assert.ok(Number.isNaN(d[5]));
  assert.ok(Number.isNaN(derivative([NaN, 1, NaN], 1)[1]));
});

test('median and percentile ignore NaN', () => {
  assert.equal(median([3, NaN, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.ok(Number.isNaN(median([NaN])));
  assert.equal(percentile([0, 10, NaN, 20], 50), 10);
  assert.equal(percentile([0, 10], 100), 10);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test('pearson', () => {
  near(pearson([1, 2, 3, 4], [2, 4, 6, 8]), 1, 1e-12);
  assert.ok(Number.isNaN(pearson([1, 2], [1, 2])));
  assert.ok(Number.isNaN(pearson([1, 1, 1], [1, 2, 3])));
  near(pearson([1, 2, 3, 99], [3, 2, 1, 5], [1, 1, 1, 0]), -1, 1e-12);
});

test('xcorrLag positive lag when a is delayed b', () => {
  const hz = 30;
  const n = 300;
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const b = Array.from({ length: n }, (_, i) => Math.sin(i * 0.2) + 0.5 * Math.sin(i * 0.07) + 0.2 * rnd());
  const a = b.map((_, t) => (t >= 3 ? b[t - 3] : NaN));
  const { r, lag } = xcorrLag(a, b, hz, 0.5);
  near(lag, 0.1, 0.01);
  assert.ok(r > 0.95);
  const m = a.map((_, t) => t > 100);
  near(xcorrLag(a, b, hz, 0.5, m).lag, 0.1, 0.01);
  const bad = xcorrLag([NaN, NaN], [NaN, NaN], hz, 0.5);
  assert.ok(Number.isNaN(bad.r) && Number.isNaN(bad.lag));
});

test('xcorrLag needs a minimum overlap (short noise mask gives NaN)', () => {
  const hz = 30;
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const a = Array.from({ length: 300 }, rnd), b = Array.from({ length: 300 }, rnd);
  const short = a.map((_, i) => i >= 100 && i < 115);
  const r15 = xcorrLag(a, b, hz, 0.5, short);
  assert.ok(Number.isNaN(r15.r) && Number.isNaN(r15.lag));
  const long = a.map((_, i) => i >= 100 && i < 160);
  assert.ok(Number.isFinite(xcorrLag(a, b, hz, 0.5, long).r));
});

test('autocorrPeak returns a fractional lag via parabolic interpolation', () => {
  const v = Array.from({ length: 600 }, (_, i) => Math.sin((2 * Math.PI * i) / 16.7));
  near(autocorrPeak(v, 5, 40).lag, 16.7, 0.15);
});

test('circularStats', () => {
  const c = circularStats([0.1, 0.1, 0.1]);
  near(c.R, 1, 1e-9);
  near(c.meanDeg, 36, 1e-9);
  assert.ok(circularStats(Array.from({ length: 100 }, (_, i) => i / 100)).R < 0.1);
  near(circularStats([0.9]).meanDeg, -36, 1e-9);
});

test('autocorrPeak finds period', () => {
  const v = Array.from({ length: 300 }, (_, i) => Math.sin((2 * Math.PI * i) / 15));
  const p = autocorrPeak(v, 5, 40);
  near(p.lag, 15, 0.1);
  assert.ok(p.r > 0.9);
});

test('rollingMedian removes spikes', () => {
  const r = rollingMedian([1, 1, 100, 1, 1], 3);
  assert.deepEqual(r, [1, 1, 1, 1, 1]);
});
