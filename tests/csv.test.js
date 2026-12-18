import test from 'node:test';
import assert from 'node:assert/strict';
import { toCSV, parseCSV, tableToRows } from '../src/core/csv.js';

test('toCSV starts with BOM and renders NaN as empty', () => {
  assert.equal(toCSV([{ a: 1, b: NaN }]), '\uFEFFa,b\r\n1,\r\n');
});

test('title with comma, quotes, newline round-trips', () => {
  const title = '恋, "ダンス"\n2';
  const rows = [{ title, n: 3 }, { title: 'a\r\nb', n: 4 }];
  const out = parseCSV(toCSV(rows));
  assert.deepEqual(out, rows);
});

test('parseCSV gives NaN for empty cell in numeric column', () => {
  const out = parseCSV('a,b\r\n1,x\r\n,y\r\n3,\r\n');
  assert.equal(out[0].a, 1);
  assert.ok(Number.isNaN(out[1].a));
  assert.equal(out[2].b, '');
  assert.equal(out[1].b, 'y');
});

test('tableToRows', () => {
  assert.deepEqual(tableToRows({ t: [0, 1], x: [2, 3] }), [{ t: 0, x: 2 }, { t: 1, x: 3 }]);
});
