// AAC in mp4/mov -> ADTS stream, and the priming-trim decision for decoding it. Pure (runs in Node).
// Why: WebKit's decodeAudioData cannot extract audio from a video .mov/.mp4, but every major browser
// decodes a raw ADTS (.aac) stream. ADTS carries no edit list, so the AAC priming (encoder delay)
// trim is decided by primingTrim() below.

export const AAC_FRAME = 1024; // PCM samples per AAC-LC frame (at the core sample rate)

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/**
 * Parse the leading fields of an MPEG-4 AudioSpecificConfig.
 * @param {Uint8Array} asc
 * @returns {{objectType:number, sampleRateIndex:number, sampleRate:number, channelConfig:number}|null}
 *   null if too short. sampleRateIndex 15 = explicit 24-bit rate (sampleRate then holds it).
 */
export function parseAsc(asc) {
  if (!asc || asc.length < 2) return null;
  let bitPos = 0;
  const bits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++, bitPos++) {
      const byte = asc[bitPos >> 3];
      if (byte === undefined) throw new RangeError('AudioSpecificConfig too short');
      v = (v << 1) | ((byte >> (7 - (bitPos & 7))) & 1);
    }
    return v;
  };
  try {
    let objectType = bits(5);
    if (objectType === 31) objectType = 32 + bits(6);
    const sampleRateIndex = bits(4);
    const sampleRate = sampleRateIndex === 15 ? bits(24) : (SAMPLE_RATES[sampleRateIndex] ?? 0);
    const channelConfig = bits(4);
    return { objectType, sampleRateIndex, sampleRate, channelConfig };
  } catch {
    return null;
  }
}

/**
 * True if `cfg` (from parseAsc) can be carried by ADTS as decoded here: AAC-LC (objectType 2, which
 * also covers HE-AAC with implicit SBR signalling), a table sample rate, channel config 1..7
 * (0 would need a program_config_element). Explicit HE-AAC (5/29), xHE-AAC (42) etc. -> false.
 */
export function adtsSupported(cfg) {
  return !!cfg && cfg.objectType === 2 && cfg.sampleRateIndex < SAMPLE_RATES.length
    && cfg.channelConfig >= 1 && cfg.channelConfig <= 7;
}

/**
 * 7-byte ADTS header (MPEG-4, no CRC, buffer fullness 0x7FF = VBR, one raw data block).
 * @param {number} frameLength total frame length in bytes INCLUDING this 7-byte header (max 8191)
 * @param {{objectType:number, sampleRateIndex:number, channelConfig:number}} cfg from parseAsc
 */
export function adtsHeader(frameLength, cfg) {
  if (!adtsSupported(cfg)) throw new RangeError('AudioSpecificConfig not representable as ADTS');
  if (!(frameLength >= 7 && frameLength <= 0x1fff)) throw new RangeError(`ADTS frame too long: ${frameLength}`);
  const profile = cfg.objectType - 1, sfi = cfg.sampleRateIndex, ch = cfg.channelConfig;
  const h = new Uint8Array(7);
  h[0] = 0xff;
  h[1] = 0xf1; // sync (4 bits) | ID 0 (MPEG-4) | layer 00 | protection_absent 1
  h[2] = (profile << 6) | (sfi << 2) | (ch >> 2);
  h[3] = ((ch & 3) << 6) | (frameLength >> 11);
  h[4] = (frameLength >> 3) & 0xff;
  h[5] = ((frameLength & 7) << 5) | 0x1f; // + buffer fullness high 5 bits
  h[6] = 0xfc; // buffer fullness low 6 bits | number_of_raw_data_blocks_in_frame 0
  return h;
}

/**
 * Concatenate raw AAC access units (mp4 samples, decode order) into an ADTS stream.
 * @param {Uint8Array[]} sampleBytesList
 * @param {Uint8Array} asc AudioSpecificConfig
 * @returns {Uint8Array|null} null if the config is not supported (caller falls back)
 */
export function buildAdts(sampleBytesList, asc) {
  const cfg = parseAsc(asc);
  if (!adtsSupported(cfg)) return null;
  let total = 0;
  for (const s of sampleBytesList) {
    if (s.length + 7 > 0x1fff) return null;
    total += s.length + 7;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const s of sampleBytesList) {
    out.set(adtsHeader(s.length + 7, cfg), pos);
    out.set(s, pos + 7);
    pos += s.length + 7;
  }
  return out;
}

/**
 * Media time (track timescale units) at which the audio presentation starts: the first non-empty
 * edit's media_time (the AAC priming to drop), 0 without an edit list.
 * @param {{edits?: {media_time:number}[]}} track mp4box track
 */
export function editMediaTime(track) {
  for (const e of track?.edits ?? []) if (e.media_time !== -1) return Math.max(0, e.media_time);
  return 0;
}

/**
 * How many decoded samples to drop from the start of a decoded ADTS stream so that index 0 is the
 * edit list's media_time. Browsers differ: some output every frame (frames*1024 samples), some drop
 * the encoder delay themselves.
 * @param {{decodedLength:number, frames:number, mediaTime:number, frameSize?:number, tolerance?:number}} p
 *   all in samples at the AAC core rate; decodedLength = output length of decoding `frames` frames.
 *   A shortfall of at most `tolerance` samples (rounding, e.g. implicit-SBR output resampled to the
 *   core rate) counts as untrimmed; real decoder trims are ~1024-2112 samples.
 * @returns {{trim:number, decoderTrimmed:number}} trim = samples still to drop (>= 0);
 *   decoderTrimmed = samples the decoder apparently dropped already
 */
export function primingTrim({ decodedLength, frames, mediaTime, frameSize = AAC_FRAME, tolerance = 2 }) {
  const expected = frames * frameSize;
  const short = expected - decodedLength;
  const decoderTrimmed = short > tolerance ? short : 0;
  return { trim: Math.max(0, mediaTime - decoderTrimmed), decoderTrimmed };
}
