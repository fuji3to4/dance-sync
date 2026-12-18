// Pure helpers for column selection, series colours and scatter maths (no DOM; unit-tested).
import { AUDIO_COLS } from '../core/beats.js';

export const MAX_SERIES = 6;
export const SERIES_COLOURS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const BOOKKEEPING = ['t', 'segment', 'low_conf', 'excluded'];
const fin = Number.isFinite;

export const AUDIO_LABELS = {
  rms: '音量', onset: '音の立ち上がり', low: '低音', high: '高音', centroid: '音の明るさ（centroid）',
  music_active: '音楽あり（1/0）',
};
export const DANCE_LABELS = {
  body_speed: '体の動きの速さ', motion_energy: '動きのエネルギー', extension: '手足の広がり', bounce: '上下のはずみ',
};
const JOINT_JA = { nose: '鼻', l_wrist: '左手首', r_wrist: '右手首', l_elbow: '左ひじ', r_elbow: '右ひじ',
  l_knee: '左ひざ', r_knee: '右ひざ', l_ankle: '左足首', r_ankle: '右足首', hip_c: '腰' };
const SUFFIX_JA = { speed: '速さ', accel: '加速度', jerk: 'ジャーク', x: 'x（腰基準）', y: 'y（腰基準）', ax: 'x（画面）', ay: 'y（画面）' };
const UNITS = { body_speed: '胴の長さ/秒' };

export function colLabel(col) {
  if (AUDIO_LABELS[col]) return AUDIO_LABELS[col];
  if (DANCE_LABELS[col]) return DANCE_LABELS[col];
  const m = /^(.+)_(speed|accel|jerk|x|y|ax|ay)$/.exec(col);
  if (m && JOINT_JA[m[1]]) return `${JOINT_JA[m[1]]} ${SUFFIX_JA[m[2]]}`;
  const c = /^chroma_(\d+)$/.exec(col);
  if (c) return `音階 ${c[1]}`;
  return col;
}
export const colUnit = (col) => UNITS[col] ?? '';

/** Names of columns having at least one finite number, in key order, minus `exclude`. */
export function numericColumns(rows, exclude = []) {
  const skip = new Set(exclude);
  const seen = new Set(), out = [];
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (seen.has(k) || skip.has(k)) continue;
      if (typeof r[k] === 'number' && fin(r[k])) { seen.add(k); out.push(k); }
    }
  }
  // keep first-row key order where possible
  const order = rows.length ? Object.keys(rows[0]) : [];
  return out.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** Split frame-row columns into dance and audio sets. */
export function danceVsAudioColumns(frameRows) {
  const all = numericColumns(frameRows, BOOKKEEPING);
  return { dance: all.filter((c) => !AUDIO_COLS.includes(c)), audio: all.filter((c) => AUDIO_COLS.includes(c)) };
}

/** [{label, cols}] — 全体 / 関節ごと (_speed/_accel/_jerk) / 座標 (_x/_y/_ax/_ay). Empty groups dropped. */
export function groupDanceColumns(cols) {
  const isJoint = (c) => /_(speed|accel|jerk)$/.test(c) && c !== 'body_speed';
  const isCoord = (c) => /_(x|y|ax|ay)$/.test(c);
  const groups = [
    { label: '全体', cols: cols.filter((c) => !isJoint(c) && !isCoord(c)) },
    { label: '関節ごと', cols: cols.filter(isJoint) },
    { label: '座標', cols: cols.filter(isCoord) },
  ];
  return groups.filter((g) => g.cols.length);
}

/** Finite (x,y) pairs with their time; rows with excluded===1 optionally dropped. */
export function filterPairs(rows, x, y, { dropExcluded = true } = {}) {
  const xs = [], ys = [], ts = [];
  for (const r of rows) {
    if (dropExcluded && r.excluded === 1) continue;
    if (!fin(r[x]) || !fin(r[y])) continue;
    xs.push(r[x]); ys.push(r[y]); ts.push(fin(r.t) ? r.t : (fin(r.start_t) ? r.start_t : NaN));
  }
  return { xs, ys, ts };
}

/** Ordinary least squares y = slope*x + intercept; NaN when n<2 or x has no variance. */
export function ols(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: NaN, intercept: NaN };
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
  const mx = sx / n, my = sy / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (!(sxx > 1e-18)) return { slope: NaN, intercept: NaN };
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

/** Colour per selected column: kept while selected, new ones take the first free palette colour. */
export function assignColours(prev, selected) {
  const out = {};
  const used = new Set();
  for (const c of selected) if (prev[c]) { out[c] = prev[c]; used.add(prev[c]); }
  for (const c of selected) {
    if (out[c]) continue;
    const free = SERIES_COLOURS.find((k) => !used.has(k)) ?? SERIES_COLOURS[0];
    out[c] = free; used.add(free);
  }
  return out;
}
