import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeStore } from '../src/node-store.mjs';
import { registerMigration, clearMigrationsForTests, migrateEnvelope, makeEnvelope } from '../src/envelope.js';
import { demoState, tempRoot } from './helpers.mjs';

test('an older checkpoint is migrated on load', async () => {
  clearMigrationsForTests();
  const root = await tempRoot('fp-migrate');
  const s = await new NodeStore({ root }).init();

  // Write a v1 checkpoint (the target is v1 at save time).
  s.setSchema('m', 1);
  await s.save('m', { payload: { ...demoState(3), legacy: true }, meta: { step: 3, score: 0.3 } });

  // The code moves to v2; a migration turns the old payload into the new shape.
  registerMigration('m', 1, (payload) => ({
    payload: { ...payload, migrated: true, weights: [...payload.weights, 0.4] },
  }));
  s.setSchema('m', 2);

  const res = await s.load('m');
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.migrated, 1);
  assert.equal(res.payload.migrated, true);
  assert.equal(res.payload.weights.length, 4);
  assert.equal(res.env.schemaVersion, 2);
});

test('a checkpoint with no migration path fails clearly and falls back', async () => {
  clearMigrationsForTests();
  const root = await tempRoot('fp-migrate2');
  const s = await new NodeStore({ root }).init();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(1), meta: { step: 1 } });
  await s.save('m', { payload: demoState(2), kind: 'milestone', id: 'm2', meta: { step: 2 } });

  // Target 3 with no 1->2 / 2->3 path.
  s.setSchema('m', 3);
  const res = await s.load('m');
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('no migration path')));

  // The pure helper gives the same honest message.
  const env = makeEnvelope({ module: 'm', schemaVersion: 1, payload: { a: 1 } });
  const m = migrateEnvelope(env, 2, { module: 'm' });
  assert.equal(m.ok, false);
  assert.match(m.error, /no migration path/);
});
