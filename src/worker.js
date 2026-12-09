// The training loop. Lives in a worker so the render thread never stutters.
// Two flies race through four years of school; the first to finish wins the
// match. Every fly runs its own evolution-strategy policy search against a
// fixed spiking brain; only the 156-number readout is rewritten.

import { ES, score, exam, scenariosFor } from './trainer.js';
import { LEVELS } from './levels.js';
import { GENOME_SIZE } from './brain.js';

const NAMES = ['Dart', 'Nib'];
const MAX_LEVEL = LEVELS.length - 1;

let flies = [];
let paused = false;
let roundsPerSec = 5;
let running = false;
let seedBase = 1;
let match = 1;
let matchOver = false;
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
  else if (m.type === 'newMatch') newMatch();
};

function boot(m) {
  seedBase = m.seed || 1;
  flies = [];
  const saved = m.saved && Array.isArray(m.saved.flies) ? m.saved.flies : [];
  for (let i = 0; i < NAMES.length; i++) flies.push(makeFly(i, saved[i]));
  running = true;
  matchOver = false;
  match = 1;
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
    yearsWon: 0,
    series: 0,
    examPhase: (i * 13) % 30,
  };

  if (saved && Array.isArray(saved.weights) && saved.weights.length === GENOME_SIZE) {
    f.level = clampInt(saved.level, 0, MAX_LEVEL);
    f.gen = Math.max(0, saved.gen | 0);
    f.cohort = Math.max(0, saved.cohort | 0);
    f.yearsWon = Math.min(3, Math.max(0, saved.yearsWon | 0));
    f.series = Math.max(0, saved.series | 0);
    if (typeof saved.name === 'string') f.name = saved.name;
    es.setMean(Float32Array.from(saved.weights), Number.isFinite(saved.best) ? saved.best : -1e9);
  } else {
    es.init(0.55);
  }
  f.es.bestScore = Number.isFinite(saved?.best) ? saved.best : -1e9;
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

  if (f.levelGen >= 90 && (f.levelGen - f.examPhase) % 30 === 0) {
    const e = exam(f.es.best, level, f.id * 10007 + f.gen * 13 + f.cohort * 7);
    f.examHits = e.hits;
    if (e.hits === 3) graduate(f, e);
  }

  let nextG = Math.max(90, f.levelGen + 1);
  while ((nextG - f.examPhase) % 30 !== 0) nextG++;
  f.untilExam = nextG - f.levelGen;

  f.status =
    f.levelGen > 90 && f.catchRate < 0.22 && f.levelGen - f.lastImprove > 60
      ? 'struggling'
      : 'learning';
}

function graduate(f, e) {
  const done = f.level;
  const best = e.times && e.times.length ? Math.min(...e.times) : 0;
  f.yearsWon++;
  post(0, {
    type: 'event',
    kind: 'graduate',
    id: f.id,
    name: f.name,
    level: done,
    levelName: LEVELS[done].name,
    years: f.yearsWon,
    gen: f.gen,
    time: best,
  });

  if (done >= MAX_LEVEL) {
    win(f);
    return;
  }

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
  post(0);
}

function win(f) {
  matchOver = true;
  f.series++;
  f.status = 'winner';
  post(0, {
    type: 'event',
    kind: 'win',
    id: f.id,
    name: f.name,
    match,
    years: f.yearsWon,
    series: f.series,
  });
}

function newMatch() {
  match++;
  matchOver = false;
  for (const f of flies) {
    const seed = (seedBase + f.id * 7919 + match * 104729 + Date.now()) >>> 0;
    f.es = new ES(GENOME_SIZE, seed, { pairs: 6, lr: 0.12, sigma: 0.085 });
    f.es.init(0.55);
    f.level = 0;
    f.gen = 0;
    f.levelGen = 0;
    f.curve = [];
    f.ret = 0;
    f.best = -Infinity;
    f.catchRate = 0;
    f.examHits = 0;
    f.lastImprove = 0;
    f.yearsWon = 0;
    f.status = 'learning';
    f.cohort = match;
  }
  post(0, { type: 'event', kind: 'newMatch', match });
}

async function loop() {
  while (running) {
    if (paused || matchOver) {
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
    match,
    matchOver,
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
      untilExam: f.untilExam,
      yearsWon: f.yearsWon,
      series: f.series,
      curve: f.curve,
      weights: f.es.mean,
    })),
  });
  if (extra) self.postMessage(extra);
}
