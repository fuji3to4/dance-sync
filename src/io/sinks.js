// Output sinks: MemorySink (tests), DirSink (File System Access), ZipSink (download).
// Paths use '/' separators, e.g. 'folder/frames.csv'. No browser APIs run at import time.

export class MemorySink {
  constructor() { this.files = new Map(); }
  async writeText(path, text) { this.files.set(path, text); }
  async readText(path) { return this.files.has(path) ? this.files.get(path) : null; }
  async listDirs() {
    const dirs = new Set();
    for (const p of this.files.keys()) {
      const i = p.indexOf('/');
      if (i > 0) dirs.add(p.slice(0, i));
    }
    return [...dirs].sort();
  }
}

export class DirSink {
  /**
   * @param {FileSystemDirectoryHandle} dirHandle
   * @param {{writeFallback?: (dirParts: string[], name: string, text: string) => Promise<void>}} [opts]
   *   used when the file handle has no createWritable (OPFS on Safari < 26: writes go through a worker).
   */
  constructor(dirHandle, { writeFallback = null } = {}) { this.root = dirHandle; this.writeFallback = writeFallback; }
  async #dir(parts, create) {
    let d = this.root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
    return d;
  }
  async writeText(path, text) {
    const parts = path.split('/');
    const name = parts.pop();
    const dir = await this.#dir(parts, true);
    const fh = await dir.getFileHandle(name, { create: true });
    if (typeof fh.createWritable !== 'function') {
      if (!this.writeFallback) throw new Error('このブラウザはファイルの書き込み（createWritable）に対応していません');
      await this.writeFallback(parts, name, text);
      return;
    }
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
  }
  async readText(path) {
    const parts = path.split('/');
    const name = parts.pop();
    try {
      const dir = await this.#dir(parts, false);
      const fh = await dir.getFileHandle(name);
      return await (await fh.getFile()).text();
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null;
      throw e;
    }
  }
  async listDirs() {
    const out = [];
    for await (const [name, h] of this.root.entries()) if (h.kind === 'directory') out.push(name);
    return out.sort();
  }
}

export class ZipSink {
  constructor() { this.files = new Map(); }
  async writeText(path, text) { this.files.set(path, text); }
  async readText(path) { return this.files.has(path) ? this.files.get(path) : null; }
  async listDirs() { return []; }
  /** Zips everything written since the last flush and triggers a browser download. */
  async flush(zipName) {
    const { zipSync, strToU8 } = await import('fflate');
    const data = {};
    for (const [p, t] of this.files) data[p] = strToU8(t);
    this.files = new Map();
    const blob = new Blob([zipSync(data)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = zipName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
