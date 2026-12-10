// Save -> restart -> resume test.
// Run: node flypaint/tools/test-resume.mjs
//
// This starts the real persistence server twice (a simulated restart), saves a
// checkpoint through the same API the browser uses, reloads it, and verifies
// that the model weights, optimizer state, stage, episode, seed, config and
// reward history are identical. It also checks atomic writes and milestone
// naming, then proves that the loaded policy produces the same stroke plan.

import fs from 'node:fs/promises';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startServer } from '../server.mjs';
import { checkpointPayload, validateCheckpoint, milestoneName, approxEqual } from '../src/persist-core.js';
import { Policy } from '../src/ai/policy.js';
import { makeSpec, makePlan } from '../src/curriculum/targets.js';
import { CONFIG, cloneConfig } from '../config.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flypaint-resume-'));
let srv = null;
let passed = 0;
let failed = 0;

function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

async function save(kind, name, data, encoding = 'utf8') {
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, name, data, encoding }),
  });
  const text = await r.text();
  assert.ok(r.ok, `save ${kind}/${name} failed: ${r.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return { ok: true, kind, name };
  }
}

async function load(name) {
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/load?kind=checkpoints&name=${encodeURIComponent(name)}`);
  assert.ok(r.ok, `load ${name} failed: ${r.status}`);
  return r.text();
}

try {
  console.log('\nFly Bob Ross — checkpoint resume test');
  console.log(`temp data: ${tmp}\n`);

  // ---------------------------------------------------------------- original --
  const policy = new Policy(null);
  const weights = Array.from(policy.weights);
  const rewardHistory = [0.21, 0.34, 0.49, 0.58];
  const original = {
    stage: 3,
    episode: 124,
    attempt: 7,
    seed: 0x51a7c0de,
    rng: { global: 0x12345678, episode: 0x9abcdef0 },
    weights: { 1: weights, 2: weights, 3: weights },
    optimizer: {
      3: {
        type: 'es',
        sigma: 0.041,
        mean: weights.map((v) => v * 0.9),
        generation: 42,
        elite: 3,
        bestScore: 0.71,
        attempts: 124,
        curve: rewardHistory,
      },
    },
    rewards: { 1: [0.61], 2: [0.58, 0.66], 3: rewardHistory },
    scores: { 1: 0.61, 2: 0.66, 3: 0.58 },
    passed: [1, 2],
    best: { stage: 2, score: 0.66, seed: 17 },
    gallery: ['stage2_0003_17'],
    galleryCounter: 8,
    config: cloneConfig(),
    promptMemory: [{ prompt: 'snowy mountain with a cabin', bestScore: 0.83, attempts: 6 }],
    lastPrompt: 'snowy mountain with a cabin',
    stats: { paintings: 8 },
  };
  const payload = checkpointPayload(original, new Date('2026-12-10T12:00:00Z'));

  srv = await startServer({ port: 0, dataDir: tmp, quiet: true });
  console.log('server 1:', `http://127.0.0.1:${srv.port}`);

  await save('checkpoints', 'latest.ckpt', JSON.stringify(payload));
  await save('checkpoints', 'best.ckpt', JSON.stringify(payload));
  await save('checkpoints', 'stage_3.ckpt', JSON.stringify(payload));
  console.log('\nsaved latest.ckpt, best.ckpt, stage_3.ckpt');

  // Atomic write: no temp files left behind.
  const files = await fsp.readdir(path.join(tmp, 'checkpoints'));
  ok('atomic write leaves no .tmp files', () => {
    assert.equal(files.filter((f) => f.endsWith('.tmp')).length, 0);
  });
  ok('latest.ckpt exists on disk', () => {
    assert.ok(files.includes('latest.ckpt'));
  });

  // Simulate a program restart: close the server, start a fresh one on the
  // same data folder, then load through the public API.
  await srv.close();
  srv = await startServer({ port: 0, dataDir: tmp, quiet: true });
  console.log('server restarted:', `http://127.0.0.1:${srv.port}`);

  const loadedText = await load('latest.ckpt');
  const loaded = JSON.parse(loadedText);

  ok('latest.ckpt validates after restart', () => {
    const v = validateCheckpoint(loaded);
    assert.ok(v.ok, v.reason);
  });
  ok('stage / episode / attempt / seed survive restart', () => {
    assert.equal(loaded.stage, original.stage);
    assert.equal(loaded.episode, original.episode);
    assert.equal(loaded.attempt, original.attempt);
    assert.equal(loaded.seed, original.seed);
  });
  ok('RNG state survives restart', () => {
    assert.deepEqual(loaded.rng, original.rng);
  });
  ok('config survives restart', () => {
    assert.ok(approxEqual(loaded.config, original.config));
  });
  ok('model weights survive restart', () => {
    assert.ok(approxEqual(loaded.weights, original.weights));
  });
  ok('ES optimizer state survives restart', () => {
    assert.ok(approxEqual(loaded.optimizer, original.optimizer));
  });
  ok('reward history survives restart', () => {
    assert.ok(approxEqual(loaded.rewards, original.rewards));
  });
  ok('prompt memory survives restart', () => {
    assert.ok(approxEqual(loaded.promptMemory, original.promptMemory));
  });
  ok('timestamp is present', () => {
    assert.ok(loaded.savedAt && !Number.isNaN(Date.parse(loaded.savedAt)));
  });

  // The loaded policy must produce exactly the same plan for the same seed.
  const stage = loaded.stage;
  const seed = 777777;
  const policyA = new Policy(original.weights[stage]);
  const policyB = new Policy(loaded.weights[stage]);
  const specA = makeSpec(stage, seed);
  const specB = makeSpec(stage, seed);
  const planA = makePlan(stage, policyA, specA, seed);
  const planB = makePlan(stage, policyB, specB, seed);
  ok('loaded policy replays the same stroke plan', () => {
    assert.ok(approxEqual(planA.strokes, planB.strokes));
  });

  // Milestone naming never overwrites an existing stage_N.ckpt.
  ok('milestone naming avoids overwriting', () => {
    const name = milestoneName(3, ['stage_3.ckpt']);
    assert.notEqual(name, 'stage_3.ckpt');
    assert.ok(name.startsWith('stage_3_'));
  });

  // A second latest save overwrites latest (as designed) and the newest wins.
  const newer = { ...payload, episode: 125, savedAt: new Date('2026-12-10T12:01:00Z').toISOString() };
  await save('checkpoints', 'latest.ckpt', JSON.stringify(newer));
  const latestAgain = JSON.parse(await load('latest.ckpt'));
  ok('latest.ckpt is overwritten by the newest save', () => {
    assert.equal(latestAgain.episode, 125);
  });

  const listRes = await fetch(`http://127.0.0.1:${srv.port}/api/list?kind=checkpoints`);
  const list = await listRes.json();
  ok('checkpoint list includes latest / best / milestone', () => {
    const names = list.files.map((f) => f.name);
    assert.ok(names.includes('latest.ckpt'));
    assert.ok(names.includes('best.ckpt'));
    assert.ok(names.includes('stage_3.ckpt'));
  });

  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
} catch (err) {
  console.error('\nTEST CRASHED');
  console.error(err);
  process.exitCode = 1;
} finally {
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
}
