import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acquireLock, lockStatus } from '../node/lock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'fp-lock-'));
}

test('a second process cannot train the same module', async () => {
  const dir = await tmp();
  const first = await acquireLock('demo', { dir });
  assert.equal(first.ok, true);
  const second = await acquireLock('demo', { dir });
  assert.equal(second.ok, false);
  assert.match(second.error, /already running/);

  const child = spawn(process.execPath, [
    path.join(HERE, 'lock-child.mjs'), dir,
  ], { cwd: path.dirname(HERE) });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const code = await new Promise((r) => child.on('exit', r));
  assert.equal(code, 0);
  assert.match(out, /locked/);
  assert.doesNotMatch(out, /acquired/);

  await first.release();
  const status = await lockStatus('demo', { dir });
  assert.equal(status.locked, false);
  const third = await acquireLock('demo', { dir });
  assert.equal(third.ok, true);
  await third.release();
});

test('a stale PID file is reclaimed', async () => {
  const dir = await tmp();
  const file = path.join(dir, 'stale.pid');
  await fs.writeFile(file, JSON.stringify({ name: 'stale', pid: 999999, startedAt: new Date().toISOString() }), 'utf8');
  const lock = await acquireLock('stale', { dir });
  assert.equal(lock.ok, true);
  await lock.release();
});
