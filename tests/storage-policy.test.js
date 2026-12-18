import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsExportWarning, formatBytes, EXPORT_WARN_DAYS } from '../src/core/storage-policy.js';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 18);

test('no warning when there are no results', () => {
  assert.equal(needsExportWarning({ resultCount: 0, lastExport: null, now }), false);
  assert.equal(needsExportWarning({ resultCount: 0, lastExport: now - 30 * DAY, now }), false);
});

test('warning when results exist and never exported (null / NaN / garbage)', () => {
  for (const lastExport of [null, undefined, NaN, 'x']) {
    assert.equal(needsExportWarning({ resultCount: 1, lastExport, now }), true, String(lastExport));
  }
});

test('warning only when the last export is older than 7 days', () => {
  assert.equal(EXPORT_WARN_DAYS, 7);
  assert.equal(needsExportWarning({ resultCount: 3, lastExport: now - 1 * DAY, now }), false);
  assert.equal(needsExportWarning({ resultCount: 3, lastExport: now - 7 * DAY, now }), false);
  assert.equal(needsExportWarning({ resultCount: 3, lastExport: now - 7 * DAY - 1, now }), true);
  assert.equal(needsExportWarning({ resultCount: 3, lastExport: String(now - 2 * DAY), now }), false, 'localStorage strings are accepted');
});

test('a last export in the future (clock change) does not warn', () => {
  assert.equal(needsExportWarning({ resultCount: 1, lastExport: now + DAY, now }), false);
});

test('formatBytes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1048576), '5.0 MB');
  assert.equal(formatBytes(3 * 1073741824), '3.0 GB');
  assert.equal(formatBytes(undefined), '—');
});
