// Skeleton overlay: draws the target person's pose on a canvas over the video.
import { JOINTS } from '../core/config.js';
import { containRect } from './viewer-helpers.js';

const J = JOINTS;
// Standard MediaPipe pose pairs restricted to the joints in JOINTS.
export const CONNECTIONS = [
  [J.l_shoulder, J.r_shoulder], [J.l_hip, J.r_hip],
  [J.l_shoulder, J.l_elbow], [J.l_elbow, J.l_wrist],
  [J.r_shoulder, J.r_elbow], [J.r_elbow, J.r_wrist],
  [J.l_shoulder, J.l_hip], [J.r_shoulder, J.r_hip],
  [J.l_hip, J.l_knee], [J.l_knee, J.l_ankle],
  [J.r_hip, J.r_knee], [J.r_knee, J.r_ankle],
  [J.nose, J.l_shoulder], [J.nose, J.r_shoulder],
];
const POINTS = [...new Set(Object.values(J))];
const MIN_VIS = 0.3;

/**
 * @param ctx 2D context of the overlay canvas (CSS-pixel coordinates)
 * @param row landmarks_raw row (img{i}_x/_y normalized 0..1), or null
 * @param videoInfo {width,height}
 * @param rect {x,y,w,h} where the video picture is displayed (see containRect)
 * @param opts {grey}
 */
export function drawSkeleton(ctx, row, videoInfo, rect, opts = {}) {
  const r = rect ?? containRect(ctx.canvas.width, ctx.canvas.height, videoInfo?.width, videoInfo?.height);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!row || !row.detected) return;
  const pt = (i) => {
    const x = row[`img${i}_x`], y = row[`img${i}_y`], v = row[`img${i}_vis`];
    if (!Number.isFinite(x) || !Number.isFinite(y) || (Number.isFinite(v) && v < MIN_VIS)) return null;
    return { x: r.x + x * r.w, y: r.y + y * r.h };
  };
  const color = opts.grey ? '#999' : '#1fd1a0';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  for (const [a, b] of CONNECTIONS) {
    const p = pt(a), q = pt(b);
    if (!p || !q) continue;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  }
  for (const i of POINTS) {
    const p = pt(i);
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
  }
}
