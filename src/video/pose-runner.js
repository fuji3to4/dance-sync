// MediaPipe PoseLandmarker in VIDEO mode, served locally (wasm from node_modules, models from models/).
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

// Resolved against this module so the app works under a sub-path (GitHub Pages project site).
const WASM_BASE = new URL('../../node_modules/@mediapipe/tasks-vision/wasm', import.meta.url).href;
const modelUrl = (model) => new URL(`../../models/pose_landmarker_${model}.task`, import.meta.url).href;

const copyLm = (p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility, presence: p.presence });
const copyWorld = (p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility });

/**
 * @param {{model:'heavy'|'full'|'lite', delegate:'GPU'|'CPU'}} opts
 * @returns {Promise<{detect(image: CanvasImageSource, tMs: number): {image:object[], world:object[]}[], close(): void}>}
 */
export async function createPoseRunner({ model, delegate }) {
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  const landmarker = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelUrl(model), delegate },
    runningMode: 'VIDEO',
    numPoses: 3,
  });
  let lastTs = -Infinity;
  return {
    /** tMs is rounded to an integer and bumped to stay strictly increasing (MediaPipe requirement). */
    detect(image, tMs) {
      const ts = Math.max(Math.round(tMs), lastTs + 1);
      lastTs = ts;
      let out = [];
      // Callback form: copy the landmarks while the result is guaranteed valid.
      landmarker.detectForVideo(image, ts, (res) => {
        out = res.landmarks.map((lm, i) => ({
          image: lm.map(copyLm),
          world: (res.worldLandmarks[i] ?? []).map(copyWorld),
        }));
      });
      return out;
    },
    close() { landmarker.close(); },
  };
}
