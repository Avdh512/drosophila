import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeStore } from '../src/node-store.mjs';
import { configure, register_module, clearModulesForTests } from '../src/api.js';
import { tempRoot, ToyTrainer } from './helpers.mjs';

test('a resumed run continues the identical learning curve', async () => {
  const root = await tempRoot('fp-curve');
  const store = await new NodeStore({ root }).init();
  clearModulesForTests();
  configure({ store });

  const first = new ToyTrainer(store, { name: 'curve' });
  const h = register_module('curve', 1, () => first.getState(), (s) => first.setState(s), () => first.getMetrics(), {});
  for (let i = 0; i < 5; i++) first.stepOnce();
  await h.save('mid-run');

  const loaded = await store.load('curve');
  assert.equal(loaded.ok, true);
  const resumed = new ToyTrainer(store, { name: 'curve' });
  resumed.setState(loaded.payload);
  for (let i = 0; i < 5; i++) resumed.stepOnce();

  const straight = new ToyTrainer(store, { name: 'curve' });
  for (let i = 0; i < 10; i++) straight.stepOnce();

  assert.deepEqual(resumed.state.curve, straight.state.curve);
  assert.equal(resumed.state.step, straight.state.step);
  assert.equal(resumed.state.episode, straight.state.episode);
  assert.equal(resumed.state.stage, straight.state.stage);
  assert.equal(resumed.state.best, straight.state.best);
});
