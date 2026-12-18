// Operations on a results directory handle (OPFS or a picked folder): list, delete, zip, read the index.
import { DirSink } from './sinks.js';
import { rebuildIndex, RESULT_FILES } from './results.js';

export const INDEX_FILE = 'all_videos_summary.csv';

async function fileIn(dir, name) {
  try { return await (await dir.getFileHandle(name)).getFile(); } catch (e) {
    if (e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null;
    throw e;
  }
}

/** Recursively yields [relativePath, fileHandle] for every file below dir. */
async function* walk(dir, prefix = '') {
  const entries = [];
  for await (const [name, h] of dir.entries()) entries.push([name, h]);
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [name, h] of entries) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (h.kind === 'directory') yield* walk(h, p);
    else yield [p, h];
  }
}

/**
 * Result folders (those with summary.json), newest first (by latest file modification).
 * @returns {Promise<{folder:string,title:string,modified:number,files:number,bytes:number}[]>}
 */
export async function listResults(dir) {
  const out = [];
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'directory' || !(await fileIn(h, 'summary.json')) || !(await fileIn(h, RESULT_FILES.meta))) continue;
    let files = 0, bytes = 0, modified = 0;
    for await (const [, fh] of walk(h)) {
      const f = await fh.getFile();
      files++; bytes += f.size; modified = Math.max(modified, f.lastModified);
    }
    let title = '';
    try { title = String(JSON.parse(await (await fileIn(h, 'meta.json'))?.text() ?? '{}').title ?? ''); } catch { title = ''; }
    out.push({ folder: name, title, modified, files, bytes });
  }
  return out.sort((a, b) => b.modified - a.modified || (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
}

const OUR_FILES = new Set(Object.values(RESULT_FILES));

/**
 * Delete result folders left by an interrupted analysis: no meta.json (written last) and nothing but our own
 * result files (or empty). Folders holding anything else are never touched. Use on app-owned storage (OPFS) only.
 * @param {{keep?: string[]}} opts folders to leave alone (e.g. the one the current run is writing)
 * @returns {Promise<string[]>} removed folder names
 */
export async function removeIncompleteResults(dir, { keep = [] } = {}) {
  const skip = new Set(keep);
  const doomed = [];
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'directory' || skip.has(name)) continue;
    let complete = false, foreign = false;
    for await (const [child, ch] of h.entries()) {
      if (child === RESULT_FILES.meta) complete = true;
      if (ch.kind !== 'file' || !OUR_FILES.has(child)) foreign = true;
    }
    if (!complete && !foreign) doomed.push(name);
  }
  for (const name of doomed) await dir.removeEntry(name, { recursive: true });
  return doomed;
}

/** Remove a result folder and rebuild all_videos_summary.csv (written through `sink`). Throws if the folder does not exist. */
export async function deleteResult(dir, folder, sink = new DirSink(dir)) {
  await dir.removeEntry(folder, { recursive: true });
  await rebuildIndex(sink);
}

/** all_videos_summary.csv bytes as stored (BOM included), or null. */
export async function readIndexBytes(dir) {
  const f = await fileIn(dir, INDEX_FILE);
  return f ? new Uint8Array(await f.arrayBuffer()) : null;
}

/**
 * ZIP of the given folders (default: everything in dir, index included) as a Blob.
 * Files are read and deflated one at a time; compressed chunks go straight into the Blob parts.
 */
export async function zipResults(dir, folders = null) {
  const { Zip, ZipDeflate } = await import('fflate');
  const parts = [];
  let done, fail;
  const finished = new Promise((res, rej) => { done = res; fail = rej; });
  const zip = new Zip((err, chunk, final) => {
    if (err) { fail(err); return; }
    parts.push(chunk);
    if (final) done();
  });
  const add = async (path, fh) => {
    const data = new Uint8Array(await (await fh.getFile()).arrayBuffer());
    const entry = new ZipDeflate(path, { level: 6 });
    zip.add(entry);
    entry.push(data, true);
  };
  if (folders === null) {
    for await (const [p, fh] of walk(dir)) await add(p, fh);
  } else {
    for (const folder of folders) {
      for await (const [p, fh] of walk(await dir.getDirectoryHandle(folder), folder)) await add(p, fh);
    }
  }
  zip.end();
  await finished;
  return new Blob(parts, { type: 'application/zip' });
}

/** Trigger a browser download of a Blob. */
export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
