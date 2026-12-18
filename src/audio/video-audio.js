// Browser: decode the audio track of a video file to mono 44.1 kHz.
//
// Paths:
//  - 'adts': the AAC track's samples are repackaged as an ADTS stream (src/audio/adts.js) and decoded
//    with decodeAudioData. Works in WebKit (iPhone/iPad), which cannot decode audio from a video
//    .mov/.mp4 directly, and only reads the audio bytes (in chunks), not the whole file into the decoder.
//  - 'whole': the whole file goes to decodeAudioData (the original path; Chrome/Firefox handle mp4/mov).
// mode 'auto' tries 'adts' when the track is AAC, then falls back to 'whole'.
//
// Timing contract (same for both paths): mono[0] is the audio presentation start of the first real
// edit, i.e. the edit list's media_time (AAC priming) is already dropped; leading empty edits are NOT
// applied. container-timing.js audioContainerOffset() assumes exactly this (it only adds the empty
// edits), so its result is used unchanged for both paths. Chrome's whole-file decode applies the
// media_time trim itself; ADTS has no edit list, so decodeAdts() applies it (see primingTrim()).
//
// Console (e.g. from dev/smoke.html):
//   const { decodeVideoAudio } = await import('/src/audio/video-audio.js');
//   const r = await decodeVideoAudio(file, null, { mode: 'adts' });  // r.mono, r.path, r.trim …
import { buildAdts, parseAsc, editMediaTime, primingTrim } from './adts.js';
import { decodeToMono44k, renderMono44k, SR } from './audio-decode.js';
import { probeMedia } from '../video/frame-source.js';

const PROBE_FRAMES = 64; // AAC frames decoded at the native rate to see whether the decoder drops the priming
const READ_CHUNK = 16 * 1024 * 1024;

export class AudioCodecError extends Error {
  constructor(codec, detail) {
    super(`音声の形式（${codec ?? '不明'}）をこのブラウザで読み込めません。`
      + 'ffmpeg -i 入力 -c:v copy -c:a aac 出力.mp4 で変換してください');
    this.name = 'AudioCodecError';
    this.codec = codec ?? null;
    if (detail) this.detail = detail;
  }
}

/** Copy each sample's bytes out of `blob`, reading it in ~16 MiB slices. Returns them in sample order. */
async function readSampleBytes(blob, samples) {
  const order = samples.map((_, i) => i).sort((a, b) => samples[a].offset - samples[b].offset);
  const out = new Array(samples.length);
  let i = 0;
  while (i < order.length) {
    const start = samples[order[i]].offset;
    const limit = start + Math.max(READ_CHUNK, samples[order[i]].size);
    let j = i, end = start;
    while (j < order.length && samples[order[j]].offset + samples[order[j]].size <= limit) {
      end = Math.max(end, samples[order[j]].offset + samples[order[j]].size);
      j++;
    }
    const chunk = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    for (let k = i; k < j; k++) {
      const s = samples[order[k]];
      if (s.offset - start + s.size > chunk.length) throw new Error('audio sample beyond end of file');
      out[order[k]] = chunk.slice(s.offset - start, s.offset - start + s.size);
    }
    i = j;
  }
  return out;
}

/**
 * ADTS path. @returns {Promise<object|null>} null if the AAC config cannot be carried by ADTS.
 * @param {Blob} file
 * @param {{track:object, samples:{offset:number,size:number}[], asc:Uint8Array}} aac from probeMedia
 */
export async function decodeAdts(file, aac) {
  const cfg = parseAsc(aac.asc);
  const frames = aac.samples.length;
  const sampleBytes = await readSampleBytes(file, aac.samples);
  const adts = buildAdts(sampleBytes, aac.asc);
  if (!adts) return null;
  const rate = cfg.sampleRate; // AAC core rate (= track rate for AAC-LC)
  // Edit-list media_time (track timescale) -> samples at the core rate.
  const mediaTime = Math.round(editMediaTime(aac.track) * rate / aac.track.timescale);

  // 1) Does this browser's decoder drop the encoder delay of a raw ADTS stream? Decode the first
  //    frames at the native rate (no resampling) and compare the length with frames*1024.
  const nProbe = Math.min(frames, PROBE_FRAMES);
  let probeEnd = 0;
  for (let k = 0; k < nProbe; k++) probeEnd += sampleBytes[k].length + 7;
  const probeCtx = new OfflineAudioContext(1, 1, rate);
  const probe = await probeCtx.decodeAudioData(adts.slice(0, probeEnd).buffer);
  const { trim, decoderTrimmed } = primingTrim({ decodedLength: probe.length, frames: nProbe, mediaTime });

  // 2) Decode everything at 44.1 kHz (the browser's decode resampler, as in the 'whole' path), then
  //    drop the rest of the priming. trim is in native samples; at 44.1 kHz it is exact for 44.1 kHz
  //    tracks and within ±0.5 output sample (11 µs) otherwise.
  const decodeCtx = new OfflineAudioContext(1, 1, SR);
  let decoded = await decodeCtx.decodeAudioData(adts.buffer);
  const trim44 = Math.round(trim * SR / rate);
  if (trim44 > 0) {
    if (trim44 >= decoded.length) throw new Error('empty audio track');
    const cut = new AudioBuffer({ length: decoded.length - trim44, numberOfChannels: decoded.numberOfChannels, sampleRate: SR });
    for (let c = 0; c < decoded.numberOfChannels; c++) cut.copyToChannel(decoded.getChannelData(c).subarray(trim44), c);
    decoded = cut;
  }
  const mono = await renderMono44k(decoded);
  return { mono, path: 'adts', codec: aac.track.codec, sampleRate: rate, frames, mediaTime,
    probeFrames: nProbe, probeLength: probe.length, decoderTrimmed, trim, trim44 };
}

/**
 * Decode the video's audio track to mono 44.1 kHz.
 * @param {Blob} file video file
 * @param {object|null} media probeMedia(file) result (probed here if null)
 * @param {{mode?: 'auto'|'adts'|'whole'}} [opts]
 * @returns {Promise<{mono:Float32Array, path:'adts'|'whole', codec:string|null}|null>} null without audio track
 * @throws {AudioCodecError} if no path can decode it ('auto'/'whole'); plain Error for a failing forced 'adts'
 */
export async function decodeVideoAudio(file, media = null, { mode = 'auto' } = {}) {
  media ??= await probeMedia(file);
  if (!media.hasAudio) return null;
  const errors = [];
  if (mode === 'auto' || mode === 'adts') {
    if (!media.aac) {
      errors.push(`adts: not an AAC track (${media.audioCodec})`);
    } else {
      try {
        const r = await decodeAdts(file, media.aac);
        if (r) return r;
        errors.push(`adts: AAC config not supported by ADTS (asc ${[...media.aac.asc].map((b) => b.toString(16).padStart(2, '0')).join('')})`);
      } catch (e) {
        errors.push(`adts: ${e?.message ?? e}`);
      }
    }
    if (mode === 'adts') throw new Error(errors.join('; '));
  }
  try {
    const mono = await decodeToMono44k(await file.arrayBuffer());
    return { mono, path: 'whole', codec: media.audioCodec, fallbackReason: errors.length ? errors.join('; ') : null };
  } catch (e) {
    errors.push(`whole: ${e?.message ?? e}`);
    throw new AudioCodecError(media.audioCodec, errors.join('; '));
  }
}

/** Audio decode mode from the page URL: ?audio=whole or ?audio=adts (debug / A-B), else 'auto'. */
export function audioModeFromUrl() {
  if (typeof location === 'undefined') return 'auto';
  const m = new URLSearchParams(location.search).get('audio');
  return m === 'whole' || m === 'adts' ? m : 'auto';
}
