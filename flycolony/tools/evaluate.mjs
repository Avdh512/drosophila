#!/usr/bin/env node
// flycolony/tools/evaluate.mjs — deterministic multi-stage evaluation of a
// checkpoint. Useful for "generation 1 vs generation N" tables and for checking
// whether a policy transfers to a harder curriculum stage.
//
//   node flycolony/tools/evaluate.mjs --checkpoint latest
//   node flycolony/tools/evaluate.mjs --checkpoint stage_2_trained --stages 2,3,4,5,6 --runs 3 --seconds 180

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Simulation } from '../sim/sim.js';
import { resolveConfig, stageByKey } from '../config.js';
import { createFileStore } from '../sim/persist.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const checkpoint = arg('checkpoint', 'latest');
const stages = arg('stages', '1,2,3,4,5,6').split(',').map(Number);
const runs = Number(arg('runs', 2));
const seconds = Number(arg('seconds', 150));
const seedBase = Number(arg('seed', 4242));

const store = createFileStore(path.join(ROOT, 'checkpoints'));
const env = await store.load(checkpoint);
if (!env) {
  console.error(`no checkpoint "${checkpoint}" in checkpoints/`);
  process.exit(2);
}
const cfg = resolveConfig('colony', 1, {});
const sim = new Simulation(cfg, { training: false, record: false });
sim.loadJSON(env.payload);
console.log(`# checkpoint ${checkpoint} · ${env.savedAt} · gen ${env.meta?.generation ?? '—'} · score ${env.meta?.score ?? '—'}`);
console.log(`\n| stage | seed | pop | adults | brood | harvest | energy | score | structures | tech | births | deaths |`);
console.log(`|---|---|---|---|---|---|---|---|---|---|---|---|`);
for (const st of stages) {
  sim.setStage(st, { silent: true });
  sim.episodeSeconds = Infinity;
  sim.deterministic = true;
  sim.record = false;
  const rows = [];
  for (let k = 0; k < runs; k++) {
    const seed = seedBase + k * 101 + st * 7;
    sim.reset({ seed, stage: st });
    const limit = Math.floor(seconds / 0.05);
    let ticks = 0;
    while (!sim.episodeDone && ticks < limit) {
      sim.step(0.05);
      ticks++;
    }
    const s = sim.summary();
    rows.push(s);
    console.log(`| ${st} | ${seed} | ${s.pop} | ${s.alive} | ${s.brood} | ${s.foodGathered.toFixed(1)} | ${s.avgEnergy.toFixed(0)} | ${s.score.toFixed(0)} | ${s.structures} | ${s.tech} | ${s.births} | ${s.deaths} |`);
  }
  const avg = (k) => (rows.reduce((a, r) => a + (r[k] || 0), 0) / rows.length).toFixed(1);
  console.log(`| **${st} avg** | | ${avg('pop')} | ${avg('alive')} | ${avg('brood')} | ${avg('foodGathered')} | ${avg('avgEnergy')} | ${avg('score')} | ${avg('structures')} | ${avg('tech')} | ${avg('births')} | ${avg('deaths')} |`);
}
const outDir = path.join(ROOT, 'runs', `eval-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'README.txt'), `checkpoint ${checkpoint}\nstages ${stages.join(',')}\nseconds ${seconds}\nruns ${runs}\n`);
console.log(`\nwritten: ${path.relative(ROOT, outDir)}/`);
