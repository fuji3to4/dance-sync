// Pure, NaN-aware numeric helpers. Plain arrays in, plain arrays out.

const isNum = (x) => Number.isFinite(x);

export function makeGrid(duration, hz) {
  const n = Math.floor(duration * hz + 1e-9);
  const out = new Array(n + 1);
  for (let i = 0; i <= n; i++) out[i] = i / hz;
  return out;
}

export function resampleLinear(srcT, srcV, gridT, maxGapS = Infinity) {
  const n = srcT.length;
  const out = new Array(gridT.length).fill(NaN);
  if (n === 0) return out;
  let j = 0;
  for (let gi = 0; gi < gridT.length; gi++) {
    const g = gridT[gi];
    if (!(g >= srcT[0]) || g > srcT[n - 1]) continue;
    while (j < n - 2 && srcT[j + 1] < g) j++;
    if (n === 1) { out[gi] = srcV[0]; continue; }
    const t0 = srcT[j], t1 = srcT[j + 1];
    const v0 = srcV[j], v1 = srcV[j + 1];
    if (g === t0 && isNum(v0)) { out[gi] = v0; continue; }
    if (g === t1 && isNum(v1)) { out[gi] = v1; continue; }
    if (!isNum(v0) || !isNum(v1)) continue;
    if (t1 - t0 > maxGapS) continue;
    out[gi] = t1 === t0 ? v0 : v0 + ((v1 - v0) * (g - t0)) / (t1 - t0);
  }
  return out;
}

export function fillShortGaps(v, maxGapSamples) {
  const out = v.slice();
  let i = 0;
  while (i < out.length) {
    if (isNum(out[i])) { i++; continue; }
    let j = i;
    while (j < out.length && !isNum(out[j])) j++;
    const len = j - i;
    if (i > 0 && j < out.length && len <= maxGapSamples) {
      const a = out[i - 1], b = out[j];
      for (let k = 0; k < len; k++) out[i + k] = a + ((b - a) * (k + 1)) / (len + 1);
    }
    i = j;
  }
  return out;
}

// Center-point Savitzky-Golay smoothing weights via least squares (normal equations).
function savgolWeights(window, order) {
  const h = (window - 1) / 2;
  const m = order + 1;
  const ata = Array.from({ length: m }, () => new Array(m).fill(0));
  for (let r = 0; r < window; r++) {
    const x = r - h;
    for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) ata[a][b] += x ** (a + b);
  }
  // Solve ata * c = e0 (value at x = 0 is the constant term) by Gauss-Jordan.
  const aug = ata.map((row, i) => [...row, i === 0 ? 1 : 0]);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(aug[r][c]) > Math.abs(aug[p][c])) p = r;
    [aug[c], aug[p]] = [aug[p], aug[c]];
    const d = aug[c][c];
    for (let k = c; k <= m; k++) aug[c][k] /= d;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = aug[r][c];
      for (let k = c; k <= m; k++) aug[r][k] -= f * aug[c][k];
    }
  }
  const coef = aug.map((row) => row[m]);
  const w = new Array(window);
  for (let r = 0; r < window; r++) {
    const x = r - h;
    let s = 0;
    for (let a = 0; a < m; a++) s += coef[a] * x ** a;
    w[r] = s;
  }
  return w;
}

// Smooths each contiguous non-NaN run. Only samples whose full window fits inside
// the run are smoothed; samples within half a window of a run edge (and runs
// shorter than the window) are copied unchanged.
export function savgol(v, window, order) {
  if (window % 2 === 0) window += 1;
  if (order >= window) throw new Error('savgol: order must be < window');
  const out = v.slice();
  const h = (window - 1) / 2;
  const w = savgolWeights(window, order);
  let i = 0;
  while (i < v.length) {
    if (!isNum(v[i])) { i++; continue; }
    let j = i;
    while (j < v.length && isNum(v[j])) j++;
    for (let k = i + h; k < j - h; k++) {
      let s = 0;
      for (let q = 0; q < window; q++) s += w[q] * v[k - h + q];
      out[k] = s;
    }
    i = j;
  }
  return out;
}

export function derivative(v, hz) {
  const n = v.length;
  const out = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!isNum(v[i])) continue;
    const p = i > 0 && isNum(v[i - 1]);
    const q = i < n - 1 && isNum(v[i + 1]);
    if (p && q) out[i] = ((v[i + 1] - v[i - 1]) * hz) / 2;
    else if (q) out[i] = (v[i + 1] - v[i]) * hz;
    else if (p) out[i] = (v[i] - v[i - 1]) * hz;
  }
  return out;
}

export function percentile(v, p) {
  const s = v.filter(isNum).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const pos = (Math.min(100, Math.max(0, p)) / 100) * (s.length - 1);
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (v) => percentile(v, 50);

export function pearson(a, b, mask) {
  const n = Math.min(a.length, b.length);
  let c = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    if (!isNum(a[i]) || !isNum(b[i])) continue;
    c++; sa += a[i]; sb += b[i];
  }
  if (c < 3) return NaN;
  const ma = sa / c, mb = sb / c;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    if (!isNum(a[i]) || !isNum(b[i])) continue;
    const da = a[i] - ma, db = b[i] - mb;
    sab += da * db; saa += da * da; sbb += db * db;
  }
  if (!(saa > 1e-18) || !(sbb > 1e-18)) return NaN;
  return sab / Math.sqrt(saa * sbb);
}

// r(k) = pearson(a[t], b[t-k]) over t where both samples and mask[t], mask[t-k] are usable.
// Returns NaN when fewer than minPairs valid pairs overlap.
function corrAtLag(a, b, k, mask, minPairs = 3) {
  const n = Math.min(a.length, b.length);
  const x = [], y = [];
  for (let t = 0; t < n; t++) {
    const s = t - k;
    if (s < 0 || s >= n) continue;
    if (mask && (!mask[t] || !mask[s])) continue;
    if (!isNum(a[t]) || !isNum(b[s])) continue;
    x.push(a[t]); y.push(b[s]);
  }
  if (x.length < minPairs) return NaN;
  return pearson(x, y);
}

export function xcorrLag(a, b, hz, maxLagS, mask) {
  const K = Math.round(maxLagS * hz);
  // Minimum overlap per lag: at least 2K+1 pairs and half the masked samples, so a
  // very short section cannot produce a spuriously high r by chance.
  const n = Math.min(a.length, b.length);
  let masked = 0;
  for (let t = 0; t < n; t++) if (!mask || mask[t]) masked++;
  const minPairs = Math.max(2 * K + 1, Math.ceil(masked / 2));
  const rs = new Map();
  let bestK = null, bestR = -Infinity;
  for (let k = -K; k <= K; k++) {
    const r = corrAtLag(a, b, k, mask, minPairs);
    rs.set(k, r);
    if (isNum(r) && r > bestR) { bestR = r; bestK = k; }
  }
  if (bestK === null) return { r: NaN, lag: NaN };
  let off = 0, r = bestR;
  const rm = rs.get(bestK - 1), rp = rs.get(bestK + 1);
  if (isNum(rm) && isNum(rp)) {
    const den = rm - 2 * bestR + rp;
    if (den < 0) {
      off = (0.5 * (rm - rp)) / den;
      if (Math.abs(off) > 0.5) off = 0;
      r = bestR - 0.25 * (rm - rp) * off;
    }
  }
  return { r, lag: (bestK + off) / hz };
}

export function autocorrPeak(v, minLag, maxLag) {
  // Standard (biased) normalized autocorrelation: global mean/variance, overlap sum / total valid count.
  const valid = v.filter(isNum);
  const N = valid.length;
  const mean = valid.reduce((a, b) => a + b, 0) / (N || 1);
  const var0 = valid.reduce((a, b) => a + (b - mean) ** 2, 0);
  const r = (l) => {
    if (N < 3 || !(var0 > 1e-18)) return NaN;
    let c = 0, pairs = 0;
    for (let t = l; t < v.length; t++) {
      if (!isNum(v[t]) || !isNum(v[t - l])) continue;
      c += (v[t] - mean) * (v[t - l] - mean); pairs++;
    }
    return pairs < 3 ? NaN : c / var0;
  };
  const vals = new Map();
  for (let l = minLag - 1; l <= maxLag + 1; l++) vals.set(l, l >= 1 ? r(l) : NaN);
  let bestLocal = null, bestAll = null;
  for (let l = minLag; l <= maxLag; l++) {
    const x = vals.get(l);
    if (!isNum(x)) continue;
    if (bestAll === null || x > vals.get(bestAll)) bestAll = l;
    const lo = vals.get(l - 1), hi = vals.get(l + 1);
    const isMax = (!isNum(lo) || x >= lo) && (!isNum(hi) || x >= hi);
    if (isMax && (bestLocal === null || x > vals.get(bestLocal))) bestLocal = l;
  }
  const lag = bestLocal ?? bestAll;
  if (lag === null) return { lag: NaN, r: NaN };
  // Parabolic interpolation around the peak gives a sub-sample (fractional) lag.
  let off = 0;
  const rm = vals.get(lag - 1), rp = vals.get(lag + 1), r0 = vals.get(lag);
  if (isNum(rm) && isNum(rp)) {
    const den = rm - 2 * r0 + rp;
    if (den < 0) {
      off = (0.5 * (rm - rp)) / den;
      if (Math.abs(off) > 0.5) off = 0;
    }
  }
  return { lag: lag + off, r: r0 };
}

// Centered rolling median ignoring NaN; window shrinks at the array edges.
// Samples that are NaN in the input stay NaN.
export function rollingMedian(v, window) {
  const h = Math.floor(window / 2);
  return v.map((x, i) => {
    if (!isNum(x)) return NaN;
    return median(v.slice(Math.max(0, i - h), Math.min(v.length, i + h + 1)));
  });
}

export function circularStats(phases01) {
  const p = phases01.filter(isNum);
  if (!p.length) return { R: NaN, meanDeg: NaN };
  let c = 0, s = 0;
  for (const x of p) { c += Math.cos(2 * Math.PI * x); s += Math.sin(2 * Math.PI * x); }
  c /= p.length; s /= p.length;
  const R = Math.hypot(c, s);
  let deg = (Math.atan2(s, c) * 180) / Math.PI;
  if (deg <= -180) deg += 360;
  return { R, meanDeg: deg };
}
