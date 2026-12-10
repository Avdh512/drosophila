// flycolony/tools/verify-load.mjs — child process for test-persistence.mjs.
// Usage: node verify-load.mjs <checkpointDir> <cfgJson> <steps>
// Prints one JSON line with the state hash before/after continued stepping.

import fs from 'node:fs/promises';
import { Simulation } from '../sim/sim.js';
import { createFileStore } from '../sim/persist.js';

const [dir, cfgFile, stepsArg] = process.argv.slice(2);
const cfg = JSON.parse(await fs.readFile(cfgFile, 'utf8'));
const steps = Number(stepsArg || 40);
const store = createFileStore(dir);
const env = await store.load('latest');
if (!env) {
  console.log(JSON.stringify({ ok: false, error: 'no latest checkpoint' }));
  process.exit(2);
}
const sim = new Simulation(cfg, { training: true, record: true });
sim.deterministic = false;
const loaded = sim.loadJSON(env.payload);
if (!loaded) {
  console.log(JSON.stringify({ ok: false, error: 'loadJSON failed' }));
  process.exit(3);
}
const hash1 = sim.stateHash();
for (let i = 0; i < steps; i++) sim.step(0.05);
const hash2 = sim.stateHash();
console.log(JSON.stringify({
  ok: true,
  hash1,
  hash2,
  summary: sim.summary(),
  agents: sim.agents.length,
  policy: Array.from(sim.policy.getGenome().slice(0, 8)),
  coord: Array.from(sim.coordinator.genome.slice(0, 6)),
}));
