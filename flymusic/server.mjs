#!/usr/bin/env node
// flymusic/server.mjs — zero-dependency static server + atomic save API.
//
//   node flymusic/server.mjs            → http://127.0.0.1:8090/flymusic/
//   PORT=9000 node flymusic/server.mjs
//
// Why: a browser cannot write into the repo folder. This tiny server gives
// Flymusic real files in flymusic/checkpoints, recordings, logs and runs while
// still serving the static app. Without it the app falls back to IndexedDB.

import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..'); // drosophila/
const MUSIC = path.resolve(__dirname); // drosophila/flymusic/
const PORT = Number(process.env.PORT || 8090);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 64 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
};

function json(res, code, value) {
  const body = JSON.stringify(value);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function safeInside(base, rel) {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const full = path.resolve(base, clean);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

async function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  if (url.pathname.endsWith('/api/ping')) {
    json(res, 200, {
      ok: true,
      app: 'flymusic',
      root: MUSIC,
      now: new Date().toISOString(),
      node: process.version,
      pid: process.pid,
    });
    return true;
  }
  if (url.pathname.endsWith('/api/list')) {
    const dir = url.searchParams.get('dir') || 'recordings';
    const base = safeInside(MUSIC, dir);
    if (!base) return json(res, 400, { ok: false, error: 'bad dir' }), true;
    const out = [];
    const walk = async (d, rel = '') => {
      let items = [];
      try {
        items = await fs.readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const it of items) {
        if (it.name.startsWith('.') || it.name.includes('.tmp-')) continue;
        const full = path.join(d, it.name);
        const r = rel ? `${rel}/${it.name}` : it.name;
        if (it.isDirectory()) await walk(full, r);
        else {
          const st = await fs.stat(full);
          out.push({ name: r, size: st.size, mtime: st.mtimeMs });
        }
      }
    };
    await walk(base);
    out.sort((a, b) => b.mtime - a.mtime);
    json(res, 200, { ok: true, dir, files: out });
    return true;
  }
  if (url.pathname.endsWith('/api/file')) {
    const rel = url.searchParams.get('path') || '';
    const full = safeInside(MUSIC, rel);
    if (!full) return json(res, 400, { ok: false, error: 'bad path' }), true;
    if (req.method === 'POST' || req.method === 'PUT') {
      const body = await readBody(req);
      await fs.mkdir(path.dirname(full), { recursive: true });
      const tmp = `${full}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
      await fs.writeFile(tmp, body);
      const fh = await fs.open(tmp, 'r+');
      try {
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fs.rename(tmp, full);
      console.log(`[save] ${rel} (${(body.length / 1024).toFixed(1)} KB)`);
      json(res, 200, { ok: true, path: rel, bytes: body.length });
      return true;
    }
    if (req.method === 'DELETE') {
      try {
        await fs.unlink(full);
      } catch {}
      console.log(`[delete] ${rel}`);
      json(res, 200, { ok: true, path: rel });
      return true;
    }
    if (req.method === 'HEAD') {
      try {
        const st = await fs.stat(full);
        res.writeHead(200, { 'content-length': st.size, 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
        res.end();
      } catch {
        res.writeHead(404);
        res.end();
      }
      return true;
    }
    try {
      const data = await fs.readFile(full);
      res.writeHead(200, {
        'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
        'content-length': data.length,
        'cache-control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
    return true;
  }
  return false;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    if (url.pathname.includes('/api/')) {
      const handled = await handleApi(req, res, url);
      if (handled) return;
    }
    if (url.pathname === '/' || url.pathname === '') {
      res.writeHead(302, { location: '/flymusic/' });
      res.end();
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const full = safeInside(ROOT, rel);
    if (!full) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    let data;
    try {
      data = await fs.readFile(full);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) json(res, 500, { ok: false, error: String(err) });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  🪰  Flymusic — The Fly Band Studio');
  console.log(`  →  http://${HOST}:${PORT}/flymusic/`);
  console.log(`  saves → ${MUSIC}\\checkpoints | recordings | logs | runs`);
  console.log('  Ctrl+C to stop (the page flushes a checkpoint on exit).');
  console.log('');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('\n[server] shutting down');
    server.close(() => process.exit(0));
  });
}
