import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemorySink } from '../src/io/sinks.js';
import { findPreviousResult } from '../src/ui/skip-match.js';

async function setup() {
  const s = new MemorySink();
  const put = (f, name, size) => s.writeText(`${f}/meta.json`, JSON.stringify({ source_file_name: name, source_file_size: size }));
  await put('Take1', 'Take1.mp4', 10);
  await put('take1_2', 'take1.mov', 20);
  await put('other', 'Take1.mp4', 10);
  const read = async (f) => { const t = await s.readText(`${f}/meta.json`); return t && JSON.parse(t); };
  return { dirs: await s.listDirs(), read };
}

test('matches base folder by name+size', async () => {
  const { dirs, read } = await setup();
  assert.equal(await findPreviousResult(dirs, 'Take1', { name: 'Take1.mp4', size: 10 }, read), 'Take1');
});
test('finds base_N, case-insensitively', async () => {
  const { dirs, read } = await setup();
  assert.equal(await findPreviousResult(dirs, 'TAKE1', { name: 'take1.mov', size: 20 }, read), 'take1_2');
});
test('different file with same sanitized name is not matched; unrelated folders ignored', async () => {
  const { dirs, read } = await setup();
  assert.equal(await findPreviousResult(dirs, 'Take1', { name: 'Take1.mp4', size: 11 }, read), null);
  assert.equal(await findPreviousResult(dirs, 'Take', { name: 'Take1.mp4', size: 10 }, read), null);
});
