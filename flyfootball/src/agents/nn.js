// flyfootball/src/agents/nn.js — dependency-free MLP + Adam.
//
// A two-hidden-layer tanh MLP stored in ONE Float32Array so the optimizer and
// checkpoints are trivial and bit-exact. The actor adds a learned diagonal
// Gaussian in pre-tanh space (tanh-squashed actions, PPO with the log-prob
// correction used by CleanRL). No tensor library, no build step.

import { clamp, gaussian } from '../core/vec.js';

export class DenseNet {
  /** @param {number[]} sizes [in, hidden..., out] */
  constructor(sizes, rng, initScale = 1) {
    this.sizes = sizes.slice();
    this.nIn = sizes[0];
    this.nOut = sizes[sizes.length - 1];
    this.layers = sizes.length - 1;
    this.offsets = [];
    let n = 0;
    for (let l = 0; l < this.layers; l++) {
      const fanIn = sizes[l];
      const fanOut = sizes[l + 1];
      const wCount = fanIn * fanOut;
      this.offsets.push({ w: n, b: n + wCount, nIn: fanIn, nOut: fanOut });
      n += wCount + fanOut;
    }
    this.nParams = n;
    this.w = new Float32Array(n);
    this.g = new Float32Array(n);
    this.h = sizes.slice(1).map((s) => new Float32Array(s));
    this.dh = sizes.slice(0, -1).map((s) => new Float32Array(s));
    this.act = sizes.slice(1).map((s) => new Float32Array(s));
    this._randomize(rng, initScale);
  }

  _randomize(rng, scale = 1) {
    for (let l = 0; l < this.layers; l++) {
      const o = this.offsets[l];
      const last = l === this.layers - 1;
      const fanIn = o.nIn;
      const fanOut = o.nOut;
      const lim = last ? 0.04 : Math.sqrt(6 / (fanIn + fanOut)) * scale;
      for (let i = 0; i < fanIn * fanOut; i++) {
        this.w[o.w + i] = (rng() * 2 - 1) * lim;
      }
      for (let i = 0; i < fanOut; i++) this.w[o.b + i] = 0;
    }
  }

  forward(x, out = null) {
    const w = this.w;
    let input = x;
    for (let l = 0; l < this.layers; l++) {
      const o = this.offsets[l];
      const target = this.act[l];
      const last = l === this.layers - 1;
      const nI = o.nIn;
      const nO = o.nOut;
      for (let k = 0; k < nO; k++) {
        let acc = w[o.b + k];
        const row = o.w + k * nI;
        for (let j = 0; j < nI; j++) acc += w[row + j] * input[j];
        target[k] = last ? acc : Math.tanh(acc);
      }
      this.h[l] = target;
      input = target;
    }
    const final = this.act[this.layers - 1];
    if (out && out !== final) out.set(final);
    return out || final;
  }

  /** Backprop one sample; accumulates into this.g. */
  backward(dOut) {
    const w = this.w;
    const g = this.g;
    let dNext = dOut;
    for (let l = this.layers - 1; l >= 0; l--) {
      const o = this.offsets[l];
      const nI = o.nIn;
      const nO = o.nOut;
      const input = l === 0 ? this._lastInput : this.h[l - 1];
      const out = this.h[l];
      const dIn = this.dh[l];
      const last = l === this.layers - 1;
      // dW, db
      for (let k = 0; k < nO; k++) {
        const d = dNext[k];
        g[o.b + k] += d;
        const row = o.w + k * nI;
        for (let j = 0; j < nI; j++) g[row + j] += d * input[j];
      }
      if (l > 0) {
        const prev = this.h[l - 1];
        for (let j = 0; j < nI; j++) {
          let acc = 0;
          for (let k = 0; k < nO; k++) acc += w[o.w + k * nI + j] * dNext[k];
          dIn[j] = acc * (1 - prev[j] * prev[j]);
        }
        dNext = dIn;
      }
    }
  }

  forwardWithCache(x) {
    this._lastInput = x;
    return this.forward(x);
  }

  zeroGrad() { this.g.fill(0); }

  state() {
    return Array.from(this.w);
  }

  load(arr) {
    if (!arr) return this;
    this.w.set(arr.subarray ? arr.subarray(0, this.w.length) : arr.slice(0, this.w.length));
    return this;
  }
}

export class Adam {
  constructor(n, lr = 3e-4, b1 = 0.9, b2 = 0.999, eps = 1e-5) {
    this.n = n;
    this.lr = lr;
    this.b1 = b1;
    this.b2 = b2;
    this.eps = eps;
    this.t = 0;
    this.m = new Float32Array(n);
    this.v = new Float32Array(n);
  }

  step(params, grads, maxNorm = 0) {
    const n = this.n;
    let norm = 0;
    if (maxNorm > 0) {
      for (let i = 0; i < n; i++) norm += grads[i] * grads[i];
      norm = Math.sqrt(norm);
      if (norm > maxNorm) {
        const k = maxNorm / (norm + 1e-8);
        for (let i = 0; i < n; i++) grads[i] *= k;
      }
    }
    this.t++;
    const bc1 = 1 - Math.pow(this.b1, this.t);
    const bc2 = 1 - Math.pow(this.b2, this.t);
    const lr = this.lr;
    for (let i = 0; i < n; i++) {
      const g = grads[i];
      this.m[i] = this.b1 * this.m[i] + (1 - this.b1) * g;
      this.v[i] = this.b2 * this.v[i] + (1 - this.b2) * g * g;
      const mh = this.m[i] / bc1;
      const vh = this.v[i] / bc2;
      params[i] += (lr * mh) / (Math.sqrt(vh) + this.eps);
    }
  }

  state() {
    return { t: this.t, m: Array.from(this.m), v: Array.from(this.v), lr: this.lr };
  }

  restore(s) {
    if (!s) return;
    this.t = s.t || 0;
    if (s.m) this.m.set(s.m);
    if (s.v) this.v.set(s.v);
    if (s.lr) this.lr = s.lr;
  }
}

const LOG_2PI = Math.log(2 * Math.PI);

/** Actor: MLP mean + learned log-std, tanh-squashed. */
export class Actor {
  constructor(obsDim, nActions, hidden, rng) {
    this.obsDim = obsDim;
    this.nActions = nActions;
    this.hidden = hidden.slice();
    this.net = new DenseNet([obsDim, ...hidden, nActions], rng);
    this.logStd = new Float32Array(nActions);
    this.logStd.fill(-0.55);
    this.logStdGrad = new Float32Array(nActions);
    this.muPre = new Float32Array(nActions);
    this.mu = new Float32Array(nActions);
    this.action = new Float32Array(nActions);
    this.std = new Float32Array(nActions);
    this._u = new Float32Array(nActions);
    this._dmu = new Float32Array(nActions);
    this._dout = new Float32Array(nActions);
  }

  _prep() {
    for (let k = 0; k < this.nActions; k++) {
      this.std[k] = Math.exp(this.logStd[k]);
      this.mu[k] = Math.tanh(this.muPre[k]);
    }
  }

  forwardMean(x) {
    this.net.forwardWithCache(x);
    const out = this.net.h[this.net.layers - 1];
    this.muPre.set(out);
    this._prep();
    return this.mu;
  }

  /** Sample u ~ N(muPre, std), a = tanh(u). Returns {a,u,logp}. */
  sample(x, rng) {
    this.forwardMean(x);
    let logp = 0;
    for (let k = 0; k < this.nActions; k++) {
      const eps = gaussian(rng);
      const u = this.muPre[k] + this.std[k] * eps;
      const a = Math.tanh(u);
      this._u[k] = u;
      this.action[k] = a;
      logp += -0.5 * ((u - this.muPre[k]) / this.std[k]) ** 2
        - this.logStd[k] - 0.5 * LOG_2PI
        - Math.log(1 - a * a + 1e-7);
    }
    return { a: this.action, u: this._u, logp };
  }

  deterministic(x) {
    this.forwardMean(x);
    return this.mu;
  }

  logProb(u) {
    let logp = 0;
    for (let k = 0; k < this.nActions; k++) {
      const d = (u[k] - this.muPre[k]) / this.std[k];
      const a = Math.tanh(u[k]);
      logp += -0.5 * d * d - this.logStd[k] - 0.5 * LOG_2PI - Math.log(1 - a * a + 1e-7);
    }
    return logp;
  }

  /**
   * PPO actor gradient for one sample (ascent direction).
   * @returns {{ratio:number, kl:number, clipped:boolean, entropy:number}}
   */
  accumulate(x, u, oldLogp, advantage, clip, entropyCoef) {
    this.forwardMean(x);
    const newLogp = this.logProb(u);
    const logRatio = newLogp - oldLogp;
    const ratio = Math.exp(clamp(logRatio, -20, 20));
    const clipped = (advantage > 0 && ratio > 1 + clip) || (advantage < 0 && ratio < 1 - clip);
    let entropy = 0;
    if (!clipped) {
      const coef = advantage * ratio;
      for (let k = 0; k < this.nActions; k++) {
        const d = (u[k] - this.muPre[k]) / (this.std[k] * this.std[k]);
        this._dout[k] = coef * d;
        this.logStdGrad[k] += coef * (((u[k] - this.muPre[k]) ** 2) / (this.std[k] ** 2) - 1)
          + entropyCoef;
        entropy += this.logStd[k] + 0.5 * (1 + LOG_2PI);
      }
      this.net.backward(this._dout);
    } else {
      for (let k = 0; k < this.nActions; k++) {
        this.logStdGrad[k] += entropyCoef;
        entropy += this.logStd[k] + 0.5 * (1 + LOG_2PI);
      }
    }
    return { ratio, kl: -logRatio, clipped, entropy };
  }

  zeroGrad() {
    this.net.zeroGrad();
    this.logStdGrad.fill(0);
  }

  apply(adam, maxNorm) {
    adam.step(this.net.w, this.net.g, maxNorm);
  }

  state() {
    return {
      obsDim: this.obsDim, nActions: this.nActions, hidden: this.hidden.slice(),
      w: this.net.state(), logStd: Array.from(this.logStd),
    };
  }

  static fromState(s) {
    const a = new Actor(s.obsDim, s.nActions, s.hidden, () => 0.5);
    a.net.load(s.w);
    a.logStd.set(s.logStd);
    return a;
  }
}

/** Centralised critic: state -> scalar value. */
export class Critic {
  constructor(stateDim, hidden, rng) {
    this.stateDim = stateDim;
    this.hidden = hidden.slice();
    this.net = new DenseNet([stateDim, ...hidden, 1], rng);
    this.out = new Float32Array(1);
    this._dout = new Float32Array(1);
  }

  value(x) {
    return this.net.forwardWithCache(x)[0];
  }

  /** Accumulate value-loss gradient (ascent on negative MSE). */
  accumulate(x, target, coef = 0.5) {
    const v = this.net.forwardWithCache(x)[0];
    this._dout[0] = -(v - target) * coef;
    this.net.backward(this._dout);
    return { v, err: v - target };
  }

  zeroGrad() { this.net.zeroGrad(); }
  apply(adam, maxNorm) { adam.step(this.net.w, this.net.g, maxNorm); }
  state() {
    return { stateDim: this.stateDim, hidden: this.hidden.slice(), w: this.net.state() };
  }
  static fromState(s) {
    const c = new Critic(s.stateDim, s.hidden, () => 0.5);
    c.net.load(s.w);
    return c;
  }
}
