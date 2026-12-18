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
 * Offset (s) to add to times measured from the first audio sample (decodeAudioData output index 0)
 * to get video time, where video t=0 is the first presented video frame. 0 without an audio track.
 * @param {{track:object, firstCts:number}} video
 * @param {{track:object, firstCts:number}|null} audio
 */
export function audioContainerOffset(video, audio) {
  if (!audio) return 0;
  return presentationStart(audio.track, audio.firstCts) - presentationStart(video.track, video.firstCts);
}
