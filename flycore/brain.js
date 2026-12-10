// flycore/brain.js — a tiny tanh MLP used as a fly policy.
//
// Two ways it is used:
//   * Evolution: every fly owns a genome (flat Float32Array) and the population
//     is selected/mutated/crossed over between generations.
//   * RL: one shared policy is trained with REINFORCE (Gaussian exploration,
//     shaped rewards, Adam). The optimizer state is serialisable so training
//     resumes exactly.
//
// No ML library. Everything here is dependency-free and testable in node.

import { clamp } from './math.js';

export function genomeSize(nIn, nHidden, nOut) {
  if (!nHidden) return nIn * nOut + nOut;
  return nIn * nHidden + nHidden + nOut * nHidden + nOut;
}

function gauss(rng) {
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export class Policy {
  constructor(nIn = 27, nHidden = 16, nOut = 4, weights = null) {
    this.nIn = nIn;
    this.nHidden = nHidden;
    this.nOut = nOut;
    this.size = genomeSize(nIn, nHidden, nOut);
    this.w = weights ? Float32Array.from(weights) : new Float32Array(this.size);
    this.hidden = new Float32Array(nHidden);
    this.pre = new Float32Array(nOut);
    this.action = new Float32Array(nOut);
    this._g = new Float32Array(nOut);
    this._dh = new Float32Array(nHidden);
  }

  offsets() {
    const nH = this.nHidden;
    if (!nH) {
      // linear policy: W2 (nOut*nIn) followed by b2
      return { o1: 0, o2: 0, o3: 0, o4: this.nIn * this.nOut, linear: true };
    }
    const o1 = 0;
    const o2 = o1 + this.nIn * nH;
    const o3 = o2 + nH;
    const o4 = o3 + this.nOut * nH;
    return { o1, o2, o3, o4, linear: false };
  }

  randomize(rng, scale = 1) {
    const { o1, o2, o3, o4, linear } = this.offsets();
    const w1 = 1.1 / Math.sqrt(this.nIn);
    if (linear) {
      const s = 0.8 / Math.sqrt(this.nIn);
      for (let i = 0; i < this.nIn * this.nOut; i++) this.w[o4 - this.nOut * this.nIn + i] = (rng() * 2 - 1) * s * scale;
      for (let i = 0; i < this.nOut; i++) this.w[o4 + i] = 0;
      return this;
    }
    const w2 = 1.0 / Math.sqrt(this.nHidden);
    for (let i = 0; i < this.nIn * this.nHidden; i++) this.w[o1 + i] = (rng() * 2 - 1) * w1 * scale;
    for (let i = 0; i < this.nHidden; i++) this.w[o2 + i] = (rng() * 2 - 1) * 0.35;
    for (let i = 0; i < this.nOut * this.nHidden; i++) this.w[o3 + i] = (rng() * 2 - 1) * w2 * scale;
    for (let i = 0; i < this.nOut; i++) this.w[o4 + i] = 0;
    return this;
  }

  load(weights) {
    if (weights) this.w.set(weights.subarray ? weights.subarray(0, this.size) : weights);
    return this;
  }

  forward(x, outAction = null) {
    const { o2, o3, o4, linear } = this.offsets();
    const nH = this.nHidden;
    const nI = this.nIn;
    const nO = this.nOut;
    const w = this.w;
    const h = this.hidden;
    const pre = this.pre;
    if (linear) {
      for (let k = 0; k < nO; k++) {
        let acc = w[o4 + k];
        const row = k * nI;
        for (let j = 0; j < nI; j++) acc += w[row + j] * x[j];
        pre[k] = acc;
        this.action[k] = Math.tanh(acc);
      }
      if (outAction) outAction.set(this.action);
      return this.action;
    }
    for (let k = 0; k < nH; k++) {
      let acc = w[o2 + k];
      const row = k * nI;
      for (let j = 0; j < nI; j++) acc += w[row + j] * x[j];
      h[k] = Math.tanh(acc);
    }
    for (let k = 0; k < nO; k++) {
      let acc = w[o4 + k];
      const row = o3 + k * nH;
      for (let j = 0; j < nH; j++) acc += w[row + j] * h[j];
      pre[k] = acc;
      this.action[k] = Math.tanh(acc);
    }
    if (outAction) outAction.set(this.action);
    return this.action;
  }

  /**
   * Sample an action for RL: a_pre = pre + sigma * eps, a = tanh(a_pre).
   * Returns the eps and hidden activation for the gradient step.
   */
  act(x, rng, sigma, epsOut = null) {
    this.forward(x);
    const eps = epsOut || new Float64Array(this.nOut);
    for (let k = 0; k < this.nOut; k++) {
      eps[k] = gauss(rng);
      const a = Math.tanh(this.pre[k] + sigma * eps[k]);
      this.action[k] = a;
    }
    return { action: this.action, eps, hidden: this.hidden, pre: this.pre };
  }

  /** Backprop one RL step and accumulate into gradients (arrays supplied). */
  backward(x, eps, advantage, sigma, grads) {
    const { o2, o3, o4 } = this.offsets();
    const nI = this.nIn;
    const nH = this.nHidden;
    const nO = this.nOut;
    const h = this.hidden;
    const g = this._g;
    const dh = this._dh;
    const { gW1, gb1, gW2, gb2 } = grads;
    // REINFORCE for a Gaussian: d log pi / d mean = eps / sigma.
    for (let k = 0; k < nO; k++) g[k] = (eps[k] / sigma) * advantage;

    for (let k = 0; k < nO; k++) {
      const gr = g[k];
      gb2[k] += gr;
      const row = o3 + k * nH;
      for (let j = 0; j < nH; j++) gW2[row + j] += gr * h[j];
    }
    dh.fill(0);
    for (let j = 0; j < nH; j++) {
      let acc = 0;
      for (let k = 0; k < nO; k++) acc += this.w[o3 + k * nH + j] * g[k];
      dh[j] = acc * (1 - h[j] * h[j]);
    }
    for (let j = 0; j < nH; j++) {
      const gr = dh[j];
      gb1[j] += gr;
      const row = j * nI;
      for (let i = 0; i < nI; i++) gW1[row + i] += gr * x[i];
    }
  }

  clone() {
    return new Policy(this.nIn, this.nHidden, this.nOut, this.w);
  }

  toJSON() {
    return { nIn: this.nIn, nHidden: this.nHidden, nOut: this.nOut, w: Array.from(this.w) };
  }

  static fromJSON(obj) {
    return new Policy(obj.nIn, obj.nHidden, obj.nOut, obj.w);
  }
}

/** Flatten-to-flat helpers for genomes. */
export function mutateGenome(weights, rng, rate, sigma, out = null) {
  const w = out || new Float32Array(weights.length);
  if (out && out !== weights) w.set(weights);
  for (let i = 0; i < w.length; i++) {
    if (rng() < rate) w[i] = clamp(w[i] + gauss(rng) * sigma, -6, 6);
  }
  return w;
}

export function crossoverGenomes(a, b, rng, out = null) {
  const w = out || new Float32Array(a.length);
  const min = Math.min(a.length, b.length);
  for (let i = 0; i < min; i++) w[i] = rng() < 0.5 ? a[i] : b[i];
  // occasional blend for smoother mixing
  for (let i = 0; i < min; i++) {
    if (rng() < 0.08) w[i] = (a[i] + b[i]) * 0.5;
  }
  return w;
}

/**
 * Adam + REINFORCE. Feed it per-fly episodes:
 *   { steps: [{ x, eps, reward }], terminal: number }
 * Rewards are shaped (progress) and the terminal is the escape bonus.
 */
export class RLTrainer {
  constructor(policy, opt = {}) {
    this.policy = policy;
    this.sigma = opt.sigma ?? 0.32;
    this.gamma = opt.gamma ?? 0.99;
    this.lr = opt.lr ?? 0.0018;
    this.clip = opt.clip ?? 5;
    this.b1 = 0.9;
    this.b2 = 0.999;
    this.epsAdam = 1e-8;
    this.t = 0;
    const n = policy.size;
    this.m = new Float32Array(n);
    this.v = new Float32Array(n);
    this.lastLoss = 0;
    this.updates = 0;
  }

  /**
   * @param {Array<{steps:Array<{x:Float32Array,eps:Float64Array,reward:number}>,terminal:number}>} episodes
   * @returns {{loss:number, steps:number}}
   */
  update(episodes) {
    const p = this.policy;
    const { o1, o2, o3, o4 } = p.offsets();
    const s = p.size;
    const gW1 = new Float32Array(p.nIn * p.nHidden);
    const gb1 = new Float32Array(p.nHidden);
    const gW2 = new Float32Array(p.nOut * p.nHidden);
    const gb2 = new Float32Array(p.nOut);

    // reward-to-go per step, then global normalisation
    const returns = [];
    for (const ep of episodes) {
      const n = ep.steps.length;
      if (!n) continue;
      let ret = ep.terminal || 0;
      const arr = new Float32Array(n);
      for (let i = n - 1; i >= 0; i--) {
        ret = ep.steps[i].reward + this.gamma * ret;
        arr[i] = ret;
      }
      returns.push(arr);
    }
    let mean = 0;
    let count = 0;
    for (const arr of returns) {
      for (let i = 0; i < arr.length; i++) {
        mean += arr[i];
        count++;
      }
    }
    if (!count) return { loss: 0, steps: 0 };
    mean /= count;
    let varSum = 0;
    for (const arr of returns) {
      for (let i = 0; i < arr.length; i++) {
        const d = arr[i] - mean;
        varSum += d * d;
      }
    }
    const std = Math.sqrt(varSum / count) + 1e-6;

    let loss = 0;
    let used = 0;
    const grads = { gW1, gb1, gW2, gb2 };
    for (let e = 0; e < episodes.length; e++) {
      const ep = episodes[e];
      const arr = returns[e];
      if (!arr) continue;
      for (let i = 0; i < ep.steps.length; i++) {
        const st = ep.steps[i];
        const adv = clamp((arr[i] - mean) / std, -this.clip, this.clip);
        // recompute hidden for this x so gradients match the stored action
        p.forward(st.x);
        p.backward(st.x, st.eps, adv, this.sigma, grads);
        loss -= adv * 0.0;
        used++;
      }
    }
    if (!used) return { loss: 0, steps: 0 };

    // average + Adam
    const scale = 1 / used;
    const w = p.w;
    this.t++;
    const bc1 = 1 - Math.pow(this.b1, this.t);
    const bc2 = 1 - Math.pow(this.b2, this.t);
    const step = (idx, grad) => {
      const g = (grad * scale);
      this.m[idx] = this.b1 * this.m[idx] + (1 - this.b1) * g;
      this.v[idx] = this.b2 * this.v[idx] + (1 - this.b2) * g * g;
      const mh = this.m[idx] / bc1;
      const vh = this.v[idx] / bc2;
      // REINFORCE is ascent on expected return: + lr * grad(log pi) * advantage
      w[idx] = clamp(w[idx] + (this.lr * mh) / (Math.sqrt(vh) + this.epsAdam), -8, 8);
    };
    for (let i = 0; i < p.nIn * p.nHidden; i++) step(o1 + i, gW1[i]);
    for (let i = 0; i < p.nHidden; i++) step(o2 + i, gb1[i]);
    for (let i = 0; i < p.nOut * p.nHidden; i++) step(o3 + i, gW2[i]);
    for (let i = 0; i < p.nOut; i++) step(o4 + i, gb2[i]);

    this.updates++;
    this.lastLoss = loss;
    return { loss, steps: used };
  }

  state() {
    return {
      t: this.t,
      m: Array.from(this.m),
      v: Array.from(this.v),
      lr: this.lr,
      sigma: this.sigma,
      gamma: this.gamma,
      updates: this.updates,
    };
  }

  restore(state) {
    if (!state) return;
    this.t = state.t || 0;
    if (state.m) this.m.set(state.m);
    if (state.v) this.v.set(state.v);
    if (state.lr) this.lr = state.lr;
    if (state.sigma) this.sigma = state.sigma;
    if (state.gamma) this.gamma = state.gamma;
    if (state.updates) this.updates = state.updates;
  }
}
