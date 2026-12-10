#!/usr/bin/env node
// flyfootball/server.mjs — zero-dependency static server + small save API.
//
//   node flyfootball/server.mjs            → http://127.0.0.1:4175/flyfootball/
//   PORT=8080 node flyfootball/server.mjs
//
// The static page works without this (browser storage only). Running the server
// enables real-file checkpoint listing/loading/deleting, replay listing and
// "Save now" writes, exactly like the Node trainer.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const FB = __dirname;
const PORT = Number(process.env.PORT || 4175);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

function safeJoin(root, reqPath) {
  const clean = decodeURIComponent(reqPath.split('?')[0]).replace(/\\/g, '/');
  const full = path.resolve(root, '.' + clean);
  if (!full.startsWith(root)) return null;
  return full;
}

async function readBody(req, limit = 8 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function atomicWrite(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, data);
  try { await fs.rename(tmp, file); } catch { await fs.copyFile(tmp, file); await fs.unlink(tmp).catch(() => {}); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;

  // ------------------------------------------------------------- API -------
  try {
    if (p === '/api/health') {
      return json(res, { ok: true, service: 'flyfootball', time: new Date().toISOString() });
    }
    if (p === '/api/checkpoints' && req.method === 'GET') {
      const idx = await readJson(path.join(FB, 'checkpoints', 'index.json'), { checkpoints: [] });
      return json(res, idx);
    }
    if (p.startsWith('/api/checkpoints/') && req.method === 'GET') {
      const name = safeName(p.split('/').pop());
      const file = path.join(FB, 'checkpoints', `${name}.json`);
      const txt = await fs.readFile(file, 'utf8');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(txt);
    }
    if (p.startsWith('/api/checkpoints/') && req.method === 'DELETE') {
      const name = safeName(p.split('/').pop());
      if (name === 'latest' || name === 'best') {
        return json(res, { ok: false, error: 'latest/best are protected' }, 400);
      }
      await fs.unlink(path.join(FB, 'checkpoints', `${name}.json`)).catch(() => {});
      const idx = await readJson(path.join(FB, 'checkpoints', 'index.json'), { checkpoints: [] });
      idx.checkpoints = (idx.checkpoints || []).filter((c) => c.name !== name);
      await atomicWrite(path.join(FB, 'checkpoints', 'index.json'), JSON.stringify(idx, null, 2));
      return json(res, { ok: true, deleted: name });
    }
    if (p === '/api/save-checkpoint' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const name = safeName(body.name || `viewer-${Date.now()}`);
      if (!body.checkpoint || body.checkpoint.format !== 'flyfootball.ckpt') {
        return json(res, { ok: false, error: 'not a flyfootball checkpoint' }, 400);
      }
      await atomicWrite(path.join(FB, 'checkpoints', `${name}.json`), JSON.stringify(body.checkpoint));
      const idx = await readJson(path.join(FB, 'checkpoints', 'index.json'), { checkpoints: [] });
      idx.checkpoints = (idx.checkpoints || []).filter((c) => c.name !== name);
      idx.checkpoints.push(body.entry || { name, savedAt: new Date().toISOString(), note: 'viewer save' });
      idx.updatedAt = new Date().toISOString();
      await atomicWrite(path.join(FB, 'checkpoints', 'index.json'), JSON.stringify(idx, null, 2));
      return json(res, { ok: true, name, path: `/flyfootball/checkpoints/${name}.json` });
    }
    if (p === '/api/replays' && req.method === 'GET') {
      const idx = await readJson(path.join(FB, 'replays', 'index.json'), { replays: [] });
      return json(res, idx);
    }
    if (p.startsWith('/api/replays/') && req.method === 'GET') {
      const name = safeName(p.split('/').pop());
      const txt = await fs.readFile(path.join(FB, 'replays', `${name}.json`), 'utf8');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(txt);
    }
    if (p.startsWith('/api/replays/') && req.method === 'DELETE') {
      const name = safeName(p.split('/').pop());
      await fs.unlink(path.join(FB, 'replays', `${name}.json`)).catch(() => {});
      const idx = await readJson(path.join(FB, 'replays', 'index.json'), { replays: [] });
      idx.replays = (idx.replays || []).filter((r) => r.name !== name);
      await atomicWrite(path.join(FB, 'replays', 'index.json'), JSON.stringify(idx, null, 2));
      return json(res, { ok: true, deleted: name });
    }
    if (p === '/api/save-replay' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req, 24 * 1024 * 1024));
      const name = safeName(body.name || `viewer-${Date.now()}`);
      if (!body.replay || body.replay.format !== 'flyfootball.replay') {
        return json(res, { ok: false, error: 'not a flyfootball replay' }, 400);
      }
      await atomicWrite(path.join(FB, 'replays', `${name}.json`), JSON.stringify(body.replay));
      const idx = await readJson(path.join(FB, 'replays', 'index.json'), { replays: [] });
      idx.replays = (idx.replays || []).filter((r) => r.name !== name);
      idx.replays.unshift({
        name, file: `${name}.json`, savedAt: new Date().toISOString(),
        score: body.replay.score, frames: body.replay.frames?.length || 0, note: 'viewer save',
      });
      idx.updatedAt = new Date().toISOString();
      await atomicWrite(path.join(FB, 'replays', 'index.json'), JSON.stringify(idx, null, 2));
      return json(res, { ok: true, name });
    }
    if (p === '/api/league') {
      const idx = await readJson(path.join(FB, 'league', 'index.json'), { seasons: [] });
      return json(res, idx);
    }
    if (p === '/api/runs' && req.method === 'GET') {
      const base = path.join(FB, 'runs');
      const out = [];
      try {
        for (const d of await fs.readdir(base, { withFileTypes: true })) {
          if (!d.isDirectory() || d.name.startsWith('.')) continue;
          const curve = await readJson(path.join(base, d.name, 'curve.json'), null);
          out.push({ name: d.name, curve });
        }
      } catch { /* none */ }
      out.sort((a, b) => b.name.localeCompare(a.name));
      return json(res, { runs: out });
    }
  } catch (err) {
    return json(res, { ok: false, error: String(err.message || err) }, 500);
  }

  // ----------------------------------------------------------- static ------
  let full = safeJoin(REPO_ROOT, p);
  if (!full) { res.writeHead(403); return res.end('forbidden'); }
  try {
    let st = await fs.stat(full);
    if (st.isDirectory()) {
      full = path.join(full, 'index.html');
      st = await fs.stat(full);
    }
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  const ext = path.extname(full).toLowerCase();
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=60',
  };
  // Pre-compress large JSON/text on the fly.
  if ((ext === '.json' || ext === '.js' || ext === '.mjs' || ext === '.css' || ext === '.svg')
    && /gzip/.test(req.headers['accept-encoding'] || '')) {
    const buf = await fs.readFile(full);
    const gz = zlib.gzipSync(buf, { level: 5 });
    headers['content-encoding'] = 'gzip';
    headers['content-length'] = gz.length;
    res.writeHead(200, headers);
    return res.end(gz);
  }
  const data = await fs.readFile(full);
  res.writeHead(200, headers);
  res.end(data);
});

function json(res, obj, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

function safeName(n) {
  return String(n).replace(/[^a-zA-Z0-9_.-]/g, '_');
}

server.listen(PORT, HOST, () => {
  console.log(`🪰 Fly Football server: http://${HOST}:${PORT}/flyfootball/`);
  console.log(`   repo root: ${REPO_ROOT}`);
  console.log('   API: /api/checkpoints · /api/replays · /api/league · /api/runs');
});
