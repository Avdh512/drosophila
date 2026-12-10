import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { NodeStore } from '../src/node-store.mjs';
import { demoState, tempRoot } from './helpers.mjs';

test('corrupt latest falls back to the previous good rollback', async () => {
  const root = await tempRoot('fp-corrupt');
  const s = await new NodeStore({ root }).init();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(1), meta: { step: 1, score: 0.1 } });
  await s.save('m', { payload: demoState(2), meta: { step: 2, score: 0.2 } });

  const file = s.ckptFile('m', 'latest', 'main');
  const raw = await fs.readFile(file, 'utf8');
  const env = JSON.parse(raw);

  // Bad checksum (simulates a flipped byte in the stored payload).
  env.payload.step = 9999;
  await fs.writeFile(file, JSON.stringify(env), 'utf8');

  const res = await s.load('m');
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.payload.step, 1, 'rollback payload was used');
  assert.ok(res.fellBack, 'reported the fallback');
  assert.ok(res.errors.some((e) => e.includes('checksum')));

  // Unreadable JSON must also fall back, not throw.
  await fs.writeFile(file, '{ not json', 'utf8');
  const res2 = await s.load('m');
  assert.equal(res2.ok, true);
  assert.equal(res2.payload.step, 1);
});

test('a crash during a save leaves the previous latest intact', async () => {
  const root = await tempRoot('fp-crash');
  const s = await new NodeStore({ root }).init();
  s.setSchema('m', 1);
  await s.save('m', { payload: demoState(4), meta: { step: 4, score: 0.4 } });

  s.failAfterTemp = true;
  s.failAfterTempMatch = 'latest';
  await assert.rejects(
    () => s.save('m', { payload: demoState(5), meta: { step: 5, score: 0.5 } }),
    /simulated crash/,
  );
  s.failAfterTemp = false;
  s.failAfterTempMatch = null;

  const res = await s.load('m');
  assert.equal(res.ok, true);
  assert.equal(res.payload.step, 4);

  const list = await s.listCheckpoints('m');
  assert.ok(list.every((c) => !c.id.includes('.tmp')));
  const dir = s.ckptFile('m', 'latest', 'main').replace(/main\.json$/, '');
  const files = await fs.readdir(dir);
  assert.ok(files.some((f) => f.includes('.tmp')), 'the torn temp file may remain, but it is ignored');
});
