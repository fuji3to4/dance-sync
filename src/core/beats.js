// Beat handling: audio offset application and bar/section labelling. Pure.
import { resampleLinear } from './signal.js';

export const AUDIO_COLS = ['rms', 'onset', 'low', 'high', 'centroid',
  ...Array.from({ length: 12 }, (_, i) => `chroma_${i}`), 'music_active'];

// Index of the element of sorted `arr` nearest to x (-1 if empty).
export function nearestIndex(arr, x) {
  if (!arr.length) return -1;
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(arr[lo - 1] - x) <= Math.abs(arr[lo] - x)) return lo - 1;
  return lo;
}

/**
 * Shift the music by offsetMs (positive = music later on the video timeline).
 * Frame columns are resampled onto gridT; beats during inactive music are dropped.
 */
export function applyAudioOffset(audio, offsetMs, gridT) {
  const off = (offsetMs || 0) / 1000;
  const src = audio?.frames ?? { t: [] };
  const srcT = (src.t ?? []).map((t) => t + off);
  const frames = { t: gridT.slice() };
  for (const c of AUDIO_COLS) {
    frames[c] = resampleLinear(srcT, src[c] ?? new Array(srcT.length).fill(NaN), gridT, 0.2);
  }
  // music_active: binary, nearest-sample semantics
  frames.music_active = frames.music_active.map((v) => (Number.isFinite(v) ? (v >= 0.5 ? 1 : 0) : NaN));
  const beats = [];
  for (const b of audio?.beats ?? []) {
    const t = b + off;
    const i = nearestIndex(srcT, t);
    const active = i < 0 ? NaN : src.music_active?.[i];
    if (active === 0) continue;
    beats.push(t);
  }
  return { beats, frames };
}

const mod = (a, n) => ((a % n) + n) % n;

export function labelBeats(beats, downbeatTime, sectionBeats) {
  if (!beats.length) return [];
  const i0 = downbeatTime == null ? 0 : nearestIndex(beats, downbeatTime);
  return beats.map((t, i) => ({
    t,
    beat_index: i,
    bar: Math.floor((i - i0) / 4) + 1,
    beat_in_bar: mod(i - i0, 4) + 1,
    section: Math.floor((i - i0) / sectionBeats),
  }));
}
