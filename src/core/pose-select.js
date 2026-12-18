import { JOINTS } from './config.js';

function hipCenter(image, width, height) {
  const l = image[JOINTS.l_hip], r = image[JOINTS.r_hip];
  return { x: ((l.x + r.x) / 2) * width, y: ((l.y + r.y) / 2) * height };
}

function bboxArea(image, width, height) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of image) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  return (x1 - x0) * width * (y1 - y0) * height;
}

/**
 * Pick the target person. Without prevCenter: largest pixel bounding box.
 * With prevCenter: nearest hip-center (pixels). Returns index -1 for no detections.
 */
export function selectTarget(detections, prevCenter, width, height) {
  if (!detections || detections.length === 0) return { index: -1, center: null };
  let best = 0, bestScore = null;
  detections.forEach((d, i) => {
    const c = hipCenter(d.image, width, height);
    const score = prevCenter
      ? -Math.hypot(c.x - prevCenter.x, c.y - prevCenter.y)
      : bboxArea(d.image, width, height);
    if (bestScore === null || score > bestScore) { best = i; bestScore = score; }
  });
  return { index: best, center: hipCenter(detections[best].image, width, height) };
}
