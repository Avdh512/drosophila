// flypersist/node/lock.mjs — a PID lock file so two Node trainers cannot run
// the same module at once. Stale locks (dead PID) are reclaimed automatically.

import fs from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from '../src/node-store.mjs';

const LOCK_DIR = path.join(REPO_ROOT, 'flypersist', 'locks');

function alive(pid) {
  if (!pid || pid === process.pid) return pid === process.pid;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

export async function acquireLock(name, { dir = LOCK_DIR, staleMs = 6 * 60 * 60 * 1000 } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${String(name).replace(/[^a-zA-Z0-9_.-]/g, '_')}.pid`);
  const raw = await fs.readFile(file, 'utf8').catch(() => null);
  if (raw) {
    let info = null;
    try { info = JSON.parse(raw); } catch { info = { pid: Number(raw) }; }
    const age = Date.now() - Date.parse(info.startedAt || 0);
    if (alive(info.pid) && age < staleMs) {
      return {
        ok: false,
        file,
        holder: info,
        error: `${name} is already running as pid ${info.pid}`,
      };
    }
  }
  const info = { name, pid: process.pid, startedAt: new Date().toISOString() };
  await fs.writeFile(file, JSON.stringify(info, null, 2), 'utf8');
  let released = false;
  return {
    ok: true,
    file,
    info,
    async release() {
      if (released) return;
      released = true;
      const now = await fs.readFile(file, 'utf8').catch(() => null);
      try {
        if (now && JSON.parse(now).pid === process.pid) await fs.unlink(file);
      } catch {}
    },
  };
}

export async function lockStatus(name, { dir = LOCK_DIR } = {}) {
  const file = path.join(dir, `${String(name).replace(/[^a-zA-Z0-9_.-]/g, '_')}.pid`);
  const raw = await fs.readFile(file, 'utf8').catch(() => null);
  if (!raw) return { locked: false, file };
  let info = null;
  try { info = JSON.parse(raw); } catch {}
  return { locked: !!info && alive(info.pid), file, holder: info };
}

export { LOCK_DIR };
