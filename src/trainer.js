import { FlyBrain, GENOME_SIZE } from './brain.js';
import { Walker } from './walker.js';
import { EPISODE_DT } from './levels.js';
import { mulberry32, makeGaussian } from './rng.js';

const brain = new FlyBrain();
const walker = new Walker();
const EMPTY = new Float32Array(0);

// Fixed, precomputed training scenarios per year. Reused every generation so
// the hot loop never allocates and never calls sin/cos for the spider.
const scenarioCache = new Map();

export function scenariosFor(level) {
  let arr = scenarioCache.get(level.key);
  if (arr) return arr;
  const rng = mulberry32(0x9e3779b9 ^ Math.round(level.rate * 100000));
  arr = [];
  for (let k = 0; k < 16; k++) {
    const phase = rng() * Math.PI * 2;
    const psi = (rng() * 2 - 1) * Math.PI;
    arr.push({ psi, phase, seed: k });
  }
  scenarioCache.set(level.key, arr);
  return arr;
}

// One wall clock of walking, scored. Everything is shaped toward
// "get closer to the spider, quickly, without spinning".
export function rollout(genome, level, sc) {
  brain.load(genome);
  brain.reset();
  walker.reset(sc.psi, sc.phase, level);
  const steps = Math.round(level.duration / EPISODE_DT);
  let prev = walker.dist;
  let ret = 0;
  for (let s = 0; s < steps; s++) {
    walker.step(brain, level, EPISODE_DT);
    const d = walker.dist;
    ret += (prev - d) * 6;
    ret += (1 - Math.min(1, d / 2.2)) * 0.02;
    ret -= Math.abs(walker.omega) * 0.003;
    prev = d;
    if (walker.hit) {
      ret += 9 + (1 - walker.t / level.duration) * 4;
      break;
    }
  }
  return { ret, hit: walker.hit, dist: prev, t: walker.t };
}

export function score(genome, level, scenarios) {
  let total = 0;
  let hits = 0;
  for (let i = 0; i < scenarios.length; i++) {
    const r = rollout(genome, level, scenarios[i]);
    total += r.ret;
    if (r.hit) hits++;
  }
  return { ret: total / scenarios.length, hits };
}

// Three unseen spiders. Pass all three and the fly graduates.
export function exam(genome, level, examSeed) {
  const steps = Math.round(level.duration / EPISODE_DT);
  const rng = mulberry32(0x51ed270b ^ (examSeed * 2654435761) ^ level.key.length * 7919);
  let hits = 0;
  const times = [];
  for (let k = 0; k < 3; k++) {
    const phase = rng() * Math.PI * 2;
    const psi = (rng() * 2 - 1) * Math.PI;
    const r = rollout(genome, level, { psi, phase });
    if (r.hit) {
      hits++;
      times.push(r.t);
    }
  }
  return { hits, times };
}

export function randomGenome(seed, scale = 0.45) {
  const g = new Float32Array(GENOME_SIZE);
  const rng = mulberry32(seed);
  const gauss = makeGaussian(rng);
  for (let i = 0; i < g.length; i++) g[i] = gauss() * scale;
  return g;
}

// Antithetic evolution strategies with rank-free normalised advantages.
// Cheap, stable, no gradients, no dependencies.
export class ES {
  constructor(size, seed, opts = {}) {
    this.size = size;
    this.rng = mulberry32(seed);
    this.gauss = makeGaussian(this.rng);
    this.sigma = opts.sigma ?? 0.085;
    this.lr = opts.lr ?? 0.12;
    this.pairs = opts.pairs ?? 6;
    this.mean = new Float32Array(size);
    this.best = new Float32Array(size);
    this.eps = [];
    this.cand = [];
    for (let p = 0; p < this.pairs; p++) {
      this.eps.push(new Float32Array(size));
      this.cand.push(new Float32Array(size));
      this.cand.push(new Float32Array(size));
    }
    this.grad = new Float32Array(size);
    this.bestScore = -Infinity;
    this.gen = 0;
  }

  init(scale = 0.45) {
    for (let i = 0; i < this.size; i++) this.mean[i] = this.gauss() * scale;
    this.best.set(this.mean);
    return this;
  }

  setMean(genome, score) {
    this.mean.set(genome);
    this.best.set(genome);
    this.bestScore = score;
  }

  ask() {
    const { mean, sigma, eps, cand } = this;
    for (let p = 0; p < this.pairs; p++) {
      const e = eps[p];
      const a = cand[p * 2];
      const b = cand[p * 2 + 1];
      for (let j = 0; j < this.size; j++) {
        e[j] = this.gauss();
        a[j] = mean[j] + sigma * e[j];
        b[j] = mean[j] - sigma * e[j];
      }
    }
    return cand;
  }

  tell(scores) {
    const n = scores.length;
    let m = 0;
    for (let i = 0; i < n; i++) m += scores[i];
    m /= n;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const d = scores[i] - m;
      v += d * d;
    }
    const sd = Math.max(Math.sqrt(v / n), 0.5);
    const g = this.grad;
    g.fill(0);
    for (let p = 0; p < this.pairs; p++) {
      const d = (scores[p * 2] - scores[p * 2 + 1]) / sd;
      const e = this.eps[p];
      for (let j = 0; j < this.size; j++) g[j] += d * e[j];
    }
    const step = this.lr / this.pairs;
    for (let j = 0; j < this.size; j++) {
      this.mean[j] = this.mean[j] * 0.9995 + step * g[j];
      if (!Number.isFinite(this.mean[j])) this.mean[j] = 0;
    }
    this.gen++;
  }

  consider(genome, s) {
    if (s > this.bestScore) {
      this.bestScore = s;
      this.best.set(genome);
      return true;
    }
    return false;
  }

  // If the search has wandered away from a good answer, go back and poke
  // around it. Keeps long runs from degrading.
  resetToBest(scale = 0.015) {
    for (let j = 0; j < this.size; j++) this.mean[j] = this.best[j] + this.gauss() * scale;
  }
}

export { EMPTY };
