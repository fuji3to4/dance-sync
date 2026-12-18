import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rotationFromMatrix, uprightSize, rotationTransform } from '../src/video/rotation.js';

const ONE = 65536, W = 1073741824;

test('rotationFromMatrix: identity, 90, 180, 270', () => {
  assert.equal(rotationFromMatrix([ONE, 0, 0, 0, ONE, 0, 0, 0, W]), 0);
  assert.equal(rotationFromMatrix([0, ONE, 0, -ONE, 0, 0, 0, 0, W]), 90);
  assert.equal(rotationFromMatrix([-ONE, 0, 0, 0, -ONE, 0, 0, 0, W]), 180);
  assert.equal(rotationFromMatrix([0, -ONE, 0, ONE, 0, 0, 0, 0, W]), 270);
});

test('rotationFromMatrix: unsigned 32-bit encodings and translation terms', () => {
  // -1.0 in 16.16 stored as an unsigned 32-bit value; translation (x, y) set as phone encoders do.
  assert.equal(rotationFromMatrix([0, ONE, 0, 4294901760, 0, 0, 1080 * ONE, 0, W]), 90);
  assert.equal(rotationFromMatrix([4294901760, 0, 0, 0, 4294901760, 0, 1920 * ONE, 1080 * ONE, W]), 180);
});

test('rotationFromMatrix: missing matrix -> 0', () => {
  assert.equal(rotationFromMatrix(undefined), 0);
  assert.equal(rotationFromMatrix(null), 0);
});

test('uprightSize swaps for 90/270 only', () => {
  assert.deepEqual(uprightSize(1920, 1080, 90), { width: 1080, height: 1920 });
  assert.deepEqual(uprightSize(1920, 1080, 270), { width: 1080, height: 1920 });
  assert.deepEqual(uprightSize(1920, 1080, 0), { width: 1920, height: 1080 });
  assert.deepEqual(uprightSize(1920, 1080, 180), { width: 1920, height: 1080 });
});

// Apply a canvas setTransform matrix [a, b, c, d, e, f] to a source point.
const apply = ([a, b, c, d, e, f], [x, y]) => [a * x + c * y + e, b * x + d * y + f];

test('rotationTransform maps source corners onto the upright canvas (clockwise rotation)', () => {
  const sw = 1920, sh = 1080;
  const corners = [[0, 0], [sw, 0], [sw, sh], [0, sh]];
  const close = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${got} vs ${want}`));
  const expect = {
    0: [[0, 0], [sw, 0], [sw, sh], [0, sh]],
    // 90 clockwise: source top-left -> canvas top-right (canvas is 1080 x 1920)
    90: [[sh, 0], [sh, sw], [0, sw], [0, 0]],
    180: [[sw, sh], [0, sh], [0, 0], [sw, 0]],
    270: [[0, sw], [0, 0], [sh, 0], [sh, sw]],
  };
  for (const rot of [0, 90, 180, 270]) {
    const { width, height } = uprightSize(sw, sh, rot);
    const m = rotationTransform(rot, width, height);
    corners.forEach((p, i) => close(apply(m, p), expect[rot][i]));
  }
});
