import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSIONS } from '../src/versions.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'models');
mkdirSync(dir, { recursive: true });

for (const v of ['lite', 'full', 'heavy']) {
  const file = path.join(dir, `pose_landmarker_${v}.task`);
  let buf;
  if (existsSync(file)) {
    buf = readFileSync(file);
    console.log(`skip (exists) ${file}`);
  } else {
    const url = VERSIONS.pose_model_url_base.replaceAll('{v}', v);
    console.log(`download ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(file, buf);
  }
  console.log(`${createHash('sha256').update(buf).digest('hex')}  pose_landmarker_${v}.task`);
}
