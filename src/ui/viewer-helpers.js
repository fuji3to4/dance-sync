// Pure helpers for the viewer (no DOM, no uPlot) so they can be unit-tested in Node.
import { nearestIndex } from '../core/beats.js';

const fin = Number.isFinite;

/** Binary search on rows[].t directly (no copy). */
export function nearestRow(rows, t) {
  if (!rows.length) return -1;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].t < t) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(rows[lo - 1].t - t) <= Math.abs(rows[lo].t - t)) return lo - 1;
  return lo;
}

/** Divide by the max finite value so the max becomes 1 (NaN stays NaN; all <=0 -> unchanged). */
export function normalizeMax(values) {
  let m = 0;
  for (const v of values) if (fin(v) && v > m) m = v;
  return Array.from(values, (v) => (fin(v) && m > 0 ? v / m : (fin(v) ? v : NaN)));
}

/** beat rows (t, beat_in_bar) -> [{t, bar:boolean}] ; bar start = beat_in_bar 1. */
export function beatLines(beatRows) {
  return beatRows.filter((b) => fin(b.t)).map((b) => ({ t: b.t, bar: b.beat_in_bar === 1 }));
}

/** Index of the beat whose time is nearest to t (-1 if none). */
export function nearestBeat(beatTimes, t) {
  return nearestIndex(beatTimes, t);
}

/** "bar:beat" at time t, from the last beat at or before t; null before the first beat. */
export function barBeatAt(beatRows, t) {
  let found = null;
  for (const b of beatRows) { if (b.t <= t) found = b; else break; }
  return found && fin(found.bar) ? `${found.bar}:${found.beat_in_bar}` : null;
}

/**
 * Rect (CSS px, inside the element box) where the video picture is shown with
 * object-fit: contain, given the element size and the video's intrinsic size.
 */
export function containRect(boxW, boxH, vidW, vidH) {
  if (!(vidW > 0 && vidH > 0 && boxW > 0 && boxH > 0)) return { x: 0, y: 0, w: boxW, h: boxH };
  const s = Math.min(boxW / vidW, boxH / vidH);
  const w = vidW * s, h = vidH * s;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/** Visible x range [t-half, t+half] shifted/clamped into [min, max] (whole range if it is narrower). */
export function windowRange(t, half, min, max) {
  if (max - min <= 2 * half) return [min, max];
  const lo = Math.max(min, Math.min(max - 2 * half, t - half));
  return [lo, lo + 2 * half];
}

/** Linear interpolation of ys at x over ascending xs; null if outside the data or a neighbour is null/NaN. */
export function valueAt(xs, ys, x) {
  const n = xs.length;
  if (!n || !fin(x) || x > xs[n - 1]) return null;
  if (x <= xs[0]) return fin(ys[0]) ? ys[0] : null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const a = ys[lo], b = ys[hi];
  if (x === xs[lo]) return fin(a) ? a : null;
  if (!fin(a) || !fin(b)) return null;
  return a + ((b - a) * (x - xs[lo])) / (xs[hi] - xs[lo]);
}

/** "+30ms" / "\u221212ms" (true minus sign); '' when not finite. */
export function offsetLabel(ms) {
  if (!fin(ms)) return '';
  const r = Math.round(ms);
  return `${r > 0 ? '+' : r < 0 ? '\u2212' : ''}${Math.abs(r)}ms`;
}
