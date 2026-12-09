// The training loop. Lives in a worker so the render thread never stutters.
// Every fly runs its own evolution-strategy policy search against a fixed
// spiking brain; only the 156-number readout is rewritten.

import { ES, score, exam, scenariosFor } from './trainer.js';
import { LEVELS } from './levels.js';
import { GENOME_SIZE } from './brain.js';
import { mulberry32 } from './rng.js';

const NAMES = ['Dart', 'Nib', 'Vex', 'Mote', 'Pip', 'Zuzu'];
const MAX_LEVEL = LEVELS.length - 1;

let flies = [];
let paused = false;
let roundsPerSec = 5;
let running = false;
let seedBase = 1;
let roundCount = 0;
let lastReport = 0;
let rateMark = { t: 0, n: 0 };
let gensPerSec = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

self.onmessage = (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'init') boot(m);
  else if (m.type === 'pause') paused = !!m.value;
  else if (m.type === 'speed') roundsPerSec = m.value;
};

function boot(m) {
  seedBase = m.seed || 1;
  flies = [];
  const saved = m.saved && Array.isArray(m.saved.flies) ? m.saved.flies : [];
  for (let i = 0; i < 6; i++) flies.push(makeFly(i, saved[i]));
  running = true;
  roundCount = 0;
  rateMark = { t: performance.now(), n: 0 };
  post(true);
  loop();
}

function makeFly(i, saved) {
  const seed = (seedBase + i * 7919 + (saved?.cohort || 0) * 104729) >>> 0;
  const es = new ES(GENOME_SIZE, seed, { pairs: 6, lr: 0.12, sigma: 0.085 });
  const f = {
    id: i,
    name: NAMES[i],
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
    lastImprove: 0,
    status: 'learning',
    alumniAt: 0,
    totalGrads: 0,
    prevLevel: -1,
    examPhase: (i * 13) % 30,
  };

  if (saved && Array.isArray(saved.weights) && saved.weights.length === GENOME_SIZE) {
    f.level = clampInt(saved.level, 0, MAX_LEVEL);
    f.gen = Math.max(0, saved.gen | 0);
    f.cohort = Math.max(0, saved.cohort | 0);
    f.totalGrads = Math.max(0, saved.grads | 0);
    f.name = typeof saved.name === 'string' ? saved.name : NAMES[i];
    es.setMean(Float32Array.from(saved.weights), Number.isFinite(saved.best) ? saved.best : -1e9);
  } else {
    es.init(0.55);
  }
  f.es.bestScore = Number.isFinite(saved?.best) ? saved.best : -1e9;
  return f;
}

function clampInt(v, lo, hi) {
  v = v | 0;
  return v < lo ? lo : v > hi ? hi : v;
}

// one generation for one fly
function advance(f) {
  const level = LEVELS[f.level];
  const train = scenariosFor(level); // 16 fixed starts
  const cands = f.es.ask();
  const scores = new Float32Array(cands.length);
  const g = f.gen;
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

  // held-out-from-this-generation check, used for the curve and for early exam
  const evalSc = [train[(g + 3) % 16], train[(g + 11) % 16]];
  const m = score(f.es.mean, level, evalSc);
  f.ret = m.ret;
  f.catchRate = f.catchRate * 0.82 + (m.hits / 2) * 0.18;
  if (f.es.consider(f.es.mean, m.ret)) {
    f.best = m.ret;
    f.lastImprove = f.gen;
  }
  f.curve.push(Math.round(m.ret * 10) / 10);
  if (f.curve.length > 220) f.curve.shift();

  if (f.levelGen % 30 === 0 && f.ret < f.es.bestScore * 0.55) f.es.resetToBest();

  if (f.levelGen >= 90 && (f.levelGen - f.examPhase) % 30 === 0) {
    const e = exam(f.es.best, level, f.id * 10007 + f.gen * 13 + f.cohort * 7);
    f.examHits = e.hits;
    if (e.hits === 3) graduate(f, e);
  }

  f.status =
    f.levelGen > 90 && f.catchRate < 0.22 && f.levelGen - f.lastImprove > 60 ? 'struggling' : 'learning';
}

function graduate(f, e) {
  const done = f.level;
  f.totalGrads++;
  const best = e.times && e.times.length ? Math.min(...e.times) : 0;
  post(0, {
    type: 'event',
    kind: 'graduate',
    id: f.id,
    name: f.name,
    level: done,
    levelName: LEVELS[done].name,
    gen: f.gen,
    time: best,
    cohort: f.cohort,
  });

  if (done >= MAX_LEVEL) {
    f.status = 'alumni';
    f.alumniAt = performance.now();
    f.curve = [];
    post(0);
    return;
  }

  f.level = done + 1;
  f.levelGen = 0;
  f.curve = [];
  f.catchRate = 0;
  f.examHits = 0;
  f.lastImprove = 0;
  f.ret = 0;
  // keep the brain, start the new year from what already walks
  f.es.bestScore = -1e9;
  f.es.best.set(f.es.mean);
  f.status = 'learning';
  post(0);
}

function enroll(f) {
  const nextCohort = f.cohort + 1;
  const seed = (seedBase + f.id * 7919 + nextCohort * 104729 + Date.now()) >>> 0;
  const es = new ES(GENOME_SIZE, seed, { pairs: 6, lr: 0.12, sigma: 0.085 });
  es.init(0.55);
  f.es = es;
  f.cohort = nextCohort;
  f.level = 0;
  f.gen = 0;
  f.levelGen = 0;
  f.curve = [];
  f.ret = 0;
  f.best = -Infinity;
  f.catchRate = 0;
  f.examHits = 0;
  f.lastImprove = 0;
  f.status = 'learning';
  f.alumniAt = 0;
  post(0, { type: 'event', kind: 'enroll', id: f.id, name: f.name, cohort: nextCohort });
}

async function loop() {
  while (running) {
    if (paused) {
      await sleep(180);
      continue;
    }
    const t0 = performance.now();
    for (const f of flies) {
      if (f.status === 'alumni') {
        if (f.alumniAt && performance.now() - f.alumniAt > 14000) enroll(f);
      } else {
        advance(f);
      }
    }
    roundCount++;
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
  const payload = {
    type: 'progress',
    t: now,
    gensPerSec: Math.round(gensPerSec * 10) / 10,
    flies: flies.map((f) => ({
      id: f.id,
      name: f.name,
      level: f.level,
      gen: f.gen,
      cohort: f.cohort,
      status: f.status,
      ret: f.ret,
      best: f.best,
      catchRate: f.catchRate,
      examHits: f.examHits,
      grads: f.totalGrads,
      curve: f.curve,
      weights: f.es.mean,
    })),
  };
  self.postMessage(payload);
  if (extra) self.postMessage(extra);
}
