#!/usr/bin/env node
// flycolony/tools/train.mjs — headless multi-agent RL training.
//
//   node tools/train.mjs                        # resume from checkpoints/latest
//   node tools/train.mjs --fresh --iterations 60
//   node tools/train.mjs --stage 2 --iterations 40
//   node tools/train.mjs --eval-only
//
// Every run gets a fresh runs/<timestamp>/ folder: config, env, metrics,
// learning-curve.png/svg, hall of champions, report.md. Checkpoints are written
// atomically to checkpoints/ (latest, best, and per-generation milestones).

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Simulation } from '../sim/sim.js';
import { resolveConfig, configSignature, VERSION } from '../config.js';
import { createFileStore, statsCSV, rolesCSV, buildReport } from '../sim/persist.js';
import { writeChart, chartSVG } from './png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// ---------------------------------------------------------------- args ------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = /^\d+(\.\d+)?$/.test(next) ? Number(next) : next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const opts = {
  stage: args.stage ?? null,
  iterations: args.iterations ?? 30,
  agents: args.agents ?? null,
  steps: args.steps ?? null,
  seed: args.seed ?? null,
  preset: args.preset ?? 'training',
  fresh: !!args.fresh,
  resume: args.resume ?? null,
  evalEvery: args['eval-every'] ?? 5,
  evalRuns: args['eval-runs'] ?? 3,
  evalSeconds: args['eval-seconds'] ?? 240,
  quiet: !!args.quiet,
  noPersist: !!args['no-persist'],
  evalOnly: !!args['eval-only'],
  saveEvery: args['save-every'] ?? 2,
  lr: args.lr ?? null,
  entropy: args.entropy ?? null,
  hidden: args.hidden ?? null,
};

const overrides = {};
if (opts.agents) overrides.agents = { founders: Math.max(12, Math.round(opts.agents)), trainingAgents: opts.agents, maxAgents: Math.max(400, opts.agents * 12) };
if (opts.steps) overrides.rl = { trainingSteps: opts.steps };
if (opts.lr) overrides.rl = { ...(overrides.rl || {}), lr: opts.lr };
if (opts.entropy != null) overrides.rl = { ...(overrides.rl || {}), entropy: opts.entropy };
if (opts.hidden) overrides.rl = { ...(overrides.rl || {}), hidden: opts.hidden };
if (opts.seed) overrides.seed = Number(opts.seed);

const cfg = resolveConfig(opts.preset, opts.stage ?? 1, overrides);
if (args['auto-advance']) cfg.curriculum.autoAdvance = true;
const sim = new Simulation(cfg, { training: true, record: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_DIR = path.join(ROOT, cfg.persistence.runsDir, stamp);
const CKPT_DIR = path.join(ROOT, cfg.persistence.checkpointDir);
const store = createFileStore(CKPT_DIR);

await fs.mkdir(RUN_DIR, { recursive: true });
await fs.mkdir(path.join(RUN_DIR, 'checkpoints'), { recursive: true });
await fs.mkdir(path.join(RUN_DIR, 'graphs'), { recursive: true });

const log = (...a) => { if (!opts.quiet) console.log(...a); };
log(`\n🪰 Flycolony training — stage ${cfg.stageKey}, ${opts.iterations} iterations`);
log(`   seed ${cfg.seed} · ${cfg.agents.trainingAgents ?? cfg.agents.founders} founders · ${cfg.rl.trainingSteps} decisions/episode`);
log(`   run: ${path.relative(ROOT, RUN_DIR)}`);

const envInfo = {
  at: new Date().toISOString(),
  node: process.version,
  platform: `${os.platform()} ${os.release()} ${os.arch()}`,
  cpus: os.cpus().length,
  cpu: os.cpus()[0]?.model,
  memoryGB: Math.round(os.totalmem() / 1024 / 1024 / 1024),
  version: VERSION,
  configSignature: configSignature(cfg),
  config: cfg,
};
await fs.writeFile(path.join(RUN_DIR, 'env.json'), JSON.stringify(envInfo, null, 2));
await fs.writeFile(path.join(RUN_DIR, 'config.json'), JSON.stringify(cfg, null, 2));
await fs.writeFile(path.join(RUN_DIR, 'seed.txt'), String(cfg.seed));
await fs.writeFile(
  path.join(RUN_DIR, 'README.txt'),
  `Flycolony run ${stamp}\nseed ${cfg.seed}\nstage ${cfg.stageKey}\n` +
    `resume with: node flycolony/tools/train.mjs --resume ${path.relative(path.join(ROOT, cfg.persistence.checkpointDir), path.join(RUN_DIR, 'checkpoints', 'latest'))}\n`,
);

// -------------------------------------------------------------- resume ------

let resumed = null;
let bestScore = -Infinity;
const history = [];
const evals = [];
const roleHistory = [];
const learning = { harvest: [], pop: [], score: [], energy: [] };
const startedAt = Date.now();

async function tryResume() {
  const name = opts.resume || 'latest';
  const env = await store.load(name);
  if (!env) return null;
  if (!sim.loadJSON(env.payload)) return null;
  // CLI stage wins over the checkpoint's stage (curriculum training)
  const wanted = opts.stage ?? env.payload.stage ?? sim.cfg.stageKey;
  sim.setStage(wanted, { silent: true });
  resumed = { name, at: env.savedAt, meta: env.meta };
  if (env.meta?.score > bestScore) bestScore = env.meta.score;
  return resumed;
}

if (!opts.fresh) {
  const r = await tryResume().catch(() => null);
  if (r) {
    log(`   resumed ${r.name} from ${r.at} (score ${r.meta?.score ?? '—'}, generation ${r.meta?.generation ?? '—'})`);
  } else {
    log('   no checkpoint found — starting fresh');
  }
}

// ------------------------------------------------------------- checkpoint ---

async function checkpoint(name, extra = {}) {
  if (opts.noPersist) return null;
  const payload = { ...sim.toJSON({ includePolicy: true }), config: cfg };
  const meta = {
    score: Math.round((sim.summary().score || 0) * 10) / 10,
    population: sim.summary().pop,
    generation: sim.generation,
    stage: cfg.stageKey,
    stageLabel: cfg.stageLabel,
    seed: sim.seed,
    iteration: history.length,
    ...extra,
  };
  const env = await store.save(name, payload, meta);
  if (name === 'latest' || name.startsWith('stage') || name.startsWith('gen')) {
    await fs.writeFile(path.join(RUN_DIR, 'checkpoints', `${name}.json`), JSON.stringify(env));
  }
  return env;
}

// ------------------------------------------------------------------- eval ---

async function evaluate(label, seconds = opts.evalSeconds) {
  const wasDet = sim.deterministic;
  const wasRecord = sim.record;
  sim.deterministic = true;
  sim.record = false;
  const rows = [];
  for (let k = 0; k < opts.evalRuns; k++) {
    const seed = (sim.seed ^ 0x777) + k * 131;
    sim.reset({ seed, stage: cfg.stage });
    const limit = Math.floor(seconds / 0.05);
    let ticks = 0;
    while (!sim.episodeDone && ticks < limit) {
      sim.step(0.05);
      ticks++;
    }
    const s = sim.summary();
    rows.push({
      seed,
      harvest: s.foodGathered,
      delivered: s.foodDelivered,
      pop: s.pop,
      adults: s.alive,
      brood: s.brood,
      avgEnergy: s.avgEnergy,
      score: s.score,
      births: s.births,
      deaths: s.deaths,
      structures: s.structures,
      tech: s.tech,
      seconds: s.time,
      roles: sim.roleState.counts.slice(),
    });
  }
  sim.deterministic = wasDet;
  sim.record = wasRecord;
  const avg = {};
  for (const k of ['harvest', 'delivered', 'pop', 'adults', 'brood', 'avgEnergy', 'score', 'births', 'deaths', 'structures', 'tech']) {
    avg[k] = rows.reduce((a, r) => a + (r[k] || 0), 0) / rows.length;
  }
  avg.roles = sim.roleState.counts.slice();
  avg.generation = sim.generation;
  avg.stage = cfg.stageKey;
  avg.at = new Date().toISOString();
  avg.label = label;
  avg.runs = rows;
  evals.push(avg);
  roleHistory.push({ generation: sim.generation, at: avg.at, counts: avg.roles.slice() });
  learning.harvest.push({ x: history.length, v: avg.harvest });
  learning.pop.push({ x: history.length, v: avg.pop });
  learning.score.push({ x: history.length, v: avg.score });
  learning.energy.push({ x: history.length, v: avg.avgEnergy });
  await fs.writeFile(path.join(RUN_DIR, 'evals.json'), JSON.stringify(evals, null, 2));
  log(`   eval ${String(label).padEnd(16)} harvest ${avg.harvest.toFixed(1).padStart(6)}  pop ${avg.pop.toFixed(0).padStart(4)}  adults ${avg.adults.toFixed(0).padStart(3)}  brood ${avg.brood.toFixed(0).padStart(3)}  energy ${avg.avgEnergy.toFixed(0).padStart(3)}  score ${avg.score.toFixed(0)}`);
  return avg;
}

// --------------------------------------------------------------- training ---

if (opts.evalOnly) {
  await evaluate('baseline', opts.evalSeconds);
  await evaluate('latest', opts.evalSeconds);
  await finish(true);
} else {
  await train();
}

async function train() {
  const iters = Math.max(1, opts.iterations | 0);
  const t0 = Date.now();
  let lastEvalScore = -Infinity;
  let stall = 0;
  let lastStageIter = 0;
  let stageHits = 0;

  if (!resumed) await evaluate('gen1', opts.evalSeconds);
  await checkpoint(`stage_${cfg.stage.id}_start`);

  for (let i = 0; i < iters; i++) {
    const seed = (sim.seed + 1 + i * 977) >>> 0;
    sim.reset({ seed, stage: cfg.stage });
    const limit = Math.max(2000, Math.ceil((cfg.rl.trainingSteps / cfg.agents.decisionHz / 0.05) * 1.4));
    let ticks = 0;
    while (!sim.episodeDone && ticks < limit) {
      sim.step(0.05);
      ticks++;
    }
    const before = sim.summary();
    const upd = sim.trainUpdate();
    const after = sim.summary();
    const row = {
      iter: i + 1,
      generation: sim.generation,
      seed,
      ticks,
      simSeconds: +(after.time || 0).toFixed(2),
      harvest: +(before.foodGathered + before.foodDelivered).toFixed(2),
      eaten: +before.foodGathered.toFixed(2),
      delivered: +before.foodDelivered.toFixed(2),
      pop: before.pop,
      adults: before.alive,
      brood: before.brood,
      avgEnergy: +before.avgEnergy.toFixed(1),
      score: +before.score.toFixed(1),
      births: before.births,
      deaths: before.deaths,
      policyLoss: upd.policy ? +upd.policy.policyLoss.toFixed(4) : null,
      valueLoss: upd.policy ? +upd.policy.valueLoss.toFixed(4) : null,
      entropy: upd.policy ? +upd.policy.entropy.toFixed(3) : null,
      approxKL: upd.policy ? +upd.policy.approxKL.toFixed(4) : null,
      samples: upd.policy ? upd.policy.samples : 0,
      elapsed: +((Date.now() - t0) / 1000).toFixed(1),
    };
    history.push(row);
    await fs.appendFile(path.join(RUN_DIR, 'metrics.jsonl'), JSON.stringify(row) + '\n');

    // PBT / hall of champions every 4 iterations (episodes are short)
    if ((i + 1) % 4 === 0) {
      sim.advanceGeneration();
      await checkpoint(`gen_${String(sim.generation).padStart(4, '0')}`);
    }

    const s = sim.summary();
    if (s.score > bestScore) {
      bestScore = s.score;
      await checkpoint('best', { reason: 'colony score' });
    }

    if ((i + 1) % opts.saveEvery === 0 || i === iters - 1) {
      await checkpoint('latest');
    }

    if ((i + 1) % opts.evalEvery === 0 || i === iters - 1) {
      const ev = await evaluate(`iter ${i + 1}`);
      if (ev.score > lastEvalScore + 1) { stall = 0; lastEvalScore = ev.score; } else stall++;
      // curriculum auto-advance (recorded, not silent)
      const next = cfg.curriculum.stages.find((st) => st.id === cfg.stage.id + 1);
      const threshold = cfg.curriculum.advanceScore[cfg.stage.id - 1] ?? 1e9;
      if (ev.score >= threshold) stageHits++;
      else stageHits = 0;
      const enoughIters = i + 1 - lastStageIter >= (cfg.curriculum.minStageIterations ?? 12);
      if (cfg.curriculum.autoAdvance && next && enoughIters && stageHits >= (cfg.curriculum.confirmEvals ?? 2)) {
        cfg.stage = next;
        sim.setStage(next, { silent: false });
        sim.episodeSeconds = (cfg.rl.trainingSteps / cfg.agents.decisionHz) * (next.id >= 2 ? 2 : 1);
        await checkpoint(`stage_${next.id}_gen_${String(sim.generation).padStart(4, '0')}`, { reason: 'curriculum advance' });
        log(`   ★ curriculum advanced to stage ${next.id}: ${next.label}`);
        lastStageIter = i + 1;
        stageHits = 0;
      }
      await checkpoint('latest');
    }

    if ((i + 1) % 10 === 0 || i === 0) {
      log(`   iter ${String(i + 1).padStart(3)}  harvest ${row.harvest.toFixed(1).padStart(6)}  energy ${row.avgEnergy.toFixed(0).padStart(3)}  pop ${row.pop.toFixed(0).padStart(3)}  score ${row.score.toFixed(0).padStart(4)}  H ${row.entropy?.toFixed(2) ?? '—'}  ${row.elapsed}s`);
    }
  }

  await fs.writeFile(path.join(RUN_DIR, 'history.json'), JSON.stringify(history, null, 2));
  await finish(false);
}

async function finish(fromEvalOnly) {
  if (!evals.length) await evaluate('final', opts.evalSeconds);
  if (evals.length === 1) await evaluate('final', opts.evalSeconds);
  const seconds = (Date.now() - startedAt) / 1000;
  const hall = sim.hall;
  await fs.writeFile(path.join(RUN_DIR, 'hall.json'), JSON.stringify(hall, null, 2));
  await fs.writeFile(path.join(RUN_DIR, 'roles.csv'), rolesCSV(roleHistory));
  await fs.writeFile(path.join(RUN_DIR, 'stats.csv'), statsCSV(sim.stats));
  await fs.writeFile(path.join(RUN_DIR, 'events.json'), JSON.stringify(sim.events.items, null, 2));

  const series = [
    { label: 'harvest', values: learning.harvest.map((p) => p.v) },
    { label: 'population', values: learning.pop.map((p) => p.v) },
    { label: 'colony score', values: learning.score.map((p) => p.v) },
    { label: 'mean energy', values: learning.energy.map((p) => p.v) },
  ];
  if (series[0].values.length > 1) {
    await writeChart(path.join(RUN_DIR, 'graphs', 'learning-curve.png'), series, {
      title: `Flycolony learning curves — ${cfg.stageLabel}`,
    });
    await fs.writeFile(
      path.join(RUN_DIR, 'graphs', 'learning-curve.svg'),
      chartSVG(series, { title: `Flycolony learning curves — ${cfg.stageLabel}` }),
    );
  }

  const report = buildReport({
    meta: {
      seed: sim.seed,
      stage: cfg.stageKey,
      stageLabel: cfg.stageLabel,
      startedAt: new Date(startedAt).toISOString(),
      hardware: `${os.cpus().length}× ${os.cpus()[0]?.model || 'CPU'} · ${Math.round(os.totalmem() / 1024 ** 3)} GB · ${os.platform()}`,
    },
    evals,
    hall,
    events: sim.events.items,
    stats: sim.stats,
    roles: roleHistory,
    training: {
      iterations: history.length,
      seconds,
      samples: history.reduce((a, r) => a + (r.samples || 0), 0),
      entropy: history[history.length - 1]?.entropy,
      note: fromEvalOnly ? 'evaluation-only run' : '',
    },
  });
  await fs.writeFile(path.join(RUN_DIR, 'report.md'), report);
  await checkpoint('latest');
  await checkpoint(`stage_${cfg.stage.id}_final`);

  const first = evals[0];
  const last = evals[evals.length - 1];
  log(`\n✅ run complete in ${seconds.toFixed(1)} s`);
  log(`   ${path.relative(ROOT, RUN_DIR)}/`);
  log(`   first harvest ${first.harvest.toFixed(1)} → latest ${last.harvest.toFixed(1)} | population ${first.pop.toFixed(0)} → ${last.pop.toFixed(0)} | score ${first.score.toFixed(0)} → ${last.score.toFixed(0)}`);
  log(`   checkpoints: latest, best${bestScore > -Infinity ? ` (score ${bestScore.toFixed(0)})` : ''}, per-generation milestones`);
  if (resumed) log(`   resumed from ${resumed.name} @ ${resumed.at}`);
}
