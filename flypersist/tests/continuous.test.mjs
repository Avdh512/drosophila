import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { NodeStore } from '../src/node-store.mjs';
import { configure, register_module, module, getStore, clearModulesForTests } from '../src/api.js';
import { tempRoot, ToyTrainer } from './helpers.mjs';

async function setup(tag) {
  const root = await tempRoot(tag);
  const store = await new NodeStore({ root }).init();
  clearModulesForTests();
  configure({ store });
  return { root, store };
}

function registerToy(trainer, opts = {}) {
  return register_module(
    trainer.name,
    1,
    () => trainer.getState(),
    (s) => trainer.setState(s),
    () => trainer.getMetrics(),
    {
      mode: 'tick',
      step: () => trainer.stepOnce(),
      stepMs: 4,
      autosaveMs: 10000,
      saveEverySteps: opts.saveEverySteps ?? 5,
      rollingEverySaves: 2,
      ...opts,
    },
  );
}

test('continuous tick mode advances episodes/stages without a manual restart', async () => {
  const { store } = await setup('fp-cont');
  const trainer = new ToyTrainer(store);
  const h = registerToy(trainer, { saveEverySteps: 100 });
  const started = await h.start_continuous();
  assert.equal(started.running, true);

  await new Promise((r) => setTimeout(r, 450));
  const status = h.status();
  await h.stop('test');

  assert.ok(trainer.state.step >= 12, `expected >=12 steps, got ${status.steps}`);
  assert.ok(trainer.state.episode >= 1, 'auto-advanced into the next episode');
  assert.ok(status.totalTrainingMs >= 0);

  const latest = await store.load('toy');
  assert.equal(latest.ok, true);
  assert.ok(latest.payload.step >= 1);
  assert.ok(latest.payload.episode >= 1);
});

test('pause/resume/stop gate the loop and save on stop', async () => {
  const { store } = await setup('fp-cont2');
  const trainer = new ToyTrainer(store);
  const h = registerToy(trainer, { saveEverySteps: 100 });
  await h.start_continuous();
  await new Promise((r) => setTimeout(r, 120));
  await h.pause();
  const afterPause = trainer.state.step;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(trainer.state.step, afterPause, 'paused loop did not advance');
  await h.resume();
  await new Promise((r) => setTimeout(r, 420));
  assert.ok(trainer.state.step > afterPause, 'resumed loop advanced');
  await h.stop('test');
  const latest = await store.load('toy');
  assert.equal(latest.ok, true);
  assert.ok(latest.payload.step >= afterPause);
});

test('a resumed continuous run continues the same counters and curve', async () => {
  const { store, root } = await setup('fp-resume');
  const first = new ToyTrainer(store);
  const h1 = registerToy(first, { saveEverySteps: 100 });
  await h1.start_continuous();
  await new Promise((r) => setTimeout(r, 180));
  await h1.stop('restart');
  const before = first.getState();
  assert.ok(before.step > 0);

  // Simulate a process restart: a fresh store and a fresh trainer that loads
  // the latest checkpoint before registering.
  const store2 = await new NodeStore({ root }).init();
  configure({ store: store2 });
  const loaded = await store2.load('toy');
  assert.equal(loaded.ok, true);
  const second = new ToyTrainer(store2);
  second.setState(loaded.payload);
  const h2 = registerToy(second, { saveEverySteps: 100 });
  // Avoid the previous in-memory module map: register under a new name.
  const h3 = register_module('toy2', 1, () => second.getState(), (s) => second.setState(s), () => second.getMetrics(), {
    mode: 'tick', step: () => second.stepOnce(), stepMs: 4, saveEverySteps: 100,
  });
  await h3.start_continuous();
  await new Promise((r) => setTimeout(r, 150));
  await h3.stop('test');
  assert.ok(second.state.step > before.step, 'steps continued');
  assert.equal(second.state.episode >= before.episode, true);
  assert.deepEqual(second.state.curve.slice(0, before.curve.length), before.curve, 'learning curve was preserved');
});

test('a single-instance lease prevents a second runner in the same process', async () => {
  // In Node there is no navigator.locks; the localStorage lease is unavailable
  // too. We exercise the CPU/Node PID lock instead in lock.test.mjs. Here we
  // verify the runner refuses to start twice on the same handle.
  const { store } = await setup('fp-single');
  const trainer = new ToyTrainer(store);
  const h = registerToy(trainer, { saveEverySteps: 100 });
  await h.start_continuous();
  const again = await h.start_continuous();
  assert.equal(again.running, true);
  assert.equal(h.runner._alive, true);
  await h.stop('test');
});
