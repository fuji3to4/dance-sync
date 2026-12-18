// Assembles _site/ for GitHub Pages: exactly the files the app needs, same relative layout.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = 'node_modules';

/** Files and directories (repo-relative, posix) copied into _site. Directories are copied recursively. */
export const PAGES_ENTRIES = [
  'index.html', 'styles.css', 'LICENSE', 'README.md',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'src', 'examples', 'dev/smoke.html',
  `${NM}/mp4box/dist/mp4box.all.mjs`, `${NM}/mp4box/LICENSE`,
  `${NM}/fflate/esm/browser.js`, `${NM}/fflate/LICENSE`,
  `${NM}/uplot/dist/uPlot.esm.js`, `${NM}/uplot/dist/uPlot.min.css`, `${NM}/uplot/LICENSE`,
  `${NM}/@mediapipe/tasks-vision/vision_bundle.mjs`, `${NM}/@mediapipe/tasks-vision/wasm`,
  `${NM}/@mediapipe/tasks-vision/LICENSE`, `${NM}/@mediapipe/tasks-vision/NOTICE`,
  // essentia's wasm is inlined (base64) in essentia-wasm.es.js: no separate .wasm is fetched.
  `${NM}/essentia.js/dist/essentia-wasm.es.js`, `${NM}/essentia.js/dist/essentia.js-core.es.js`,
  `${NM}/essentia.js/LICENSE`,
];
export const MODEL_GLOB_DIR = 'models';

export function modelFiles(base = root) {
  const dir = path.join(base, MODEL_GLOB_DIR);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.task')).map((f) => `${MODEL_GLOB_DIR}/${f}`) : [];
}

/** Repo-relative paths of the modules `file` imports with a relative specifier (static, re-export or dynamic). */
export function relativeImports(file, base = root) {
  const src = readFileSync(path.join(base, file), 'utf8');
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;
  const out = new Set();
  for (const m of src.matchAll(re)) out.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[2])));
  return [...out];
}

function listFiles(rel, base) {
  const abs = path.join(base, rel);
  if (!statSync(abs).isDirectory()) return [rel];
  return readdirSync(abs).flatMap((f) => listFiles(`${rel}/${f}`, base));
}

/**
 * Every file the Pages build contains: PAGES_ENTRIES (directories expanded) plus, transitively,
 * every relative module imported by a copied node_modules JS file (bundles split into chunks, e.g. mp4box).
 */
export function pagesFiles(base = root) {
  const files = new Set(PAGES_ENTRIES.filter((e) => existsSync(path.join(base, e))).flatMap((e) => listFiles(e, base)));
  const queue = [...files].filter((f) => f.startsWith(`${NM}/`) && /\.m?js$/.test(f));
  while (queue.length) {
    const f = queue.pop();
    for (const dep of relativeImports(f, base)) {
      if (files.has(dep)) continue;
      if (!existsSync(path.join(base, dep))) throw new Error(`build-pages: ${f} imports missing ${dep}`);
      files.add(dep);
      queue.push(dep);
    }
  }
  return [...files];
}

export function build(out = path.join(root, '_site')) {
  const missing = PAGES_ENTRIES.filter((e) => !existsSync(path.join(root, e)));
  if (missing.length) throw new Error(`build-pages: missing files (run npm ci / npm run models):\n  ${missing.join('\n  ')}`);
  const entries = [...pagesFiles(), ...modelFiles()];
  for (const f of ['lite', 'full', 'heavy']) {
    if (!existsSync(path.join(root, MODEL_GLOB_DIR, `pose_landmarker_${f}.task`))) throw new Error(`build-pages: missing model ${f} (npm run models)`);
  }
  rmSync(out, { recursive: true, force: true });
  for (const e of entries) {
    const dest = path.join(out, e);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(path.join(root, e), dest, { recursive: true });
  }
  writeFileSync(path.join(out, '.nojekyll'), '');
  return entries;
}

function size(p) {
  const s = statSync(p);
  return s.isDirectory() ? readdirSync(p).reduce((n, f) => n + size(path.join(p, f)), 0) : s.size;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const entries = build();
  console.log(`_site built: ${entries.length} entries, ${(size(path.join(root, '_site')) / 1048576).toFixed(1)} MiB`);
}
