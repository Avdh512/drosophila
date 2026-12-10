import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { clearModulesForTests } from '../src/api.js';
import { attach } from '../../flyfootball/flypersist-adapter.mjs';

function fakeTrainer(iteration = 0) {
  return {
    iteration,
    episode: iteration * 2,
    stage: 2,
    season: 1,
    teamSize: 3,
    seed: 1234,
    best: { score: 0.5 + iteration / 100 },
    curve: [{ iteration, winRate: 0.5 + iteration / 100, elo: 1000 + iteration }],
    lastEval: { winRate: 0.5 + iteration / 100 },
    loaded: null,
    checkpointPayload() {
      return {
        agent: { obsDim: 8, stateDim: 8, weights: [iteration, 1, 2, 3] },
        counter: { iteration: this.iteration, episode: this.episode, stage: this.stage, season: this.season },
        rng: { train: 777 + iteration }, config: { meta: { version: 'test' } },
        elo: { ratings: [['current', 1000 + iteration]], history: [] },
        pool: [], best: this.best, curve: this.curve, rewardWeights: {}, runDir: '/tmp/run', seed: this.seed,
      };
    },
    _load(ck) { this.loaded = ck.payload; this.iteration = ck.payload.counter.iteration; },
    status() { return { iteration: this.iteration, episode: this.episode, stage: this.stage, elo: 1000 }; },
  };
}

test('flyfootball adapter saves and restores the full payload through flypersist', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fp-football-'));
  const lockDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fp-football-lock-'));
  clearModulesForTests();

  const t1 = fakeTrainer(14);
  const a = await attach(t1, { root, lockDir });
  const rep = await a.handle.save('test');
  assert.equal(rep.ok, true);

  const loaded = await a.store.load('flyfootball');
  assert.equal(loaded.ok, true);
  assert.equal(loaded.payload.counter.iteration, 14);
  assert.equal(loaded.payload.agent.weights[0], 14);
  assert.equal(loaded.payload.rng.train, 791);

  await a.release();
  clearModulesForTests();
  const t2 = fakeTrainer(0);
  const b = await attach(t2, { root, lockDir });
  const res = await b.handle.load();
  assert.equal(res.ok, true);
  assert.equal(t2.loaded.counter.iteration, 14);
  assert.equal(t2.iteration, 14);

  const reg = await b.store.registry();
  const f = reg.find((r) => r.name === 'flyfootball');
  assert.ok(f);
  assert.equal(f.stage, 2);
  assert.ok(f.totalSteps >= 14);

  await b.release();
});
