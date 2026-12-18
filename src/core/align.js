import { pearson } from './signal.js';

const COARSE_HZ = 10;

function blockAverage(v, factor) {
  if (factor <= 1) return v.slice();
  const out = [];
  for (let i = 0; i + factor <= v.length; i += factor) {
    let s = 0;
    for (let j = 0; j < factor; j++) s += v[i + j];
    out.push(s / factor);
  }
  return out;
}

// r(k) = pearson(rec[t], music[t-k]) over the overlap, or NaN if fewer than minOverlap samples.
function corrAt(rec, music, k, minOverlap) {
  const a = k >= 0 ? rec.slice(k) : rec;
  const b = k >= 0 ? music : music.slice(-k);
  if (Math.min(a.length, b.length) < minOverlap) return NaN;
  return pearson(a, b);
}

function bestLag(rec, music, lo, hi, minOverlap) {
  let bestK = null, bestR = -Infinity;
  const rs = new Map();
  for (let k = lo; k <= hi; k++) {
    const r = corrAt(rec, music, k, minOverlap);
    rs.set(k, r);
    if (Number.isFinite(r) && r > bestR) { bestR = r; bestK = k; }
  }
  return { k: bestK, r: bestR, rs };
}

/**
 * Align a music-file onset envelope to a recorded (video) envelope. Video time v = musicTime + offset.
 * Coarse pass at 10 Hz over all lags, fine pass at `hz` within ±0.2 s with parabolic refinement.
 * r is the Pearson correlation at the best lag over the overlap (NaN if there is no usable overlap).
 */
export function alignOffset(envRec, envMusic, hz) {
  const factor = Math.max(1, Math.round(hz / COARSE_HZ));
  const cHz = hz / factor;
  const cr = blockAverage(envRec, factor), cm = blockAverage(envMusic, factor);
  const minC = Math.max(3, Math.floor(Math.min(20 * cHz, 0.5 * Math.min(cr.length, cm.length))));
  const coarse = bestLag(cr, cm, -(cm.length - 1), cr.length - 1, minC);
  if (coarse.k === null) return { offset: NaN, r: NaN };

  const centre = Math.round((coarse.k / cHz) * hz);
  const span = Math.round(0.2 * hz) + Math.ceil(hz / cHz); // coarse quantization + 0.2 s
  const minF = Math.max(3, Math.floor(minC * factor / 2));
  const fine = bestLag(envRec, envMusic, centre - span, centre + span, minF);
  if (fine.k === null) return { offset: coarse.k / cHz, r: coarse.r };

  let delta = 0;
  const rm = fine.rs.get(fine.k - 1), rp = fine.rs.get(fine.k + 1);
  if (Number.isFinite(rm) && Number.isFinite(rp)) {
    const den = rm - 2 * fine.r + rp;
    if (den < 0) {
      delta = (0.5 * (rm - rp)) / den;
      if (Math.abs(delta) > 0.5) delta = 0;
    }
  }
  return { offset: (fine.k + delta) / hz, r: fine.r };
}
