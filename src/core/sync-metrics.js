// Sync metrics. Pure; unavailable values are NaN (recompute converts summary NaN to null).
import { circularStats, xcorrLag } from './signal.js';
import { nearestIndex } from './beats.js';

const fin = Number.isFinite;

function meanSd(v) {
  const x = v.filter(fin);
  if (!x.length) return { mean: NaN, sd: NaN };
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const sd = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length); // population SD
  return { mean, sd };
}

// A hit farther than half a beat interval outside the first/last beat has no meaningful beat offset.
export function hitNearBeats(beats, t) {
  if (beats.length < 2) return false;
  const pre = (beats[1] - beats[0]) / 2, post = (beats[beats.length - 1] - beats[beats.length - 2]) / 2;
  return t >= beats[0] - pre && t <= beats[beats.length - 1] + post;
}

export function hitBeatStats(hits, beats, includeHalf) {
  const cand = [];
  if (includeHalf) {
    for (let i = 0; i < beats.length; i++) {
      cand.push(beats[i]);
      if (i < beats.length - 1) cand.push((beats[i] + beats[i + 1]) / 2);
    }
  } else cand.push(...beats);

  const rows = hits.map((h) => {
    const ci = hitNearBeats(beats, h.t) ? nearestIndex(cand, h.t) : -1;
    const nearest = ci < 0 ? NaN : cand[ci];
    let phase = NaN;
    for (let k = 0; k < beats.length - 1; k++) {
      if (h.t >= beats[k] && h.t < beats[k + 1]) { phase = (h.t - beats[k]) / (beats[k + 1] - beats[k]); break; }
    }
    return { t: h.t, strength: h.strength, nearest_beat_t: nearest, offset_ms: ci < 0 ? NaN : (h.t - nearest) * 1000, phase };
  });
  const offs = rows.map((r) => r.offset_ms).filter(fin);
  const { mean, sd } = meanSd(offs);
  const ratio = (ms) => (offs.length ? offs.filter((o) => Math.abs(o) <= ms).length / offs.length : NaN);
  const { R, meanDeg } = circularStats(rows.map((r) => r.phase));
  return {
    rows,
    summary: {
      hit_count: hits.length,
      hit_offset_mean_ms: mean,
      hit_offset_sd_ms: sd,
      hit_within_50ms_ratio: ratio(50),
      hit_within_100ms_ratio: ratio(100),
      hit_phase_R: R,
      hit_phase_mean_deg: meanDeg,
    },
  };
}

const RATIOS = [0.25, 0.5, 1, 2, 4];
export function tempoRatio(bodyBpm, bpm) {
  if (!(fin(bodyBpm) && fin(bpm) && bodyBpm > 0 && bpm > 0)) {
    return { tempo_ratio: NaN, tempo_ratio_nearest: NaN, tempo_ratio_dev: NaN };
  }
  const r = bodyBpm / bpm;
  let best = RATIOS[0];
  for (const c of RATIOS) if (Math.abs(Math.log(r / c)) < Math.abs(Math.log(r / best))) best = c;
  return { tempo_ratio: r, tempo_ratio_nearest: best, tempo_ratio_dev: r / best - 1 };
}

// motion energy (a) vs music series (b): lag > 0 means motion lags music.
export function xcorrOne(a, b, mask, cfg) {
  const { r, lag } = xcorrLag(a, b, cfg.grid_hz, cfg.xcorr_max_lag_s, mask);
  return { r, lag_ms: fin(lag) ? lag * 1000 : NaN };
}

export function energyXcorr(grid, audioFrames, mask, cfg) {
  const out = {};
  for (const k of ['rms', 'onset', 'low']) {
    const { r, lag_ms } = xcorrOne(grid.motion_energy, audioFrames[k], mask, cfg);
    out[`xcorr_energy_${k}_r`] = r;
    out[`xcorr_energy_${k}_lag_ms`] = lag_ms;
  }
  return out;
}
