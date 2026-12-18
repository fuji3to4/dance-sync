// Origin Private File System (navigator.storage) helpers. Results live in RESULTS_DIR under the OPFS root.
export const RESULTS_DIR = 'dance-sync-results';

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
