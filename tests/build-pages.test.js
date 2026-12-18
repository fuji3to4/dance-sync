import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PAGES_ENTRIES, pagesFiles, relativeImports } from '../scripts/build-pages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');
const covered = (file) => PAGES_ENTRIES.some((e) => file === e || file.startsWith(`${e}/`));

test('build covers every import-map target and stylesheet of both pages', () => {
  for (const page of ['index.html', 'dev/smoke.html']) {
    const html = read(page);
    const imports = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
    const urls = [...Object.values(imports), ...[...html.matchAll(/(?:href|src)="(\.[^"]+)"/g)].map((m) => m[1])];
    for (const u of urls) {
      const file = path.posix.join(path.posix.dirname(page), u);
      assert.ok(covered(file), `${file} (from ${page}) is in the Pages build`);
    }
  }
});

test('build covers runtime URLs (essentia imports, mediapipe wasm dir)', () => {
  for (const m of read('src/audio/essentia-loader.js').matchAll(/from '\.\.\/\.\.\/(node_modules\/[^']+)'/g)) {
    assert.ok(covered(m[1]), `${m[1]} is in the Pages build`);
  }
  const wasm = read('src/video/pose-runner.js').match(/new URL\('\.\.\/\.\.\/(node_modules\/[^']+)'/);
  assert.ok(wasm && covered(`${wasm[1]}/vision_wasm_internal.wasm`), 'mediapipe wasm dir is in the Pages build');
});

test('build includes every relative module a copied library file imports (e.g. mp4box chunks)', () => {
  const files = pagesFiles();
  const set = new Set(files);
  for (const f of files.filter((x) => /\.(m?js)$/.test(x) && x.startsWith('node_modules/'))) {
    for (const dep of relativeImports(f)) assert.ok(set.has(dep), `${dep} (imported by ${f}) is in the Pages build`);
  }
  assert.ok(set.has('node_modules/mp4box/dist/styp-BbiO7KT1.mjs') || [...set].some((x) => /mp4box\/dist\/styp-.*\.mjs$/.test(x)));
});

test('no root-absolute asset URLs in src/, dev/ or index.html', () => {
  for (const f of ['src/video/pose-runner.js', 'src/audio/essentia-loader.js', 'index.html', 'dev/smoke.html']) {
    assert.doesNotMatch(read(f), /['"`(]\/(src|node_modules|models|samples|styles)/, f);
  }
});
