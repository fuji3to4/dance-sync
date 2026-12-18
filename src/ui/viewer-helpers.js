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
