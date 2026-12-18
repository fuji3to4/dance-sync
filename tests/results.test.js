import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../src/core/config.js';
import { toCSV, parseCSV } from '../src/core/csv.js';
import { recompute } from '../src/core/recompute.js';
import { MemorySink } from '../src/io/sinks.js';
import { landmarkRows, writeResult, loadResult, rebuildIndex, hasResult } from '../src/io/results.js';

const HZ = 30;
function build(title = 'x') {
  const n = 20 * HZ + 1;
  const t = Array.from({ length: n }, (_, i) => i / HZ);
  const rms = t.map((x) => 0.5 + 0.4 * Math.sin(2 * Math.PI * 0.37 * x));
  const grid = { t, segment: t.map(() => 0), low_conf: t.map((_, i) => (i % 50 === 0 ? 1 : 0)),
    body_speed: t.map((_, i) => (i < 5 ? NaN : 1)), motion_energy: rms.slice(), extension: t.map(() => 0.5) };
  const frames = { t: t.slice(), rms, onset: rms.slice(), low: rms.slice(), high: t.map(() => 0), centroid: t.map(() => 0), music_active: t.map(() => 1) };
  for (let i = 0; i < 12; i++) frames[`chroma_${i}`] = t.map(() => 0);
  for (const i of [100, 101, 300]) { frames.rms[i] = NaN; frames.onset[i] = NaN; frames.low[i] = NaN; }
  const beats = Array.from({ length: 39 }, (_, i) => i * 0.5);
  const hits = beats.slice(2, -2).map((b) => ({ t: b + 0.03, strength: 1 }));
  hits[3].strength = NaN;
  return {
    dance: { grid, hits, tempo: { t: [0, NaN], body_tempo_bpm: [60, NaN] }, stats: { low_conf_ratio: 0.02, segments: 1 } },
    audio: { source: 'video', bpm: 120, beatConfidence: 0.8, beats, key: 'C', scale: 'major', keyStrength: 0.5, alignOffset: 0.12, alignR: 0.6, frames },
    meta: { title, genre: '', dancer: '', self: 'self', take: '1', source: 'self', notes: '', music_file: '', audio_offset_ms: 0, downbeat_time: 1 },
    settings: { ...DEFAULTS, mode: 'exact', model: 'lite', delegate: 'GPU' }, videoInfo: { width: 1 }, versions: { app: 'x' },
  };
}
const lm = () => [
  { t: 0, detected: true, numPoses: 1, targetIndex: 0,
    image: Array.from({ length: 33 }, () => ({ x: 0.1, y: 0.2, z: 0.3, visibility: 0.9, presence: 0.8 })),
    world: Array.from({ length: 33 }, () => ({ x: 1, y: 2, z: 3, visibility: 0.7 })) },
  { t: 0.033, detected: false, numPoses: 0, targetIndex: -1, image: null, world: null },
];
const FILES = ['landmarks_raw.csv', 'frames.csv', 'beats.csv', 'hits.csv', 'sections.csv', 'summary.json', 'dance.json', 'audio.json', 'meta.json'];

async function write(sink, folder, title) {
  const inp = build(title);
  const result = recompute(inp);
  await writeResult(sink, folder, { result, landmarks: lm(), dance: inp.dance, audio: inp.audio, meta: inp.meta });
  return result;
}

test('landmarkRows columns', () => {
  const rows = landmarkRows(lm());
  assert.equal(Object.keys(rows[0]).length, 4 + 33 * 5 + 33 * 4);
  assert.deepEqual(Object.keys(rows[0]).slice(0, 6), ['t', 'detected', 'num_poses', 'target_index', 'img0_x', 'img0_y']);
  assert.ok(Number.isNaN(rows[1].img0_x));
});

test('writeResult writes all 9 files', async () => {
  const s = new MemorySink();
  await write(s, 'a', 'x');
  for (const f of FILES) assert.notEqual(await s.readText(`a/${f}`), null, f);
});

test('loadResult then recompute is byte-identical and restores NaN', async () => {
  const s = new MemorySink();
  const r = await write(s, 'a', 'x');
  const loaded = await loadResult(s, 'a');
  assert.equal(loaded.landmarks.length, 2);
  assert.ok(Number.isNaN(loaded.dance.grid.body_speed[0]));
  assert.ok(Number.isNaN(loaded.audio.frames.rms[100]));
  assert.ok(Number.isNaN(loaded.dance.hits[3].strength));
  assert.ok(Number.isNaN(loaded.dance.tempo.body_tempo_bpm[1]));
  assert.equal(loaded.audio.alignOffset, 0.12);
  assert.equal(loaded.audio.alignR, 0.6);
  const direct = recompute({ ...build('x'), meta: loaded.meta });
  const r2 = recompute(loaded);
  for (const k of ['frames', 'beats', 'hits', 'sections']) {
    assert.equal(toCSV(r2[k]), toCSV(direct[k]), k);
    assert.equal(await s.readText(`a/${k}.csv`), toCSV(r2[k]), k);
  }
  assert.ok(r.frames.some((f) => Object.values(f).some((v) => Number.isNaN(v))));
  assert.equal(await s.readText('a/summary.json'), JSON.stringify(r2.summary, null, 2));
});

test('rebuildIndex flattens and parses back', async () => {
  const s = new MemorySink();
  await write(s, 'b', '恋, ダンス');
  await write(s, 'a', 'plain');
  await rebuildIndex(s);
  const rows = parseCSV(await s.readText('all_videos_summary.csv'));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.folder), ['a', 'b']);
  assert.equal(rows[1].meta_title, '恋, ダンス');
  assert.ok('sync_hit_offset_mean_ms' in rows[0]);
  assert.ok(!Object.keys(rows[0]).some((k) => (k.startsWith('settings_') && !['settings_model', 'settings_delegate', 'settings_mode'].includes(k)) || k.startsWith('versions_')));
  assert.ok('settings_model' in rows[0] && 'settings_delegate' in rows[0] && 'settings_mode' in rows[0]);
  assert.ok(!('settings_grid_hz' in rows[0]));
});

test('hasResult', async () => {
  const s = new MemorySink();
  await write(s, 'a', 'x');
  assert.equal(await hasResult(s, 'a'), true);
  assert.equal(await hasResult(s, 'zzz'), false);
});
