import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeName, uniqueName } from '../src/core/naming.js';

test('sanitizeName', () => {
  assert.equal(sanitizeName('練習 1/2:take?.mp4'), '練習 1_2_take_');
  assert.equal(sanitizeName('  ...  '), 'video');
  assert.equal(sanitizeName(''), 'video');
});

test('uniqueName', () => {
  assert.equal(uniqueName('a', new Set(['a', 'a_2'])), 'a_3');
  assert.equal(uniqueName('b', new Set(['a'])), 'b');
});
