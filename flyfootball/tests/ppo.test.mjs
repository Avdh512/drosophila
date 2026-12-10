// flyfootball/tests/ppo.test.mjs — backprop numerical check, finite MAPPO
// update, and bit-exact actor/optimizer serialisation.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DenseNet } from '../src/agents/nn.js';
import { MAPPO as MAPPOPolicy } from '../src/agents/ppo.js';
import { CONFIG, withOverrides } from '../config.js';
import { mulberry32 } from '../../flycore/rng.js';
import { FlyFootballEnv } from '../src/env/flyfootball_env.js';
import { observationSize, globalStateSize } from '../src/core/observation.js';

test('DenseNet analytic gradients match finite differences', () => {
  const net = new DenseNet([4, 5, 3], mulberry32(1));
  const x = Float32Array.from([0.3, -0.2, 0.7, 0.1]);
  net.forwardWithCache(x);
  const dOut = new Float32Array([1, -0.4, 0.2]);
  net.zeroGrad();
  net.backward(dOut);
  const analytic = Array.from(net.g);

  const eps = 1e-4;
  let worst = 0;
  for (let i = 0; i < Math.min(net.w.length, 30); i++) {
    const old = net.w[i];
    net.w[i] = old + eps;
    const plus = sumOut(net, x);
    net.w[i] = old - eps;
    const minus = sumOut(net, x);
    net.w[i] = old;
    const numeric = (plus - minus) / (2 * eps);
    worst = Math.max(worst, Math.abs(numeric - analytic[i]));
  }
  assert.ok(worst < 2e-2, `worst gradient error ${worst}`);
});

function sumOut(net, x) {
  const o = net.forward(x);
  return o[0] - 0.4 * o[1] + 0.2 * o[2];
}

test('MAPPO update is finite and changes the actor', () => {
  const cfg = withOverrides(CONFIG, {});
  const rng = mulberry32(4);
  const env = new FlyFootballEnv(cfg, { stage: 1, teamSize: 1, opponents: 0, maxDecisions: 60, seed: 5 });
  const m = new MAPPOPolicy(cfg, env.obsDim, env.stateDim, rng);
  const before = Float32Array.from(m.actor.net.w);
  const traj = m.collectEpisode(env, { seed: 7 });
  const stats = m.update([traj]);
  assert.ok(Number.isFinite(stats.kl));
  assert.ok(Number.isFinite(stats.entropy));
  assert.ok(Number.isFinite(stats.valueLoss));
  assert.ok(m.actor.net.w.every((v) => Number.isFinite(v)));
  assert.ok(m.critic.net.w.every((v) => Number.isFinite(v)));
  let changed = 0;
  for (let i = 0; i < before.length; i++) if (before[i] !== m.actor.net.w[i]) changed++;
  assert.ok(changed > 0, 'actor should change');
});

test('actor, critic and Adam state survive JSON round-trip bit-exactly', () => {
  const cfg = withOverrides(CONFIG, {});
  const obsDim = observationSize(cfg);
  const stateDim = globalStateSize(cfg);
  const rng = mulberry32(9);
  const m = new MAPPOPolicy(cfg, obsDim, stateDim, rng);
  m.actorAdam.m[3] = 0.123456789;
  m.criticAdam.v[5] = -0.987654321;
  const state = JSON.parse(JSON.stringify(m.state()));
  const m2 = new MAPPOPolicy(cfg, obsDim, stateDim, mulberry32(2));
  m2.load(state);
  assert.deepEqual(Array.from(m2.actor.net.w), Array.from(m.actor.net.w));
  assert.deepEqual(Array.from(m2.critic.net.w), Array.from(m.critic.net.w));
  assert.deepEqual(Array.from(m2.actor.logStd), Array.from(m.actor.logStd));
  assert.equal(m2.actorAdam.m[3], m.actorAdam.m[3]);
  assert.equal(m2.criticAdam.v[5], m.criticAdam.v[5]);
  assert.equal(m2.updates, m.updates);
});
