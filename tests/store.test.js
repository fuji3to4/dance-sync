import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { FakeDir } from './helpers/fake-fs.js';
import { DirSink } from '../src/io/sinks.js';
import { hasResult, rebuildIndex } from '../src/io/results.js';
import { parseCSV } from '../src/core/csv.js';
import { listResults, deleteResult, zipResults, readIndexBytes, removeIncompleteResults, INDEX_FILE } from '../src/io/store.js';
import { openResultsDir, ensurePersisted, storageStatus, RESULTS_DIR } from '../src/io/opfs.js';

async function put(sink, folder, title, extra = {}) {
  await sink.writeText(`${folder}/meta.json`, JSON.stringify({ title, ...extra }));
  await sink.writeText(`${folder}/frames.csv`, '\uFEFFt\r\n0\r\n');
  await sink.writeText(`${folder}/summary.json`, JSON.stringify({ meta: { title }, sync: { x: 1 } }));
}

async function setup() {
  const dir = new FakeDir('dance-sync-results');
  const sink = new DirSink(dir);
  await put(sink, 'old', '古い曲');
  await put(sink, 'new', '新しい曲');
  await sink.writeText('notresult/readme.txt', 'x');
  await rebuildIndex(sink);
  return { dir, sink };
}

test('DirSink over a fake handle: write/read/listDirs/hasResult; missing files read as null', async () => {
  const { sink } = await setup();
  assert.deepEqual(await sink.listDirs(), ['new', 'notresult', 'old']);
  assert.equal(await hasResult(sink, 'new'), true);
  assert.equal(await hasResult(sink, 'nope'), false);
  assert.equal(await sink.readText('new/none.csv'), null);
  assert.equal(parseCSV(await sink.readText(INDEX_FILE)).length, 2);
});

test('listResults: only folders with summary.json, newest first, with title, file count and size', async () => {
  const { dir } = await setup();
  const list = await listResults(dir);
  assert.deepEqual(list.map((r) => r.folder), ['new', 'old']);
  assert.equal(list[0].title, '新しい曲');
  assert.equal(list[0].files, 3);
  assert.ok(list[0].bytes > 0);
  assert.ok(list[0].modified > list[1].modified);
});

test('listResults: equal times sort by folder name; bad meta.json gives an empty title', async () => {
  const dir = new FakeDir();
  const sink = new DirSink(dir);
  FakeDir.now = 5;
  try {
    await put(sink, 'b', 'B');
    await put(sink, 'a', 'A');
    await sink.writeText('a/meta.json', '{broken');
  } finally { FakeDir.now = undefined; }
  const list = await listResults(dir);
  assert.deepEqual(list.map((r) => [r.folder, r.title]), [['a', ''], ['b', 'B']]);
});

test('deleteResult removes the folder and rebuilds the index', async () => {
  const { dir, sink } = await setup();
  await deleteResult(dir, 'old');
  assert.deepEqual((await listResults(dir)).map((r) => r.folder), ['new']);
  const rows = parseCSV(await sink.readText(INDEX_FILE));
  assert.deepEqual(rows.map((r) => r.folder), ['new']);
  await assert.rejects(deleteResult(dir, 'old'));
});

test('readIndexBytes keeps the BOM; null when there is no index', async () => {
  const { dir } = await setup();
  const bytes = await readIndexBytes(dir);
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(await readIndexBytes(new FakeDir()), null);
});

test('zipResults: all folders + index, or a single folder', async () => {
  const { dir } = await setup();
  const all = unzipSync(new Uint8Array(await (await zipResults(dir)).arrayBuffer()));
  assert.deepEqual(Object.keys(all).sort(), [
    INDEX_FILE, 'new/frames.csv', 'new/meta.json', 'new/summary.json',
    'notresult/readme.txt', 'old/frames.csv', 'old/meta.json', 'old/summary.json',
  ]);
  assert.equal(strFromU8(all['old/meta.json']), JSON.stringify({ title: '古い曲' }));
  assert.deepEqual([...all[INDEX_FILE].slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const one = await zipResults(dir, ['new']);
  assert.equal(one.type, 'application/zip');
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await one.arrayBuffer()))).sort(), ['new/frames.csv', 'new/meta.json', 'new/summary.json']);
});

test('openResultsDir creates the results subdirectory of the OPFS root on demand', async () => {
  const root = new FakeDir();
  const storage = { getDirectory: async () => root };
  const d = await openResultsDir(storage);
  assert.equal(RESULTS_DIR, 'dance-sync-results');
  assert.equal(d, root.children.get(RESULTS_DIR));
  assert.equal(await openResultsDir(storage), d);
  assert.equal(await openResultsDir({}), null);
  assert.equal(await openResultsDir({ getDirectory: async () => { throw new Error('SecurityError'); } }), null);
});

test('ensurePersisted asks only when not yet persisted; storageStatus reports usage', async () => {
  let asked = 0;
  const mk = (already, grant) => ({
    persisted: async () => already, persist: async () => { asked++; return grant; },
    estimate: async () => ({ usage: 10, quota: 100 }),
  });
  assert.equal(await ensurePersisted(mk(true, false)), true);
  assert.equal(asked, 0);
  assert.equal(await ensurePersisted(mk(false, true)), true);
  assert.equal(await ensurePersisted(mk(false, false)), false);
  assert.equal(asked, 2);
  assert.equal(await ensurePersisted({}), null);
  assert.deepEqual(await storageStatus(mk(true)), { persisted: true, usage: 10, quota: 100 });
  assert.deepEqual(await storageStatus({}), { persisted: null, usage: null, quota: null });
});

test('DirSink uses writeFallback when createWritable is missing (Safari < 26), and errors clearly without one', async () => {
  const dir = new FakeDir();
  const noWritable = async function (name, opts) {
    const fh = await FakeDir.prototype.getFileHandle.call(this, name, opts);
    return { kind: 'file', name, getFile: () => fh.getFile() };
  };
  const calls = [];
  const sub = await dir.getDirectoryHandle('a', { create: true });
  sub.getFileHandle = noWritable;
  const sink = new DirSink(dir, { writeFallback: async (parts, name, text) => { calls.push([parts, name, text]); } });
  await sink.writeText('a/x.csv', 'hello');
  assert.deepEqual(calls, [[['a'], 'x.csv', 'hello']]);
  await assert.rejects(new DirSink(dir).writeText('a/y.csv', 'z'), /createWritable/);
});

test('deleteResult rebuilds the index through the given sink', async () => {
  const { dir } = await setup();
  const writes = [];
  const sink = new DirSink(dir);
  const spy = { listDirs: () => sink.listDirs(), readText: (p) => sink.readText(p), writeText: async (p, t) => { writes.push(p); await sink.writeText(p, t); } };
  await deleteResult(dir, 'old', spy);
  assert.deepEqual(writes, [INDEX_FILE]);
});

test('removeIncompleteResults: drops interrupted result folders (no meta.json, only our files or empty), keeps the rest', async () => {
  const { dir, sink } = await setup();
  await dir.getDirectoryHandle('empty_run', { create: true });                  // interrupted before any file was committed
  await sink.writeText('partial/landmarks_raw.csv', 'x');                        // interrupted mid-write
  await sink.writeText('partial/frames.csv', 'x');
  await sink.writeText('half/summary.json', '{}');                               // summary written, meta.json (last) missing
  await sink.writeText('mine/notes.txt', 'keep me');                             // not ours: never deleted
  await dir.getDirectoryHandle('busy', { create: true });                        // being written by the current run
  const removed = await removeIncompleteResults(dir, { keep: ['busy'] });
  assert.deepEqual(removed.sort(), ['empty_run', 'half', 'partial']);
  assert.deepEqual((await sink.listDirs()).sort(), ['busy', 'mine', 'new', 'notresult', 'old']);
  assert.deepEqual((await listResults(dir)).map((r) => r.folder), ['new', 'old']);
});

test('listResults ignores a folder whose meta.json (written last) is missing', async () => {
  const { dir, sink } = await setup();
  await sink.writeText('half/summary.json', JSON.stringify({ meta: {} }));
  assert.deepEqual((await listResults(dir)).map((r) => r.folder).sort(), ['new', 'old']);
});
