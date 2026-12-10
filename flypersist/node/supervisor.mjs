#!/usr/bin/env node
// flypersist/node/supervisor.mjs — keep a Node/Python trainer running forever.
//
//   node flypersist/node/supervisor.mjs --name flyfootball -- \
//        node flyfootball/train.mjs --continuous --stage 1
//
//   node flypersist/node/supervisor.mjs --name flycolony -- \
//        node flycolony/run.mjs --continuous
//
// Guarantees:
//   * one instance per module (PID lock file)
//   * auto-restart after a crash or a clean run finishes, with backoff
//   * SIGINT/SIGTERM forwards to the child and waits for its final save
//   * control file: flypersist/control/<name>.json  {action:'stop'|'pause'|...}
//   * writes flypersist/data/hub/<name>-supervisor.json for the Hub
//
// --stop-with-browser is handled by flypersist/server.mjs, which writes a
// 'stop' control when the last browser client goes away.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from '../src/node-store.mjs';
import { acquireLock } from './lock.mjs';

const argv = process.argv.slice(2);
const split = argv.indexOf('--');
const optArgs = split >= 0 ? argv.slice(0, split) : argv;
let childArgs = split >= 0 ? argv.slice(split + 1) : ['node', 'flycolony/run.mjs', '--continuous'];

function opt(name, dflt = undefined) {
  const i = optArgs.indexOf(`--${name}`);
  return i >= 0 && optArgs[i + 1] && !optArgs[i + 1].startsWith('--') ? optArgs[i + 1] : dflt;
}
const flag = (name) => optArgs.includes(`--${name}`);

const name = opt('name', 'module');
const cwd = path.resolve(REPO_ROOT, opt('cwd', '.'));
const restartDelay = Number(opt('restart-delay', 3000));
const maxRestarts = Number(opt('max-restarts', 0)); // 0 = unlimited
const logDir = path.join(REPO_ROOT, 'flypersist', 'logs');
const controlFile = path.join(REPO_ROOT, 'flypersist', 'control', `${name}.json`);
const statusFile = path.join(REPO_ROOT, 'flypersist', 'data', 'hub', `${name}-supervisor.json`);
const logFile = path.join(logDir, `${name}-supervisor.log`);

// Accept "-- node train.mjs" or "-- python trainer.py"; default is node.
if (childArgs[0] === 'node') childArgs[0] = process.execPath;
let command = childArgs[0] || process.execPath;
let args = childArgs.slice(1);

let child = null;
let stopping = false;
let restarts = 0;
let startedAt = new Date().toISOString();
let lastExit = null;
let status = 'starting';

async function writeStatus(extra = {}) {
  const data = {
    name, status, pid: child?.pid || null, supervisorPid: process.pid,
    restarts, startedAt, lastExit, updatedAt: new Date().toISOString(),
    command: [command, ...args].join(' '), ...extra,
  };
  await fs.mkdir(path.dirname(statusFile), { recursive: true });
  await fs.writeFile(statusFile, JSON.stringify(data, null, 2), 'utf8');
  await fs.mkdir(logDir, { recursive: true });
  await fs.appendFile(logFile, `${data.updatedAt} ${status} ${JSON.stringify(extra)}\n`, 'utf8').catch(() => {});
}

async function spawnChild() {
  if (stopping) return;
  status = 'running';
  await writeStatus();
  const log = await fs.open(logFile, 'a');
  child = spawn(command, args, {
    cwd,
    env: { ...process.env, FLYPERSIST_SUPERVISED: '1', FLYPERSIST_MODULE: name },
    stdio: ['ignore', log.fd, log.fd],
    windowsHide: true,
  });
  child.on('error', async (err) => {
    console.error(`[flypersist] ${name}: failed to start ${command}: ${err.message}`);
    status = 'error';
    await writeStatus({ error: err.message });
    try { await log.close(); } catch {}
    child = null;
    if (!stopping) setTimeout(spawnChild, Math.min(restartDelay * Math.max(1, restarts), 60000));
  });
  console.log(`[flypersist] ${name}: started pid ${child.pid} (${[command, ...args].join(' ')})`);
  child.on('exit', async (code, signal) => {
    lastExit = { code, signal, at: new Date().toISOString() };
    try { await log.close(); } catch {}
    child = null;
    if (stopping) {
      status = 'stopped';
      await writeStatus({ exit: lastExit });
      return;
    }
    restarts++;
    if (maxRestarts && restarts > maxRestarts) {
      status = 'crashed';
      await writeStatus({ exit: lastExit, note: 'max restarts reached' });
      console.error(`[flypersist] ${name}: giving up after ${restarts} restarts`);
      process.exit(2);
    }
    status = 'restarting';
    await writeStatus({ exit: lastExit });
    const delay = Math.min(restartDelay * restarts, 60000);
    console.log(`[flypersist] ${name}: exited (${code}/${signal}); restart ${restarts} in ${delay}ms`);
    setTimeout(spawnChild, delay);
  });
}

async function readControl() {
  try {
    const raw = JSON.parse(await fs.readFile(controlFile, 'utf8'));
    if (!raw?.action) return null;
    await fs.unlink(controlFile).catch(() => {});
    return raw;
  } catch {
    return null;
  }
}

async function handleControl() {
  const ctl = await readControl();
  if (!ctl) return;
  if (ctl.action === 'stop') {
    console.log(`[flypersist] ${name}: stop requested (${ctl.reason || 'hub'})`);
    shutdown('control-stop');
  } else if (ctl.action === 'restart') {
    console.log(`[flypersist] ${name}: restart requested`);
    child?.kill('SIGINT');
  } else if (ctl.action === 'save') {
    // Trainers autosave. Write a marker a trainer may poll; never kill it.
    await writeStatus({ saveRequestedAt: new Date().toISOString() });
  }
}

let lock = null;

async function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  status = 'stopping';
  await writeStatus({ reason });
  if (!child) {
    status = 'stopped';
    await writeStatus({ reason });
    await lock?.release?.();
    process.exit(0);
  }
  child.kill('SIGINT');
  const deadline = Date.now() + 20000;
  const wait = setInterval(() => {
    if (!child || Date.now() > deadline) {
      clearInterval(wait);
      if (child) child.kill('SIGKILL');
      lock?.release?.().finally(() => process.exit(0));
    }
  }, 200);
  child.on('exit', () => {
    clearInterval(wait);
    lock?.release?.().finally(() => process.exit(0));
  });
}

lock = await acquireLock(name);
if (!lock.ok) {
  console.error(`[flypersist] ${lock.error}`);
  process.exit(3);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => shutdown('SIGHUP'));

await fs.mkdir(path.dirname(controlFile), { recursive: true });
await fs.mkdir(logDir, { recursive: true });
await fs.mkdir(path.dirname(statusFile), { recursive: true });
await spawnChild();
setInterval(handleControl, 2000).unref?.();
setInterval(() => writeStatus(), 10000).unref?.();
