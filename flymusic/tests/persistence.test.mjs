// Save → restart → resume test. This is the mandatory persistence proof.
// Run: node --test flymusic/tests/persistence.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { NodeFileAdapter } from '../persistence/adapters.js';
import { CheckpointManager } from '../persistence/checkpointManager.js';
import { createLearningState, makeCheckpoint, verifyCheckpoint } from '../persistence/checkpointSchema.js';

const config = {
  version: '1.0.0',
  music: { key: 'C', scale: 'majorPentatonic', tempo: 92 },
  learning: { autosaveEveryEpisodes: 50 },
};

function makeState(episode = 12, stage = 2) {
  const state = createLearningState({
    config,
    seed: 123456,
    band: [
      { id: 'pipa', name: 'Pipa', role: 'lead', color: '#e0705a', accessory: 'beanie', personality: { rhythm: 0.6, creativity: 0.8, nervousness: 0.2, focus: 0.7 } },
      { id: 'momo', name: 'Momo', role: 'strummer', color: '#6f9fe0', accessory: 'bandana', personality: { rhythm: 0.7, creativity: 0.5, nervousness: 0.3, focus: 0.6 } },
    ],
  });
  state.globalEpisode = episode;
  state.stage = stage;
  state.bestScore = 0.71;
  state.stageScores[1] = 0.71;
  state.rng.state = 987654321;
  state.band[0].stages[1] = {
    agent: { type: 'cem', mean: [0.1, -0.2, 0.3, 0.4, 0.5, 0.6], sigma: [0.2, 0.2, 0.1, 0.1, 0.1, 0.1], best: 0.71, history: [0.1, 0.2, 0.3, 0.5, 0.71] },
    attempts: 73,
    passes: 3,
    first: { score: 0.08, notes: [60, 62] },
    last: { score: 0.78, notes: [60, 64, 67] },
    curve: [{ attempt: 1, score: 0.08 }, { attempt: 73, score: 0.78 }],
  };
  state.band[1].stages[1] = {
    agent: { type: 'q', table: { 'target:60': { '0:0': 0.4, '1:3': 0.8 } }, epsilon: 0.2 },
    attempts: 41,
    passes: 1,
    curve: [{ attempt: 1, score: 0.2 }, { attempt: 41, score: 0.66 }],
  };
  state.history.push({ episode, stage, score: 0.71, at: '2026-12-10T10:00:00.000Z' });
  return state;
}

test('save a checkpoint, restart, resume and verify exact state', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flymusic-resume-'));
  try {
    const state = makeState(137, 3);
    const adapter1 = new NodeFileAdapter(path.join(dir, 'checkpoints'));
    const mgr1 = new CheckpointManager(adapter1, { onLog: () => {} });
    const report = await mgr1.save(state, { kind: 'stage-pass', milestone: 'stage_3', score: 0.81 });
    assert.equal(report.name, 'latest.ckpt');
    assert.ok(report.best, 'first save becomes best');
    assert.equal(report.milestone, 'stage_3.ckpt');

    // the temp file is gone; three real files exist
    const files = await fs.readdir(path.join(dir, 'checkpoints'));
    assert.deepEqual(files.sort(), ['best.ckpt', 'latest.ckpt', 'stage_3.ckpt']);
    assert.ok(!files.some((f) => f.includes('.tmp')));

    // "restart": brand-new adapter + manager, as if the process died
    const adapter2 = new NodeFileAdapter(path.join(dir, 'checkpoints'));
    const mgr2 = new CheckpointManager(adapter2, { onLog: () => {} });
    const env = await mgr2.loadLatest();
    assert.equal(env.meta.kind, 'stage-pass');
    assert.equal(env.state.stage, 3);
    assert.equal(env.state.globalEpisode, 137);
    assert.equal(env.state.rng.state, 987654321);
    assert.deepEqual(env.state.band[0].stages[1].agent.mean, [0.1, -0.2, 0.3, 0.4, 0.5, 0.6]);
    assert.deepEqual(env.state.band[1].stages[1].agent.table['target:60'], { '0:0': 0.4, '1:3': 0.8 });
    // exact round-trip (timestamps in state are strings already)
    assert.deepEqual(env.state, JSON.parse(JSON.stringify(state)));
    assert.equal(mgr2.bestScore, 0.81);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('best.ckpt only moves forward; stop leaves latest intact', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flymusic-best-'));
  try {
    const adapter = new NodeFileAdapter(path.join(dir, 'checkpoints'));
    const mgr = new CheckpointManager(adapter, { onLog: () => {} });
    await mgr.save(makeState(10, 1), { score: 0.9 });
    const best1 = await mgr.load('best.ckpt');
    assert.equal(best1.meta.score, 0.9);

    await mgr.save(makeState(11, 1), { score: 0.4 });
    const best2 = await mgr.load('best.ckpt');
    assert.equal(best2.meta.score, 0.9, 'lower score must not overwrite best');
    const latest = await mgr.loadLatest();
    assert.equal(latest.state.globalEpisode, 11);

    await mgr.save(makeState(12, 1), { score: 0.95 });
    const best3 = await mgr.load('best.ckpt');
    assert.equal(best3.meta.score, 0.95);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('permanent stage and song milestones are never overwritten', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flymusic-milestone-'));
  try {
    const adapter = new NodeFileAdapter(path.join(dir, 'checkpoints'));
    const mgr = new CheckpointManager(adapter, { onLog: () => {} });
    await mgr.save(makeState(5, 2), { milestone: 'stage_2', score: 0.5 });
    const first = JSON.parse(await fs.readFile(path.join(dir, 'checkpoints', 'stage_2.ckpt'), 'utf8'));
    assert.equal(first.state.globalEpisode, 5);

    const rep = await mgr.save(makeState(99, 2), { milestone: 'stage_2', score: 0.99 });
    assert.equal(rep.milestone, null);
    assert.equal(rep.milestoneSkipped, 'stage_2.ckpt');
    const second = JSON.parse(await fs.readFile(path.join(dir, 'checkpoints', 'stage_2.ckpt'), 'utf8'));
    assert.equal(second.state.globalEpisode, 5, 'stage_2 keeps the first pass');

    await mgr.save(makeState(100, 7), { milestone: 'song_0007_4412', score: 0.8 });
    assert.ok(await adapter.has('song_0007_4412.ckpt'));
    const list = await mgr.list();
    assert.ok(list.some((c) => c.name === 'song_0007_4412.ckpt'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a crash mid-write cannot corrupt the previous latest checkpoint', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flymusic-crash-'));
  try {
    const adapter = new NodeFileAdapter(path.join(dir, 'checkpoints'));
    const mgr = new CheckpointManager(adapter, { onLog: () => {} });
    await mgr.save(makeState(7, 1), { score: 0.4 });
    // simulate a torn temp file from a killed process
    await fs.writeFile(path.join(dir, 'checkpoints', 'latest.ckpt.tmp-999-dead'), '{"format":"flymusic.ckpt"');
    const env = await mgr.loadLatest();
    assert.equal(env.state.globalEpisode, 7);
    const files = await fs.readdir(path.join(dir, 'checkpoints'));
    assert.ok(files.some((f) => f.includes('.tmp-')), 'the temp file is ignored by the manager');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('checksum detects a corrupted checkpoint', () => {
  const env = makeCheckpoint({ hello: 'world', nested: { n: 2 } }, { name: 'x.ckpt' });
  assert.equal(verifyCheckpoint(env).ok, true);
  env.state.hello = 'tampered';
  const v = verifyCheckpoint(env);
  assert.equal(v.ok, false);
  assert.match(v.error, /checksum/);
});
