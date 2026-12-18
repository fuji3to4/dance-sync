import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VERSIONS } from '../src/versions.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('VERSIONS match pinned package.json dependencies', () => {
  for (const k of Object.keys(VERSIONS)) {
    if (k in pkg.dependencies) assert.equal(VERSIONS[k], pkg.dependencies[k], k);
  }
});

test('app version matches package.json', () => {
  assert.equal(VERSIONS.app, pkg.version);
});
