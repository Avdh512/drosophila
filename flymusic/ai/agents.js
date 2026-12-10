// flymusic/ai/agents.js — small, honest, serialisable learning agents.
//
// Stage choices:
//   1  CEM   continuous motor parameters (landing/contact/pluck)
//   2  Q     discrete string+fret choice (48 actions)
//   3  1+1ES timing bias/jitter, a continuous timing skill
//   4  CEM   strum angle/speed/pressure
//   5  Q + imitation buffer (learn from the sheet, then correct mistakes)
//   6  CEM   cooperative latency/level per fly
//   7  CEM   composition preference genes, scored by musical rules
//
// Everything can be JSON.stringify'd; checkpoints contain the exact state.

import { makeGaussian, mulberry32, pick } from '../../flycore/rng.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / a.length);
};

function randn(rng) {
  return makeGaussian(rng)();
}

export class CEMAgent {
  constructor(opts = {}) {
    this.type = 'cem';
    this.dim = opts.dim ?? 4;
    this.population = opts.population ?? 14;
    this.elite = opts.elite ?? 4;
    this.sigma0 = opts.sigma ?? 0.28;
    this.seed = (opts.seed ?? 1) >>> 0;
    this.rng = mulberry32(this.seed);
    this.gauss = makeGaussian(this.rng);
    this.mean = opts.mean ? [...opts.mean] : new Array(this.dim).fill(0);
    this.sigma = opts.sigmaArr ? [...opts.sigmaArr] : new Array(this.dim).fill(this.sigma0);
    this.best = opts.best ?? -Infinity;
    this.bestX = opts.bestX ? [...opts.bestX] : null;
    this.history = opts.history ? [...opts.history] : [];
    this.batch = [];
    this.lastSample = null;
    this.generation = opts.generation ?? 0;
  }

  sample() {
    const x = this.mean.map((m, i) => clamp(m + this.sigma[i] * this.gauss(), -1.5, 1.5));
    this.lastSample = x;
    return x;
  }

  reward(score) {
    const s = Number(score);
    this.batch.push({ x: this.lastSample || [...this.mean], score: s });
    if (s > this.best) {
      this.best = s;
      this.bestX = [...(this.lastSample || this.mean)];
    }
    this.history.push(round(s));
    if (this.batch.length >= this.population) this._update();
    return s;
  }

  _update() {
    const sorted = [...this.batch].sort((a, b) => b.score - a.score);
    const elite = sorted.slice(0, Math.max(2, Math.min(this.elite, sorted.length)));
    const newMean = new Array(this.dim).fill(0);
    for (let d = 0; d < this.dim; d++) newMean[d] = mean(elite.map((e) => e.x[d]));
    const newSigma = new Array(this.dim).fill(0);
    for (let d = 0; d < this.dim; d++) {
      newSigma[d] = Math.max(0.035, std(elite.map((e) => e.x[d])) + 0.018);
    }
    this.mean = newMean;
    this.sigma = newSigma;
    this.batch = [];
    this.generation++;
  }

  /** Candidate that would be played next (for the visual attempt/exam). */
  preview() {
    const src = Array.isArray(this.bestX) ? this.bestX : this.mean;
    return src.map((m) => clamp(Number(m) || 0, -1, 1));
  }

  toJSON() {
    return {
      type: this.type, dim: this.dim, population: this.population, elite: this.elite,
      sigma0: this.sigma0, seed: this.seed, rng: this.rng.state, mean: this.mean, sigma: this.sigma,
      best: this.best, bestX: this.bestX, history: this.history.slice(-400), batch: this.batch,
      generation: this.generation,
    };
  }

  static fromJSON(j) {
    const a = new CEMAgent({
      dim: j.dim,
      population: j.population,
      elite: j.elite,
      sigma: Array.isArray(j.sigma) ? (Number(j.sigma0) || 0.28) : (Number(j.sigma0) || Number(j.sigma) || 0.28),
      sigmaArr: Array.isArray(j.sigma) ? j.sigma : null,
      seed: j.seed,
      mean: j.mean,
      bestX: j.bestX,
      best: j.best,
      history: j.history,
      generation: j.generation,
    });
    a.rng.state = j.rng;
    a.batch = j.batch || [];
    a.best = Number.isFinite(j.best) ? j.best : -Infinity;
    return a;
  }
}

export class OnePlusOneES {
  constructor(opts = {}) {
    this.type = 'es1';
    this.dim = opts.dim ?? 2;
    this.seed = (opts.seed ?? 1) >>> 0;
    this.rng = mulberry32(this.seed);
    this.gauss = makeGaussian(this.rng);
    this.x = opts.x ? [...opts.x] : new Array(this.dim).fill(0);
    this.bestX = opts.bestX ? [...opts.bestX] : [...this.x];
    this.sigma = opts.sigma ?? 0.16;
    this.best = opts.best ?? -Infinity;
    this.history = opts.history ? [...opts.history] : [];
    this.success = 0;
    this.trials = 0;
    this.lastSample = null;
  }

  sample() {
    const s = this.x.map((v, i) => v + this.sigma * this.gauss());
    this.lastSample = s;
    return s;
  }

  reward(score) {
    const s = Number(score);
    this.history.push(round(s));
    this.trials++;
    if (s > this.best + 1e-9) {
      this.best = s;
      this.bestX = [...(this.lastSample || this.x)];
      this.x = [...this.bestX];
      this.success++;
    } else {
      this.x = [...this.bestX];
    }
    // classic 1/5 success rule, bounded
    if (this.trials % 10 === 0) {
      const rate = this.success / this.trials;
      this.sigma = clamp(this.sigma * (rate > 0.2 ? 1.18 : 0.86), 0.015, 0.6);
      this.success = 0;
      this.trials = 0;
    }
    return s;
  }

  preview() {
    return [...this.bestX];
  }

  toJSON() {
    return {
      type: this.type, dim: this.dim, seed: this.seed, rng: this.rng.state, x: this.x,
      bestX: this.bestX, sigma: this.sigma, best: this.best, history: this.history.slice(-400),
      success: this.success, trials: this.trials,
    };
  }

  static fromJSON(j) {
    const a = new OnePlusOneES(j);
    a.rng.state = j.rng;
    a.history = j.history || [];
    a.best = Number.isFinite(j.best) ? j.best : -Infinity;
    return a;
  }
}

export class QLearningAgent {
  constructor(opts = {}) {
    this.type = 'q';
    this.actions = opts.actions ? [...opts.actions] : [];
    this.alpha = opts.alpha ?? 0.14;
    this.gamma = opts.gamma ?? 0;
    this.epsilon = opts.epsilon ?? 0.22;
    this.seed = (opts.seed ?? 1) >>> 0;
    this.rng = mulberry32(this.seed);
    this.q = opts.q ? JSON.parse(JSON.stringify(opts.q)) : {};
    this.history = opts.history ? [...opts.history] : [];
    this.updates = opts.updates ?? 0;
    this.episodes = opts.episodes ?? 0;
    this.imitation = opts.imitation ? JSON.parse(JSON.stringify(opts.imitation)) : {};
    this.imitationApplied = opts.imitationApplied ?? false;
  }

  _row(state) {
    if (!this.q[state]) this.q[state] = {};
    return this.q[state];
  }

  value(state, action) {
    return this._row(state)[action] ?? 0;
  }

  best(state, legal = this.actions) {
    let bestA = legal[0];
    let bestV = -Infinity;
    const row = this._row(state);
    for (const a of legal) {
      const v = row[a] ?? 0;
      if (v > bestV) {
        bestV = v;
        bestA = a;
      }
    }
    return { action: bestA, value: bestV };
  }

  act(state, legal = this.actions, explore = true) {
    if (explore && this.rng() < this.epsilon) return pick(this.rng, legal);
    return this.best(state, legal).action;
  }

  learn(state, action, reward, nextState = null, legalNext = this.actions, done = true) {
    const row = this._row(state);
    const old = row[action] ?? 0;
    const target = reward + (done ? 0 : this.gamma * this.best(nextState, legalNext).value);
    row[action] = old + this.alpha * (target - old);
    this.updates++;
    this.history.push(round(reward));
    return row[action];
  }

  observeImitation(state, action, weight = 1) {
    if (!this.imitation[state]) this.imitation[state] = {};
    this.imitation[state][action] = (this.imitation[state][action] || 0) + weight;
  }

  /** Seed Q-values from the demonstrated sheet (behaviour cloning prior). */
  applyImitation(strength = 0.65) {
    for (const [state, actions] of Object.entries(this.imitation)) {
      const row = this._row(state);
      const total = sum(Object.values(actions)) || 1;
      for (const [a, count] of Object.entries(actions)) {
        row[a] = (row[a] ?? 0) + strength * (count / total);
      }
    }
    return this;
  }

  toJSON() {
    return {
      type: this.type, actions: this.actions, alpha: this.alpha, gamma: this.gamma,
      epsilon: this.epsilon, seed: this.seed, rng: this.rng.state, q: this.q,
      history: this.history.slice(-500), updates: this.updates, episodes: this.episodes,
      imitation: this.imitation, imitationApplied: this.imitationApplied,
    };
  }

  static fromJSON(j) {
    const a = new QLearningAgent(j);
    a.rng.state = j.rng;
    a.history = j.history || [];
    return a;
  }
}

function round(v) {
  return Math.round(Number(v) * 1000) / 1000;
}

export function createAgent(type, opts = {}) {
  if (type === 'cem') return new CEMAgent(opts);
  if (type === 'es1') return new OnePlusOneES(opts);
  if (type === 'q') return new QLearningAgent(opts);
  return new CEMAgent(opts);
}

export function agentFromJSON(j, type = null) {
  if (!j) return null;
  const t = type || j.type;
  if (t === 'cem') return CEMAgent.fromJSON(j);
  if (t === 'es1') return OnePlusOneES.fromJSON(j);
  if (t === 'q') return QLearningAgent.fromJSON(j);
  return null;
}

/** Build the stage's agent with the right shape and seed. */
export function makeStageAgent(stage, opts = {}) {
  const seed = (opts.seed ?? 1) >>> 0;
  const pop = opts.population ?? 14;
  const elite = opts.elite ?? 4;
  const sig = opts.sigma ?? 0.28;
  if (stage === 1) return new CEMAgent({ dim: 6, population: pop, elite, sigma: sig, seed });
  if (stage === 2) return new QLearningAgent({ actions: opts.actions || [], epsilon: opts.epsilon ?? 0.22, seed });
  if (stage === 3) return new OnePlusOneES({ dim: 2, sigma: 0.24, x: [0.55, 0.35], bestX: [0.55, 0.35], seed });
  if (stage === 4) return new CEMAgent({ dim: 4, population: pop, elite, sigma: sig, seed });
  if (stage === 5) return new QLearningAgent({ actions: opts.actions || [], epsilon: opts.epsilon ?? 0.18, seed });
  if (stage === 6) return new CEMAgent({ dim: 3, population: pop, elite, sigma: sig * 0.7, seed });
  if (stage === 7) return new CEMAgent({ dim: 8, population: pop, elite, sigma: sig * 0.8, seed });
  return new CEMAgent({ dim: 4, population: pop, elite, sigma: sig, seed });
}

/** Deterministic reward → 0..1 for graph display. */
export function clamp01(v) {
  return clamp(Number(v) || 0, 0, 1);
}
