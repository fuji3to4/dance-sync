// Video frame sources.
//  - exact: mp4box demux + WebCodecs VideoDecoder, every frame in presentation order (deterministic).
//  - preview: <video> playback at 1x with requestVideoFrameCallback (fast, may skip frames).
// No browser APIs run at import time; demuxMp4/probeVideo also run in Node (for checks).
import { createFile, MP4BoxBuffer, DataStream, Endianness } from 'mp4box';
import { rotationFromMatrix, uprightSize, rotationTransform } from './rotation.js';
import { audioContainerOffset } from './container-timing.js';

export class UnsupportedVideoError extends Error {
  constructor(detail) {
    super('この動画形式はブラウザで読み込めません。H.264 の mp4 に変換してください（README 参照）');
    this.name = 'UnsupportedVideoError';
    if (detail) this.detail = detail;
  }
}

const MAX_DECODE_QUEUE = 8;
const MAX_PENDING_OUTPUT = 2;

// Decoder configuration record (avcC / hvcC) without its 8-byte box header, as WebCodecs expects.
function codecDescription(trak) {
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC || entry.hvcC;
    if (box) {
      const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer, 8);
    }
  }
  return undefined;
}

// Find the AudioSpecificConfig (DecoderSpecificInfo, descriptor tag 5) inside an mp4a sample entry.
// ISO mp4: entry.esds; QuickTime .mov (sound description v1): entry.wave.esds (or wave in entry.boxes).
function aacAsc(entry) {
  const wave = entry?.wave ?? entry?.boxes?.find((b) => b.type === 'wave');
  const esds = entry?.esds ?? wave?.esds ?? wave?.boxes?.find((b) => b.type === 'esds');
  const find = (d, depth = 0) => {
    if (!d || depth > 4) return null;
    if (d.tag === 5 && d.data?.length) return d.data;
    for (const c of d.descs ?? []) { const r = find(c, depth + 1); if (r) return r; }
    return null;
  };
  const data = find(esds?.esd);
  return data ? new Uint8Array(data) : null;
}

/**
 * Audio track selection. Sound tracks = handler 'soun' with samples (mp4box lists only some codecs
 * in movie.audioTracks; QuickTime lpcm/sowt/ALAC/AMR come back as 'metadata', so check the hdlr).
 * Prefers the first AAC (mp4a.40.*) track, whose samples can be repackaged as ADTS (src/audio/adts.js);
 * otherwise the first sound track. null if there is none.
 * @returns {{track:object, samples:object[], aac:{track:object, samples:object[], asc:Uint8Array}|null}|null}
 */
function pickAudio(file, movie) {
  const sound = [];
  for (const t of movie.tracks ?? []) {
    const trak = file.getTrackById(t.id);
    if (trak?.mdia?.hdlr?.handler !== 'soun' && !movie.audioTracks.includes(t)) continue;
    const samples = trak?.samples ?? [];
    if (samples.length) sound.push({ track: t, samples, trak });
  }
  if (!sound.length) return null;
  for (const s of sound) {
    if (!String(s.track.codec).startsWith('mp4a.40.')) continue;
    const asc = aacAsc(s.trak.mdia.minf.stbl.stsd.entries[0]);
    if (asc) return { track: s.track, samples: s.samples, aac: { track: s.track, samples: s.samples, asc } };
  }
  return { track: sound[0].track, samples: sound[0].samples, aac: null };
}

/**
 * Parse an mp4/mov buffer and pick the first video track.
 * @param {ArrayBuffer} buffer whole file
 * @returns {{info: {width:number,height:number,duration:number,codec:string,rotation:0|90|180|270}, track: object, samples: object[],
 *   description: Uint8Array|undefined, codedWidth: number, codedHeight: number, minCts: number,
 *   hasAudio: boolean, audioTrack: object|null, audioCodec: string|null,
 *   aac: {track:object, samples:object[], asc:Uint8Array}|null, audioContainerOffset: number}}
 *   hasAudio: any sound track with samples (whatever its codec). audioTrack: the AAC track if there is
 *   one (= aac.track), else the first sound track. aac: set when that track is AAC with an ASC.
 *   audioContainerOffset: seconds to add to times measured from the first audio sample to get video time.
 */
export function demuxMp4(buffer) {
  const file = createFile();
  let movie = null, error = null;
  file.onReady = (m) => { movie = m; };
  file.onError = (e) => { error = e; };
  try {
    file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(buffer, 0));
    file.flush();
  } catch (e) {
    throw new UnsupportedVideoError(String(e?.message ?? e));
  }
  if (!movie) throw new UnsupportedVideoError(String(error ?? 'no moov box'));
  const track = movie.videoTracks[0];
  if (!track) throw new UnsupportedVideoError('no video track');
  const trak = file.getTrackById(track.id);
  const samples = trak.samples ?? [];
  if (!samples.length) throw new UnsupportedVideoError('video track has no samples');

  const minCtsOf = (ss) => ss.reduce((m, x) => Math.min(m, x.cts), Infinity);
  const audio = pickAudio(file, movie);
  const hasAudio = audio !== null;
  const audioTrack = audio?.track ?? null;
  const audioSamples = audio?.samples ?? [];

  let minCts = Infinity, maxEnd = -Infinity;
  for (const s of samples) {
    minCts = Math.min(minCts, s.cts);
    maxEnd = Math.max(maxEnd, s.cts + s.duration);
  }
  const entry = trak.mdia.minf.stbl.stsd.entries[0];
  const codedWidth = entry?.width || track.video?.width || track.track_width;
  const codedHeight = entry?.height || track.video?.height || track.track_height;
  const rotation = rotationFromMatrix(track.matrix);
  // Display size before rotation: tkhd width/height (honours pixel aspect), else the coded size.
  const dispW = track.track_width || codedWidth, dispH = track.track_height || codedHeight;
  const { width, height } = uprightSize(dispW, dispH, rotation);
  return {
    info: { width, height, duration: (maxEnd - minCts) / track.timescale, codec: track.codec, rotation },
    track, samples, description: codecDescription(trak), codedWidth, codedHeight, minCts,
    hasAudio,
    audioTrack,
    audioCodec: audioTrack?.codec ?? null,
    aac: audio?.aac ?? null,
    audioContainerOffset: audioContainerOffset(
      { track, firstCts: minCts },
      hasAudio ? { track: audioTrack, firstCts: minCtsOf(audioSamples) } : null,
    ),
  };
}

function decoderConfig(dm) {
  return {
    codec: dm.track.codec,
    codedWidth: dm.codedWidth,
    codedHeight: dm.codedHeight,
    ...(dm.description ? { description: dm.description } : {}),
  };
}

// Throws UnsupportedVideoError unless WebCodecs can decode the track.
async function assertDecodable(dm) {
  let support;
  try {
    support = await VideoDecoder.isConfigSupported(decoderConfig(dm));
  } catch (e) {
    throw new UnsupportedVideoError(String(e?.message ?? e));
  }
  if (!support.supported) throw new UnsupportedVideoError(`codec ${dm.track.codec} not supported`);
}

/**
 * Demux and (in a browser) check that the video track is decodable, so unsupported files fail
 * before audio analysis and model loading.
 * @param {Blob} file
 * @returns {Promise<{info, hasAudio:boolean, audioCodec:string|null,
 *   aac:{track:object, samples:{offset:number,size:number}[], asc:Uint8Array}|null, audioContainerOffset:number}>}
 *   aac: what src/audio/video-audio.js needs to decode the AAC track as ADTS (byte ranges in `file`).
 */
export async function probeMedia(file) {
  const dm = demuxMp4(await file.arrayBuffer());
  if (typeof VideoDecoder !== 'undefined') await assertDecodable(dm);
  const aac = dm.aac && { track: dm.aac.track, asc: dm.aac.asc,
    samples: dm.aac.samples.map((s) => ({ offset: s.offset, size: s.size })) };
  return { info: dm.info, hasAudio: dm.hasAudio, audioCodec: dm.audioCodec, aac,
    audioContainerOffset: dm.audioContainerOffset };
}

/** @param {Blob} file @returns {Promise<{width,height,duration,codec,rotation}>} */
export async function probeVideo(file) {
  return (await probeMedia(file)).info;
}

/**
 * Every frame in presentation order, drawn upright into one reused OffscreenCanvas.
 * t = seconds relative to the first presented frame. The canvas is only valid until the next pull.
 * @param {Blob} file
 * @param {{width:number,height:number,rotation:0|90|180|270}} info from probeVideo
 * @returns {AsyncGenerator<{t:number, image:OffscreenCanvas}>}
 */
export async function* exactFrames(file, info) {
  const buffer = await file.arrayBuffer();
  const dm = demuxMp4(buffer);
  const { track, samples, minCts } = dm;
  await assertDecodable(dm);

  const ts = track.timescale;
  const toUs = (cts) => Math.round((cts * 1e6) / ts);
  const ctsByUs = new Map(samples.map((s) => [toUs(s.cts), s.cts]));

  const { width, height } = info;
  const rot = info.rotation;
  const src = rot === 90 || rot === 270 ? { w: height, h: width } : { w: width, h: height };
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });

  const outQ = [];
  let err = null, flushed = false, wake = null;
  const notify = () => { if (wake) { const w = wake; wake = null; w(); } };
  const nextEvent = () => new Promise((r) => { wake = r; });
  const decoder = new VideoDecoder({
    output: (frame) => { outQ.push(frame); notify(); },
    error: (e) => { err = new UnsupportedVideoError(String(e?.message ?? e)); notify(); },
  });
  decoder.addEventListener('dequeue', notify);
  try {
    decoder.configure(decoderConfig(dm));
  } catch (e) {
    decoder.close();
    throw new UnsupportedVideoError(String(e?.message ?? e));
  }

  let next = 0, flushing = false, lastUs = -Infinity;
  try {
    for (;;) {
      if (err) throw err;
      // Feed while the decoder queue and our pending outputs are small (await instead of dropping).
      while (next < samples.length && decoder.decodeQueueSize < MAX_DECODE_QUEUE && outQ.length < MAX_PENDING_OUTPUT) {
        const s = samples[next++];
        decoder.decode(new EncodedVideoChunk({
          type: s.is_sync ? 'key' : 'delta',
          timestamp: toUs(s.cts),
          duration: toUs(s.duration),
          data: new Uint8Array(buffer, s.offset, s.size),
        }));
      }
      if (next === samples.length && !flushing) {
        flushing = true;
        decoder.flush().then(() => { flushed = true; notify(); }, (e) => { err = err ?? new UnsupportedVideoError(String(e?.message ?? e)); notify(); });
      }
      if (outQ.length) {
        const frame = outQ.shift();
        const us = frame.timestamp;
        try {
          if (us <= lastUs) throw new Error(`decoder output out of presentation order (${us} after ${lastUs} µs)`);
          lastUs = us;
          ctx.setTransform(...rotationTransform(rot, width, height));
          ctx.drawImage(frame, 0, 0, src.w, src.h);
        } finally {
          frame.close();
        }
        const cts = ctsByUs.get(us);
        const t = cts !== undefined ? (cts - minCts) / ts : (us - toUs(minCts)) / 1e6;
        yield { t, image: canvas };
        continue;
      }
      if (flushed) break;
      await nextEvent();
    }
  } finally {
    for (const f of outQ) f.close();
    outQ.length = 0;
    if (decoder.state !== 'closed') decoder.close();
  }
}

/**
 * Muted 1x playback; yields at each presented frame with its rVFC mediaTime. The consumer runs in the
 * same task as the frame callback (microtasks), so the element still shows that frame while the
 * consumer reads it synchronously. Frames presented while the consumer is busy are skipped.
 * @param {HTMLVideoElement} videoEl with src set and metadata loaded
 * @returns {AsyncGenerator<{t:number, image:HTMLVideoElement}>}
 */
export async function* previewFrames(videoEl) {
  videoEl.muted = true;
  videoEl.playbackRate = 1;
  videoEl.currentTime = 0;
  let handle = 0, stop = null;
  const onEnded = () => stop?.();
  videoEl.addEventListener('ended', onEnded);
  let last = -Infinity;
  try {
    await videoEl.play();
    for (;;) {
      if (videoEl.ended) break;
      const md = await new Promise((resolve) => {
        stop = () => resolve(null);
        handle = videoEl.requestVideoFrameCallback((_now, m) => resolve(m));
      });
      if (!md) break;
      if (md.mediaTime > last) {
        last = md.mediaTime;
        yield { t: md.mediaTime, image: videoEl };
      }
    }
  } finally {
    videoEl.cancelVideoFrameCallback(handle);
    videoEl.removeEventListener('ended', onEnded);
    videoEl.pause();
  }
}
