// Origin Private File System (navigator.storage) helpers. Results live in RESULTS_DIR under the OPFS root.
import { DirSink } from './sinks.js';

export const RESULTS_DIR = 'dance-sync-results';

let worker = null;
let nextId = 0;
const pending = new Map();
/** Write `text` to OPFS path RESULTS_DIR/dirParts/name in a worker (createSyncAccessHandle). */
function workerWrite(dirParts, name, text) {
  if (!worker) {
    worker = new Worker(new URL('./opfs-writer.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (p) (e.data.ok ? p.resolve() : p.reject(new Error(e.data.error)));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(`OPFS worker: ${e.message || 'error'}`));
      pending.clear();
    };
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, path: [RESULTS_DIR, ...dirParts, name].join('/'), text });
  });
}

/** DirSink over the OPFS results dir; falls back to worker writes where createWritable is missing. */
export function resultsSink(dir) {
  return new DirSink(dir, { writeFallback: workerWrite });
}

const defaultStorage = () => (typeof navigator !== 'undefined' ? navigator.storage : undefined) ?? {};

/** The results directory handle (created on demand), or null when OPFS is unavailable. */
export async function openResultsDir(storage = defaultStorage()) {
  if (typeof storage?.getDirectory !== 'function') return null;
  try {
    const root = await storage.getDirectory();
    return await root.getDirectoryHandle(RESULTS_DIR, { create: true });
  } catch (e) {
    console.warn('[opfs] unavailable', e);
    return null;
  }
}

/** Ask once for persistent storage. Returns true/false, or null when the API is missing. */
export async function ensurePersisted(storage = defaultStorage()) {
  try {
    if (typeof storage?.persisted === 'function' && await storage.persisted()) return true;
    if (typeof storage?.persist !== 'function') return null;
    return await storage.persist();
  } catch (e) {
    console.warn('[opfs] persist', e);
    return null;
  }
}

/** {persisted, usage, quota}; fields are null when unknown. Never prompts. */
export async function storageStatus(storage = defaultStorage()) {
  const out = { persisted: null, usage: null, quota: null };
  try { if (typeof storage?.persisted === 'function') out.persisted = await storage.persisted(); } catch { /* ignore */ }
  try {
    if (typeof storage?.estimate === 'function') {
      const e = await storage.estimate();
      out.usage = e.usage ?? null;
      out.quota = e.quota ?? null;
    }
  } catch { /* ignore */ }
  return out;
}
