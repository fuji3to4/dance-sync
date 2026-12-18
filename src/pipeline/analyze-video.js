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
import { probeMedia, exactFrames, previewFrames, UnsupportedVideoError } from '../video/frame-source.js';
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
    keyStrength: null, alignOffset: null, alignR: null, containerOffset: 0, frames };
}

// Shift every time of an analyzeAudio result (beats, frames.t) by `offset` seconds.
function shifted(m, offset) {
  return { ...m, beats: m.beats.map((b) => b + offset), frames: { ...m.frames, t: m.frames.t.map((t) => t + offset) } };
}

/**
 * Video audio: decoded only if the container has an audio track (decode failures propagate).
 * Times from the decoded audio are shifted by the container offset so audio t=0 matches video t=0.
 * Music file: aligned to the video audio; video time = musicTime + alignOffset (container offset included).
 */
async function analyzeAudioTrack({ file, musicFile, media, essentia, cfg }) {
  let videoMono = null;
  if (media.hasAudio) {
    try {
      videoMono = await decodeToMono44k(await file.arrayBuffer());
    } catch (e) {
      throw new Error(`音声トラックを読み込めませんでした: ${e?.message ?? e}`, { cause: e });
    }
  }
  const containerOffset = media.audioContainerOffset;
  if (!musicFile) {
    if (!videoMono) return emptyAudio();
    return { source: 'video', ...shifted(analyzeAudio(essentia, videoMono, cfg), containerOffset),
      alignOffset: null, alignR: null, containerOffset };
  }
  const musicMono = await decodeToMono44k(await musicFile.arrayBuffer());
  let offset = 0, alignOff = null, alignR = null;
  if (videoMono) {
    const a = alignOffset(onsetEnvelope(essentia, videoMono, ALIGN_HZ), onsetEnvelope(essentia, musicMono, ALIGN_HZ), ALIGN_HZ);
    if (Number.isFinite(a.offset)) {
      offset = a.offset + containerOffset;
      alignOff = offset;
    }
    alignR = Number.isFinite(a.r) ? a.r : null;
  }
  return { source: 'file', ...shifted(analyzeAudio(essentia, musicMono, cfg), offset),
    alignOffset: alignOff, alignR, containerOffset: alignOff !== null ? containerOffset : 0 }; // 0 unless it was actually applied
}

// Hidden but attached <video>: detached or display:none elements may not fire requestVideoFrameCallback.
async function loadVideoElement(file) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  Object.assign(video.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px',
    opacity: '0', pointerEvents: 'none' });
  const url = URL.createObjectURL(file);
  const release = () => { video.remove(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
  document.body.append(video);
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', () => reject(new UnsupportedVideoError(`media error ${video.error?.code ?? ''} ${video.error?.message ?? ''}`.trim())), { once: true });
    });
    // Audio-only decode support still fires loadedmetadata, with no picture size.
    if (!video.videoWidth || !video.videoHeight) throw new UnsupportedVideoError('video element has no decodable video track');
  } catch (e) {
    release();
    throw e;
  }
  return { video, release };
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
  const media = await probeMedia(file);
  let videoInfo = media.info;

  checkAbort(signal);
  onProgress({ stage: '音声解析', ratio: 0 });
  const audio = await analyzeAudioTrack({ file, musicFile, media, essentia, cfg });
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
