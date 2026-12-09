import { FlyBrain, GENOME_SIZE } from './brain.js';
import { Walker } from './walker.js';
import { EPISODE_DT } from './levels.js';
import { mulberry32, makeGaussian } from './rng.js';

const GAIT_PRIOR = [0, 0.5, 0.5, 0, 0, 0.5];
// An innate prior, not learning: a tripod gait, a fast stride, and an
// optomotor reflex that steers toward the lit side of the retina. The RL
// search refines it from there.
function seedPrior(mean) {
  const n = mean.length;
  for (let k = 0; k < 6; k++) mean[n - 6 + k] = GAIT_PRIOR[k];
  const RI = 25;
  const OUT = 10;
  for (let j = 0; j < 16; j++) mean[8 * RI + j] = (j - 7.5) * 0.55;
  mean[RI * OUT + 6] = 0.7;
  mean[RI * OUT + 7] = 0.55;
  mean[RI * OUT + 8] = 0;
}

const brain = new FlyBrain();
const walker = new Walker();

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
    if (walker.prey.escaped) {
      ret -= 4;
      break;
    }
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
// A second, genuinely different learner: REINFORCE in policy space.
// Sample a readout from a Gaussian policy, run it, and move the mean along
// (return - baseline) * (sample - mean) / sigma^2. No antithetic pairs, no
// elite selection — just the score-function estimator with a running baseline.
export class Reinforce {
  constructor(size, seed, opts = {}) {
    this.size = size;
    this.rng = mulberry32(seed);
    this.gauss = makeGaussian(this.rng);
    this.sigma = opts.sigma ?? 0.09;
    this.lr = opts.lr ?? 0.006;
    this.n = opts.n ?? 20;
    this.mean = new Float32Array(size);
    this.best = new Float32Array(size);
    this.cand = Array.from({ length: this.n }, () => new Float32Array(size));
    this.eps = Array.from({ length: this.n }, () => new Float32Array(size));
    this.grad = new Float32Array(size);
    this.bestScore = -Infinity;
    this.baseline = 0;
    this.gen = 0;
    this.returns = new Float32Array(this.n);
  }

  init(scale = 0.45) {
    for (let i = 0; i < this.size; i++) this.mean[i] = this.gauss() * scale;
    seedPrior(this.mean);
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
    for (let k = 0; k < this.n; k++) {
      const e = eps[k];
      const c = cand[k];
      for (let j = 0; j < this.size; j++) {
        e[j] = this.gauss();
        c[j] = mean[j] + sigma * e[j];
      }
    }
    return cand;
  }

  tell(scores) {
    const n = scores.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += scores[i];
    const avg = sum / n;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const d = scores[i] - avg;
      v += d * d;
    }
    const sd = Math.max(Math.sqrt(v / n), 0.4);
    const g = this.grad;
    g.fill(0);
    for (let k = 0; k < n; k++) {
      const adv = (scores[k] - this.baseline) / sd;
      this.returns[k] = adv;
      const e = this.eps[k];
      for (let j = 0; j < this.size; j++) g[j] += adv * e[j];
    }
    const step = this.lr / (n * this.sigma);
    for (let j = 0; j < this.size; j++) {
      this.mean[j] += step * g[j];
      if (!Number.isFinite(this.mean[j])) this.mean[j] = 0;
    }
    this.baseline = this.baseline * 0.9 + avg * 0.1;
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

  resetToBest(scale = 0.02) {
    for (let j = 0; j < this.size; j++) this.mean[j] = this.best[j] + this.gauss() * scale;
  }
}

// Cross-entropy method: keep the best few samples each generation and refit a
// diagonal Gaussian. No gradient, no antithetic pairs — elite selection.
export class CEM {
  constructor(size, seed, opts = {}) {
    this.size = size;
    this.rng = mulberry32(seed);
    this.gauss = makeGaussian(this.rng);
    this.sigma = opts.sigma ?? 0.42;
    this.smooth = opts.smooth ?? 0.8;
    this.n = opts.n ?? 20;
    this.elite = opts.elite ?? 3;
    this.mean = new Float32Array(size);
    this.std = new Float32Array(size).fill(this.sigma);
    this.best = new Float32Array(size);
    this.cand = Array.from({ length: this.n }, () => new Float32Array(size));
    this.eps = Array.from({ length: this.n }, () => new Float32Array(size));
    this.scored = Array.from({ length: this.n }, () => 0);
    this.bestScore = -Infinity;
    this.gen = 0;
  }

  init(scale = 0.45) {
    for (let i = 0; i < this.size; i++) this.mean[i] = this.gauss() * scale;
    this.std.fill(this.sigma);
    seedPrior(this.mean);
    this.best.set(this.mean);
    return this;
  }

  setMean(genome, score) {
    this.mean.set(genome);
    this.best.set(genome);
    this.bestScore = score;
  }

  ask() {
    for (let k = 0; k < this.n; k++) {
      const e = this.eps[k];
      const c = this.cand[k];
      for (let j = 0; j < this.size; j++) {
        e[j] = this.gauss();
        c[j] = this.mean[j] + this.std[j] * e[j];
      }
    }
    return this.cand;
  }

  tell(scores) {
    const order = this.scored.map((_, k) => k);
    order.sort((a, b) => scores[b] - scores[a]);
    const elite = order.slice(0, this.elite);
    const nextMean = new Float32Array(this.size);
    for (const k of elite) {
      const c = this.cand[k];
      for (let j = 0; j < this.size; j++) nextMean[j] += c[j];
    }
    for (let j = 0; j < this.size; j++) nextMean[j] /= elite.length;

    const nextStd = new Float32Array(this.size);
    for (const k of elite) {
      const c = this.cand[k];
      for (let j = 0; j < this.size; j++) {
        const d = c[j] - nextMean[j];
        nextStd[j] += d * d;
      }
    }
    for (let j = 0; j < this.size; j++) {
      const s = Math.sqrt(nextStd[j] / elite.length);
      this.mean[j] = this.mean[j] * (1 - this.smooth) + nextMean[j] * this.smooth;
      this.std[j] = Math.max(0.015, this.std[j] * (1 - this.smooth) + s * this.smooth);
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

  resetToBest(scale = 0.03) {
    for (let j = 0; j < this.size; j++) {
      this.mean[j] = this.best[j] + this.gauss() * scale;
      this.std[j] = this.sigma;
    }
  }
}

// Augmented Random Search (V1-t): sample directions, roll out +/- each, and
// move along the top-b directions weighted by their return gap.
export class ARS {
  constructor(size, seed, opts = {}) {
    this.size = size;
    this.rng = mulberry32(seed);
    this.gauss = makeGaussian(this.rng);
    this.sigma = opts.sigma ?? 0.08;
    this.lr = opts.lr ?? 0.02;
    this.pairs = opts.pairs ?? 6;
    this.topB = opts.topB ?? 3;
    this.mean = new Float32Array(size);
    this.best = new Float32Array(size);
    this.delta = Array.from({ length: this.pairs }, () => new Float32Array(size));
    this.cand = [];
    for (let p = 0; p < this.pairs; p++) {
      this.cand.push(new Float32Array(size), new Float32Array(size));
    }
    this.pairScore = new Float32Array(this.pairs);
    this.pairIdx = new Uint8Array(this.pairs);
    this.bestScore = -Infinity;
    this.gen = 0;
  }

  init(scale = 0.45) {
    for (let i = 0; i < this.size; i++) this.mean[i] = this.gauss() * scale;
    seedPrior(this.mean);
    this.best.set(this.mean);
    return this;
  }

  setMean(genome, score) {
    this.mean.set(genome);
    this.best.set(genome);
    this.bestScore = score;
  }

  ask() {
    for (let p = 0; p < this.pairs; p++) {
      const d = this.delta[p];
      const a = this.cand[p * 2];
      const b = this.cand[p * 2 + 1];
      for (let j = 0; j < this.size; j++) {
        d[j] = this.gauss();
        a[j] = this.mean[j] + this.sigma * d[j];
        b[j] = this.mean[j] - this.sigma * d[j];
      }
    }
    return this.cand;
  }

  tell(scores) {
    let meanS = 0;
    for (let i = 0; i < scores.length; i++) meanS += scores[i];
    meanS /= scores.length;
    let varS = 0;
    for (let i = 0; i < scores.length; i++) {
      const d = scores[i] - meanS;
      varS += d * d;
    }
    const sd = Math.max(Math.sqrt(varS / scores.length), 0.5);
    const order = [];
    for (let p = 0; p < this.pairs; p++) {
      this.pairScore[p] = Math.max(scores[p * 2], scores[p * 2 + 1]);
      order.push(p);
    }
    order.sort((a, b) => this.pairScore[b] - this.pairScore[a]);
    const take = Math.min(this.topB, this.pairs);
    const g = new Float32Array(this.size);
    for (let n = 0; n < take; n++) {
      const p = order[n];
      const gap = (scores[p * 2] - scores[p * 2 + 1]) / sd;
      const d = this.delta[p];
      for (let j = 0; j < this.size; j++) g[j] += gap * d[j];
    }
    const step = this.lr / (take * this.sigma);
    for (let j = 0; j < this.size; j++) {
      this.mean[j] += step * g[j];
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

  resetToBest(scale = 0.02) {
    for (let j = 0; j < this.size; j++) this.mean[j] = this.best[j] + this.gauss() * scale;
  }
}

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
    seedPrior(this.mean);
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

