// Correction + save logic for the viewer (no DOM): build new meta, recompute, write, reindex.
import { recompute } from '../core/recompute.js';
import { writeResult, rebuildIndex } from '../io/results.js';

/**
 * New meta for a correction. downbeat_time lives on the corrected (video) timeline, so when the
 * offset changes any staged or stored downbeat is shifted by the offset delta to keep the same
 * musical beat as bar 1. `stagedDownbeat` undefined = not staged.
 */
export function buildMeta(oldMeta, { offsetMs, stagedDownbeat }) {
  const raw = Number(offsetMs);
  const off = Number.isFinite(raw) ? raw : 0;
  const delta = (off - (oldMeta?.audio_offset_ms ?? 0)) / 1000;
  const base = stagedDownbeat !== undefined ? stagedDownbeat : (oldMeta?.downbeat_time ?? null);
  return { ...oldMeta, audio_offset_ms: off, downbeat_time: base == null ? null : base + delta };
}

/** Recompute with newMeta and save all tables (landmarks_raw.csv untouched). Inputs are not mutated. */
export async function saveRecompute(sink, folder, inputs, newMeta) {
  const { dance, audio, settings, videoInfo, versions } = inputs;
  const result = recompute({ dance, audio, meta: newMeta, settings, videoInfo, versions });
  await writeResult(sink, folder, { result, dance, audio, meta: newMeta });
  if (typeof sink.flush === 'function') await sink.flush(`${folder}.zip`);
  else await rebuildIndex(sink);
  return { result, inputs: { ...inputs, meta: newMeta } };
}
