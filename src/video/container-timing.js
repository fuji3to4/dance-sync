// Container (mp4 edit list) timing. Pure; takes mp4box-like Track objects
// ({timescale, movie_timescale, edits?: [{segment_duration, media_time}]}).

/**
 * Presentation time (s) of the media sample with composition time `firstCts`.
 * Leading empty edits (media_time −1, duration in movie timescale) delay the track; the first real
 * edit's media_time is the media time shown at that point (B-frame offset or AAC priming trim).
 */
export function presentationStart(track, firstCts) {
  let delay = 0, mediaStart = 0;
  for (const e of track.edits ?? []) {
    if (e.media_time === -1) { delay += e.segment_duration / track.movie_timescale; continue; }
    mediaStart = e.media_time;
    break;
  }
  return delay + (firstCts - mediaStart) / track.timescale;
}

/**
 * Presentation time (s) of decodeAudioData output index 0. Chrome already applies the audio edit
 * list's media_time trim (AAC priming), so only the leading empty edits delay the audio.
 * (Verified in Chrome 2026-12-18 with a click at 1.000 s in a clip with audio elst media_time 1024.)
 */
export function audioDecodedStart(track) {
  let delay = 0;
  for (const e of track.edits ?? []) {
    if (e.media_time !== -1) break;
    delay += e.segment_duration / track.movie_timescale;
  }
  return delay;
}

/**
 * Offset (s) to add to times measured from the first decoded audio sample (decodeAudioData output
 * index 0) to get video time, where video t=0 is the first presented video frame. 0 without an
 * audio track. The audio side ignores media_time (already trimmed by the decoder); the video side
 * uses presentationStart.
 * @param {{track:object, firstCts:number}} video
 * @param {{track:object, firstCts:number}|null} audio
 */
export function audioContainerOffset(video, audio) {
  if (!audio) return 0;
  return audioDecodedStart(audio.track) - presentationStart(video.track, video.firstCts);
}
