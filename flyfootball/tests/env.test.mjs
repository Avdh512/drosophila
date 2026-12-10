// flyfootball/tests/env.test.mjs — parallel API shape, observations, rewards,
// solo stage, scripted bot and episode termination.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, withOverrides } from '../config.js';
import { FlyFootballEnv } from '../src/env/flyfootball_env.js';
import { observationSize, globalStateSize } from '../src/core/observation.js';
import { scriptedTeamActions } from '../src/env/scripted_bot.js';

const cfg = withOverrides(CONFIG, {});

test('12v12 parallel env has the documented observation and state sizes', () => {
  const env = new FlyFootballEnv(cfg, { stage: 3, teamSize: 12, opponents: 12, maxDecisions: 40, seed: 10 });
  const out = env.reset({ seed: 10 });
  assert.equal(out.obs.length, 24);
  assert.equal(out.obs[0].length, 172);
  assert.equal(out.obs[0].length, observationSize(cfg));
  assert.equal(out.state.length, globalStateSize(cfg));
  assert.deepEqual(env.trainIndices, Array.from({ length: 12 }, (_, i) => i));
  assert.equal(out.agentIds.length, 24);
});

test('stepping returns finite rewards and terminates at maxDecisions', () => {
  const env = new FlyFootballEnv(cfg, { stage: 3, teamSize: 12, opponents: 12, maxDecisions: 8, seed: 11 });
  env.reset({ seed: 11 });
  let out;
  for (let i = 0; i < 8; i++) {
    const acts = env.trainIndices.map(() => Float32Array.from({ length: 9 }, () => Math.random() * 2 - 1));
    out = env.step(acts);
    for (const r of out.rewards) assert.ok(Number.isFinite(r), 'finite reward');
    assert.ok(out.obs.every((o) => o.every((v) => Number.isFinite(v))), 'finite obs');
  }
  assert.equal(out.done, true);
});

test('scripted bot chases and moves the ball', () => {
  const env = new FlyFootballEnv(cfg, { stage: 3, teamSize: 12, opponents: 12, maxDecisions: 600, seed: 12 });
  env.reset({ seed: 12 });
  const z0 = env.match.ball.pos.z;
  let travel = 0;
  for (let i = 0; i < 600 && !env.match.done; i++) {
    const out = env.step(env.trainIndices.map(() => new Float32Array(9)));
    travel = Math.abs(env.match.ball.pos.z - z0) + Math.abs(env.match.ball.pos.x);
    if (travel > 1.2) break;
  }
  assert.ok(travel > 1.2, `bot should move the ball (travel ${travel})`);
  assert.ok(env.match.events.some((e) => e.type === 'kick'));
});

test('scripted team returns one 9-d action per fly', () => {
  const env = new FlyFootballEnv(cfg, { stage: 3, teamSize: 3, opponents: 3, seed: 13 });
  env.reset({ seed: 13 });
  const acts = scriptedTeamActions(env.match, 1, 0.6, () => 0.5);
  assert.equal(acts.length, 3);
  for (const a of acts) {
    assert.equal(a.length, 9);
    for (const v of a) assert.ok(v >= -1.001 && v <= 1.001);
  }
});

test('solo stage spawns one fly near the ball and the goal', () => {
  const env = new FlyFootballEnv(cfg, { stage: 1, teamSize: 1, opponents: 0, maxDecisions: 60, seed: 14 });
  const out = env.reset({ seed: 14 });
  assert.equal(env.match.flies.length, 1);
  assert.equal(out.obs.length, 1);
  assert.ok(env.match.ball.pos.z > 20, 'solo ball near the goal');
  const step = env.step([new Float32Array([1, 0, 0, 0, 0, 0, 0, 0, 0])]);
  assert.equal(step.obs.length, 1);
  assert.ok(Number.isFinite(step.rewards[0]));
});

test('a replay snapshot contains frames and a score', () => {
  const env = new FlyFootballEnv(cfg, { stage: 3, teamSize: 12, opponents: 12, maxDecisions: 40, seed: 15, record: true });
  env.reset({ seed: 15 });
  for (let i = 0; i < 10; i++) env.step(env.trainIndices.map(() => new Float32Array(9)));
  const replay = env.replayMeta();
  assert.equal(replay.format, 'flyfootball.replay');
  assert.equal(replay.frames.length, 11);
  assert.equal(replay.frames[0].flies.length, 24);
  assert.ok(Array.isArray(replay.score));
  assert.ok(replay.events.length >= 1);
});
