// Result folder writing/loading. dance/audio/meta JSON are the inputs for recompute().
import { toCSV, parseCSV } from '../core/csv.js';

/** File names of one result folder; meta.json is written last, so its presence marks a complete result. */
export const RESULT_FILES = Object.freeze({
  landmarks: 'landmarks_raw.csv', frames: 'frames.csv', beats: 'beats.csv', hits: 'hits.csv',
  sections: 'sections.csv', summary: 'summary.json', dance: 'dance.json', audio: 'audio.json', meta: 'meta.json',
});
const F = RESULT_FILES;
const INDEX = 'all_videos_summary.csv';

export function landmarkRows(frames) {
  return frames.map((f) => {
    const r = { t: f.t, detected: f.detected ? 1 : 0, num_poses: f.numPoses, target_index: f.targetIndex };
    for (let i = 0; i < 33; i++) {
      const im = f.image?.[i];
      r[`img${i}_x`] = im ? im.x : NaN;
      r[`img${i}_y`] = im ? im.y : NaN;
      r[`img${i}_z`] = im ? im.z : NaN;
      r[`img${i}_vis`] = im ? im.visibility : NaN;
      r[`img${i}_pres`] = im ? im.presence : NaN;
    }
    for (let i = 0; i < 33; i++) {
      const w = f.world?.[i];
      r[`world${i}_x`] = w ? w.x : NaN;
      r[`world${i}_y`] = w ? w.y : NaN;
      r[`world${i}_z`] = w ? w.z : NaN;
      r[`world${i}_vis`] = w ? w.visibility : NaN;
    }
    return r;
  });
}

const plainTable = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Array.from(v)]));
const nullToNaN = (arr) => arr.map((v) => (v === null ? NaN : v));
const reviveTable = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, nullToNaN(v)]));

export async function writeResult(sink, folder, { result, landmarks, dance, audio, meta }) {
  const w = (name, text) => sink.writeText(`${folder}/${name}`, text);
  if (landmarks) await w(F.landmarks, toCSV(landmarkRows(landmarks))); // omitted when re-saving after recompute (raw data unchanged)
  await w(F.frames, toCSV(result.frames));
  await w(F.beats, toCSV(result.beats));
  await w(F.hits, toCSV(result.hits));
  await w(F.sections, toCSV(result.sections));
  await w(F.summary, JSON.stringify(result.summary, null, 2));
  await w(F.dance, JSON.stringify({
    ...dance, grid: plainTable(dance.grid), tempo: plainTable(dance.tempo),
  }));
  await w(F.audio, JSON.stringify({
    ...audio, beats: Array.from(audio.beats), frames: plainTable(audio.frames),
  }));
  await w(F.meta, JSON.stringify(meta, null, 2));
}

export async function loadResult(sink, folder) {
  const read = async (name) => {
    const s = await sink.readText(`${folder}/${name}`);
    if (s === null) throw new Error(`missing ${folder}/${name}`);
    return s;
  };
  const d = JSON.parse(await read(F.dance));
  const dance = {
    ...d,
    grid: reviveTable(d.grid),
    tempo: reviveTable(d.tempo),
    hits: d.hits.map((h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, v === null ? NaN : v]))),
  };
  const a = JSON.parse(await read(F.audio));
  const audio = { ...a, beats: nullToNaN(a.beats), frames: reviveTable(a.frames) };
  const meta = JSON.parse(await read(F.meta));
  const summary = JSON.parse(await read(F.summary));
  const landmarks = parseCSV(await read(F.landmarks));
  return {
    dance, audio, meta, summary, landmarks,
    settings: summary.settings, videoInfo: summary.video, versions: summary.versions,
  };
}

export async function hasResult(sink, folder) {
  return (await sink.readText(`${folder}/${F.summary}`)) !== null;
}

function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}_${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = Array.isArray(v) ? JSON.stringify(v) : v;
  }
  return out;
}

const KEEP_SETTINGS = new Set(['settings_model', 'settings_delegate', 'settings_mode']);

export async function rebuildIndex(sink) {
  const folders = (await sink.listDirs()).slice().sort();
  const rows = [];
  const cols = [];
  const seen = new Set();
  for (const folder of folders) {
    const text = await sink.readText(`${folder}/${F.summary}`);
    if (text === null) continue;
    const flat = flatten(JSON.parse(text), '', {});
    for (const k of Object.keys(flat)) {
      if ((k.startsWith('settings_') && !KEEP_SETTINGS.has(k)) || k.startsWith('versions_')) delete flat[k];
    }
    const row = { folder, ...flat };
    for (const k of Object.keys(row)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
    rows.push(row);
  }
  await sink.writeText(INDEX, toCSV(rows, cols));
}
