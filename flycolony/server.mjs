#!/usr/bin/env node
// flycolony/server.mjs — zero-dependency local server for the browser viewer.
//
//   node flycolony/server.mjs            → http://127.0.0.1:8077/flycolony/
//   node flycolony/server.mjs --port 9000
//
// It serves the repo (so /flycore/ and /flycolony/ both work) and exposes a tiny
// JSON API for real-file checkpoints, run outputs and screenshots. Static hosting
// still works: the page falls back to IndexedDB when this server is absent.

import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { verifyEnvelope, FORMAT } from './sim/persist.js';
import { VERSION } from './config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CKPT_DIR = path.join(HERE, 'checkpoints');
const RUNS_DIR = path.join(HERE, 'runs');
const PORT = Number(process.env.PORT || (process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 8077));
const HOST = '127.0.0.1';
const MAX_BODY = 64 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.wasm': 'application/wasm',
};

const safeName = (s) => /^[a-zA-Z0-9_.-]{1,90}$/.test(String(s || ''));

const safeJoin = (base, rel) => {
  const full = path.resolve(base, rel);
  return full.startsWith(base + path.sep) || full === base ? full : null;
};

async function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const json = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(body);
};

async function ensureDirs() {
  await fs.mkdir(CKPT_DIR, { recursive: true });
  await fs.mkdir(RUNS_DIR, { recursive: true });
  const keep = path.join(CKPT_DIR, '.gitkeep');
  try { await fs.access(keep); } catch { await fs.writeFile(keep, ''); }
  const keep2 = path.join(RUNS_DIR, '.gitkeep');
  try { await fs.access(keep2); } catch { await fs.writeFile(keep2, ''); }
}

async function listCheckpoints() {
  await ensureDirs();
  const names = (await fs.readdir(CKPT_DIR)).filter((n) => n.endsWith('.json'));
  const items = [];
  for (const file of names) {
    try {
      const full = path.join(CKPT_DIR, file);
      const st = await fs.stat(full);
      const txt = await fs.readFile(full, 'utf8');
      const env = JSON.parse(txt);
      if (env.format !== FORMAT) continue;
      items.push({
        key: file.replace(/\.json$/, ''),
        name: env.name,
        savedAt: env.savedAt,
        meta: env.meta || {},
        bytes: st.size,
        checksum: env.checksum,
      });
    } catch {
      /* ignore half-written or foreign files */
    }
  }
  items.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  return items;
}

async function listOutputs() {
  await ensureDirs();
  const out = [];
  const walks = async (dir, rel = '') => {
    let ents;
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walks(path.join(dir, e.name), r);
      else {
        const st = await fs.stat(path.join(dir, e.name)).catch(() => null);
        out.push({ file: r, bytes: st?.size || 0, mtime: st?.mtime?.toISOString?.() || null });
      }
    }
  };
  await walks(RUNS_DIR);
  return out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime))).slice(0, 400);
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type' });
    res.end();
    return true;
  }
  if (p === '/api/health') {
    json(res, 200, {
      ok: true,
      app: 'flycolony',
      version: VERSION,
      node: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      root: ROOT,
      checkpoints: (await listCheckpoints()).length,
      three: 'r180',
      storage: 'node files',
    });
    return true;
  }
  if (p === '/api/checkpoints' && req.method === 'GET') {
    json(res, 200, { items: await listCheckpoints() });
    return true;
  }
  const m = p.match(/^\/api\/checkpoint\/([^/]+)$/);
  if (m) {
    const name = decodeURIComponent(m[1]);
    if (!safeName(name)) { json(res, 400, { error: 'bad checkpoint name' }); return true; }
    const file = path.join(CKPT_DIR, `${name}.json`);
    if (req.method === 'GET') {
      try {
        const txt = await fs.readFile(file, 'utf8');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(txt);
      } catch {
        json(res, 404, { error: 'not found' });
      }
      return true;
    }
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        if (body.length > MAX_BODY) { json(res, 413, { error: 'too large' }); return true; }
        const env = JSON.parse(body);
        const v = verifyEnvelope(env);
        if (!v.ok) { json(res, 400, { error: v.error }); return true; }
        await ensureDirs();
        const tmp = `${file}.tmp`;
        await fs.writeFile(tmp, body, 'utf8');
        await fs.rename(tmp, file);
        console.log(`[save] ${name} ${(body.length / 1024).toFixed(0)} KB · ${env.meta?.score ?? '—'}`);
        json(res, 200, { ok: true, name, checksum: env.checksum, bytes: body.length, savedAt: env.savedAt });
      } catch (err) {
        json(res, 400, { error: String(err.message || err) });
      }
      return true;
    }
    if (req.method === 'DELETE') {
      try {
        await fs.unlink(file);
        console.log(`[delete] ${name}`);
        json(res, 200, { ok: true });
      } catch {
        json(res, 404, { error: 'not found' });
      }
      return true;
    }
  }
  if (p === '/api/outputs' && req.method === 'GET') {
    json(res, 200, { items: await listOutputs() });
    return true;
  }
  if (p === '/api/output' && req.method === 'POST') {
    try {
      const j = JSON.parse(await readBody(req, 24 * 1024 * 1024));
      const run = String(j.run || '').replace(/[^0-9A-Za-z_.-]/g, '');
      const file = String(j.file || '').replace(/[^0-9A-Za-z_.-]/g, '');
      if (!run || !file) { json(res, 400, { error: 'run/file required' }); return true; }
      const dir = safeJoin(RUNS_DIR, run);
      if (!dir) { json(res, 400, { error: 'bad run' }); return true; }
      await fs.mkdir(dir, { recursive: true });
      let data = j.data ?? '';
      if (j.encoding === 'base64') data = Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64');
      await fs.writeFile(path.join(dir, file), data);
      json(res, 200, { ok: true, path: path.relative(ROOT, path.join(dir, file)) });
    } catch (err) {
      json(res, 400, { error: String(err.message || err) });
    }
    return true;
  }
  if (p === '/api/versions') {
    json(res, 200, { app: VERSION, node: process.version, three: 'r180', storage: 'files', at: new Date().toISOString() });
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) json(res, 404, { error: 'unknown endpoint' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'method not allowed' });
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') { res.writeHead(302, { location: '/flycolony/' }); res.end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const full = safeJoin(ROOT, rel.replace(/^\/+/, ''));
    if (!full) { json(res, 403, { error: 'forbidden' }); return; }
    let st;
    try { st = await fs.stat(full); } catch { st = null; }
    if (!st || !st.isFile()) {
      // nice 404 for the app itself
      if (rel.startsWith('/flycolony/')) {
        const html = '<!doctype html><meta charset="utf-8"><title>Flycolony 404</title><body style="font:16px system-ui;background:#0c0a08;color:#f2e3c8;padding:40px"><h1>404</h1><p>Not in this cutaway. <a style="color:#e0a34a" href="/flycolony/">Back to the colony</a>.</p></body>';
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
      } else {
        json(res, 404, { error: 'not found' });
      }
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-store' : 'public, max-age=300',
      'access-control-allow-origin': '*',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(full).pipe(res);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
    else res.destroy();
  }
});

await ensureDirs();
server.listen(PORT, HOST, () => {
  console.log(`\n🪰 Flycolony server`);
  console.log(`   http://${HOST}:${PORT}/flycolony/`);
  console.log(`   checkpoints → ${path.relative(ROOT, CKPT_DIR)}/   runs → ${path.relative(ROOT, RUNS_DIR)}/`);
  console.log(`   press Ctrl+C to stop\n`);
});
