import { DEFAULTS, FEATURE_JOINTS } from './config.js';
import { savgol, derivative, percentile, median, autocorrPeak, rollingMedian } from './signal.js';

const isNum = (x) => Number.isFinite(x);

// Applies fn(slice) -> array to each run of equal `segment` values, so nothing is
// smoothed or differentiated across a segment boundary.
function perSegment(segment, v, fn) {
  const out = new Array(v.length).fill(NaN);
  let i = 0;
  while (i < v.length) {
    let j = i;
    while (j < v.length && segment[j] === segment[i]) j++;
    const r = fn(v.slice(i, j));
    for (let k = 0; k < r.length; k++) out[i + k] = r[k];
    i = j;
  }
  return out;
}

const mag = (a, b, low) => a.map((x, i) => (low[i] || !isNum(x) || !isNum(b[i]) ? NaN : Math.hypot(x, b[i])));

/**
 * Local minima of body speed that follow a clear peak (キメ / hits).
 * On a plateau the hit is placed at its first sample (freeze onset).
 */
export function detectHits(t, bodySpeed, cfg = DEFAULTS) {
  const s = bodySpeed;
  const n = s.length;
  const hz = n > 1 ? (n - 1) / (t[n - 1] - t[0]) : cfg.grid_hz;
  const thr = percentile(s, cfg.hit_peak_percentile);
  if (!isNum(thr)) return [];
  const prePeakAt = (i) => {
    let m = -Infinity;
    for (let k = i - 1; k >= 0 && t[k] >= t[i] - cfg.hit_pre_window_s - 1e-9; k--) if (isNum(s[k]) && s[k] > m) m = s[k];
    return m;
  };
  const hits = [], depths = [];
  const EPS = 1e-9;
  for (let m = 1; m < n - 1; m++) {
    if (!isNum(s[m - 1]) || !isNum(s[m]) || !isNum(s[m + 1])) continue;
    if (!(s[m - 1] - s[m] > EPS) || !(s[m + 1] >= s[m] - EPS)) continue;   // first sample of a (plateau) minimum
    const pp0 = prePeakAt(m);
    if (!(pp0 > 0)) continue;
    // Flat floor (freeze): savgol smearing makes the speed ramp down over several frames, so
    // report the first sample of the plateau region at or below the ramp's midpoint (= freeze onset).
    let i = m;
    const flat = isNum(s[m + 2]) && s[m + 1] - s[m] <= 0.1 * pp0 && s[m + 2] - s[m] <= 0.1 * pp0;
    if (flat) {
      const level = s[m] + 0.5 * (pp0 - s[m]);
      while (i > 0 && isNum(s[i - 1]) && s[i - 1] >= s[m] && s[i - 1] <= level) i--;
    }
    const prePeak = prePeakAt(i);
    if (!(prePeak >= thr)) continue;
    if (!(prePeak - s[i] >= cfg.hit_min_drop_ratio * prePeak)) continue;
    const hit = { t: t[i], strength: prePeak - s[i] };
    const depth = prePeak - s[m];   // competes on full dip depth, not on the onset sample's value
    const last = hits[hits.length - 1];
    if (last && hit.t - last.t <= cfg.hit_min_interval_s + 1e-9) {
      if (depth > depths[depths.length - 1] + 1e-9) { hits[hits.length - 1] = hit; depths[depths.length - 1] = depth; }
    } else { hits.push(hit); depths.push(depth); }
  }
  return hits;
}

/** Rolling-window autocorrelation tempo of an energy signal. Returns Table {t (window centre), body_tempo_bpm}. */
export function bodyTempo(t, energy, cfg = DEFAULTS) {
  const hz = cfg.grid_hz;
  const win = Math.round(cfg.tempo_window_s * hz);
  const hop = Math.max(1, Math.round(cfg.tempo_hop_s * hz));
  const minLag = Math.max(1, Math.round(cfg.tempo_min_period_s * hz));
  const maxLag = Math.round(cfg.tempo_max_period_s * hz);
  const out = { t: [], body_tempo_bpm: [] };
  for (let a = 0; a + win <= energy.length; a += hop) {
    const w = energy.slice(a, a + win);
    out.t.push(t[a] + cfg.tempo_window_s / 2);
    const nan = w.filter((x) => !isNum(x)).length;
    let bpm = NaN;
    if (nan / win <= 0.5) {
      const { lag, r } = autocorrPeak(w, minLag, maxLag);
      if (isNum(lag) && r >= 0.1) bpm = 60 / (lag / hz);
    }
    out.body_tempo_bpm.push(bpm);
  }
  return out;
}

export function computeDanceFeatures({ grid, stats: poseStats }, cfg = DEFAULTS) {
  const hz = cfg.grid_hz;
  const n = grid.t.length;
  const low = grid.low_conf;
  const seg = grid.segment;
  const mask = (v) => v.map((x, i) => (low[i] ? NaN : x));
  const smooth = (v) => perSegment(seg, mask(v), (s) => savgol(s, cfg.savgol_window, cfg.savgol_order));
  const deriv = (v) => perSegment(seg, v, (s) => derivative(s, hz));

  for (const j of FEATURE_JOINTS) {
    const vx = deriv(smooth(grid[`${j}_ax`])), vy = deriv(smooth(grid[`${j}_ay`]));
    const ax = deriv(vx), ay = deriv(vy);
    const jx = deriv(ax), jy = deriv(ay);
    grid[`${j}_speed`] = mag(vx, vy, low);
    grid[`${j}_accel`] = mag(ax, ay, low);
    grid[`${j}_jerk`] = mag(jx, jy, low);
  }

  grid.body_speed = new Array(n);
  grid.motion_energy = new Array(n);
  grid.extension = new Array(n);
  const ext = ['l_wrist', 'r_wrist', 'l_ankle', 'r_ankle'];
  for (let i = 0; i < n; i++) {
    if (low[i]) { grid.body_speed[i] = grid.motion_energy[i] = grid.extension[i] = NaN; continue; }
    let sum = 0, sq = 0;
    for (const j of FEATURE_JOINTS) { const v = grid[`${j}_speed`][i]; sum += v; sq += v * v; }
    grid.body_speed[i] = sum / FEATURE_JOINTS.length;
    grid.motion_energy[i] = sq;
    grid.extension[i] = ext.reduce((a, j) => a + Math.hypot(grid[`${j}_x`][i], grid[`${j}_y`][i]), 0) / ext.length;
  }
  const hipY = mask(grid.hip_c_ay);
  const med = perSegment(seg, hipY, (s) => rollingMedian(s, Math.round(cfg.bounce_median_s * hz)));
  grid.bounce = hipY.map((y, i) => y - med[i]);

  const hits = detectHits(grid.t, grid.body_speed, cfg);
  const tempo = bodyTempo(grid.t, grid.motion_energy, cfg);
  const stats = {
    n_hits: hits.length,
    hit_rate_per_s: n > 1 ? hits.length / (grid.t[n - 1] - grid.t[0]) : 0,
    mean_body_speed: mean(grid.body_speed),
    mean_extension: mean(grid.extension),
    median_body_tempo_bpm: median(tempo.body_tempo_bpm),
    low_conf_ratio: poseStats?.low_conf_ratio,
  };
  return { grid, hits, tempo, stats };
}

function mean(v) {
  const f = v.filter(isNum);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : NaN;
}
