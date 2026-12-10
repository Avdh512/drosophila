// flymaze/tests/smoke.test.mjs — headless checks for the maze, hub, four
// starting sides, the RL simulation and the checkpoint/resume path.
// Run: node --test flymaze/tests/smoke.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';

import { resolveConfig, PRESETS } from '../config.js';
import { generateMaze, mazeLayoutJSON } from '../world/maze.js';
import { Simulation } from '../sim.js';
import { rankFlies, fitnessOf } from '../evolution.js';
import { CheckpointManager, FileAdapter, verifyEnvelope } from '../../flycore/persistence.js';

function cfgFor(preset = 'training') {
  const cfg = resolveConfig(preset);
  cfg.fly.count = 4;
  cfg.evolution.population = 4;
  return cfg;
}

test('default run is four flies, reinforcement learning, with a hub', () => {
  const cfg = cfgFor();
  assert.equal(cfg.fly.count, 4);
  assert.equal(cfg.mode, 'rl');
  assert.ok(cfg.maze.hubRadius > 0);
  assert.ok(cfg.maze.levels >= 3);
});

test('maze generation is deterministic and every preset is connected', () => {
  for (const key of Object.keys(PRESETS)) {
    const cfg = cfgFor(key);
    const a = generateMaze(cfg);
    const b = generateMaze(cfg);
    assert.equal(a.width, b.width);
    assert.equal(a.depth, b.depth);
    assert.deepEqual(a.start.cell, b.start.cell);
    assert.deepEqual(a.hub.cell, b.hub.cell);
    assert.deepEqual(Array.from(a.wallW), Array.from(b.wallW));
    assert.equal(a.starts.length, 4, `${key} should have four sides`);
    assert.ok(a.starts.every((s) => s.level === 0), 'all starts on one floor');

    const hubIdx = a.idx(a.hub.cell[2], a.hub.cell[0], a.hub.cell[1]);
    assert.ok(a.hubDist[hubIdx] >= 0, `${key} hub must be reachable`);
    for (const st of a.starts) {
      const idx = a.idx(st.cell[2], st.cell[0], st.cell[1]);
      assert.ok(a.hubDist[idx] >= 0, `${key} start must smell the hub`);
      assert.ok(a.dist[idx] >= 0, `${key} start must reach the exit`);
    }
    assert.ok(a.dist[hubIdx] >= 0, `${key} hub must reach the exit`);
    assert.ok(a.shafts.length >= a.levels - 1, `${key} every floor gap needs a shaft`);
    // maze layout export stays compact and serialisable
    const json = JSON.stringify(mazeLayoutJSON(a));
    assert.ok(json.length > 100);
    assert.equal(JSON.parse(json).hub.length, 3);
  }
});

test('four flies gather at the middle and earn the hub reward', () => {
  const cfg = cfgFor('training');
  const maze = generateMaze(cfg);
  const sim = new Simulation(maze, cfg, { mode: 'rl' });
  assert.equal(sim.flies.length, 4);
  assert.ok(sim.flies.every((f) => !f.hubReached));
  for (let i = 0; i < 60 * 40; i++) sim.step(1 / 60);
  assert.ok(sim.hubState.count >= 1, 'at least one fly should find the central beacon');
  for (const f of sim.flies) {
    if (f.hubReached) {
      assert.ok(f.fitness >= cfg.evolution.hubReward, 'hub reward is in the fitness');
      break;
    }
  }
});

test('snapshot restores generation, RNG, danger and fly positions', () => {
  const cfg = cfgFor('training');
  const maze = generateMaze(cfg);
  const a = new Simulation(maze, cfg, { mode: 'rl' });
  for (let i = 0; i < 900; i++) a.step(1 / 60);
  a.danger[7] = 1.23;
  const snap = a.snapshot();
  const b = new Simulation(maze, cfg, { mode: 'rl', resume: snap });
  assert.equal(b.generation, a.generation);
  assert.equal(b.episodeCounter, a.episodeCounter);
  assert.ok(Math.abs(b.genTime - a.genTime) < 1e-6);
  assert.equal(b.rng.state, a.rng.state);
  assert.ok(Math.abs(b.danger[7] - 1.23) < 1e-4);
  for (let i = 0; i < a.flies.length; i++) {
    const p = a.flies[i].body.pos;
    const q = b.flies[i].body.pos;
    assert.ok(Math.abs(p.x - q.x) < 1e-4 && Math.abs(p.y - q.y) < 1e-4 && Math.abs(p.z - q.z) < 1e-4);
  }
  const ranked = rankFlies(a.flies);
  assert.ok(fitnessOf(ranked[0], cfg) >= 0);
});

test('checkpoints are atomic, checksummed and survive a restart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flymaze-ckpt-'));
  const adapter = new FileAdapter(dir);
  const mgr = new CheckpointManager(adapter, { prefix: 'ckpt/' });
  const payload = { generation: 7, flies: [{ x: 1, y: 2, z: 3 }], danger: [0, 1, 2] };
  await mgr.save('latest', payload, { reason: 'test' });
  await mgr.save('gen_7', payload, { reason: 'milestone' });

  const files = await fs.readdir(dir);
  const ckptDir = await fs.readdir(path.join(dir, 'ckpt'));
  assert.ok(ckptDir.includes('latest.json'));
  assert.ok(!ckptDir.some((f) => f.endsWith('.tmp')), 'temp file must be renamed');
  assert.ok(files.includes('ckpt'));

  const restarted = new CheckpointManager(new FileAdapter(dir), { prefix: 'ckpt/' });
  const env = await restarted.latest();
  assert.ok(env);
  assert.deepEqual(env.payload, payload);
  assert.equal(verifyEnvelope(env).ok, true);
  const milestones = await restarted.list();
  assert.ok(milestones.some((m) => m.name === 'gen_7'));
  const best = await restarted.load('best');
  assert.equal(best, null);
  await fs.rm(dir, { recursive: true, force: true });
});
