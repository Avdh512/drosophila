// flycolony/rl/nn.js — tiny dependency-free neural-net toolkit.
// Flat Float32Array parameters, hand-written forward/backward, Adam, and
// serialisation. Small enough to audit; fast enough for 40–120 agents in Node
// and in the browser. No frameworks, no WASM, no build step.

import { makeGaussian } from '../../flycore/rng.js';

export const clampf = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class Adam {
  constructor(n, lr = 0.001, b1 = 0.9, b2 = 0.999, eps = 1e-8) {
    this.n = n;
    this.lr = lr;
    this.b1 = b1;
    this.b2 = b2;
    this.eps = eps;
    this.m = new Float32Array(n);
    this.v = new Float32Array(n);
    this.t = 0;
  }

  step(param, grad) {
    this.t++;
    const { b1, b2, eps, lr, m, v } = this;
    const bc1 = 1 - Math.pow(b1, this.t);
    const bc2 = 1 - Math.pow(b2, this.t);
    for (let i = 0; i < this.n; i++) {
      const g = grad[i];
      m[i] = b1 * m[i] + (1 - b1) * g;
      v[i] = b2 * v[i] + (1 - b2) * g * g;
      param[i] -= (lr * (m[i] / bc1)) / (Math.sqrt(v[i] / bc2) + eps);
    }
  }

  toJSON() {
    return { n: this.n, lr: this.lr, t: this.t, m: Array.from(this.m), v: Array.from(this.v) };
  }

  loadJSON(j) {
    if (!j) return;
    this.t = j.t || 0;
    if (j.m) this.m.set(j.m);
    if (j.v) this.v.set(j.v);
  }
}

export function gaussInit(arr, rng, scale = 1) {
  const g = makeGaussian(rng);
  for (let i = 0; i < arr.length; i++) arr[i] = g() * scale;
}

export function softmaxInto(logits, out, offset = 0, k = logits.length) {
  let max = -Infinity;
  for (let i = 0; i < k; i++) if (logits[offset + i] > max) max = logits[offset + i];
  let sum = 0;
  for (let i = 0; i < k; i++) {
    const e = Math.exp(logits[offset + i] - max);
    out[i] = e;
    sum += e;
  }
  const inv = 1 / (sum || 1);
  for (let i = 0; i < k; i++) out[i] *= inv;
  return out;
}

export function logSumExp(logits, offset = 0, k = logits.length) {
  let max = -Infinity;
  for (let i = 0; i < k; i++) max = Math.max(max, logits[offset + i]);
  let sum = 0;
  for (let i = 0; i < k; i++) sum += Math.exp(logits[offset + i] - max);
  return max + Math.log(sum || 1e-12);
}

export function sampleCategorical(probs, k, rng) {
  let r = rng();
  for (let i = 0; i < k; i++) {
    r -= probs[i];
    if (r <= 0) return i;
  }
  return k - 1;
}

/** Generic tanh MLP: forward, backward, Adam. Used by the colony coordinator. */
export class MLP {
  constructor(sizes, rng, opts = {}) {
    this.sizes = sizes.slice();
    this.L = sizes.length - 1;
    this.W = [];
    this.b = [];
    this.gW = [];
    this.gb = [];
    this.a = sizes.map((n) => new Float32Array(n));
    this.z = sizes.map((n) => new Float32Array(n));
    this.opt = [];
    const outScale = opts.outScale ?? 0.15;
    for (let l = 0; l < this.L; l++) {
      const inN = sizes[l];
      const outN = sizes[l + 1];
      const W = new Float32Array(inN * outN);
      const scale = Math.sqrt(2 / inN) * (l === this.L - 1 ? outScale / Math.sqrt(2 / inN) : 1);
      gaussInit(W, rng, l === this.L - 1 ? outScale : scale);
      this.W.push(W);
      this.b.push(new Float32Array(outN));
      this.gW.push(new Float32Array(inN * outN));
      this.gb.push(new Float32Array(outN));
      this.opt.push(new Adam(inN * outN, opts.lr ?? 0.002));
      this.opt.push(new Adam(outN, opts.lr ?? 0.002));
    }
    this.lastDOut = null;
  }

  forward(x) {
    this.a[0].set(x.subarray ? x.subarray(0, this.sizes[0]) : x);
    for (let l = 0; l < this.L; l++) {
      const inN = this.sizes[l];
      const outN = this.sizes[l + 1];
      const W = this.W[l];
      const b = this.b[l];
      const a = this.a[l];
      const z = this.z[l + 1];
      for (let o = 0; o < outN; o++) {
        let s = b[o];
        const off = o * inN;
        for (let i = 0; i < inN; i++) s += W[off + i] * a[i];
        z[o] = s;
      }
      const out = this.a[l + 1];
      if (l === this.L - 1) {
        for (let o = 0; o < outN; o++) out[o] = z[o];
      } else {
        for (let o = 0; o < outN; o++) out[o] = Math.tanh(z[o]);
      }
    }
    return this.a[this.L];
  }

  /** dOut is the gradient wrt the output pre-activation (linear last layer). */
  backward(dOut) {
    let d = dOut;
    for (let l = this.L - 1; l >= 0; l--) {
      const inN = this.sizes[l];
      const outN = this.sizes[l + 1];
      const a = this.a[l];
      const gW = this.gW[l];
      const gb = this.gb[l];
      for (let o = 0; o < outN; o++) {
        const g = d[o];
        if (g === 0) continue;
        gb[o] += g;
        const off = o * inN;
        for (let i = 0; i < inN; i++) gW[off + i] += g * a[i];
      }
      if (l > 0) {
        const W = this.W[l];
        const dPrev = new Float32Array(inN);
        for (let o = 0; o < outN; o++) {
          const g = d[o];
          if (g === 0) continue;
          const off = o * inN;
          for (let i = 0; i < inN; i++) dPrev[i] += W[off + i] * g;
        }
        const prevZ = this.z[l];
        for (let i = 0; i < inN; i++) dPrev[i] *= 1 - Math.tanh(prevZ[i]) ** 2;
        d = dPrev;
      }
    }
  }

  zeroGrad() {
    for (let l = 0; l < this.L; l++) {
      this.gW[l].fill(0);
      this.gb[l].fill(0);
    }
  }

  gradNorm() {
    let s = 0;
    for (let l = 0; l < this.L; l++) {
      const a = this.gW[l];
      const b = this.gb[l];
      for (let i = 0; i < a.length; i++) s += a[i] * a[i];
      for (let i = 0; i < b.length; i++) s += b[i] * b[i];
    }
    return Math.sqrt(s);
  }

  scaleGrad(k) {
    for (let l = 0; l < this.L; l++) {
      const a = this.gW[l];
      const b = this.gb[l];
      for (let i = 0; i < a.length; i++) a[i] *= k;
      for (let i = 0; i < b.length; i++) b[i] *= k;
    }
  }

  step() {
    for (let l = 0; l < this.L; l++) {
      this.opt[l * 2].step(this.W[l], this.gW[l]);
      this.opt[l * 2 + 1].step(this.b[l], this.gb[l]);
    }
  }

  paramCount() {
    let n = 0;
    for (let l = 0; l < this.L; l++) n += this.W[l].length + this.b[l].length;
    return n;
  }

  flat() {
    const out = new Float32Array(this.paramCount());
    let o = 0;
    for (let l = 0; l < this.L; l++) {
      out.set(this.W[l], o);
      o += this.W[l].length;
      out.set(this.b[l], o);
      o += this.b[l].length;
    }
    return out;
  }

  setFlat(flat) {
    let o = 0;
    for (let l = 0; l < this.L; l++) {
      this.W[l].set(flat.subarray(o, o + this.W[l].length));
      o += this.W[l].length;
      this.b[l].set(flat.subarray(o, o + this.b[l].length));
      o += this.b[l].length;
    }
  }

  toJSON() {
    return {
      sizes: this.sizes,
      flat: Array.from(this.flat()),
      opt: this.opt.map((a) => a.toJSON()),
    };
  }

  static fromJSON(j, rng, opts = {}) {
    const mlp = new MLP(j.sizes, rng, opts);
    mlp.setFlat(Float32Array.from(j.flat));
    if (j.opt) j.opt.forEach((o, i) => mlp.opt[i].loadJSON(o));
    return mlp;
  }
}

/** Fixed-layout genome helpers used by the evolution layer. */
export function mutateFlat(flat, rng, rate, sigma) {
  const g = makeGaussian(rng);
  const out = Float32Array.from(flat);
  for (let i = 0; i < out.length; i++) {
    if (rng() < rate) out[i] = clampf(out[i] + g() * sigma, -8, 8);
  }
  return out;
}

export function addParams(base, delta) {
  const out = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) out[i] = base[i] + (delta ? delta[i] : 0);
  return out;
}

export function genomeHash(flat) {
  let h = 2166136261;
  for (let i = 0; i < flat.length; i++) {
    const v = Math.round(flat[i] * 1e4) | 0;
    h ^= v;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
