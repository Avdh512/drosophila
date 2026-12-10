#!/usr/bin/env node
// Fly Bob Ross local server.
//
//   node flypaint/server.mjs
//   open http://localhost:4174/flypaint/
//
// Why a server? The persistence brief wants real folders and atomic writes:
//   flypaint/checkpoints/, flypaint/gallery/, flypaint/runs/
// The browser alone cannot write to those paths. Static hosting still works:
// the client falls back to IndexedDB if /api/health is unavailable.
//
// No npm dependencies. Node 20+.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { checkpointScore } from './src/persist-core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const KINDS = new Set(['checkpoints', 'gallery', 'runs']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ckpt': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mid': 'audio/midi',
  '.pdf': 'application/pdf',
};

function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function safeRel(name) {
  const n = String(name || '').replace(/\\/g, '/').trim();
  if (!n) throw new Error('empty name');
  if (n.startsWith('/') || n.includes('\0')) throw new Error('invalid name');
  const parts = n.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) throw new Error('invalid name');
  return parts.join('/');
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

async function readBody(req, limit = 120 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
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

async function atomicWrite(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fsp.writeFile(tmp, data);
  try {
    await fsp.rename(tmp, file);
  } catch (err) {
    // Windows can refuse to replace a file held open for a moment. Fall back
    // to remove-then-rename, still leaving a complete file at `file`.
    if (err && (err.code === 'EEXIST' || err.code === 'EPERM' || err.code === 'EACCES')) {
      try {
        await fsp.unlink(file);
      } catch {}
      await fsp.rename(tmp, file);
    } else {
      try {
        await fsp.unlink(tmp);
      } catch {}
      throw err;
    }
  }
}

async function walk(dir, base = dir, out = [], depth = 0) {
  if (depth > 4) return out;
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, base, out, depth + 1);
    else if (!e.name.endsWith('.tmp')) {
      const st = await fsp.stat(full);
      out.push({
        name: path.relative(base, full).replace(/\\/g, '/'),
        size: st.size,
        mtime: st.mtimeMs,
      });
    }
  }
  return out;
}

// Keep only the five strongest checkpoints. latest.ckpt is always kept so the
// fly can resume; best.ckpt is kept while it exists. The rest are ranked by
// best score, then save time.
async function pruneCheckpoints(dir, limit = 5) {
  let names = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => n.endsWith('.ckpt'));
  } catch {
    return [];
  }
  if (names.length <= limit) return [];
  const entries = [];
  for (const name of names) {
    const file = path.join(dir, name);
    let data = null;
    let mtime = 0;
    try {
      data = JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch {}
    try {
      mtime = (await fsp.stat(file)).mtimeMs;
    } catch {}
    entries.push({
      name,
      protectedName: name === 'latest.ckpt' || name === 'best.ckpt',
      score: checkpointScore(data),
      savedAt: Date.parse(data?.savedAt) || mtime || 0,
    });
  }
  entries.sort((a, b) => {
    if (a.protectedName !== b.protectedName) return a.protectedName ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return b.savedAt - a.savedAt;
  });
  const keep = new Set(entries.slice(0, limit).map((e) => e.name));
  const removed = [];
  for (const e of entries) {
    if (keep.has(e.name)) continue;
    try {
      await fsp.unlink(path.join(dir, e.name));
      removed.push(e.name);
    } catch {}
  }
  return removed;
}

export async function startServer(opts = {}) {
  const root = path.resolve(opts.root || REPO_ROOT);
  const appDir = path.join(root, 'flypaint');
  const dataRoot = path.resolve(opts.dataDir || appDir);
  const dirs = {
    checkpoints: path.join(dataRoot, 'checkpoints'),
    gallery: path.join(dataRoot, 'gallery'),
    runs: path.join(dataRoot, 'runs'),
  };
  for (const d of Object.values(dirs)) await fsp.mkdir(d, { recursive: true });

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname === '/api/health') {
        return json(res, 200, {
          ok: true,
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          root,
          dataDir: dataRoot,
          checkpoints: dirs.checkpoints,
          gallery: dirs.gallery,
          runs: dirs.runs,
          port: server.address()?.port,
          now: new Date().toISOString(),
        });
      }

      if (url.pathname === '/api/list') {
        const kind = url.searchParams.get('kind') || 'gallery';
        if (!KINDS.has(kind)) return json(res, 400, { ok: false, error: 'bad kind' });
        const files = await walk(dirs[kind]);
        files.sort((a, b) => b.mtime - a.mtime);
        return json(res, 200, { ok: true, kind, files });
      }

      if (url.pathname === '/api/load') {
        const kind = url.searchParams.get('kind') || 'checkpoints';
        if (!KINDS.has(kind)) return json(res, 400, { ok: false, error: 'bad kind' });
        const rel = safeRel(url.searchParams.get('name'));
        const file = path.join(dirs[kind], rel);
        if (!file.startsWith(dirs[kind] + path.sep)) return json(res, 403, { ok: false, error: 'forbidden' });
        const data = await fsp.readFile(file);
        const type = mimeFor(file);
        const isText = type.startsWith('text/') || type.includes('json');
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': data.length,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(isText ? data.toString('utf8') : data);
      }

      if (url.pathname === '/api/save' && req.method === 'POST') {
        const raw = await readBody(req);
        const body = JSON.parse(raw.toString('utf8'));
        const kind = body.kind || 'gallery';
        if (!KINDS.has(kind)) return json(res, 400, { ok: false, error: 'bad kind' });
        const rel = safeRel(body.name);
        const file = path.join(dirs[kind], rel);
        if (!file.startsWith(dirs[kind] + path.sep)) return json(res, 403, { ok: false, error: 'forbidden' });
        const data = body.encoding === 'base64' ? Buffer.from(body.data || '', 'base64') : Buffer.from(String(body.data ?? ''), 'utf8');
        const append = !!body.append;
        if (append) {
          await fsp.mkdir(path.dirname(file), { recursive: true });
          await fsp.appendFile(file, data);
        } else {
          await atomicWrite(file, data);
        }
        const removed = kind === 'checkpoints' ? await pruneCheckpoints(dirs.checkpoints, 5) : [];
        return json(res, 200, { ok: true, kind, name: rel, bytes: data.length, path: file, removed });
      }

      if (url.pathname === '/api/delete' && (req.method === 'POST' || req.method === 'DELETE')) {
        const raw = req.method === 'POST' ? await readBody(req) : Buffer.from('{}');
        const body = JSON.parse(raw.toString('utf8') || '{}');
        const kind = body.kind || 'gallery';
        if (!KINDS.has(kind)) return json(res, 400, { ok: false, error: 'bad kind' });
        const rel = safeRel(body.name);
        const file = path.join(dirs[kind], rel);
        if (!file.startsWith(dirs[kind] + path.sep)) return json(res, 403, { ok: false, error: 'forbidden' });
        await fsp.unlink(file);
        return json(res, 200, { ok: true, deleted: rel });
      }

      if (url.pathname === '/api/run' && req.method === 'POST') {
        const raw = await readBody(req);
        const body = JSON.parse(raw.toString('utf8') || '{}');
        const stamp = safeRel(body.stamp || new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19).replace('T', '-'));
        let runId = stamp;
        const runsRoot = dirs.runs;
        let n = 2;
        while (true) {
          try {
            await fsp.access(path.join(runsRoot, runId));
            runId = `${stamp}_${n++}`;
          } catch {
            break;
          }
        }
        const dir = path.join(runsRoot, runId);
        await fsp.mkdir(dir, { recursive: true });
        await atomicWrite(path.join(dir, 'config.json'), JSON.stringify(body.config || {}, null, 2));
        await atomicWrite(path.join(dir, 'env.json'), JSON.stringify(body.env || {}, null, 2));
        await atomicWrite(path.join(dir, 'train-log.csv'), 'stage,episode,generation,attempt,reward,loss,time_seconds,note\n');
        await atomicWrite(
          path.join(dir, 'README.txt'),
          [
            'Fly Bob Ross run',
            `run id: ${runId}`,
            `created: ${new Date().toISOString()}`,
            '',
            'config.json      configuration used for this run',
            'env.json         browser/server/seed environment',
            'train-log.csv    reward / episode / time log',
            'report-card.json written when a report card is saved',
            '',
            'Checkpoints live in flypaint/checkpoints/.',
            'Paintings live in flypaint/gallery/.',
          ].join('\n'),
        );
        return json(res, 200, { ok: true, runId, path: dir, url: `/api/load?kind=runs&name=${encodeURIComponent(runId + '/config.json')}` });
      }

      // ---------------- static files ----------------
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/') {
        res.writeHead(302, { Location: '/flypaint/' });
        return res.end();
      }
      if (pathname === '/flypaint') {
        res.writeHead(302, { Location: '/flypaint/' });
        return res.end();
      }
      if (pathname.endsWith('/')) pathname += 'index.html';
      const file = path.normalize(path.join(root, pathname));
      if (!file.startsWith(root + path.sep) && file !== root) {
        return json(res, 403, { ok: false, error: 'forbidden' });
      }
      let st;
      try {
        st = await fsp.stat(file);
      } catch {
        return json(res, 404, { ok: false, error: 'not found', path: pathname });
      }
      if (st.isDirectory()) {
        const index = path.join(file, 'index.html');
        const data = await fsp.readFile(index);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(data);
      }
      const data = await fsp.readFile(file);
      res.writeHead(200, {
        'Content-Type': mimeFor(file),
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
      });
      return res.end(data);
    } catch (err) {
      const code = /not found|ENOENT/i.test(String(err)) ? 404 : /forbidden|invalid name/i.test(String(err)) ? 400 : 500;
      return json(res, code, { ok: false, error: String(err && err.message ? err.message : err) });
    }
  });

  const requested = opts.port === 0 ? 0 : Number(opts.port || process.env.PORT || 4174);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(requested, opts.host || '127.0.0.1', () => resolve());
  });
  const port = server.address().port;
  const url = `http://localhost:${port}/flypaint/`;
  if (!opts.quiet) {
    console.log('');
    console.log('  🎨  Fly Bob Ross — happy little server');
    console.log(`      app:          ${url}`);
    console.log(`      checkpoints:  ${dirs.checkpoints}`);
    console.log(`      gallery:      ${dirs.gallery}`);
    console.log(`      runs:         ${dirs.runs}`);
    console.log('      Ctrl+C to stop. Everything saves automatically.');
    console.log('');
  }
  return {
    server,
    port,
    url,
    dirs,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  let dataDir = process.env.FLYPAINT_DATA_DIR || null;
  let port = process.env.PORT || 4174;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--data') dataDir = args[++i];
    else if (args[i] === '--port') port = args[++i];
  }
  const s = await startServer({ port, dataDir });
  const shutdown = async () => {
    console.log('\n  saving and closing…');
    await s.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
