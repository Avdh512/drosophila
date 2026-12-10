// The training loop. Lives in a worker so the render thread never stutters.
// Two flies, two different reinforcement-learning algorithms, training against
// a fixed spiking brain. Only the 156-number readout is rewritten.

import { ES, Reinforce, CEM, ARS, score, exam, scenariosFor } from './trainer.js';
import { LEVELS } from './levels.js';
import { GENOME_SIZE } from './brain.js';

const FLIES = [
  { name: 'Ada', algo: 'es', label: 'Evolution Strategies' },
  { name: 'Rex', algo: 'pg', label: 'REINFORCE' },
  { name: 'Nova', algo: 'cem', label: 'Cross-Entropy Method' },
  { name: 'Ash', algo: 'ars', label: 'Augmented Random Search' },
];
const MAX_LEVEL = LEVELS.length - 1;

let flies = [];
let paused = false;
let roundsPerSec = 5;
let running = false;
let seedBase = 1;
let lastReport = 0;
let rateMark = { t: 0, n: 0 };
let gensPerSec = 0;
let runToken = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

self.onmessage = (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'init') boot(m);
  else if (m.type === 'pause') paused = !!m.value;
  else if (m.type === 'speed') roundsPerSec = m.value;
};

function boot(m) {
  running = false;
  runToken++;
  seedBase = m.seed || 1;
  flies = [];
  const saved = m.saved && Array.isArray(m.saved.flies) ? m.saved.flies : [];
  for (let i = 0; i < FLIES.length; i++) flies.push(makeFly(i, saved[i]));
  running = true;
  rateMark = { t: performance.now(), n: 0 };
  post(true);
  loop();
}

function makeFly(i, saved) {
  const cfg = FLIES[i];
  const seed = (seedBase + i * 7919 + (saved?.cohort || 0) * 104729) >>> 0;
  const Opt = { es: ES, pg: Reinforce, cem: CEM, ars: ARS }[cfg.algo] || ES;
  const opts = {
    es: { pairs: 6, lr: 0.12, sigma: 0.085 },
    pg: { n: 12, lr: 0.006, sigma: 0.09 },
    cem: { n: 20, elite: 4, sigma: 0.42 },
    ars: { pairs: 6, lr: 0.02, sigma: 0.08 },
  }[cfg.algo] || {};
  const es = new Opt(GENOME_SIZE, seed, opts);
  const f = {
    id: i,
    name: cfg.name,
    algo: cfg.algo,
    algoLabel: cfg.label,
    level: 0,
    gen: 0,
    levelGen: 0,
    cohort: 0,
    es,
    curve: [],
    ret: 0,
    best: -Infinity,
    catchRate: 0,
    examHits: 0,
    untilExam: 90,
    lastImprove: 0,
    status: 'learning',
    alumni: false,
    examPhase: (i * 13) % 30,
  };

  if (saved && Array.isArray(saved.weights) && saved.weights.length === GENOME_SIZE) {
    f.level = clampInt(saved.level, 0, MAX_LEVEL);
    f.gen = Math.max(0, saved.gen | 0);
    f.cohort = Math.max(0, saved.cohort | 0);
    es.setMean(Float32Array.from(saved.weights), Number.isFinite(saved.best) ? saved.best : -1e9);
    if (saved.alumni) {
      f.alumni = true;
      f.level = MAX_LEVEL;
      f.status = 'alumni';
    }
  } else {
    es.init(0.55);
  }
  f.levelGen = f.gen;
  return f;
}

function clampInt(v, lo, hi) {
  v = v | 0;
  return v < lo ? lo : v > hi ? hi : v;
}

// one generation for one fly
function advance(f) {
  const level = LEVELS[f.level];
  const train = scenariosFor(level);
  const cands = f.es.ask();
  const scores = new Float32Array(cands.length);
  const g = f.levelGen;
  for (let c = 0; c < cands.length; c++) {
    const sc = [
      train[(g + c) % 16],
      train[(g + c + 5) % 16],
      train[(g + c + 9) % 16],
      train[(g + c + 13) % 16],
    ];
    scores[c] = score(cands[c], level, sc).ret;
  }
  f.es.tell(scores);
  f.gen++;
  f.levelGen++;

  const evalSc = [train[(g + 3) % 16], train[(g + 11) % 16]];
  const m = score(f.es.mean, level, evalSc);
  f.ret = m.ret;
  f.catchRate = f.catchRate * 0.82 + (m.hits / 2) * 0.18;
  if (f.es.consider(f.es.mean, m.ret)) {
    f.best = m.ret;
    f.lastImprove = f.levelGen;
  }
  f.curve.push(Math.round(m.ret * 10) / 10);
  if (f.curve.length > 220) f.curve.shift();

  if (f.levelGen % 30 === 0 && f.ret < f.es.bestScore * 0.55) f.es.resetToBest();

  if (!f.alumni && f.levelGen >= 90 && (f.levelGen - f.examPhase) % 30 === 0) {
    const e = exam(f.es.best, level, f.id * 10007 + f.gen * 13 + f.cohort * 7);
    f.examHits = e.hits;
    if (e.hits === 3) graduate(f, e);
  }

  let nextG = Math.max(90, f.levelGen + 1);
  while ((nextG - f.examPhase) % 30 !== 0) nextG++;
  f.untilExam = nextG - f.levelGen;

  f.status =
    f.alumni
      ? 'alumni'
      : f.levelGen > 90 && f.catchRate < 0.22 && f.levelGen - f.lastImprove > 60
        ? 'struggling'
        : 'learning';
}

function graduate(f, e) {
  const done = f.level;
  const best = e.times && e.times.length ? Math.min(...e.times) : 0;

  if (done >= MAX_LEVEL) {
    f.alumni = true;
    f.status = 'alumni';
    f.levelGen = 0;
    f.curve = [];
    post(0, {
      type: 'event',
      kind: 'alumni',
      id: f.id,
      name: f.name,
      levelName: LEVELS[done].name,
      time: best,
    });
    return;
  }

  post(0, {
    type: 'event',
    kind: 'graduate',
    id: f.id,
    name: f.name,
    level: done,
    levelName: LEVELS[done].name,
    gen: f.gen,
    time: best,
  });

  f.level = done + 1;
  f.levelGen = 0;
  f.curve = [];
  f.catchRate = 0;
  f.examHits = 0;
  f.lastImprove = 0;
  f.ret = 0;
  f.es.bestScore = -1e9;
  f.es.best.set(f.es.mean);
  f.status = 'learning';
}

async function loop() {
  const token = ++runToken;
  running = true;
  while (running && token === runToken) {
    if (paused) {
      await sleep(160);
      continue;
    }
    const t0 = performance.now();
    for (const f of flies) advance(f);
    rateMark.n++;
    const now = performance.now();
    if (now - rateMark.t > 1000) {
      gensPerSec = (rateMark.n * 1000) / (now - rateMark.t);
      rateMark = { t: now, n: 0 };
    }
    if (now - lastReport > 110) post();

    const target = roundsPerSec > 0 ? 1000 / roundsPerSec : 0;
    const spent = performance.now() - t0;
    await sleep(Math.max(0, Math.min(500, target - spent)));
  }
}

function post(force = false, extra = null) {
  const now = performance.now();
  if (!force && !extra && now - lastReport < 100) return;
  lastReport = now;
  self.postMessage({
    type: 'progress',
    t: now,
    gensPerSec: Math.round(gensPerSec * 10) / 10,
    flies: flies.map((f) => ({
      id: f.id,
      name: f.name,
      algo: f.algo,
      algoLabel: f.algoLabel,
      level: f.level,
      gen: f.gen,
      cohort: f.cohort,
      status: f.status,
      alumni: f.alumni,
      ret: f.ret,
      best: f.best,
      catchRate: f.catchRate,
      examHits: f.examHits,
      untilExam: f.untilExam,
      curve: f.curve,
      weights: f.es.mean,
      bestWeights: f.es.best,
      bestScore: Number.isFinite(f.es.bestScore) ? f.es.bestScore : null,
    })),
  });
  if (extra) self.postMessage(extra);
}
