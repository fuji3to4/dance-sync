import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'dev/smoke.html'];

function importMap(page) {
  const html = readFileSync(path.join(root, page), 'utf8');
  const m = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(m, `${page} has an import map`);
  return JSON.parse(m[1]);
}

test('import maps are identical across pages (no bundler: duplicated by hand)', () => {
  const [first, ...rest] = PAGES.map(importMap);
  for (const other of rest) assert.deepEqual(other, first);
});

test('import map covers the bare specifiers and every target exists in node_modules', () => {
  const { imports } = importMap('index.html');
  for (const spec of ['mp4box', 'fflate', 'uplot', '@mediapipe/tasks-vision']) {
    assert.ok(imports[spec], `maps ${spec}`);
  }
  for (const [spec, url] of Object.entries(imports)) {
    assert.match(url, /^\/node_modules\//, `${spec} is served locally`);
    assert.ok(existsSync(path.join(root, url)), `${spec} -> ${url} exists`);
  }
});
