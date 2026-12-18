import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseAsc, adtsSupported, adtsHeader, buildAdts, editMediaTime, primingTrim } from '../src/audio/adts.js';
import { demuxMp4 } from '../src/video/frame-source.js';

const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const load = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

test('parseAsc: AAC-LC mono 44.1 kHz and 5.1 48 kHz', () => {
  assert.deepEqual(parseAsc(Uint8Array.of(0x12, 0x08)), { objectType: 2, sampleRateIndex: 4, sampleRate: 44100, channelConfig: 1 });
  assert.deepEqual(parseAsc(Uint8Array.of(0x11, 0xb0)), { objectType: 2, sampleRateIndex: 3, sampleRate: 48000, channelConfig: 6 });
  assert.deepEqual(parseAsc(Uint8Array.of(0x11, 0x90)), { objectType: 2, sampleRateIndex: 3, sampleRate: 48000, channelConfig: 2 });
  assert.equal(parseAsc(Uint8Array.of(0x12)), null);
});

test('parseAsc: escaped object type (xHE-AAC = 42) and explicit HE-AAC are not ADTS-supported', () => {
  // 11111 001010 (42-32=10) 0011 (48k) 0010 (stereo) ...
  const xhe = parseAsc(Uint8Array.of(0b11111001, 0b01000110, 0b01000000));
  assert.equal(xhe.objectType, 42);
  assert.equal(xhe.sampleRate, 48000);
  assert.equal(xhe.channelConfig, 2);
  assert.equal(adtsSupported(xhe), false);
  // HE-AAC explicit: objectType 5, 24 kHz index 6... -> unsupported
  assert.equal(adtsSupported(parseAsc(Uint8Array.of(0x2b, 0x10, 0x88, 0x00))), false);
  assert.equal(buildAdts([Uint8Array.of(1, 2, 3)], Uint8Array.of(0b11111001, 0b01000110, 0b01000000)), null);
  // channel config 0 (PCE) -> unsupported
  assert.equal(adtsSupported(parseAsc(Uint8Array.of(0x11, 0x80))), false);
});

test('adtsHeader: hand-computed bytes from the ADTS spec', () => {
  // LC (profile 1), sfi 4, ch 1, frame length 107 (0x6B): FF F1 | 01 0100 0 0 | 01 0000 00 | 00001101 | 011 11111 | 111111 00
  assert.equal(hex(adtsHeader(107, parseAsc(Uint8Array.of(0x12, 0x08)))), 'ff f1 50 40 0d 7f fc');
  // LC, sfi 3, ch 6, frame length 2000 (0x7D0)
  assert.equal(hex(adtsHeader(2000, parseAsc(Uint8Array.of(0x11, 0xb0)))), 'ff f1 4d 80 fa 1f fc');
  // frame length 8191 uses the top 2 bits in byte 3
  assert.equal(hex(adtsHeader(8191, parseAsc(Uint8Array.of(0x12, 0x08)))), 'ff f1 50 43 ff ff fc');
  assert.throws(() => adtsHeader(8192, parseAsc(Uint8Array.of(0x12, 0x08))));
});

test('buildAdts: header + payload per sample', () => {
  const out = buildAdts([Uint8Array.of(0xaa, 0xbb), Uint8Array.of(0xcc)], Uint8Array.of(0x12, 0x08));
  assert.equal(hex(out), 'ff f1 50 40 01 3f fc aa bb ff f1 50 40 01 1f fc cc');
});

test('editMediaTime: first non-empty edit, 0 without edits', () => {
  assert.equal(editMediaTime({}), 0);
  assert.equal(editMediaTime({ edits: [] }), 0);
  assert.equal(editMediaTime({ edits: [{ media_time: 1024 }] }), 1024);
  assert.equal(editMediaTime({ edits: [{ media_time: -1 }, { media_time: 2112 }] }), 2112);
});

test('primingTrim: untrimmed decoder -> drop media_time; trimming decoder -> drop only the rest', () => {
  assert.deepEqual(primingTrim({ decodedLength: 131 * 1024, frames: 131, mediaTime: 1024 }), { trim: 1024, decoderTrimmed: 0 });
  assert.deepEqual(primingTrim({ decodedLength: 131 * 1024 - 1024, frames: 131, mediaTime: 1024 }), { trim: 0, decoderTrimmed: 1024 });
  // decoder dropped 2112 (Apple-style delay) but the edit list says 1024: never negative
  assert.deepEqual(primingTrim({ decodedLength: 131 * 1024 - 2112, frames: 131, mediaTime: 1024 }), { trim: 0, decoderTrimmed: 2112 });
  // decoder dropped less than media_time: trim the remainder
  assert.deepEqual(primingTrim({ decodedLength: 131 * 1024 - 1024, frames: 131, mediaTime: 2112 }), { trim: 1088, decoderTrimmed: 1024 });
  // no edit list
  assert.deepEqual(primingTrim({ decodedLength: 470 * 1024, frames: 470, mediaTime: 0 }), { trim: 0, decoderTrimmed: 0 });
  // rounding-size shortfall is not a decoder trim
  assert.deepEqual(primingTrim({ decodedLength: 64 * 1024 - 1, frames: 64, mediaTime: 1024 }), { trim: 1024, decoderTrimmed: 0 });
  // longer than expected (should not happen) counts as untrimmed
  assert.deepEqual(primingTrim({ decodedLength: 470 * 1024 + 5, frames: 470, mediaTime: 1024 }), { trim: 1024, decoderTrimmed: 0 });
});

// ---- demux: audio track selection -------------------------------------------------------------

const CLICK = 'samples/click_1s.mp4';
test('demuxMp4 exposes the AAC track, samples and ASC (click_1s.mp4)', { skip: !existsSync(CLICK) && 'sample not present' }, () => {
  const dm = demuxMp4(load(CLICK));
  assert.equal(dm.hasAudio, true);
  assert.equal(dm.audioCodec, 'mp4a.40.2');
  assert.ok(dm.aac);
  assert.equal(dm.aac.track.codec, 'mp4a.40.2');
  assert.equal(dm.aac.samples.length, 131);
  assert.equal(hex(dm.aac.asc), '12 08 56 e5 00'); // LC mono 44.1k + SBR sync extension (no SBR)
  assert.equal(dm.aac.track, dm.audioTrack);
});

const FMT = [
  ['samples/fmt_pcm.mov', 'sowt'],
  ['samples/fmt_alac.mov', 'alac'],
  ['samples/fmt_amr.3gp', 'samr'],
  ['samples/fmt_opus.mp4', 'Opus'],
  ['samples/fmt_mp3.mp4', 'mp4a.6b'],
  ['samples/fmt_ac3.mp4', 'ac-3'],
];
for (const [path, codec] of FMT) {
  test(`demuxMp4: ${path} has non-AAC audio (${codec}) -> hasAudio, no aac`, { skip: !existsSync(path) && 'sample not present' }, () => {
    const dm = demuxMp4(load(path));
    assert.equal(dm.hasAudio, true);
    assert.equal(dm.audioCodec, codec);
    assert.equal(dm.aac, null);
    assert.ok(dm.audioTrack);
    assert.ok(Number.isFinite(dm.audioContainerOffset));
  });
}

test('demuxMp4: 5.1 AAC is picked with its ASC', { skip: !existsSync('samples/fmt_aac51.mp4') && 'sample not present' }, () => {
  const dm = demuxMp4(load('samples/fmt_aac51.mp4'));
  assert.equal(hex(dm.aac.asc.subarray(0, 2)), '11 b0');
});

// ---- cross-check against ffmpeg's ADTS muxer ----------------------------------------------------

const FFMPEG_DIR = 'C:/Users/fujii/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.1-full_build/bin';
function findFfmpeg() {
  for (const cand of [process.env.FFMPEG, join(FFMPEG_DIR, 'ffmpeg.exe'), 'ffmpeg']) {
    if (!cand) continue;
    try { execFileSync(cand, ['-version'], { stdio: 'ignore' }); return cand; } catch { /* try next */ }
  }
  return null;
}
const FFMPEG = existsSync(CLICK) ? findFfmpeg() : null;
const OUT = 'out/test-adts'; // git-ignored

function sampleBytes(buffer, samples) {
  return samples.map((s) => new Uint8Array(buffer, s.offset, s.size));
}

for (const [name, src, makeSrc] of [
  ['click_1s.mp4', CLICK, null],
  ['click_1s.mov (QuickTime wave/esds)', join(OUT, 'click_1s.mov'), (dst) => ['-i', CLICK, '-c', 'copy', '-f', 'mov', dst]],
  ['fmt_aac51.mp4', 'samples/fmt_aac51.mp4', null],
  ['gemini sample', 'samples/gemini_generated_video_56b25884.mp4', null],
]) {
  test(`buildAdts is byte-identical to ffmpeg -f adts (${name})`, { skip: !FFMPEG && 'ffmpeg or sample not found' }, () => {
    mkdirSync(OUT, { recursive: true });
    if (makeSrc) execFileSync(FFMPEG, ['-v', 'error', '-y', ...makeSrc(src)]);
    if (!existsSync(src)) return;
    const ref = join(OUT, name.replace(/\W+/g, '_') + '.aac');
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', src, '-vn', '-c:a', 'copy', '-f', 'adts', ref]);
    const buffer = load(src);
    const dm = demuxMp4(buffer);
    assert.ok(dm.aac, 'aac track found');
    const mine = buildAdts(sampleBytes(buffer, dm.aac.samples), dm.aac.asc);
    const theirs = new Uint8Array(load(ref));
    assert.equal(mine.length, theirs.length);
    assert.ok(Buffer.from(mine).equals(Buffer.from(theirs)), 'ADTS bytes differ');
  });
}
