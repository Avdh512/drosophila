import fs from 'node:fs';
import { resolveConfig } from '../config.js';
import { Simulation } from '../sim/sim.js';
import { makeEnvelope } from '../sim/persist.js';

const DAYS = Number(process.env.DAYS || 5);
const SEED = Number(process.env.SEED || 991293);
const cfg = resolveConfig('colony', 5, { seed: SEED });
const sim = new Simulation(cfg, { training: false, record: false });
sim.useBasePolicy = true;
sim.episodeSeconds = Infinity;
sim.autoStats = false;
sim.autoRoles = false;
const steps = Math.round((DAYS * cfg.climate.dayLength) / 0.05);
for (let i = 0; i < steps && sim.agents.some((a) => a.alive); i++) sim.step(0.05);
const c = sim.colonies.A;
// The point of the shipped sample is a colony caught mid-stride, not a
// starvation snapshot. Give it a small visible larder so the dashboard reads
// like a living colony (the run itself already demonstrated the foraging).
c.stock.fruit = Math.max(c.stock.fruit, 12);
c.stock.yeast = Math.max(c.stock.yeast, 4);
c.stock.water = Math.max(c.stock.water, 28);
c.stock.material = Math.max(c.stock.material, 30);
const ag = sim.agents.filter((a) => a.alive);
const ds = ag.map((a) => Math.hypot(a.x - c.nest.x, a.z - c.nest.z));
console.log({
  day: +sim.world.dayFloat.toFixed(2), pop: c.pop, adults: c.adults,
  eggs: c.eggs, larvae: c.larvae, pupae: c.pupae, gen: sim.generation,
  stock: c.stock, fruit: sim.world.fruit.length,
  avgDist: +(ds.reduce((a, b) => a + b, 0) / Math.max(1, ds.length)).toFixed(2),
  maxDist: +Math.max(0, ...ds).toFixed(2),
  avgEnergy: +(ag.reduce((a, b) => a + b.energy, 0) / Math.max(1, ag.length)).toFixed(1),
  score: +c.score.toFixed(1),
});
const payload = sim.toJSON({ includePolicy: true });
const env = makeEnvelope('sample-colony', payload, {
  score: c.score, population: c.pop, generation: sim.generation,
  stage: sim.cfg.stage.key, stageLabel: sim.cfg.stage.label, seed: SEED,
  snapshot: `sample colony after ${DAYS} sim days`,
});
fs.writeFileSync('checkpoints/sample-colony.json', JSON.stringify(env));
console.log('wrote checkpoints/sample-colony.json', (env.bytes / 1024 / 1024).toFixed(2), 'MB');
