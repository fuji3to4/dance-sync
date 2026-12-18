import { DEFAULTS } from '../core/config.js';
import { median } from '../core/signal.js';

const SR = 44100;
const MIN_TICKS = 4;
const MIN_SECONDS = 5;

/**
 * Compute per-frame features at `hop` samples: time-domain RMS, band energies, spectral centroid and
 * half-wave-rectified spectral flux from the Hann-windowed magnitude spectrum; with `chroma`, also
 * HPCP (12 bins). Row i is centred at sample i*hop. Framing is done here (zero-padded at both ends)
 * rather than with essentia's FrameGenerator, which silently drops digitally silent frames and
 * would break the fixed time grid.
 */
function frameFeatures(essentia, sig, hop, chroma, cfg) {
  const frame = cfg.audio_frame;
  const out = { rms: [], onset: [], low: [], high: [], centroid: [] };
  const chromaCols = chroma ? Array.from({ length: 12 }, () => []) : null;
  const buf = new Float32Array(frame);
  const binHz = SR / frame;
  const n = Math.floor(sig.length / hop) + 1;
  let prev = null;
  for (let i = 0; i < n; i++) {
    const start = i * hop - frame / 2;
    let sq = 0;
    for (let j = 0; j < frame; j++) {
      const idx = start + j;
      const v = idx >= 0 && idx < sig.length ? sig[idx] : 0;
      buf[j] = v; sq += v * v;
    }
    out.rms.push(Math.sqrt(sq / frame));

    // Free the WASM vectors even if a call throws mid-frame.
    let vec = null, w = null, s = null, p = null, h = null;
    try {
      vec = essentia.arrayToVector(buf);
      w = essentia.Windowing(vec, true, frame, 'hann');
      s = essentia.Spectrum(w.frame);
      const mag = essentia.vectorToArray(s.spectrum);
      let low = 0, high = 0, num = 0, den = 0, flux = 0;
      for (let k = 0; k < mag.length; k++) {
        const f = k * binHz, m = mag[k];
        if (f < cfg.low_band_hz) low += m * m;
        if (f > cfg.high_band_hz) high += m * m;
        num += f * m; den += m;
        if (prev) { const d = m - prev[k]; if (d > 0) flux += d; }
      }
      out.low.push(low); out.high.push(high);
      out.centroid.push(den > 0 ? num / den : 0);
      out.onset.push(flux);
      prev = mag;

      if (chroma) {
        p = essentia.SpectralPeaks(s.spectrum);
        h = essentia.HPCP(p.frequencies, p.magnitudes);
        const arr = essentia.vectorToArray(h.hpcp);
        for (let c = 0; c < 12; c++) chromaCols[c].push(arr[c]);
      }
    } finally {
      p?.frequencies.delete(); p?.magnitudes.delete(); h?.hpcp.delete();
      w?.frame.delete(); s?.spectrum.delete(); vec?.delete();
    }
  }
  return { ...out, chromaCols };
}

/**
 * Music analysis on the signal's own timeline.
 * @param {*} essentia Essentia instance
 * @param {Float32Array} mono44k mono audio at 44.1 kHz
 * @returns {{bpm:number|null, beatConfidence:number|null, beats:number[], key:string|null,
 *   scale:string|null, keyStrength:number|null, frames:Object<string,number[]>}}
 */
export function analyzeAudio(essentia, mono44k, cfg = DEFAULTS) {
  const hop = cfg.audio_hop;
  const f = frameFeatures(essentia, mono44k, hop, true, cfg);
  const n = f.rms.length;
  const t = Array.from({ length: n }, (_, i) => (i * hop) / SR);
  const thr = cfg.silence_rel_rms * median(f.rms);
  const frames = {
    t, rms: f.rms, onset: f.onset, low: f.low, high: f.high, centroid: f.centroid,
  };
  f.chromaCols.forEach((col, c) => { frames[`chroma_${c}`] = col; });
  frames.music_active = f.rms.map((v) => (v > 0 && v >= thr ? 1 : 0));

  let bpm = null, beatConfidence = null, beats = [];
  let key = null, scale = null, keyStrength = null;
  if (mono44k.length >= MIN_SECONDS * SR) {
    const vec = essentia.arrayToVector(mono44k);
    try {
      // 'degara', not 'multifeature': multifeature is not reproducible (ticks, bpm and confidence
      // differ between runs on identical input; no seed is exposed), and results must be byte-identical.
      const r = essentia.RhythmExtractor2013(vec, 208, 'degara', 40);
      const ticks = Array.from(essentia.vectorToArray(r.ticks));
      r.ticks.delete(); r.estimates.delete(); r.bpmIntervals.delete();
      if (ticks.length >= MIN_TICKS) {
        const iv = ticks.slice(1).map((b, i) => b - ticks[i]);
        const med = median(iv);
        bpm = 60 / med;
        beats = ticks;
        // degara reports confidence 0; use beat regularity (1 - mean abs deviation / median interval).
        const mad = iv.reduce((acc, v) => acc + Math.abs(v - med), 0) / iv.length;
        beatConfidence = Math.max(0, 1 - mad / med);
      }
      const k = essentia.KeyExtractor(vec);
      key = k.key; scale = k.scale; keyStrength = k.strength;
    } finally {
      vec.delete();
    }
  }
  return { bpm, beatConfidence, beats, key, scale, keyStrength, frames };
}

/** Half-wave-rectified spectral flux at `hz` (hop = 44100/hz samples) — the alignment envelope. */
export function onsetEnvelope(essentia, mono44k, hz) {
  return frameFeatures(essentia, mono44k, Math.round(SR / hz), false, DEFAULTS).onset;
}
