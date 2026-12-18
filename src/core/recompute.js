// recompute: dance + audio + meta -> every output table and the summary. Pure and deterministic.
import { DEFAULTS } from './config.js';
import { median, pearson } from './signal.js';
import { AUDIO_COLS, applyAudioOffset, labelBeats, nearestIndex } from './beats.js';
import { hitBeatStats, tempoRatio, energyXcorr, xcorrOne } from './sync-metrics.js';

const fin = Number.isFinite;

function mean(v) {
  const x = v.filter(fin);
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN;
}
function variance(v) {
  const x = v.filter(fin);
  if (!x.length) return NaN;
  const m = mean(x);
  return x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length;
}
function maxOf(v) {
  const x = v.filter(fin);
  return x.length ? Math.max(...x) : NaN;
}

// NaN/Infinity -> null, recursively (summary only).
function clean(o) {
  if (typeof o === 'number') return fin(o) ? o : null;
  if (Array.isArray(o)) return o.map(clean);
  if (o && typeof o === 'object') {
    const r = {};
    for (const k of Object.keys(o)) r[k] = clean(o[k]);
    return r;
  }
  return o;
}

export function recompute({ dance, audio, meta = {}, settings = {}, videoInfo = null, versions = null }) {
  const cfg = { ...DEFAULTS, ...settings };
  const grid = dance.grid;
  const gridT = grid.t;
  const n = gridT.length;
  const hz = cfg.grid_hz;
  const offsetMs = meta.audio_offset_ms ?? 0;

  const { beats, frames: aframes } = applyAudioOffset(audio ?? {}, offsetMs, gridT);

  // frames rows: grid columns, audio columns, excluded
  const excluded = new Array(n);
  for (let i = 0; i < n; i++) excluded[i] = grid.low_conf?.[i] || aframes.music_active[i] !== 1 ? 1 : 0;
  const gridCols = Object.keys(grid);
  const frames = new Array(n);
  for (let i = 0; i < n; i++) {
    const row = {};
    for (const c of gridCols) row[c] = grid[c][i];
    for (const c of AUDIO_COLS) row[c] = aframes[c][i];
    row.excluded = excluded[i];
    frames[i] = row;
  }
  const mask = excluded.map((e) => !e);

  // beats
  const labels = labelBeats(beats, meta.downbeat_time ?? null, cfg.section_beats);
  const lastIv = beats.length > 1 ? beats[beats.length - 1] - beats[beats.length - 2] : 0.5;
  const endOf = (k) => (k < beats.length - 1 ? beats[k + 1] : beats[k] + lastIv);
  const idxRange = (t0, t1) => {
    const out = [];
    for (let i = Math.max(0, Math.ceil(t0 * hz - 1e-6)); i < n && gridT[i] < t1 - 1e-9; i++) if (!excluded[i]) out.push(i);
    return out;
  };
  const pick = (col, idx) => idx.map((i) => col[i]);

  // hits
  const hitsIn = dance.hits ?? [];
  const hitEx = hitsIn.map((h) => {
    const i = Math.round(h.t * hz);
    return i < 0 || i >= n || excluded[i] ? 1 : 0;
  });
  const allStats = hitBeatStats(hitsIn, beats, cfg.hit_include_half_beats);
  const incHits = hitsIn.filter((_, i) => !hitEx[i]);
  const incStats = hitBeatStats(incHits, beats, cfg.hit_include_half_beats);
  const hitRows = allStats.rows.map((r, i) => {
    const bi = fin(r.offset_ms) ? nearestIndex(beats, r.t) : -1; // far-outside hits get no beat labels
    return {
      ...r,
      bar: bi < 0 ? NaN : labels[bi].bar,
      beat_in_bar: bi < 0 ? NaN : labels[bi].beat_in_bar,
      excluded: hitEx[i],
    };
  });
  // strongest included hit per (nearest real) beat
  const beatHit = new Map();
  hitRows.forEach((r, i) => {
    if (hitEx[i]) return;
    const bi = nearestIndex(beats, r.t);
    if (bi < 0 || !fin(r.offset_ms)) return;
    const cur = beatHit.get(bi);
    if (!cur || r.strength > cur.strength) beatHit.set(bi, { strength: r.strength, ms: (r.t - beats[bi]) * 1000 });
  });

  const beatRows = labels.map((l, k) => {
    const idx = idxRange(beats[k], endOf(k));
    const h = beatHit.get(k);
    return {
      ...l,
      motion_energy_mean: mean(pick(grid.motion_energy, idx)),
      body_speed_max: maxOf(pick(grid.body_speed, idx)),
      extension_mean: mean(pick(grid.extension, idx)),
      rms_mean: mean(pick(aframes.rms, idx)),
      low_mean: mean(pick(aframes.low, idx)),
      onset_mean: mean(pick(aframes.onset, idx)),
      hit: h ? 1 : 0,
      hit_offset_ms: h ? h.ms : NaN,
    };
  });

  // sections (>= 0 only)
  const secIds = [...new Set(labels.map((l) => l.section).filter((s) => s >= 0))].sort((a, b) => a - b);
  const sectionRows = secIds.map((s) => {
    const ks = labels.map((l, k) => (l.section === s ? k : -1)).filter((k) => k >= 0);
    const start = beats[ks[0]], end = endOf(ks[ks.length - 1]);
    const idx = idxRange(start, end);
    const row = { section: s, start_t: start, end_t: end, n_beats: ks.length };
    const cols = { motion_energy: grid.motion_energy, body_speed: grid.body_speed, extension: grid.extension,
      rms: aframes.rms, low: aframes.low, onset: aframes.onset };
    for (const [name, col] of Object.entries(cols)) {
      row[`${name}_mean`] = mean(pick(col, idx));
      row[`${name}_var`] = variance(pick(col, idx));
    }
    const sm = new Array(n).fill(false);
    for (const i of idx) sm[i] = true;
    const x = xcorrOne(grid.motion_energy, aframes.rms, sm, cfg);
    row.xcorr_energy_rms_r = x.r;
    row.xcorr_energy_rms_lag_ms = x.lag_ms;
    const sh = hitRows.filter((r, i) => !hitEx[i] && r.t >= start && r.t < end);
    row.hit_count = sh.length;
    row.hit_offset_mean_ms = mean(sh.map((r) => r.offset_ms));
    return row;
  });

  const sectionCorr = pearson(sectionRows.map((r) => r.motion_energy_mean), sectionRows.map((r) => r.rms_mean));

  // summary
  const bodyBpm = median((dance.tempo?.body_tempo_bpm ?? []).filter(fin));
  const sync = {
    ...incStats.summary,
    ...tempoRatio(bodyBpm, audio?.bpm ?? NaN),
    ...energyXcorr(grid, aframes, mask, cfg),
    section_energy_rms_corr: sectionCorr,
  };
  const downbeatIdx = meta.downbeat_time == null ? 0 : nearestIndex(beats, meta.downbeat_time);
  const summary = clean({
    meta,
    video: videoInfo,
    mode: settings.mode ?? null,
    settings,
    versions,
    audio: {
      source: audio?.source ?? null,
      bpm: audio?.bpm ?? null,
      beat_regularity: audio?.beatConfidence ?? null,
      key: audio?.key ?? null,
      scale: audio?.scale ?? null,
      align_offset_s: audio?.alignOffset ?? null,
      align_r: audio?.alignR ?? null,
      container_offset_s: audio?.containerOffset ?? null,
      video_audio_decode: audio?.decode ?? null,
      align_warning: audio?.source === 'file' && (audio.alignR == null || audio.alignR < cfg.align_weak_r),
    },
    dance: {
      low_conf_ratio: dance.stats?.low_conf_ratio ?? null,
      excluded_ratio: n ? mean(excluded) : null,
      segments: dance.stats?.segments ?? null,
      hit_count: incHits.length,
      body_tempo_bpm: bodyBpm,
    },
    sync,
    downbeat_time_used: beats.length ? beats[downbeatIdx] : null,
    audio_offset_ms: offsetMs,
  });

  return { frames, beats: beatRows, hits: hitRows, sections: sectionRows, summary };
}
