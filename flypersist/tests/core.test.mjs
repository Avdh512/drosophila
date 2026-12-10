import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeStore } from '../src/node-store.mjs';
import { makeEnvelope, verifyEnvelope, checksumOf } from '../src/envelope.js';
import { tempRoot, demoState } from './helpers.mjs';

async function store() {
  const root = await tempRoot('fp-core');
  return { root, s: await new NodeStore({ root }).init() };
}

test('envelope checksum is stable regardless of key order', () => {
  const a = checksumOf({ a: 1, b: [1, 2, { z: 3, y: 4 }] });
  const b = checksumOf({ b: [1, 2, { y: 4, z: 3 }], a: 1 });
  assert.equal(a, b);
  assert.equal(verifyEnvelope(makeEnvelope({ module: 'm', payload: { a: 1 } })).ok, true);
});

test('save latest, overwrite it, and keep a rollback copy', async () => {
  const { s } = await store();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(1), meta: { score: 1, stage: 1, step: 1 } });
  await s.save('m', { payload: demoState(2), meta: { score: 2, stage: 1, step: 2 } });
  const latest = await s.load('m');
  assert.equal(latest.ok, true);
  assert.equal(latest.payload.step, 2);
  const rollback = await s.load('m', { kind: 'rollback' });
  assert.equal(rollback.ok, true);
  assert.equal(rollback.payload.step, 1);
  const list = await s.listCheckpoints('m');
  assert.ok(list.some((c) => c.kind === 'latest'));
  assert.ok(list.some((c) => c.kind === 'rollback'));
});

test('best is a separate slot and best() ranks by the recorded score', async () => {
  const { s } = await store();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(1), meta: { score: 0.2, stage: 1, step: 1 } });
  await s.save('m', { payload: demoState(2), kind: 'best', meta: { score: 0.9, stage: 1, step: 2 } });
  await s.save('m', { payload: demoState(3), meta: { score: 0.4, stage: 1, step: 3 } });
  const best = await s.best('m');
  assert.equal(Number(best.meta.score), 0.9);
  const loaded = await s.load('m', { kind: 'best' });
  assert.equal(loaded.payload.step, 2);
});

test('milestones are never overwritten', async () => {
  const { s } = await store();
  s.setSchema('m', 1);
  const a = await s.save('m', { kind: 'milestone', id: 'stage-1', payload: demoState(10), meta: { stage: 1 } });
  const b = await s.save('m', { kind: 'milestone', id: 'stage-1', payload: demoState(20), meta: { stage: 1 } });
  assert.notEqual(a.summary.key, b.summary.key);
  const list = (await s.listCheckpoints('m')).filter((c) => c.kind === 'milestone');
  assert.equal(list.length, 2);
});

test('rolling autosaves keep only the newest N', async () => {
  const { s } = await store();
  s.keepAutosaves = 3;
  s.setSchema('m', 1);
  for (let i = 0; i < 8; i++) {
    await s.save('m', { kind: 'auto', id: `a${i}`, payload: demoState(i), meta: { step: i } });
  }
  const autos = (await s.listCheckpoints('m')).filter((c) => c.kind === 'auto');
  assert.equal(autos.length, 3);
  assert.equal(autos[0].id, 'a7');
});

test('registry records best/latest/stage/time and accumulates saves', async () => {
  const { s } = await store();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(3), meta: { score: 0.3, stage: 1, step: 3, totalSteps: 3, totalTrainingMs: 1000 } });
  await s.save('m', { payload: demoState(6), meta: { score: 0.7, stage: 2, step: 6, totalSteps: 6, totalTrainingMs: 2500 } });
  const reg = await s.registry();
  const m = reg.find((r) => r.name === 'm');
  assert.equal(m.bestScore, 0.7);
  assert.equal(m.latestScore, 0.7);
  assert.equal(m.stage, 2);
  assert.equal(m.totalSteps, 6);
  assert.equal(m.totalSaves, 2);
  assert.equal(m.totalTrainingMs, 2500);
  assert.ok(m.lastSaved);
});

test('metrics are appended, capped and summarised', async () => {
  const { s } = await store();
  for (let i = 0; i < 30; i++) await s.logMetric('m', 'reward', i, { value: i / 10 });
  const pts = await s.getMetrics('m', 'reward');
  assert.equal(pts.length, 30);
  const summary = await s.metricsSummary('m', 10);
  assert.equal(summary.reward.length, 10);
  const names = await s.listMetricNames('m');
  assert.equal(names[0].name, 'reward');
});

test('files lists checkpoints and artifacts with sizes', async () => {
  const { s } = await store();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(1), meta: { step: 1 } });
  await s.putArtifact('m', 'gallery/a.png', Buffer.from('hello'));
  const f = await s.files('m');
  assert.ok(f.checkpoints.length >= 1);
  assert.equal(f.artifacts[0].path, 'gallery/a.png');
  assert.equal(f.artifacts[0].size, 5);
});

test('export/import round-trips a module backup', async () => {
  const first = await store();
  first.s.setSchema('m', 1);
  await first.s.save('m', { payload: demoState(5), meta: { score: 0.5, step: 5, stage: 1 } });
  await first.s.logMetric('m', 'reward', 5, { value: 0.5 });
  const bundle = await first.s.exportBundle(['m']);
  const second = await store();
  second.s.setSchema('m', 1);
  const r = await second.s.importBundle(bundle);
  assert.ok(r.restored >= 1);
  const loaded = await second.s.load('m');
  assert.equal(loaded.payload.step, 5);
  const pts = await second.s.getMetrics('m', 'reward');
  assert.equal(pts.length, 1);
});
