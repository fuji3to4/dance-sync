// Display rotation from the mp4 `tkhd` matrix. Pure.
// The matrix is [a, b, u, c, d, v, x, y, w]; a..d are 16.16 fixed point. A point (p, q) maps to
// (a·p + c·q + x, b·p + d·q + y), so [a b; c d] = [cos θ, sin θ; −sin θ, cos θ] for a clockwise
// display rotation θ (the convention phones and ffmpeg use: θ = 90 for a portrait phone clip).

/**
 * @param {ArrayLike<number>|null|undefined} matrix tkhd matrix (9 values)
 * @returns {0|90|180|270} clockwise rotation to apply for upright display
 */
export function rotationFromMatrix(matrix) {
  if (!matrix || matrix.length < 5) return 0;
  const a = matrix[0] | 0, b = matrix[1] | 0; // | 0: accept unsigned 32-bit encodings of negatives
  if (a === 0 && b === 0) return 0;
  const deg = (Math.atan2(b, a) * 180) / Math.PI;
  return /** @type {0|90|180|270} */ ((((Math.round(deg / 90) * 90) % 360) + 360) % 360);
}

/** Upright display size of a w×h frame shown with `rot`. */
export function uprightSize(w, h, rot) {
  return rot === 90 || rot === 270 ? { width: h, height: w } : { width: w, height: h };
}

/**
 * Canvas setTransform() arguments [a, b, c, d, e, f] that draw a source frame (drawn at 0,0 with its
 * own size) rotated clockwise by `rot` onto an upright canvas of size width×height.
 */
export function rotationTransform(rot, width, height) {
  switch (rot) {
    case 90: return [0, 1, -1, 0, width, 0];
    case 180: return [-1, 0, 0, -1, width, height];
    case 270: return [0, -1, 1, 0, 0, height];
    default: return [1, 0, 0, 1, 0, 0];
  }
}
