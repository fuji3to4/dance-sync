import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { presentationStart, audioContainerOffset } from '../src/video/container-timing.js';
import { demuxMp4 } from '../src/video/frame-source.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
// mp4box-like Track objects
const track = (timescale, edits, movie_timescale = 1000) => ({ timescale, movie_timescale, edits });

test('presentationStart: no edit list -> first cts / timescale', () => {
  near(presentationStart(track(48000, undefined), 0), 0);
  near(presentationStart(track(48000, []), 960), 0.02);
});

test('presentationStart: media_time trims, leading empty edits delay', () => {
  // B-frame composition offset: media_time 7500 @ 90 kHz, first presented cts 7500 -> 0
  near(presentationStart(track(90000, [{ segment_duration: 10000, media_time: 7500 }]), 7500), 0);
  // AAC priming: media_time 1024 @ 48 kHz, first sample cts 0 -> decoded sample 0 is 1024 samples early
  near(presentationStart(track(48000, [{ segment_duration: 10000, media_time: 1024 }]), 0), -1024 / 48000);
  // empty edit (media_time -1) of 500 ms in movie timescale 1000, then normal edit
  near(presentationStart(track(48000, [{ segment_duration: 500, media_time: -1 }, { segment_duration: 9000, media_time: 0 }]), 0), 0.5);
});

test('audioContainerOffset = audio start - video start (video t=0 = first presented frame)', () => {
  const video = { track: track(90000, [{ segment_duration: 10000, media_time: 7500 }]), firstCts: 7500 };
  const audio = { track: track(48000, [{ segment_duration: 10000, media_time: 1024 }]), firstCts: 0 };
  // decoder already trims the AAC priming: no empty edit -> no audio delay
  near(audioContainerOffset(video, audio), 0);
  const audioDelayed = { track: track(48000, [{ segment_duration: 500, media_time: -1 }, { segment_duration: 9000, media_time: 1024 }]), firstCts: 0 };
  near(audioContainerOffset(video, audioDelayed), 0.5);
  const delayedVideo = { track: track(90000, [{ segment_duration: 200, media_time: -1 }, { segment_duration: 9800, media_time: 0 }]), firstCts: 0 };
  near(audioContainerOffset(delayedVideo, { track: track(48000, undefined), firstCts: 0 }), -0.2);
  assert.equal(audioContainerOffset(video, null), 0);
});

const SAMPLE = 'samples/gemini_generated_video_56b25884.mp4';
test('demuxMp4 reports the audio track and its container offset (sample clip)', { skip: !existsSync(SAMPLE) && 'sample clip not present' }, () => {
  const buf = readFileSync(SAMPLE);
  const dm = demuxMp4(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(dm.hasAudio, true);
  assert.equal(dm.audioTrack.codec, 'mp4a.40.2');
  assert.ok(Number.isFinite(dm.audioContainerOffset));
  console.log(`# ${SAMPLE}: audioContainerOffset = ${dm.audioContainerOffset} s`);
});

