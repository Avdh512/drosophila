#!/usr/bin/env node
// flypersist/server.mjs — the one-command hub + disk API for the whole lab.
//
//   node flypersist/server.mjs                       # hub at :8000, static repo
//   node flypersist/server.mjs --port 8123
//   node flypersist/server.mjs --supervise "flyfootball=node flyfootball/train.mjs --continuous"
//   node flypersist/server.mjs --stop-with-browser --idle-seconds 20
//   node flypersist/server.mjs --serve flyfootball   # optional trainer start
//
// Browser-only modules keep saving to IndexedDB (same origin, so the Hub sees
// them). Node trainers save to flypersist/data/ and flypersist/registry.json;
// this server exposes both to the Hub.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NodeStore, REPO_ROOT } from './src/node-store.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(`--${name}`);

const PORT = Number(arg('port', process.env.PORT || 8000));
const ROOT = path.resolve(arg('root', REPO_ROOT));
const STOP_WITH_BROWSER = flag('stop-with-browser');
const IDLE_SECONDS = Number(arg('idle-seconds', 25));
const store = await new NodeStore({ root: path.join(ROOT, 'flypersist') }).init();
const clients = new Map();
const supervisors = [];

const SUPERVISE = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--supervise' && argv[i + 1]) SUPERVISE.push(argv[i + 1]);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mid': 'audio/midi', '.webm': 'video/webm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.bin': 'application/octet-stream',
};

function json(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(data);
}

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') { res.writeHead(302, { location: '/flypersist/' }); res.end(); return; }
  const file0 = path.resolve(ROOT, `.${rel}`);
  if (!file0.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
  try {
    const st0 = await fs.stat(file0);
    if (st0.isDirectory() && !rel.endsWith('/')) {
      res.writeHead(301, { location: `${rel}/` });
      res.end();
      return;
    }
  } catch {}
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(ROOT, `.${rel}`);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
  try {
    const st = await fs.stat(file);
    if (st.isDirectory()) {
      const idx = path.join(file, 'index.html');
      const txt = await fs.readFile(idx);
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
      res.end(txt);
      return;
    }
    const txt = await fs.readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': txt.length,
      'cache-control': file.endsWith('.html') || file.endsWith('.js') || file.endsWith('.mjs') ? 'no-cache' : 'public, max-age=120',
    });
    res.end(txt);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(`not found: ${rel}`);
  }
}

const ARTIFACT_DIRS = {
  flypaint: ['flypaint/gallery', 'flypaint/runs'],
  flymusic: ['flymusic/recordings', 'flymusic/logs', 'flymusic/runs'],
  flymaze: ['flymaze/runs'],
  flyfootball: ['flyfootball/replays', 'flyfootball/runs'],
  flycolony: ['flycolony/runs'],
  flyacademy: ['fly-lab/projects/fly-academy/output'],
};

async function scanArtifacts() {
  const out = [];
  const walk = async (module, relDir) => {
    const base = path.join(ROOT, relDir);
    let ents = [];
    try { ents = await fs.readdir(base, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const rel = `${relDir}/${e.name}`;
      const full = path.join(ROOT, rel);
      if (e.isDirectory()) await walk(module, rel);
      else {
        const st = await fs.stat(full).catch(() => null);
        if (!st || st.size > 20 * 1024 * 1024) continue;
        if (/\.tmp-/.test(e.name)) continue;
        if (e.name.startsWith('.')) continue;
        out.push({ module, path: rel.replace(`${relDir.split('/')[0]}/`, ''), file: rel, size: st.size, mtime: st.mtime.toISOString(), origin: 'disk' });
      }
    }
  };
  for (const [module, dirs] of Object.entries(ARTIFACT_DIRS)) {
    for (const d of dirs) await walk(module, d);
  }
  return out;
}

async function registryMerged() {  const reg = await store.registry();
  // Merge supervisor status files (they live next to the checkpoints).
  const hubDir = path.join(ROOT, 'flypersist', 'data', 'hub');
  let files = [];
  try { files = await fs.readdir(hubDir); } catch {}
  const sup = {};
  for (const f of files) {
    if (!f.endsWith('-supervisor.json')) continue;
    try {
      const j = JSON.parse(await fs.readFile(path.join(hubDir, f), 'utf8'));
      sup[j.name] = j;
    } catch {}
  }
  return reg.map((r) => ({ ...r, supervisor: sup[r.name] || null }));
}

async function writeControl(target, action, extra = {}) {
  const dir = path.join(ROOT, 'flypersist', 'control');
  await fs.mkdir(dir, { recursive: true });
  const payload = { action, target, at: new Date().toISOString(), ...extra };
  if (target && target !== '*') {
    await fs.writeFile(path.join(dir, `${target}.json`), JSON.stringify(payload, null, 2));
    return [target];
  }
  const reg = await registryMerged();
  const names = reg.map((r) => r.name);
  for (const n of names) await fs.writeFile(path.join(dir, `${n}.json`), JSON.stringify(payload, null, 2));
  return names;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  try {
    if (p === '/api/health') return json(res, 200, { ok: true, root: ROOT, stopWithBrowser: STOP_WITH_BROWSER, idleSeconds: IDLE_SECONDS });

    if (p === '/api/registry' && req.method === 'GET') return json(res, 200, { modules: await registryMerged() });

    if (p === '/api/files' && req.method === 'GET') {
      const module = url.searchParams.get('module');
      const base = await store.files(module || null);
      let artifacts = await scanArtifacts();
      if (module) artifacts = artifacts.filter((a) => a.module === module);
      return json(res, 200, { ...base, artifacts: [...base.artifacts, ...artifacts] });
    }

    if (p === '/api/logs' && req.method === 'GET') {
      const module = url.searchParams.get('module');
      return json(res, 200, { logs: await store.logs(module || null, Number(url.searchParams.get('limit') || 200)) });
    }

    if (p === '/api/storage' && req.method === 'GET') {
      return json(res, 200, await store.storage());
    }

    if (p === '/api/delete' && req.method === 'POST') {
      const b = await body(req);
      const rel = String(b.file || '').replace(/\\/g, '/');
      const full = path.resolve(ROOT, rel);
      const allowed = ['.json', '.png', '.jpg', '.jpeg', '.webp', '.wav', '.mp3', '.mid', '.webm', '.csv', '.log', '.txt', '.ckpt'];
      if (!full.startsWith(ROOT + path.sep) || !allowed.includes(path.extname(full).toLowerCase())) {
        return json(res, 400, { ok: false, error: 'refusing to delete that path' });
      }
      if (rel === 'flypersist/registry.json') {
        return json(res, 400, { ok: false, error: 'registry.json is managed by the layer' });
      }
      if (rel.startsWith('flypersist/data/') && !/\/(auto|milestone|stage|season)\//.test(rel)) {
        return json(res, 400, { ok: false, error: 'latest/best/rollback are protected; delete milestones or autosaves' });
      }
      await fs.unlink(full).catch(() => {});
      await store.log(b.module || 'hub', 'file-delete', { file: rel });
      return json(res, 200, { ok: true });
    }

    if (p === '/api/export' && req.method === 'GET') {
      const bundle = await store.exportBundle(null, { includeArtifacts: url.searchParams.get('artifacts') !== '0' });
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="flypersist-backup-${new Date().toISOString().slice(0, 10)}.json"`,
        'access-control-allow-origin': '*',
      });
      res.end(JSON.stringify(bundle));
      return;
    }

    if (p === '/api/import' && req.method === 'POST') {
      const b = await body(req);
      const r = await store.importBundle(b, { overwrite: !!b.overwrite });
      return json(res, 200, r);
    }

    if (p === '/api/log' && req.method === 'POST') {
      const b = await body(req);
      if (b.module) await store.log(b.module, b.event || 'client-log', b.detail || {}).catch(() => {});
      return json(res, 200, { ok: true });
    }

    if (p === '/api/control' && req.method === 'POST') {
      const b = await body(req);
      const targets = await writeControl(b.target || '*', b.action || 'save', b);
      return json(res, 200, { ok: true, targets });
    }

    if (p === '/api/status' && req.method === 'GET') {
      return json(res, 200, {
        modules: await registryMerged(),
        clients: [...clients.values()].map((c) => ({
          id: c.id, lastSeen: new Date(c.at).toISOString(), ageMs: Date.now() - c.at,
        })),
        supervisors: supervisors.map((s) => ({ name: s.name, pid: s.proc.pid })),
      });
    }

    if (p === '/api/client/ping' && req.method === 'POST') {
      const b = await body(req);
      if (b.id) clients.set(b.id, { id: b.id, at: Date.now() });
      return json(res, 200, { ok: true, clients: clients.size });
    }

    if (p === '/api/client/bye' && req.method === 'POST') {
      const b = await body(req);
      if (b.id) clients.delete(b.id);
      return json(res, 200, { ok: true, clients: clients.size });
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'content-type',
      });
      return res.end();
    }

    return serveStatic(req, res, p);
  } catch (err) {
    console.error('[flypersist/server]', err);
    return json(res, 500, { ok: false, error: String(err?.message || err) });
  }
});

// Spawn the supervised trainers requested on the command line.
for (const spec of SUPERVISE) {
  const eq = spec.indexOf('=');
  const name = eq > 0 ? spec.slice(0, eq) : 'module';
  const cmd = eq > 0 ? spec.slice(eq + 1) : spec;
  const parts = cmd.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((x) => x.replace(/^"|"$/g, '')) || [];
  if (parts[0] === 'node') parts[0] = process.execPath;
  const proc = spawn(parts[0], parts.slice(1), {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, FLYPERSIST_SUPERVISED: '1', FLYPERSIST_MODULE: name },
  });
  supervisors.push({ name, proc });
  proc.on('exit', (code) => console.log(`[flypersist] supervised ${name} exited (${code})`));
}

// stop-with-browser: once a client has been seen, if all clients go stale,
// write a 'stop' control for every module. The Node trainers save on SIGINT.
let seenClient = false;
setInterval(async () => {
  for (const [id, c] of clients) {
    if (Date.now() - c.at > 45000) clients.delete(id);
  }
  if (STOP_WITH_BROWSER) {
    if (clients.size) seenClient = true;
    const stale = clients.size === 0 && seenClient;
    if (stale) {
      seenClient = false;
      await writeControl('*', 'stop', { reason: 'last-browser-client-disconnected' }).catch(() => {});
      console.log('[flypersist] last browser client disconnected — wrote stop controls');
    }
  }
}, 5000).unref?.();

server.listen(PORT, () => {
  console.log(`[flypersist] hub  → http://localhost:${PORT}/flypersist/`);
  console.log(`[flypersist] lab  → http://localhost:${PORT}/`);
  console.log(`[flypersist] root → ${ROOT}${STOP_WITH_BROWSER ? '  (stop-with-browser on)' : ''}`);
});

process.on('SIGINT', () => {
  for (const s of supervisors) s.proc.kill('SIGINT');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
});
process.on('SIGTERM', () => process.kill(process.pid, 'SIGINT'));
