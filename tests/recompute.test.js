import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../src/core/config.js';
import { labelBeats } from '../src/core/beats.js';
import { tempoRatio } from '../src/core/sync-metrics.js';
import { recompute } from '../src/core/recompute.js';

const HZ = 30;
function build({ dur = 20, beats, hits = [], energy, rms, lowConf = () => 0, active = () => 1, bpm = 120 }) {
  const n = Math.floor(dur * HZ) + 1;
  const t = Array.from({ length: n }, (_, i) => i / HZ);
  const rmsV = t.map(rms ?? ((x) => 0.5 + 0.4 * Math.sin(2 * Math.PI * 0.37 * x) + 0.2 * Math.sin(2 * Math.PI * 1.1 * x)));
  const grid = { t, segment: t.map(() => 0), low_conf: t.map(lowConf),
    body_speed: t.map(() => 1), motion_energy: t.map((x, i) => (energy ? energy(x, i, rmsV) : rmsV[i])), extension: t.map(() => 0.5) };
  const frames = { t: t.slice(), rms: rmsV, onset: rmsV.slice(), low: rmsV.slice(), high: t.map(() => 0), centroid: t.map(() => 0),
    music_active: t.map(active) };
  for (let i = 0; i < 12; i++) frames[`chroma_${i}`] = t.map(() => 0);
  return {
    dance: { grid, hits, tempo: { t: [0], body_tempo_bpm: [60] }, stats: { low_conf_ratio: 0, segments: 1 } },
    audio: { source: 'video', bpm, beatConfidence: 0.8, beats, key: 'C', scale: 'major', keyStrength: 0.5, alignOffset: null, alignR: null, frames },
    meta: { audio_offset_ms: 0, downbeat_time: null }, settings: { ...DEFAULTS, mode: 'exact' }, videoInfo: { width: 1 }, versions: { app: 'x' },
  };
}
const beatsEvery = (dt, until = 19) => Array.from({ length: Math.floor(until / dt) + 1 }, (_, i) => i * dt);
const hitsAt = (bs, d) => bs.slice(2, -2).map((b) => ({ t: b + d, strength: 1 }));

test('hit offset, within ratio and phase', () => {
  const bs = beatsEvery(0.5);
  const r = recompute(build({ beats: bs, hits: hitsAt(bs, 0.03) }));
  const s = r.summary.sync;
  assert.ok(Math.abs(s.hit_offset_mean_ms - 30) < 0.5);
  assert.equal(s.hit_within_50ms_ratio, 1);
  assert.ok(s.hit_phase_R > 0.99);
  assert.ok(Math.abs(s.hit_phase_mean_deg - 21.6) < 0.5);
});

test('audio_offset_ms moves beats', () => {
  const bs = beatsEvery(0.5);
  const inp = build({ beats: bs, hits: hitsAt(bs, 0.03) });
  inp.meta.audio_offset_ms = 30;
  const r = recompute(inp);
  assert.ok(Math.abs(r.summary.sync.hit_offset_mean_ms) < 0.5);
  assert.equal(r.summary.audio_offset_ms, 30);
});

test('labelBeats with downbeat', () => {
  const bs = [0, 0.5, 1, 1.5, 2];
  const l = labelBeats(bs, 1.0, 16);
  assert.deepEqual([l[2].bar, l[2].beat_in_bar], [1, 1]);
  assert.deepEqual([l[1].bar, l[1].beat_in_bar], [0, 4]);
  assert.equal(l[1].section, -1);
  assert.equal(labelBeats(beatsEvery(0.5, 19), null, 16)[16].section, 1);
});

test('sections hold 16 beats and none negative', () => {
  const bs = beatsEvery(0.5);
  const inp = build({ beats: bs });
  inp.meta.downbeat_time = 1.0;
  const r = recompute(inp);
  assert.ok(r.sections.length >= 2);
  assert.ok(r.sections.every((s) => s.section >= 0));
  assert.equal(r.sections[0].n_beats, 16);
  assert.equal(r.beats.find((b) => b.t === 1).bar, 1);
});

test('energy xcorr lag', () => {
  const bs = beatsEvery(0.5);
  const rmsF = (x) => 0.5 + 0.4 * Math.sin(2 * Math.PI * 0.37 * x) + 0.2 * Math.sin(2 * Math.PI * 1.1 * x);
  const r = recompute(build({ beats: bs, energy: (x) => rmsF(x - 0.1) }));
  const s = r.summary.sync;
  assert.ok(Math.abs(s.xcorr_energy_rms_lag_ms - 100) < 34, String(s.xcorr_energy_rms_lag_ms));
  assert.ok(s.xcorr_energy_rms_r > 0.9);
});

test('tempoRatio', () => {
  assert.deepEqual(tempoRatio(60, 120), { tempo_ratio: 0.5, tempo_ratio_nearest: 0.5, tempo_ratio_dev: 0 });
});

test('inactive music drops beats; boundaries kept/dropped', () => {
  const bs = beatsEvery(0.5);
  const r = recompute(build({ beats: bs, active: (x) => (x >= 5 && x < 8 ? 0 : 1) }));
  const ts = r.beats.map((b) => b.t);
  for (const t of [5, 5.5, 6, 6.5, 7, 7.5]) assert.ok(!ts.includes(t), 'dropped ' + t);
  for (const t of [0, 4.5, 8, 8.5, 19]) assert.ok(ts.includes(t), 'kept ' + t);
  assert.equal(ts.length, bs.length - 6);
});

test('beat dropping uses shifted time with audio_offset_ms', () => {
  const bs = beatsEvery(0.5);
  const inp = build({ beats: bs, active: (x) => (x >= 5 && x < 8 ? 0 : 1) });
  inp.meta.audio_offset_ms = 100;
  const ts = recompute(inp).beats.map((b) => b.t);
  // music (and its silent gap) moves to [5.1, 8.1)
  assert.equal(ts.length, bs.length - 6);
  assert.ok(!ts.some((t) => t > 5.05 && t < 8.05), 'no beats inside shifted gap');
  assert.ok(ts.some((t) => Math.abs(t - 4.6) < 1e-9));
  assert.ok(ts.some((t) => Math.abs(t - 8.1) < 1e-9));
});

test('low_conf and inactive-music hits are excluded, others kept', () => {
  const bs = beatsEvery(0.5);
  const hits = hitsAt(bs, 0.03);
  const r = recompute(build({ beats: bs, hits, active: (x) => (x >= 5 && x < 8 ? 0 : 1),
    lowConf: (x) => (x >= 12 && x < 14 ? 1 : 0) }));
  const inLow = r.hits.filter((h) => h.t >= 12 && h.t < 14);
  assert.ok(inLow.length > 0 && inLow.every((h) => h.excluded === 1));
  const inGap = r.hits.filter((h) => h.t >= 5 && h.t < 8);
  assert.ok(inGap.length > 0 && inGap.every((h) => h.excluded === 1));
  const rest = r.hits.filter((h) => !(h.t >= 12 && h.t < 14) && !(h.t >= 5 && h.t < 8));
  assert.ok(rest.length > 0 && rest.every((h) => h.excluded === 0));
  assert.equal(r.summary.sync.hit_count, rest.length);
  assert.equal(r.frames.find((f) => f.t > 12.5).excluded, 1);
});

test('hits far outside the beat span get NaN offset/phase and stay out of stats', () => {
  const bs = beatsEvery(0.5, 18).filter((b) => b >= 2);
  const hits = [...hitsAt(bs, 0.03), { t: 0.5, strength: 1 }, { t: 19.5, strength: 1 }];
  const r = recompute(build({ beats: bs, hits }));
  const far = r.hits.filter((h) => h.t === 0.5 || h.t === 19.5);
  assert.equal(far.length, 2);
  for (const h of far) { assert.ok(Number.isNaN(h.offset_ms)); assert.ok(Number.isNaN(h.phase)); }
  assert.ok(Math.abs(r.summary.sync.hit_offset_mean_ms - 30) < 0.5);
  assert.equal(r.summary.sync.hit_within_50ms_ratio, 1);
});

test('frame resampling direction: corrected(t) = source(t - offset)', () => {
  const inp = build({ beats: [], rms: (x) => x });
  inp.meta.audio_offset_ms = 100;
  const r = recompute(inp);
  assert.ok(Number.isNaN(r.frames[2].rms));
  for (const i of [3, 30, 300]) assert.ok(Math.abs(r.frames[i].rms - (i / 30 - 0.1)) < 1e-9, 'row ' + i);
});

test('empty audio and NaN dance still produce tables and null metrics', () => {
  const inp = build({ beats: [], bpm: null });
  inp.audio.bpm = null;
  const g = inp.dance.grid;
  for (const k of ['body_speed', 'motion_energy', 'extension']) g[k] = g[k].map(() => NaN);
  const r = recompute(inp);
  for (const k of ['frames', 'beats', 'hits', 'sections']) assert.ok(Array.isArray(r[k]));
  assert.equal(r.beats.length, 0);
  const js = JSON.stringify(r.summary);
  assert.ok(!js.includes('NaN'));
  assert.equal(r.summary.sync.hit_offset_mean_ms, null);
  assert.equal(r.summary.sync.xcorr_energy_rms_r, null);
  assert.equal(r.summary.sync.tempo_ratio, null);
  assert.equal(r.summary.audio.align_warning, false);
});

test('deterministic and align_warning', () => {
  const inp = build({ beats: beatsEvery(0.5) });
  inp.audio.source = 'file'; inp.audio.alignR = 0.1;
  const a = recompute(inp), b = recompute(inp);
  assert.deepEqual(a, b);
  assert.equal(a.summary.audio.align_warning, true);
  assert.equal(a.summary.audio.beat_regularity, 0.8);
});

test('summary.audio.container_offset_s from audio.containerOffset (null when absent)', () => {
  const inp = build({ beats: beatsEvery(0.5) });
  assert.equal(recompute(inp).summary.audio.container_offset_s, null);
  inp.audio.containerOffset = -0.021;
  assert.equal(recompute(inp).summary.audio.container_offset_s, -0.021);
});

test('summary.audio.video_audio_decode records the decode path; music without video audio -> align_warning', () => {
  const inp = build({ beats: beatsEvery(0.5) });
  assert.equal(recompute(inp).summary.audio.video_audio_decode, null);
  inp.audio.decode = { path: 'adts', codec: 'mp4a.40.2', sample_rate: 44100, media_time_samples: 1024,
    decoder_trimmed_samples: 0, priming_trim_samples: 1024 };
  assert.deepEqual(recompute(inp).summary.audio.video_audio_decode, inp.audio.decode);
  // video audio failed to decode, music file used unaligned
  inp.audio.source = 'file'; inp.audio.alignR = null; inp.audio.alignOffset = null;
  inp.audio.decode = { path: null, codec: 'apac', error: 'x' };
  assert.equal(recompute(inp).summary.audio.align_warning, true);
});

test('trailing 1-beat section has empty xcorr (overlap too short)', () => {
  const bs = beatsEvery(0.5, 8);
  const r = recompute(build({ beats: bs }));
  const last = r.sections[r.sections.length - 1];
  assert.equal(last.n_beats, 1);
  assert.ok(Number.isNaN(last.xcorr_energy_rms_r) && Number.isNaN(last.xcorr_energy_rms_lag_ms));
  assert.ok(Number.isFinite(r.sections[0].xcorr_energy_rms_r));
});

test('hit far outside the beat range gets no bar/beat_in_bar', () => {
  const bs = beatsEvery(0.5, 8);
  const r = recompute(build({ beats: bs, hits: [{ t: 3.01, strength: 1 }, { t: 15, strength: 1 }] }));
  assert.ok(Number.isFinite(r.hits[0].bar));
  assert.ok(Number.isNaN(r.hits[1].offset_ms));
  assert.ok(Number.isNaN(r.hits[1].bar) && Number.isNaN(r.hits[1].beat_in_bar));
});
