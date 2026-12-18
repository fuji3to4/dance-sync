// Browser pipeline: video (+ optional music file) -> landmarks, dance features, audio, Result.
import { DEFAULTS } from '../core/config.js';
import { selectTarget } from '../core/pose-select.js';
import { preprocessPoses } from '../core/pose-preprocess.js';
import { computeDanceFeatures } from '../core/dance-features.js';
import { AUDIO_COLS } from '../core/beats.js';
import { alignOffset } from '../core/align.js';
import { recompute } from '../core/recompute.js';
import { analyzeAudio, onsetEnvelope } from '../audio/audio-analysis.js';
import { decodeToMono44k } from '../audio/audio-decode.js';
import { probeVideo, exactFrames, previewFrames } from '../video/frame-source.js';
import { createPoseRunner } from '../video/pose-runner.js';
import { VERSIONS } from '../versions.js';

const ALIGN_HZ = 100;

function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('中断しました', 'AbortError');
}

/** AudioResult for a video without usable audio: no beats, every frame column present but empty. */
function emptyAudio() {
  const frames = { t: [] };
  for (const c of AUDIO_COLS) frames[c] = [];
  return { source: 'video', bpm: null, beatConfidence: null, beats: [], key: null, scale: null,
    keyStrength: null, alignOffset: null, alignR: null, frames };
}

async function tryDecode(blob, label) {
  try {
    return await decodeToMono44k(await blob.arrayBuffer());
  } catch (e) {
    console.warn(`[analyze] ${label} audio not decodable:`, e);
    return null;
  }
}

async function analyzeAudioTrack({ file, musicFile, essentia, cfg }) {
  const videoMono = await tryDecode(file, 'video');
  if (!musicFile) {
    if (!videoMono) return emptyAudio();
    return { source: 'video', ...analyzeAudio(essentia, videoMono, cfg), alignOffset: null, alignR: null };
  }
  const musicMono = await decodeToMono44k(await musicFile.arrayBuffer());
  let offset = 0, alignOff = null, alignR = null;
  if (videoMono) {
    const a = alignOffset(onsetEnvelope(essentia, videoMono, ALIGN_HZ), onsetEnvelope(essentia, musicMono, ALIGN_HZ), ALIGN_HZ);
    if (Number.isFinite(a.offset)) offset = a.offset;
    alignOff = Number.isFinite(a.offset) ? a.offset : null;
    alignR = Number.isFinite(a.r) ? a.r : null;
  }
  const m = analyzeAudio(essentia, musicMono, cfg);
  return {
    source: 'file',
    ...m,
    beats: m.beats.map((b) => b + offset),
    frames: { ...m.frames, t: m.frames.t.map((t) => t + offset) },
    alignOffset: alignOff,
    alignR,
  };
}

async function loadVideoElement(file) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(file);
  video.src = url;
  await new Promise((resolve, reject) => {
    video.addEventListener('loadedmetadata', resolve, { once: true });
    video.addEventListener('error', () => reject(new Error('video element could not load the file')), { once: true });
  });
  return { video, release: () => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); } };
}

/**
 * @param {{file: File, musicFile: File|null, meta: object, settings: object, essentia: object,
 *   onProgress?: (p:{stage:string, ratio:number}) => void, signal?: AbortSignal}} args
 *   settings = {...DEFAULTS, mode:'exact'|'preview', model, delegate}
 * @returns {Promise<{result, landmarks, dance, audio, videoInfo}>}
 */
export async function analyzeVideo({ file, musicFile = null, meta = {}, settings, essentia, onProgress = () => {}, signal }) {
  const cfg = { ...DEFAULTS, ...settings };
  checkAbort(signal);
  let videoInfo = await probeVideo(file);

  checkAbort(signal);
  onProgress({ stage: '音声解析', ratio: 0 });
  const audio = await analyzeAudioTrack({ file, musicFile, essentia, cfg });
  onProgress({ stage: '音声解析', ratio: 1 });

  checkAbort(signal);
  onProgress({ stage: '骨格検出', ratio: 0 });
  const landmarks = [];
  const runner = await createPoseRunner({ model: settings.model, delegate: settings.delegate });
  let videoEl = null;
  try {
    let frames;
    let toImage = (img) => img;
    if (settings.mode === 'preview') {
      videoEl = await loadVideoElement(file);
      const { video } = videoEl;
      videoInfo = { ...videoInfo, width: video.videoWidth, height: video.videoHeight, duration: video.duration };
      // Draw through a canvas so MediaPipe sees the upright (rotation-applied) picture.
      const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight);
      const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
      toImage = (v) => { ctx.drawImage(v, 0, 0, canvas.width, canvas.height); return canvas; };
      frames = previewFrames(video);
    } else {
      frames = exactFrames(file, videoInfo);
    }
    const { width, height } = videoInfo;
    let prevCenter = null;
    for await (const { t, image } of frames) {
      checkAbort(signal);
      const detections = runner.detect(toImage(image), t * 1000);
      const sel = selectTarget(detections, prevCenter, width, height);
      if (sel.center) prevCenter = sel.center;
      const target = sel.index >= 0 ? detections[sel.index] : null;
      landmarks.push({
        t, detected: sel.index >= 0, numPoses: detections.length, targetIndex: sel.index,
        image: target ? target.image : null, world: target ? target.world : null,
      });
      onProgress({ stage: '骨格検出', ratio: videoInfo.duration > 0 ? Math.min(1, t / videoInfo.duration) : 0 });
    }
  } finally {
    runner.close();
    videoEl?.release();
  }
  checkAbort(signal);
  onProgress({ stage: '骨格検出', ratio: 1 });

  onProgress({ stage: '特徴量計算', ratio: 0 });
  const dance = computeDanceFeatures(preprocessPoses(landmarks, videoInfo, cfg), cfg);
  const result = recompute({ dance, audio, meta, settings, videoInfo, versions: VERSIONS });
  onProgress({ stage: '特徴量計算', ratio: 1 });
  return { result, landmarks, dance, audio, videoInfo };
}
