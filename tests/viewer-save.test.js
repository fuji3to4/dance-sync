import test from 'node:test';
import assert from 'node:assert/strict';
import { MemorySink } from '../src/io/sinks.js';
import { writeResult, loadResult } from '../src/io/results.js';
import { recompute } from '../src/core/recompute.js';
import { DEFAULTS } from '../src/core/config.js';
import { buildMeta, saveRecompute } from '../src/ui/viewer-save.js';

test('buildMeta: blank/non-numeric offset is rejected; downbeat shifts by offset delta', () => {
  for (const bad of ['', '  ', 'abc', null, undefined, NaN]) {
    assert.throws(() => buildMeta({ audio_offset_ms: 20 }, { offsetMs: bad }), /数値/);
  }
  assert.equal(buildMeta({ audio_offset_ms: 20 }, { offsetMs: '0' }).audio_offset_ms, 0);
  const m = buildMeta({ audio_offset_ms: 0, downbeat_time: 1 }, { offsetMs: 50 });
  assert.equal(m.audio_offset_ms, 50);
  assert.ok(Math.abs(m.downbeat_time - 1.05) < 1e-9);
  const s = buildMeta({ audio_offset_ms: 100, downbeat_time: 1 }, { offsetMs: 50, stagedDownbeat: 2 });
  assert.ok(Math.abs(s.downbeat_time - 1.95) < 1e-9);
  assert.equal(buildMeta({}, { offsetMs: 30 }).downbeat_time, null);
  assert.equal(buildMeta({ downbeat_time: 3 }, { offsetMs: 0 }).downbeat_time, 3);
});

function inputs() {
  const n = 91, t = Array.from({ length: n }, (_, i) => i / 30);
  const grid = { t, segment: t.map(() => 0), low_conf: t.map(() => 0), body_speed: t.map(() => 1),
    motion_energy: t.map((x) => 1 + Math.sin(x)), extension: t.map(() => 0.5) };
  const frames = { t: t.slice(), rms: t.map((x) => 0.5 + Math.sin(x) / 3), onset: t.map(() => 0.1), low: t.map(() => 0.1),
    high: t.map(() => 0), centroid: t.map(() => 0), music_active: t.map(() => 1) };
  for (let i = 0; i < 12; i++) frames[`chroma_${i}`] = t.map(() => 0);
  const beats = Array.from({ length: 5 }, (_, i) => 0.5 + i * 0.5);
  return {
    dance: { grid, hits: [{ t: 1.03, strength: 1 }, { t: 1.53, strength: 1 }], tempo: { t: [0], body_tempo_bpm: [60] }, stats: { low_conf_ratio: 0, segments: 1 } },
    audio: { source: 'video', bpm: 120, beatConfidence: 0.8, beats, key: 'C', scale: 'major', frames },
    meta: { audio_offset_ms: 0, downbeat_time: null }, settings: { ...DEFAULTS, mode: 'exact' }, videoInfo: { width: 1 }, versions: { app: 'x' },
  };
}

test('saveRecompute applies offset, keeps inputs and landmarks, rebuilds index', async () => {
  const sink = new MemorySink();
  const inp = inputs();
  await writeResult(sink, 'f', { result: recompute(inp), landmarks: [], dance: inp.dance, audio: inp.audio, meta: inp.meta });
  sink.files.set('f/landmarks_raw.csv', 'SENTINEL');
  const before = JSON.stringify(inp);
  const meta = buildMeta(inp.meta, { offsetMs: 50 });
  const { result, inputs: next } = await saveRecompute(sink, 'f', inp, meta);
  assert.equal(JSON.stringify(inp), before);
  assert.equal(inp.meta.audio_offset_ms, 0);
  assert.equal(next.meta.audio_offset_ms, 50);
  assert.equal(sink.files.get('f/landmarks_raw.csv'), 'SENTINEL');
  assert.equal(JSON.parse(sink.files.get('f/summary.json')).audio_offset_ms, 50);
  assert.equal(JSON.parse(sink.files.get('f/meta.json')).audio_offset_ms, 50);
  assert.ok(sink.files.get('all_videos_summary.csv').includes('f'));
  assert.equal((await loadResult(sink, 'f')).meta.audio_offset_ms, 50);
  assert.equal(result.summary.audio_offset_ms, 50);
});
