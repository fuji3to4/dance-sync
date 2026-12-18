// In-memory stand-in for FileSystemDirectoryHandle (OPFS / File System Access), enough for DirSink and src/io/store.js.
const notFound = (name) => new DOMException(`${name} not found`, 'NotFoundError');
const mismatch = (name) => new DOMException(`${name} has the wrong kind`, 'TypeMismatchError');

let clock = 1_700_000_000_000;
/** Each write gets a strictly increasing lastModified unless `FakeDir.now` is set. */
const tick = () => FakeDir.now ?? (clock += 1000);

class FakeFile {
  constructor(name) { this.kind = 'file'; this.name = name; this.data = new Uint8Array(0); this.mtime = tick(); }
  async getFile() { return new File([this.data], this.name, { lastModified: this.mtime }); }
  async createWritable() {
    const chunks = [];
    return {
      write: async (d) => { chunks.push(typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d)); },
      close: async () => {
        const n = chunks.reduce((a, c) => a + c.length, 0);
        const out = new Uint8Array(n);
        let o = 0;
        for (const c of chunks) { out.set(c, o); o += c.length; }
        this.data = out;
        this.mtime = tick();
      },
    };
  }
}

export class FakeDir {
  static now = undefined;
  constructor(name = '') { this.kind = 'directory'; this.name = name; this.children = new Map(); }
  async getDirectoryHandle(name, { create = false } = {}) {
    const c = this.children.get(name);
    if (c) { if (c.kind !== 'directory') throw mismatch(name); return c; }
    if (!create) throw notFound(name);
    const d = new FakeDir(name);
    this.children.set(name, d);
    return d;
  }
  async getFileHandle(name, { create = false } = {}) {
    const c = this.children.get(name);
    if (c) { if (c.kind !== 'file') throw mismatch(name); return c; }
    if (!create) throw notFound(name);
    const f = new FakeFile(name);
    this.children.set(name, f);
    return f;
  }
  async removeEntry(name, { recursive = false } = {}) {
    const c = this.children.get(name);
    if (!c) throw notFound(name);
    if (c.kind === 'directory' && c.children.size && !recursive) throw new DOMException('not empty', 'InvalidModificationError');
    this.children.delete(name);
  }
  async *entries() { for (const [k, v] of [...this.children]) yield [k, v]; }
  async *keys() { for (const k of [...this.children.keys()]) yield k; }
  async *values() { for (const v of [...this.children.values()]) yield v; }
}
