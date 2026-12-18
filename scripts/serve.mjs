import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 8000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.task': 'application/octet-stream', '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4',
};

const server = http.createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (rel.includes('\0')) { res.writeHead(400).end('Bad request'); return; }
    let file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
    let st = await stat(file);
    if (st.isDirectory()) { file = path.join(file, 'index.html'); st = await stat(file); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    const stream = createReadStream(file);
    stream.on('error', () => { if (!res.headersSent) res.writeHead(500); res.destroy(); });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 404 : 500).end(e.code === 'ENOENT' ? 'Not found' : 'Error');
  }
});
// Loopback only: dance videos may sit in the served folder.
server.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
