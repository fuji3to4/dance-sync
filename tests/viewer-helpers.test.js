import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestRow, normalizeMax, beatLines, barBeatAt, containRect, windowRange, valueAt, offsetLabel } from '../src/ui/viewer-helpers.js';

test('nearestRow picks nearest by t', () => {
  const rows = [0, 0.1, 0.2, 0.5].map((t) => ({ t }));
  assert.equal(nearestRow(rows, -1), 0);
  assert.equal(nearestRow(rows, 0.14), 1);
  assert.equal(nearestRow(rows, 0.16), 2);
  assert.equal(nearestRow(rows, 9), 3);
  assert.equal(nearestRow([], 1), -1);
});

test('normalizeMax scales max to 1 and keeps NaN', () => {
  const r = normalizeMax([0, 2, 4, NaN]);
  assert.deepEqual(r.slice(0, 3), [0, 0.5, 1]);
  assert.ok(Number.isNaN(r[3]));
  assert.deepEqual(normalizeMax([0, 0]), [0, 0]);
});

test('beatLines marks bar starts', () => {
  const l = beatLines([{ t: 1, beat_in_bar: 4 }, { t: 2, beat_in_bar: 1 }]);
  assert.deepEqual(l, [{ t: 1, bar: false }, { t: 2, bar: true }]);
});

test('barBeatAt uses last beat at or before t', () => {
  const b = [{ t: 1, bar: 1, beat_in_bar: 1 }, { t: 2, bar: 1, beat_in_bar: 2 }];
  assert.equal(barBeatAt(b, 0.5), null);
  assert.equal(barBeatAt(b, 2.4), '1:2');
});

test('containRect letterboxes', () => {
  assert.deepEqual(containRect(200, 100, 100, 100), { x: 50, y: 0, w: 100, h: 100 });
  assert.deepEqual(containRect(100, 200, 100, 50), { x: 0, y: 75, w: 100, h: 50 });
});

test('windowRange follows t +-half and clamps to data range', () => {
  assert.deepEqual(windowRange(20, 5, 0, 100), [15, 25]);
  assert.deepEqual(windowRange(1, 5, 0, 100), [0, 10]);
  assert.deepEqual(windowRange(99, 5, 0, 100), [90, 100]);
  assert.deepEqual(windowRange(3, 5, 0, 4), [0, 4]);
});

test('valueAt interpolates linearly, skips null gaps', () => {
  const t = [0, 1, 2], v = [0, 10, null];
  assert.equal(valueAt(t, v, 0.5), 5);
  assert.equal(valueAt(t, v, 1), 10);
  assert.equal(valueAt(t, v, 1.5), null);
  assert.equal(valueAt(t, v, -1), 0);
  assert.equal(valueAt(t, v, 5), null);
  assert.equal(valueAt([], [], 1), null);
});

test('offsetLabel formats signed ms, empty for NaN', () => {
  assert.equal(offsetLabel(30), '+30ms');
  assert.equal(offsetLabel(-12.4), '\u221212ms');
  assert.equal(offsetLabel(0), '0ms');
  assert.equal(offsetLabel(NaN), '');
  assert.equal(offsetLabel(undefined), '');
});
