import { JOINTS } from '../../src/core/config.js';

// Default joint offsets from hip center, in torso units (x right, y down like image space).
const DEFAULT_OFFSETS = {
  nose: [0, -1.4], l_shoulder: [-0.25, -1], r_shoulder: [0.25, -1],
  l_elbow: [-0.4, -0.5], r_elbow: [0.4, -0.5], l_wrist: [-0.5, 0], r_wrist: [0.5, 0],
  l_hip: [-0.2, 0], r_hip: [0.2, 0], l_knee: [-0.2, 0.8], r_knee: [0.2, 0.8],
  l_ankle: [-0.2, 1.6], r_ankle: [0.2, 1.6],
};

/** Build one 33-landmark image array (normalized coords) from pixel-space joint positions. */
export function makeLandmarks({ hip, torso, overrides = {}, visibility = 1 }, width, height) {
  const lm = Array.from({ length: 33 }, () => ({ x: hip[0] / width, y: hip[1] / height, z: 0, visibility, presence: 1 }));
  for (const [name, idx] of Object.entries(JOINTS)) {
    const [dx, dy] = DEFAULT_OFFSETS[name];
    const [px, py] = overrides[name] ?? [hip[0] + dx * torso, hip[1] + dy * torso];
    lm[idx] = { x: px / width, y: py / height, z: 0, visibility, presence: 1 };
  }
  return lm;
}

/**
 * Build PoseFrame[] at `fps`. fn(t) returns {hip:[px,py], torso:px, overrides?, visibility?}
 * or null/undefined for "no person detected".
 */
export function makePoseFrames({ duration, fps, width, height, fn }) {
  const frames = [];
  const n = Math.floor(duration * fps + 1e-9);
  for (let i = 0; i <= n; i++) {
    const t = i / fps;
    const s = fn(t);
    if (!s) {
      frames.push({ t, detected: false, numPoses: 0, targetIndex: -1, image: null, world: null });
      continue;
    }
    const image = makeLandmarks(s, width, height);
    frames.push({ t, detected: true, numPoses: 1, targetIndex: 0, image, world: image.map((l) => ({ ...l })) });
  }
  return frames;
}

/** Deterministic PRNG (mulberry32) returning floats in [0,1). */
export function seededRandom(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Mono click track: kick (60 Hz sine burst, 80 ms) on every beat, hat (white-noise burst,
 * 20 ms) on the off-beats; optional silence before the first beat. Deterministic noise.
 */
export function clickTrack({ bpm, seconds, sr = 44100, leadSilence = 0 }) {
  const out = new Float32Array(Math.round(seconds * sr));
  const rnd = seededRandom(7);
  const beat = 60 / bpm;
  const kickN = Math.round(0.08 * sr), hatN = Math.round(0.02 * sr);
  for (let k = 0; ; k++) {
    const t0 = leadSilence + k * beat;
    if (t0 >= seconds) break;
    const s0 = Math.round(t0 * sr);
    for (let i = 0; i < kickN && s0 + i < out.length; i++) {
      out[s0 + i] += 0.8 * Math.sin(2 * Math.PI * 60 * i / sr) * Math.exp(-i / (0.03 * sr));
    }
    const h0 = Math.round((t0 + beat / 2) * sr);
    for (let i = 0; i < hatN && h0 + i < out.length; i++) {
      out[h0 + i] += 0.3 * (rnd() * 2 - 1) * (1 - i / hatN);
    }
  }
  return out;
}
