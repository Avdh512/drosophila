// flyfootball/tests/resume.test.mjs — the mandatory save → fresh process →
// resume test. Trains one iteration, writes latest atomically, starts a NEW
// Node process, reloads, and compares weights, Adam state, counters and RNG.

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Trainer } from '../src/training/trainer.js';
import { CheckpointStore, verifyEnvelope } from '../src/training/persistence.js';
import { CONFIG } from '../config.js';

test('save, restart process, resume: state matches exactly', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flyfootball-resume-'));
  const overrides = {
    persistence: {
      checkpointDir: path.join(tmp, 'checkpoints'),
      runDir: path.join(tmp, 'runs'),
      replayDir: path.join(tmp, 'replays'),
      leagueDir: path.join(tmp, 'league'),
    },
    curriculum: { ...CONFIG.curriculum, evalEvery: 99999 },
  };
  const opts = {
    stage: 1, fresh: true, envs: 1, seed: 4242,
    maxDecisions: 40, autoAdvance: false, evalEvery: 99999, saveEvery: 1,
    overrides,
  };
  const t = new Trainer(opts);
  await t.init();
  await t.train(1);
  await t.saveLatest();

  const before = {
    iteration: t.iteration,
    episode: t.episode,
    stage: t.stage,
    rng: t.rng.state,
    actor: Array.from(t.mappo.actor.net.w.slice(0, 24)),
    critic: Array.from(t.mappo.critic.net.w.slice(0, 16)),
    logStd: Array.from(t.mappo.actor.logStd),
    am: Array.from(t.mappo.actorAdam.m.slice(0, 8)),
    av: Array.from(t.mappo.actorAdam.v.slice(0, 8)),
    cm: Array.from(t.mappo.criticAdam.m.slice(0, 8)),
    adamT: t.mappo.actorAdam.t,
  };

  // envelope + checksum
  const store = new CheckpointStore(path.join(tmp, 'x'), {
    ...t.cfg,
    persistence: { ...t.cfg.persistence, checkpointDir: path.join(tmp, 'checkpoints') },
  });
  const env = await store.loadLatest();
  assert.ok(env, 'latest envelope exists');
  assert.equal(verifyEnvelope(env).ok, true);

  // fresh process
  const trainerUrl = pathToFileURL(path.resolve('flyfootball/src/training/trainer.js')).href;
  const script = `
import { Trainer } from ${JSON.stringify(trainerUrl)};
const overrides = ${JSON.stringify(overrides)};
const t = new Trainer({ stage: 1, fresh: false, envs: 1, seed: 4242, maxDecisions: 40, autoAdvance: false, evalEvery: 99999, saveEvery: 1, overrides });
await t.init();
const out = {
  iteration: t.iteration, episode: t.episode, stage: t.stage, rng: t.rng.state,
  actor: Array.from(t.mappo.actor.net.w.slice(0, 24)),
  critic: Array.from(t.mappo.critic.net.w.slice(0, 16)),
  logStd: Array.from(t.mappo.actor.logStd),
  am: Array.from(t.mappo.actorAdam.m.slice(0, 8)),
  av: Array.from(t.mappo.actorAdam.v.slice(0, 8)),
  cm: Array.from(t.mappo.criticAdam.m.slice(0, 8)),
  adamT: t.mappo.actorAdam.t,
};
console.log('RESULT:' + JSON.stringify(out));
`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.resolve('.'), encoding: 'utf8', timeout: 120000,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const line = res.stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT:'));
  assert.ok(line, 'child returned state');
  const after = JSON.parse(line.slice(7));
  assert.deepEqual(after.actor, before.actor);
  assert.deepEqual(after.critic, before.critic);
  assert.deepEqual(after.logStd, before.logStd);
  assert.deepEqual(after.am, before.am);
  assert.deepEqual(after.av, before.av);
  assert.deepEqual(after.cm, before.cm);
  assert.equal(after.adamT, before.adamT);
  assert.equal(after.iteration, before.iteration);
  assert.equal(after.episode, before.episode);
  assert.equal(after.stage, before.stage);
  assert.equal(after.rng, before.rng);

  await fs.rm(tmp, { recursive: true, force: true });
});
