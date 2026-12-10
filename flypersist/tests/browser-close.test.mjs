import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPlaywright } from './playwright-loader.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitFor(url, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

test('browser close/reopen resumes the checkpoint and a second tab does not train', async (t) => {
  try {
    await loadPlaywright();
  } catch (e) {
    t.skip(`Playwright unavailable: ${e.message}`);
    return;
  }

  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'flypersist', 'server.mjs'), '--port', String(port)], {
    cwd: ROOT, stdio: 'ignore', windowsHide: true,
  });
  try {
    const ok = await waitFor(`http://127.0.0.1:${port}/api/health`);
    assert.equal(ok, true, 'flypersist server did not start');

    const child = spawn(process.execPath, [path.join(HERE, 'browser-resume.mjs')], {
      cwd: ROOT,
      env: { ...process.env, FLYPERSIST_URL: `http://127.0.0.1:${port}` },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise((resolve) => child.on('exit', resolve));
    if (code !== 0) console.error(out.slice(-3000));
    assert.equal(code, 0, 'browser close/reopen script failed');
    assert.match(out, /RESUME OK/);
    assert.match(out, /LOCK OK/);
  } finally {
    server.kill('SIGINT');
    await new Promise((r) => setTimeout(r, 500));
    try { server.kill('SIGKILL'); } catch {}
  }
});
