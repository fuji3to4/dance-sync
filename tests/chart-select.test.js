import test from 'node:test';
import assert from 'node:assert/strict';
import { numericColumns, danceVsAudioColumns, groupDanceColumns, filterPairs, ols, assignColours, SERIES_COLOURS, MAX_SERIES } from '../src/ui/chart-columns.js';

test('numericColumns keeps only columns with a finite number, minus exclude', () => {
  const rows = [{ a: 1, b: 'x', c: NaN, d: 2 }, { a: 2, b: 'y', c: NaN, d: NaN }];
  assert.deepEqual(numericColumns(rows, ['d']), ['a']);
  assert.deepEqual(numericColumns(rows), ['a', 'd']);
  assert.deepEqual(numericColumns([]), []);
});

test('danceVsAudioColumns splits and drops bookkeeping columns', () => {
  const row = { t: 0, segment: 0, low_conf: 0, excluded: 0, body_speed: 1, nose_x: 1, rms: 1, onset: 1, chroma_3: 1, music_active: 1 };
  const { dance, audio } = danceVsAudioColumns([row]);
  assert.deepEqual(dance, ['body_speed', 'nose_x']);
  assert.deepEqual(audio, ['rms', 'onset', 'chroma_3', 'music_active']);
});

test('groupDanceColumns orders 全体, 関節ごと, 座標', () => {
  const g = groupDanceColumns(['nose_x', 'l_wrist_speed', 'bounce', 'body_speed', 'nose_ax', 'l_wrist_jerk']);
  assert.deepEqual(g.map((x) => x.label), ['全体', '関節ごと', '座標']);
  assert.deepEqual(g[0].cols, ['bounce', 'body_speed']);
  assert.deepEqual(g[1].cols, ['l_wrist_speed', 'l_wrist_jerk']);
  assert.deepEqual(g[2].cols, ['nose_x', 'nose_ax']);
});

test('filterPairs drops NaN pairs and excluded rows, keeps t', () => {
  const rows = [
    { t: 0, x: 1, y: 2, excluded: 0 },
    { t: 1, x: 2, y: NaN, excluded: 0 },
    { t: 2, x: 3, y: 4, excluded: 1 },
    { start_t: 5, x: 4, y: 5 },
  ];
  assert.deepEqual(filterPairs(rows, 'x', 'y', { dropExcluded: true }), { xs: [1, 4], ys: [2, 5], ts: [0, 5] });
  assert.deepEqual(filterPairs(rows, 'x', 'y', { dropExcluded: false }).xs, [1, 3, 4]);
});

test('ols fits a line; degenerate gives NaN', () => {
  const r = ols([0, 1, 2], [1, 3, 5]);
  assert.ok(Math.abs(r.slope - 2) < 1e-12 && Math.abs(r.intercept - 1) < 1e-12);
  assert.ok(Number.isNaN(ols([1, 1, 1], [1, 2, 3]).slope));
  assert.ok(Number.isNaN(ols([1], [1]).slope));
});

test('assignColours is stable while selected, reuses freed colours', () => {
  let m = assignColours({}, ['a', 'b']);
  assert.equal(m.a, SERIES_COLOURS[0]); assert.equal(m.b, SERIES_COLOURS[1]);
  m = assignColours(m, ['b', 'c']); // a removed
  assert.equal(m.b, SERIES_COLOURS[1]); assert.equal(m.c, SERIES_COLOURS[0]);
  m = assignColours(m, ['b', 'c', 'd']);
  assert.equal(m.d, SERIES_COLOURS[2]);
  assert.equal(MAX_SERIES, 6);
});
