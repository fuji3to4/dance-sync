import { DEFAULTS, JOINTS, FEATURE_JOINTS, CORE_JOINTS } from './config.js';
import { makeGrid, resampleLinear, fillShortGaps, median } from './signal.js';

// Pixel position of a feature joint (hip_c is derived).
function jointPx(image, name, width, height) {
  if (name === 'hip_c') {
    const l = image[JOINTS.l_hip], r = image[JOINTS.r_hip];
    return [((l.x + r.x) / 2) * width, ((l.y + r.y) / 2) * height];
  }
  const p = image[JOINTS[name]];
  return [p.x * width, p.y * height];
}

/**
 * Per-frame landmarks -> normalized table on a uniform grid.
 * Columns: t, segment, low_conf, and per FEATURE_JOINT j: j_ax, j_ay (absolute / torso), j_x, j_y (relative to hip_c, torso units; y up).
 */
export function preprocessPoses(frames, info, cfg = DEFAULTS) {
  const { width, height } = info;
  const hz = cfg.grid_hz;
  const gridT = makeGrid(info.duration, hz);

  // 1-2. Valid frames with pixel coordinates.
  const valid = [];
  for (const f of frames) {
    if (!f.detected || !f.image) continue;
    if (Math.min(...CORE_JOINTS.map((j) => f.image[JOINTS[j]].visibility)) < cfg.vis_threshold) continue;
    const px = {};
    for (const j of FEATURE_JOINTS) px[j] = jointPx(f.image, j, width, height);
    const ls = f.image[JOINTS.l_shoulder], rs = f.image[JOINTS.r_shoulder];
    const smx = ((ls.x + rs.x) / 2) * width, smy = ((ls.y + rs.y) / 2) * height;
    valid.push({ t: f.t, px, torso: Math.hypot(px.hip_c[0] - smx, px.hip_c[1] - smy), seg: 0 });
  }

  // 3. Segmentation on hip_c speed.
  let nSeg = valid.length ? 1 : 0;
  for (let i = 1; i < valid.length; i++) {
    const a = valid[i - 1], b = valid[i];
    const dt = b.t - a.t;
    const dist = Math.hypot(b.px.hip_c[0] - a.px.hip_c[0], b.px.hip_c[1] - a.px.hip_c[1]);
    const torso = (a.torso + b.torso) / 2;
    if (dt > 0 && dist / dt > cfg.cut_jump_torso_per_s * torso) nSeg++;
    b.seg = nSeg - 1;
  }

  // 4. Torso per segment.
  const segTorso = [];
  for (let s = 0; s < nSeg; s++) segTorso.push(median(valid.filter((v) => v.seg === s).map((v) => v.torso)));

  // 7 (part). Segment of each grid point = segment of nearest valid frame.
  const gridSeg = new Array(gridT.length).fill(0);
  if (valid.length) {
    let j = 0;
    for (let g = 0; g < gridT.length; g++) {
      while (j < valid.length - 1 && Math.abs(valid[j + 1].t - gridT[g]) <= Math.abs(valid[j].t - gridT[g])) j++;
      gridSeg[g] = valid[j].seg;
    }
  }

  // 5-6. Resample each column per segment, fill short gaps per segment.
  const maxGapS = 2 / hz;
  const maxFill = Math.round(cfg.max_interp_gap_s * hz);
  const grid = { t: gridT, segment: gridSeg, low_conf: new Array(gridT.length).fill(0) };
  const colDefs = [];
  for (const j of FEATURE_JOINTS) {
    colDefs.push([`${j}_ax`, (v, T) => v.px[j][0] / T]);
    colDefs.push([`${j}_ay`, (v, T) => -v.px[j][1] / T]);
    colDefs.push([`${j}_x`, (v, T) => (v.px[j][0] - v.px.hip_c[0]) / T]);
    colDefs.push([`${j}_y`, (v, T) => -(v.px[j][1] - v.px.hip_c[1]) / T]);
  }
  for (const [name, fn] of colDefs) {
    const col = new Array(gridT.length).fill(NaN);
    for (let s = 0; s < nSeg; s++) {
      const vs = valid.filter((v) => v.seg === s);
      const T = segTorso[s];
      const src = T > 0 ? vs.map((v) => fn(v, T)) : vs.map(() => NaN);
      const rs = resampleLinear(vs.map((v) => v.t), src, gridT, maxGapS);
      const masked = rs.map((v, g) => (gridSeg[g] === s ? v : NaN));
      const filled = fillShortGaps(masked, maxFill);
      for (let g = 0; g < gridT.length; g++) if (gridSeg[g] === s) col[g] = filled[g];
    }
    grid[name] = col;
  }

  // 7. low_conf.
  let low = 0;
  for (let g = 0; g < gridT.length; g++) {
    const bad = FEATURE_JOINTS.some((j) => Number.isNaN(grid[`${j}_x`][g]) || Number.isNaN(grid[`${j}_ax`][g]));
    grid.low_conf[g] = bad ? 1 : 0;
    low += grid.low_conf[g];
  }
  return { grid, stats: { low_conf_ratio: gridT.length ? low / gridT.length : 1, segments: nSeg } };
}
