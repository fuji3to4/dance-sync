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
