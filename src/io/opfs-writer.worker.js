// Module worker: writes a text file into OPFS with createSyncAccessHandle (for Safari < 26,
// whose main thread has no FileSystemFileHandle.createWritable). Writes run one at a time.
let chain = Promise.resolve();

async function write(path, text) {
  let dir = await navigator.storage.getDirectory();
  const parts = path.split('/');
  const name = parts.pop();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
  const fh = await dir.getFileHandle(name, { create: true });
  const h = await fh.createSyncAccessHandle(); // methods were async in Safari 15.x, sync later: await works for both
  try {
    const bytes = new TextEncoder().encode(text);
    await h.truncate(0);
    await h.write(bytes, { at: 0 });
    await h.flush();
  } finally {
    await h.close();
  }
}

self.onmessage = (e) => {
  const { id, path, text } = e.data;
  chain = chain.then(() => write(path, text)).then(
    () => self.postMessage({ id, ok: true }),
    (err) => self.postMessage({ id, ok: false, error: String((err && err.message) || err) }),
  );
};
