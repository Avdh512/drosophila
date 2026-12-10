// flycolony/rl/coordinator.js — the colony-level "hive coordinator".
//
// A small policy reads colony macro-state (population mix, stores, structures,
// tech, threats, season) and broadcasts six priorities (forage, nurse, build,
// scout, guard, research) that every fly receives in its observation. It is a
// hierarchical RL signal, not a scripted job assignment: the low-level policy
// decides what to do with the priorities, and the coordinator is trained with
// REINFORCE + a moving baseline on colony-score improvement.

import { Adam } from './nn.js';
import { clampf } from './nn.js';
import { makeGaussian } from '../../flycore/rng.js';

const SIGMOID = (x) => 1 / (1 + Math.exp(-x));

export class Coordinator {
  constructor(cfg, obsDim, rng, opts = {}) {
    this.cfg = cfg;
    this.obsDim = obsDim;
    this.n = cfg.coordinator.priorities.length;
    this.hidden = cfg.coordinator.hidden;
    this.rng = rng;
    this.sigma = opts.sigma ?? cfg.coordinator.sigma;
    this.lr = opts.lr ?? cfg.coordinator.lr;
    this.gauss = makeGaussian(rng);

    this.offW1 = 0;
    this.offB1 = this.offW1 + this.hidden * obsDim;
    this.offW2 = this.offB1 + this.hidden;
    this.offB2 = this.offW2 + this.hidden * this.hidden;
    this.offOut = this.offB2 + this.hidden;
    this.offOutB = this.offOut + this.n * this.hidden;
    this.nParams = this.offOutB + this.n;

    this.genome = new Float32Array(this.nParams);
    for (let i = 0; i < this.offB1; i++) this.genome[i] = this.gauss() * Math.sqrt(2 / obsDim);
    for (let i = this.offW2; i < this.offB2; i++) this.genome[i] = this.gauss() * Math.sqrt(2 / this.hidden);
    for (let i = this.offOut; i < this.offOutB; i++) this.genome[i] = this.gauss() * 0.05;
    this.gW1 = new Float32Array(this.hidden * obsDim);
    this.gb1 = new Float32Array(this.hidden);
    this.gW2 = new Float32Array(this.hidden * this.hidden);
    this.gb2 = new Float32Array(this.hidden);
    this.gOut = new Float32Array(this.n * this.hidden);
    this.gOutB = new Float32Array(this.n);
    this._grads = [this.gW1, this.gb1, this.gW2, this.gb2, this.gOut, this.gOutB];
    this._params = [
      this.genome.subarray(this.offW1, this.offB1),
      this.genome.subarray(this.offB1, this.offW2),
      this.genome.subarray(this.offW2, this.offB2),
      this.genome.subarray(this.offB2, this.offOut),
      this.genome.subarray(this.offOut, this.offOutB),
      this.genome.subarray(this.offOutB, this.nParams),
    ];
    this.opt = this._params.map((p) => new Adam(p.length, this.lr));
    this.h1 = new Float32Array(this.hidden);
    this.h2 = new Float32Array(this.hidden);
    this.zOut = new Float32Array(this.n);
    this.lastH1 = new Float32Array(this.hidden);
    this.lastH2 = new Float32Array(this.hidden);
    this.lastMu = new Float32Array(this.n);
    this.lastSigma = this.sigma;
    this.updateCount = 0;
  }

  forward(obs) {
    const { hidden, obsDim } = this;
    const g = this.genome;
    for (let h = 0; h < hidden; h++) {
      let s = g[this.offB1 + h];
      const row = this.offW1 + h * obsDim;
      for (let i = 0; i < obsDim; i++) s += g[row + i] * obs[i];
      this.h1[h] = Math.tanh(s);
    }
    for (let h = 0; h < hidden; h++) {
      let s = g[this.offB2 + h];
      const row = this.offW2 + h * hidden;
      for (let i = 0; i < hidden; i++) s += g[row + i] * this.h1[i];
      this.h2[h] = Math.tanh(s);
    }
    for (let o = 0; o < this.n; o++) {
      let s = g[this.offOutB + o];
      const row = this.offOut + o * hidden;
      for (let i = 0; i < hidden; i++) s += g[row + i] * this.h2[i];
      this.zOut[o] = s;
    }
    this.lastH1.set(this.h1);
    this.lastH2.set(this.h2);
    for (let o = 0; o < this.n; o++) this.lastMu[o] = SIGMOID(this.zOut[o]);
    this.lastSigma = this.sigma;
    return this.lastMu;
  }

  /** Sample priorities around the learned mean. */
  act(obs, deterministic = false) {
    const mu = this.forward(obs);
    const out = new Float32Array(this.n);
    let logp = 0;
    for (let i = 0; i < this.n; i++) {
      if (deterministic) {
        out[i] = mu[i];
      } else {
        const z = this.gauss();
        const v = clampf(mu[i] + this.sigma * z, 0.02, 0.98);
        out[i] = v;
        const d = (v - mu[i]) / this.sigma;
        logp += -0.5 * d * d - Math.log(this.sigma) - 0.9192304; // log(1/sqrt(2π))
      }
    }
    return { priorities: out, logp: deterministic ? 0 : logp, mu: Float32Array.from(mu) };
  }

  /**
   * transitions: [{mu:Float32Array, sampled:Float32Array, reward:number}]
   * REINFORCE: gradient of log N(sampled; mu, sigma) × advantage.
   */
  update(transitions, cfg = this.cfg) {
    const n = transitions.length;
    if (!n) return { samples: 0 };
    let meanR = 0;
    for (const t of transitions) meanR += t.reward;
    meanR /= n;
    let varR = 0;
    for (const t of transitions) varR += (t.reward - meanR) ** 2;
    const stdR = Math.sqrt(varR / n) + 1e-6;
    let lossSum = 0;
    this.zeroGrad();
    const dOut = new Float32Array(this.n);
    for (const t of transitions) {
      const adv = clampf((t.reward - meanR) / stdR, -4, 4);
      // mu = sigmoid(z); dlogp/dmu = (sampled-mu)/sigma^2
      const sigma = this.lastSigma || this.sigma;
      for (let i = 0; i < this.n; i++) {
        const dmu = (-adv * (t.sampled[i] - t.mu[i])) / (sigma * sigma);
        dOut[i] = dmu * t.mu[i] * (1 - t.mu[i]);
      }
      const obs = t.obs;
      // NOTE: we stored only mu in the transition, so recompute h1/h2 from obs
      this.forward(obs);
      this._backwardAccum(obs, dOut);
      lossSum += adv * adv;
    }
    const gn = this.gradNorm();
    if (gn > 2) {
      const k = 2 / gn;
      for (const g of this._grads) for (let i = 0; i < g.length; i++) g[i] *= k;
    }
    for (let i = 0; i < this._params.length; i++) this.opt[i].step(this._params[i], this._grads[i]);
    this.zeroGrad();
    this.sigma = Math.max(cfg.coordinator.sigmaMin, this.sigma * cfg.coordinator.sigmaDecay);
    this.updateCount++;
    return { samples: n, meanReward: meanR, advantageVar: stdR * stdR, sigma: this.sigma };
  }

  _backwardAccum(obs, dOut) {
    const { hidden, obsDim } = this;
    const h1 = this.lastH1;
    const h2 = this.lastH2;
    const g = this.genome;
    for (let o = 0; o < this.n; o++) {
      const d = dOut[o];
      if (d === 0) continue;
      this.gOutB[o] += d;
      const row = this.offOut + o * hidden;
      const grow = o * hidden;
      for (let i = 0; i < hidden; i++) this.gOut[grow + i] += d * h2[i];
    }
    const dh2 = new Float32Array(hidden);
    for (let o = 0; o < this.n; o++) {
      const d = dOut[o];
      if (d === 0) continue;
      const row = this.offOut + o * hidden;
      for (let i = 0; i < hidden; i++) dh2[i] += g[row + i] * d;
    }
    const dz2 = new Float32Array(hidden);
    for (let i = 0; i < hidden; i++) dz2[i] = dh2[i] * (1 - h2[i] * h2[i]);
    for (let i = 0; i < hidden; i++) {
      const d = dz2[i];
      if (d === 0) continue;
      this.gb2[i] += d;
      const row = this.offW2 + i * hidden;
      const grow = i * hidden;
      for (let j = 0; j < hidden; j++) this.gW2[grow + j] += d * h1[j];
    }
    const dh1 = new Float32Array(hidden);
    for (let i = 0; i < hidden; i++) {
      const d = dz2[i];
      if (d === 0) continue;
      const row = this.offW2 + i * hidden;
      for (let j = 0; j < hidden; j++) dh1[j] += g[row + j] * d;
    }
    for (let j = 0; j < hidden; j++) dh1[j] *= 1 - h1[j] * h1[j];
    for (let i = 0; i < hidden; i++) {
      const d = dh1[i];
      if (d === 0) continue;
      this.gb1[i] += d;
      const row = this.offW1 + i * obsDim;
      const grow = i * obsDim;
      for (let j = 0; j < obsDim; j++) this.gW1[grow + j] += d * obs[j];
    }
  }

  zeroGrad() {
    for (const g of this._grads) g.fill(0);
  }

  gradNorm() {
    let s = 0;
    for (const g of this._grads) for (let i = 0; i < g.length; i++) s += g[i] * g[i];
    return Math.sqrt(s);
  }

  toJSON() {
    return {
      obsDim: this.obsDim,
      n: this.n,
      hidden: this.hidden,
      sigma: this.sigma,
      genome: Array.from(this.genome),
      opt: this.opt.map((o) => o.toJSON()),
      updateCount: this.updateCount,
    };
  }

  loadJSON(j) {
    if (!j || !j.genome || j.genome.length !== this.nParams) return false;
    this.genome.set(j.genome);
    this.sigma = j.sigma ?? this.sigma;
    this.updateCount = j.updateCount || 0;
    if (j.opt) j.opt.forEach((o, i) => this.opt[i]?.loadJSON(o));
    return true;
  }
}
