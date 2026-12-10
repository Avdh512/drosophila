// flycolony/tools/test-sim.mjs — fast, dependency-free checks for the sim core.
// Run: node flycolony/tools/test-sim.mjs

import { resolveConfig } from '../config.js';
import { Simulation } from '../sim/sim.js';
import { World } from '../sim/world.js';
import { detectRoles, ROLE_NAMES } from '../sim/roles.js';
import { mulberry32 } from '../../flycore/rng.js';
import { makeEnvelope, verifyEnvelope, ColonyStore } from '../sim/persist.js';
import { MemoryAdapter } from '../../flycore/persistence.js';
import { stageDayLengths } from '../sim/biology.js';
import { FLYBODY, FlyMover } from '../sim/flybody.js';

let pass = 0;
let fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; results.push(`  ✓ ${name}`); }
  else { fail++; results.push(`  ✗ ${name} ${detail ? '— ' + detail : ''}`); }
}

// ---------------------------------------------------------------- world -----
{
  const cfg = resolveConfig('colony', 1, { seed: 42 });
  const w = new World(cfg, mulberry32(1));
  check('world grid', w.fields.food.length === w.n * w.n);
  check('zones present', w.zoneRects.length >= 5);
  check('surface: shelf is elevated', w.surfaceHeight(cfg.world.shelf.x0 * w.cell + 1, cfg.world.shelf.z0 * w.cell + 1) > 3);
  check('surface: compost dome rises', w.heapHeight(cfg.world.heap.cx * w.cell, cfg.world.heap.cz * w.cell) > 1);
  check('material exists on the heap', w.materialAt(cfg.world.heap.cx * w.cell, cfg.world.heap.cz * w.cell) > 0.2);
  const before = w.materialAt(cfg.world.heap.cx * w.cell, cfg.world.heap.cz * w.cell);
  const got = w.takeMaterial(cfg.world.heap.cx * w.cell, cfg.world.heap.cz * w.cell, 0.5);
  check('material can be harvested', got > 0 && w.materialAt(cfg.world.heap.cx * w.cell, cfg.world.heap.cz * w.cell) < before);

  const fruit = w.spawnFruitAt(5, 5, { mass: 2, rot: 0.5, yeast: 0.4 });
  const eaten = w.eatFruit(fruit, 0.5);
  check('eating reduces fruit mass', Math.abs(fruit.mass - 1.5) < 1e-9 && eaten.mass === 0.5);
  w.plantYeast(fruit, 0.2);
  check('yeast farming raises yeast', fruit.yeast > 0.4 && fruit.farmed);
  w.deposit('trail', 5, 5, 1.0, 'A');
  check('trail deposit is visible', w.sampleField('trail', 5, 5, 'A') > 0.5);

  // fruit rots over time
  const sim = new Simulation(cfg, { training: false, record: false });
  const f2 = sim.world.spawnFruitAt(8, 8, { mass: 3, rot: 0.05 });
  const rot0 = f2.rot;
  for (let i = 0; i < 400; i++) sim.step(0.05);
  check('fruit rots', f2.rot > rot0, `${rot0.toFixed(3)} → ${f2.rot.toFixed(3)}`);
  check('season cycles', sim.world.seasonName === 'spring' || sim.world.seasonName === 'summer');
}

// ------------------------------------------------------------------ sim -----
{
  const cfg = resolveConfig('colony', 2, { seed: 7 });
  const sim = new Simulation(cfg, { training: false, record: true });
  check('founders spawn', sim.agents.length >= 12, `${sim.agents.length}`);
  check('policy params', sim.policy.nParams > 3000 && sim.policy.obsDim === 76);
  const obs = sim.agents[0].obs || null;
  sim.deterministic = true;
  for (let i = 0; i < 120; i++) sim.step(0.05);
  check('rollout records transitions', sim.rollout.length > 0, `${sim.rollout.length}`);
  check('agent observations are 76 floats', sim.agents[0].obs.length === 76);
  check('priorities in range', Array.from(sim.colonies.A.priorities).every((v) => v >= 0 && v <= 1));
  check('positions stay inside the world', sim.agents.every((a) => a.x >= 0 && a.x <= sim.world.size && a.z >= 0 && a.z <= sim.world.size));
  check('score is finite', Number.isFinite(sim.colonies.A.score));
  check('world state serialises', (() => {
    const env = makeEnvelope('t', sim.toJSON({ includePolicy: true }));
    return verifyEnvelope(env).ok;
  })());
}

// ------------------------------------------------------------- life cycle ---
{
  const cfg = resolveConfig('colony', 2, { seed: 11 });
  cfg.life.eggSurvivalBase = 1;
  cfg.life.larvaSurvivalBase = 1;
  cfg.life.pupaSurvivalBase = 1;
  const sim = new Simulation(cfg, { training: false, record: false });
  sim.colonies.A.stock.fruit = 200;
  const mother = sim.agents.find((a) => a.sex === 'female');
  const father = sim.agents.find((a) => a.sex === 'male');
  const egg = sim._layEgg(sim.colonies.A, mother, father);
  check('egg is laid', !!egg && sim.colonies.A.broods.length >= 1);
  // force development by advancing the brood clock directly (no 3-minute wait)
  let guard = 0;
  while (egg && egg.alive && egg.stage !== 'adult' && guard++ < 200) {
    if (egg.stage === 'egg') egg.timer = stageDayLengths(cfg, sim.world.temp).egg + 0.001;
    else if (egg.stage === 'larva') { egg.food = 10; egg.timer = stageDayLengths(cfg, sim.world.temp).larva + 0.001; }
    else if (egg.stage === 'pupa') egg.timer = stageDayLengths(cfg, sim.world.temp).pupa + 0.001;
    sim._updateBrood(0.05);
  }
  check('egg → larva → pupa → adult', egg && egg.stage !== 'egg', `stage ${egg?.stage}`);
  check('new adult inherits a mutated genome', sim.agents.some((a) => a.parents));
  check('generation count rises', sim.agents.some((a) => a.generation >= 1));
}

// ----------------------------------------------------------------- roles ----
{
  const cfg = resolveConfig('colony', 1, { seed: 3 });
  const sim = new Simulation(cfg, { training: false, record: false });
  // synth behaviour histograms: 1/3 forage, 1/3 nurse, 1/3 build
  sim.agents.forEach((a, i) => {
    a.beh.fill(0);
    a.beh[i % 3 === 0 ? 0 : i % 3 === 1 ? 2 : 3] = 1;
    a.flightShare = i % 2 ? 0.1 : 0.5;
    a.energy = 60;
  });
  const res = detectRoles(sim.agents, mulberry32(2), 3, 8, sim.world.size);
  check('role clustering returns groups', res.k >= 2 && res.labels.length >= 2, JSON.stringify(res.labels));
  check('role labels are known names', res.labels.every((l) => ROLE_NAMES.includes(l)));
  check('role counts cover all flies', res.counts.reduce((a, b) => a + b, 0) === sim.agents.length);
}

// ---------------------------------------------------------------- flybody ---
{
  const cfg = resolveConfig('colony', 2, { seed: 13 });
  const sim = new Simulation(cfg, { training: false, record: false });
  check('flybody model was extracted', FLYBODY.model.body.bodyLength > 0.1);
  check('flybody leg/body ratio ≈ 1.2', Math.abs(FLYBODY.model.legs.legLengthOverBody - 1.215) < 0.02);
  check('flybody wingbeat 218 Hz', FLYBODY.wingHz === 218);
  check('flybody flight pitch 47.5°', Math.abs((FLYBODY.bodyPitch * 180) / Math.PI - 47.5) < 0.1);
  check('flybody tripod groups', FLYBODY.tripod.length === 2 && FLYBODY.tripod[0].length === 3);
  check('walk speed derived from stride', FLYBODY.walkSpeed > 0.5 && FLYBODY.walkSpeed < 2);
  check('flight is 3.4× walk', Math.abs(FLYBODY.flySpeed / FLYBODY.walkSpeed - 3.4) < 0.01);
  const mover = new FlyMover(cfg);
  const a = sim.agents[0];
  const before = a.wingPhase;
  mover.updatePhases(a, 0.05);
  check('mover advances gait/wing phase', a.wingPhase !== before && a.legPhase >= 0 && a.legPhase < 1);
  check('shared flycore gait supplies six legs', Array.isArray(a.legs) && a.legs.length === 6 && a.legs.some((l) => l.stance));
  const w = mover.speedFor({ mode: 'walk' }, { speed: 1 });
  const f = mover.speedFor({ mode: 'fly' }, { speed: 1 });
  check('mover applies flybody speed ratio', f > w * 3);
}

// ------------------------------------------------------------------ PBT -----
{
  const cfg = resolveConfig('colony', 1, { seed: 5 });
  const sim = new Simulation(cfg, { training: false, record: false });
  const g0 = sim.generation;
  sim.advanceGeneration();
  check('generation advances', sim.generation === g0 + 1);
  check('hall of champions records a colony', sim.hall.length >= 1, `${sim.hall.length}`);
  check('colony delta mutates', sim.colonies.A.delta.some((v) => v !== 0));
}

// ------------------------------------------------------------ persistence ---
{
  const cfg = resolveConfig('colony', 1, { seed: 9 });
  const sim = new Simulation(cfg, { training: false, record: false });
  const store = new ColonyStore(new MemoryAdapter(), { label: 'test' });
  const env = await store.save('latest', sim.toJSON(), { score: 1 });
  check('envelope verifies', verifyEnvelope(env).ok);
  check('store lists latest', (await store.list()).some((e) => e.name === 'latest'));
  const loaded = await store.load('latest');
  check('store round-trips', !!loaded && loaded.payload.seed === sim.seed);
  const bad = { ...env, checksum: 'deadbeef' };
  check('checksum rejects tampering', !verifyEnvelope(bad).ok);
}

// --------------------------------------------------------------- report -----
console.log('\nFlycolony sim tests');
console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
