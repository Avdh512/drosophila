#!/usr/bin/env node
// flycolony/run.mjs — the headless continuous trainer the colony always needed.
// It is glue only: the simulation, PPO and coordinator are the existing
// flycolony/sim and flycolony/rl modules. flypersist owns save/resume/lock.
//
//   node flycolony/run.mjs --continuous --stage 1
//   node flycolony/run.mjs --episodes 3 --fresh
//   node flypersist/node/supervisor.mjs --name flycolony -- node flycolony/run.mjs --continuous

import path from 'node:path';
import { resolveConfig, CONFIG, stageByKey } from './config.js';
import { Simulation } from './sim/sim.js';
import { NodeStore, REPO_ROOT } from '../flypersist/src/node-store.mjs';
import { configure, register_module } from '../flypersist/src/api.js';
import { acquireLock } from '../flypersist/node/lock.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(`--${name}`);

const continuous = flag('continuous');
const fresh = flag('fresh');
const preset = arg('preset', 'colony');
const startStage = Number(arg('stage', 1));
const maxEpisodes = Number(arg('episodes', continuous ? Infinity : 1));
const episodesPerStage = Number(arg('episodes-per-stage', 8));
const stepsPerTick = Math.max(1, Number(arg('steps-per-tick', 4)));
const maxStage = 6;

const cfg = resolveConfig(preset, startStage, {
  ...(arg('agents') ? { agents: { trainingAgents: Number(arg('agents')), founders: Math.min(Number(arg('agents')), 12) } } : {}),
  ...(arg('episode-steps') ? { rl: { trainingSteps: Number(arg('episode-steps')) } } : {}),
});
const store = await new NodeStore({ root: path.join(REPO_ROOT, 'flypersist') }).init();
configure({ store });
store.setSchema('flycolony', 1);

const lock = await acquireLock('flycolony');
if (!lock.ok) {
  console.error(`[flycolony] ${lock.error}`);
  process.exit(3);
}

const sim = new Simulation(cfg, { training: true, record: true });
let counters = {
  episodes: 0,
  stageEpisodes: 0,
  stage: startStage,
  totalDecisions: 0,
  best: 0,
  history: [],
  seed: cfg.seed,
};

function snapshot() {
  return {
    format: 'flycolony.flypersist/1',
    sim: sim.toJSON(),
    counters,
    savedAt: new Date().toISOString(),
  };
}

function applyState(state) {
  if (!state?.sim) return false;
  sim.loadJSON(state.sim);
  counters = { ...counters, ...(state.counters || {}) };
  return true;
}

function metrics() {
  const s = sim.summary();
  const best = Math.max(counters.best || 0, s.score || 0);
  return {
    score: s.score || 0,
    best,
    stage: counters.stage,
    step: counters.totalDecisions + (sim.decisions || 0),
    episode: counters.episodes,
    generation: s.generation ?? sim.generation,
    season: s.season,
    metric: 'score',
    totalSteps: counters.totalDecisions + (sim.decisions || 0),
    config: { preset, stage: counters.stage, seed: sim.seed },
    curves: {
      score: counters.history.slice(-160).map((h) => ({ step: h.decisions, value: h.score })),
      population: counters.history.slice(-160).map((h) => ({ step: h.decisions, value: h.pop })),
    },
  };
}

const handle = register_module(
  'flycolony',
  1,
  snapshot,
  applyState,
  metrics,
  {
    mode: 'tick',
    step: tick,
    metric: 'score',
    url: '/flycolony/',
    autosaveMs: Number(arg('autosave', 45)) * 1000,
    saveEverySteps: 0,
    milestoneOnStage: true,
  },
);

await handle.init();

if (!fresh) {
  const res = await handle.load();
  if (res?.ok) console.log(`[flycolony] resumed episode ${counters.episodes}, stage ${counters.stage}, decisions ${counters.totalDecisions}`);
  else console.log('[flycolony] no usable checkpoint; starting a fresh colony');
} else {
  console.log('[flycolony] --fresh: starting a fresh colony');
}

// The curriculum stage is part of the resume contract.
if (counters.stage !== startStage) sim.setStage(counters.stage);
counters.stage = Number(counters.stage) || startStage;

let stopping = false;
let lastSave = 0;

async function tick() {
  for (let i = 0; i < stepsPerTick; i++) {
    sim.step(0.2);
    if (sim.episodeDone) break;
  }
  if (!sim.episodeDone) return { steps: stepsPerTick, stage: counters.stage };

  const info = sim.trainUpdate();
  const s = sim.summary();
  counters.episodes++;
  counters.totalDecisions += sim.decisions || 0;
  counters.best = Math.max(counters.best, s.score || 0);
  counters.history.push({
    episode: counters.episodes, decisions: counters.totalDecisions,
    score: s.score || 0, pop: s.pop || 0, generation: sim.generation,
    policyLoss: info?.policy?.loss ?? null,
  });
  if (counters.history.length > 2000) counters.history.shift();

  await handle.log_metric('score', counters.totalDecisions, {
    value: s.score || 0, episode: counters.episodes, stage: counters.stage,
  });
  if (counters.episodes % 5 === 0) {
    console.log(`[flycolony] ep ${counters.episodes} · stage ${counters.stage} · pop ${s.pop} · score ${(s.score || 0).toFixed(1)} · gen ${sim.generation}`);
  }

  let milestone = null;
  counters.stageEpisodes++;
  if (counters.stageEpisodes >= episodesPerStage && counters.stage < maxStage) {
    counters.stage++;
    counters.stageEpisodes = 0;
    sim.setStage(counters.stage, { silent: true });
    milestone = `stage-${counters.stage}`;
    console.log(`[flycolony] curriculum → stage ${counters.stage} (${stageByKey(counters.stage).label})`);
  }

  const nextSeed = (sim.seed + 0x9e3779b1) >>> 0;
  sim.reset({ seed: nextSeed });
  counters.seed = nextSeed;
  await handle.save('episode', { milestone });
  lastSave = Date.now();

  if (counters.episodes >= maxEpisodes) {
    await handle.stop('episode-limit');
    stopping = true;
  }
  return { steps: stepsPerTick, episode: 1, stage: counters.stage, milestone };
}

async function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  console.log(`\n[flycolony] ${reason}: saving…`);
  try { await handle.stop(reason); } catch (e) { console.error(e); }
  await lock.release();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

console.log(`[flycolony] continuous training · preset ${preset} · stage ${startStage} · mode ${continuous ? 'forever' : `${maxEpisodes} episode(s)`}`);
await handle.start_continuous({ autosaveMs: Number(arg('autosave', 45)) * 1000 });

if (!continuous) {
  // start_continuous runs in the background; wait for the episode limit.
  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (stopping || counters.episodes >= maxEpisodes) { clearInterval(timer); resolve(); }
    }, 250);
  });
  await handle.stop('done');
  await lock.release();
  const m = metrics();
  console.log(`[flycolony] done · ${counters.episodes} episodes · best score ${m.best.toFixed(1)} · steps ${m.totalSteps}`);
  process.exit(0);
}

// Continuous: keep the process alive; the runner saves on its own clock.
await new Promise(() => {});
