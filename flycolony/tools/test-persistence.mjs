// flycolony/tools/test-persistence.mjs — the required save → restart → resume
// test. A child process loads the checkpoint, continues the SAME number of ticks
// and must produce the same state hash as the parent.
//
// Run: node flycolony/tools/test-persistence.mjs

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Simulation } from '../sim/sim.js';
import { resolveConfig } from '../config.js';
import { createFileStore, makeEnvelope, verifyEnvelope } from '../sim/persist.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = process.env.TEMP || os.tmpdir();
const DIR = path.join(TMP, 'opencode', `flycolony-persist-${process.pid}`);
const CKPT = path.join(DIR, 'checkpoints');
const CFG_FILE = path.join(DIR, 'cfg.json');
const EXPECT_FILE = path.join(DIR, 'expect.json');
const STEPS = 40;

await fs.rm(DIR, { recursive: true, force: true });
await fs.mkdir(CKPT, { recursive: true });

let pass = 0, fail = 0;
const results = [];
const check = (name, cond, detail = '') => {
  if (cond) { pass++; results.push(`  ✓ ${name}`); }
  else { fail++; results.push(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

const cfg = resolveConfig('colony', 2, { seed: 20261210 });
cfg.agents.founders = 16;
const sim = new Simulation(cfg, { training: true, record: true });
sim.deterministic = false;

// 1. run a while, so the state is non-trivial (agents moved, brood may exist)
for (let i = 0; i < 300; i++) sim.step(0.05);
const summaryBefore = sim.summary();
check('simulation produced agents', sim.agents.length > 0);
check('simulation produced transitions', sim.rollout.length > 0, `${sim.rollout.length}`);

// 2. save latest + best via the file store (atomic temp+rename inside flycore)
const store = createFileStore(CKPT);
const payload = { ...sim.toJSON({ includePolicy: true }), config: cfg };
const env = await store.save('latest', payload, { score: summaryBefore.score, generation: sim.generation });
await store.save('best', payload, { score: summaryBefore.score, generation: sim.generation });
check('latest checkpoint written', env.checksum.length === 8);
check('checkpoint verifies', verifyEnvelope(env).ok);
const onDisk = JSON.parse(await fs.readFile(path.join(CKPT, 'latest.json'), 'utf8'));
check('checkpoint is atomically readable JSON', onDisk.format === 'flycolony.ckpt' && !!onDisk.payload.agents);
check('checkpoint carries the config', !!onDisk.payload.config && onDisk.payload.config.seed === cfg.seed);
check('checkpoint has RNG state', Number.isFinite(onDisk.payload.rng) && Number.isFinite(onDisk.payload.world.rngState));
check('checkpoint has optimizer state', Array.isArray(onDisk.payload.policy?.opt?.[0]?.m));
check('latest and best listed', (await store.list()).length >= 2);

// 3. parent continues from the saved state
const hashSaved = sim.stateHash();
for (let i = 0; i < STEPS; i++) sim.step(0.05);
const hashParent = sim.stateHash();
const summaryParent = sim.summary();

// 4. child process re-loads the same checkpoint and continues
await fs.writeFile(CFG_FILE, JSON.stringify(cfg));
await fs.writeFile(EXPECT_FILE, JSON.stringify({
  hashSaved, hashParent,
  agents: sim.agents.length,
  score: summaryParent.score,
  seed: summaryParent.time,
}));
const out = execFileSync(process.execPath, [path.join(HERE, 'verify-load.mjs'), CKPT, CFG_FILE, String(STEPS)], {
  encoding: 'utf8',
  cwd: path.resolve(HERE, '..', '..'),
});
const child = JSON.parse(out.trim().split('\n').pop());
check('child process loaded the checkpoint', child.ok === true, JSON.stringify(child.error || ''));
check('hash at load matches parent', child.hash1 === hashSaved, `${child.hash1} vs ${hashSaved}`);
check('hash after 40 resumed ticks matches', child.hash2 === hashParent, `${child.hash2} vs ${hashParent}`);
check('agent count matches', child.agents === sim.agents.length, `${child.agents} vs ${sim.agents.length}`);
check('policy weights survived', JSON.stringify(child.policy) === JSON.stringify(Array.from(sim.policy.getGenome().slice(0, 8))));
check('coordinator weights survived', JSON.stringify(child.coord) === JSON.stringify(Array.from(sim.coordinator.genome.slice(0, 6))));

// 5. corruption is rejected
const corrupt = { ...onDisk, checksum: '00000000' };
check('corrupt checkpoint rejected', !verifyEnvelope(corrupt).ok);

// 6. no earlier output was overwritten (runs are additive) — checkpoint delete
await store.delete('best');
check('delete removes a checkpoint', !(await store.load('best')));

console.log('\nFlycolony persistence test');
console.log(results.join('\n'));
console.log(`\nartifacts: ${path.relative(process.cwd(), DIR)}`);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
