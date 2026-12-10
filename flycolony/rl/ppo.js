// flycolony/rl/ppo.js — multi-discrete PPO with a shared trunk, an entropy
// bonus and a value head. Implemented from the PPO/GAE recipe used by CleanRL
// and MAPPO, but with hand-written forward/backward passes so it runs in a
// no-build browser and in plain Node.
//
// Heads: [move(9), vertical(3), mode(2), interact(6), signal(4)].

import { makeGaussian } from '../../flycore/rng.js';
import { Adam, gaussInit, logSumExp, sampleCategorical, softmaxInto, clampf } from './nn.js';

const HEAD_NAMES = ['move', 'vertical', 'mode', 'interact', 'signal'];

export class LowPolicy {
  constructor(cfg, obsDim, heads, rng, opts = {}) {
    this.cfg = cfg;
    this.obsDim = obsDim;
    this.heads = heads.slice();
    this.hidden = cfg.rl.hidden;
    this.K = heads.reduce((a, b) => a + b, 0);
    this.headOffset = [];
    let o = 0;
    for (const k of heads) { this.headOffset.push(o); o += k; }
    this.rng = rng;
    this.lr = opts.lr ?? cfg.rl.lr;

    this.off = {};
    let p = 0;
    this.off.W1 = p; p += this.hidden * obsDim;
    this.off.b1 = p; p += this.hidden;
    this.off.W2 = p; p += this.hidden * this.hidden;
    this.off.b2 = p; p += this.hidden;
    this.off.headW = p; p += this.hidden * this.K;
    this.off.headB = p; p += this.K;
    this.off.vW = p; p += this.hidden;
    this.off.vB = p; p += 1;
    this.nParams = p;

    this.genome = new Float32Array(this.nParams);
    const g = makeGaussian(rng);
    const W1 = this.genome.subarray(this.off.W1, this.off.W1 + this.hidden * obsDim);
    gaussInit(W1, rng, Math.sqrt(2 / obsDim));
    const W2 = this.genome.subarray(this.off.W2, this.off.W2 + this.hidden * this.hidden);
    gaussInit(W2, rng, Math.sqrt(2 / this.hidden));
    const headW = this.genome.subarray(this.off.headW, this.off.headW + this.hidden * this.K);
    gaussInit(headW, rng, 0.05);
    const vW = this.genome.subarray(this.off.vW, this.off.vW + this.hidden);
    gaussInit(vW, rng, 0.05);
    this._unpack();

    // scratch caches (single sample forward)
    this.h1 = new Float32Array(this.hidden);
    this.h2 = new Float32Array(this.hidden);
    this.logits = new Float32Array(this.K);
    this.probs = new Float32Array(this.K);
    this.lastLogits = new Float32Array(this.K);
    this.lastProbHeads = this.heads.map((k) => new Float32Array(k));
    this.lastH1 = new Float32Array(this.hidden);
    this.lastH2 = new Float32Array(this.hidden);
    this.lastV = 0;

    // gradients
    this.gW1 = new Float32Array(this.hidden * obsDim);
    this.gb1 = new Float32Array(this.hidden);
    this.gW2 = new Float32Array(this.hidden * this.hidden);
    this.gb2 = new Float32Array(this.hidden);
    this.gHeadW = new Float32Array(this.hidden * this.K);
    this.gHeadB = new Float32Array(this.K);
    this.gvW = new Float32Array(this.hidden);
    this.gvB = new Float32Array(1);
    this._grads = [this.gW1, this.gb1, this.gW2, this.gb2, this.gHeadW, this.gHeadB, this.gvW, this.gvB];
    this._params = this._paramViews();
    this.opt = this._params.map((p2) => new Adam(p2.length, this.lr));
  }

  _paramViews() {
    return [
      this.genome.subarray(this.off.W1, this.off.W1 + this.hidden * this.obsDim),
      this.genome.subarray(this.off.b1, this.off.b1 + this.hidden),
      this.genome.subarray(this.off.W2, this.off.W2 + this.hidden * this.hidden),
      this.genome.subarray(this.off.b2, this.off.b2 + this.hidden),
      this.genome.subarray(this.off.headW, this.off.headW + this.hidden * this.K),
      this.genome.subarray(this.off.headB, this.off.headB + this.K),
      this.genome.subarray(this.off.vW, this.off.vW + this.hidden),
      this.genome.subarray(this.off.vB, this.off.vB + 1),
    ];
  }

  _unpack() {
    // weights live directly in `genome`; nothing to copy.
    this._params = this._paramViews();
  }

  setGenome(flat) {
    if (flat.length !== this.nParams) throw new Error(`genome size ${flat.length} != ${this.nParams}`);
    this.genome.set(flat);
    this._unpack();
  }

  getGenome() {
    return Float32Array.from(this.genome);
  }

  forward(obs) {
    const { hidden, obsDim } = this;
    const g = this.genome;
    const W1o = this.off.W1;
    const b1o = this.off.b1;
    for (let h = 0; h < hidden; h++) {
      let s = g[b1o + h];
      const row = W1o + h * obsDim;
      for (let i = 0; i < obsDim; i++) s += g[row + i] * obs[i];
      const t = Math.tanh(s);
      this.h1[h] = t;
    }
    const W2o = this.off.W2;
    const b2o = this.off.b2;
    for (let h = 0; h < hidden; h++) {
      let s = g[b2o + h];
      const row = W2o + h * hidden;
      for (let i = 0; i < hidden; i++) s += g[row + i] * this.h1[i];
      this.h2[h] = Math.tanh(s);
    }
    const hWo = this.off.headW;
    const hBo = this.off.headB;
    for (let k = 0; k < this.K; k++) {
      let s = g[hBo + k];
      const row = hWo + k * hidden;
      for (let i = 0; i < hidden; i++) s += g[row + i] * this.h2[i];
      this.logits[k] = s;
    }
    let v = g[this.off.vB];
    const vWo = this.off.vW;
    for (let i = 0; i < hidden; i++) v += g[vWo + i] * this.h2[i];
    // keep a copy for backward
    this.lastLogits.set(this.logits);
    this.lastH1.set(this.h1);
    this.lastH2.set(this.h2);
    this.lastV = v;
    return v;
  }

  /** Sample all heads. Returns actions, summed log-prob and value. */
  act(obs, rng = this.rng, deterministic = false) {
    const value = this.forward(obs);
    const actions = new Uint8Array(this.heads.length);
    let logp = 0;
    let entropy = 0;
    for (let h = 0; h < this.heads.length; h++) {
      const k = this.heads[h];
      const off = this.headOffset[h];
      softmaxInto(this.logits.subarray(off), this.probs, 0, k);
      const p = this.probs;
      let pick = 0;
      if (deterministic) {
        let best = -1;
        for (let i = 0; i < k; i++) if (p[i] > best) { best = p[i]; pick = i; }
      } else {
        pick = sampleCategorical(p, k, rng);
      }
      actions[h] = pick;
      logp += Math.log(Math.max(1e-12, p[pick]));
      for (let i = 0; i < k; i++) entropy -= p[i] * Math.log(Math.max(1e-12, p[i]));
    }
    return { action: actions, logp, value, entropy };
  }

  valueOf(obs) {
    return this.forward(obs);
  }

  zeroGrad() {
    for (const g of this._grads) g.fill(0);
  }

  _backward(obs, dLogits, dValue) {
    const { hidden, obsDim } = this;
    const h1 = this.lastH1;
    const h2 = this.lastH2;
    const g = this.genome;
    // heads
    const hWo = this.off.headW;
    const gHo = this.gHeadW;
    for (let k = 0; k < this.K; k++) {
      const dk = dLogits[k];
      if (dk !== 0) {
        this.gHeadB[k] += dk;
        const row = hWo + k * hidden;
        const grow = k * hidden;
        for (let i = 0; i < hidden; i++) this.gHeadW[grow + i] += dk * h2[i];
      }
    }
    // value head
    if (dValue !== 0) {
      this.gvB[0] += dValue;
      for (let i = 0; i < hidden; i++) this.gvW[i] += dValue * h2[i];
    }
    // dh2 from heads + value
    const dh2 = new Float32Array(hidden);
    for (let k = 0; k < this.K; k++) {
      const dk = dLogits[k];
      if (dk === 0) continue;
      const row = hWo + k * hidden;
      for (let i = 0; i < hidden; i++) dh2[i] += g[row + i] * dk;
    }
    if (dValue !== 0) {
      const vWo = this.off.vW;
      for (let i = 0; i < hidden; i++) dh2[i] += g[vWo + i] * dValue;
    }
    // through tanh of layer 2
    const dz2 = new Float32Array(hidden);
    for (let i = 0; i < hidden; i++) dz2[i] = dh2[i] * (1 - h2[i] * h2[i]);
    const W2o = this.off.W2;
    for (let i = 0; i < hidden; i++) {
      const d = dz2[i];
      if (d === 0) continue;
      this.gb2[i] += d;
      const row = W2o + i * hidden;
      const grow = i * hidden;
      for (let j = 0; j < hidden; j++) this.gW2[grow + j] += d * h1[j];
    }
    const dh1 = new Float32Array(hidden);
    for (let i = 0; i < hidden; i++) {
      const d = dz2[i];
      if (d === 0) continue;
      const row = W2o + i * hidden;
      for (let j = 0; j < hidden; j++) dh1[j] += g[row + j] * d;
    }
    for (let j = 0; j < hidden; j++) dh1[j] *= 1 - h1[j] * h1[j];
    const W1o = this.off.W1;
    for (let i = 0; i < hidden; i++) {
      const d = dh1[i];
      if (d === 0) continue;
      this.gb1[i] += d;
      const row = W1o + i * obsDim;
      const grow = i * obsDim;
      for (let j = 0; j < obsDim; j++) this.gW1[grow + j] += d * obs[j];
    }
  }

  gradNorm() {
    let s = 0;
    for (const g of this._grads) for (let i = 0; i < g.length; i++) s += g[i] * g[i];
    return Math.sqrt(s);
  }

  step() {
    for (let i = 0; i < this._params.length; i++) this.opt[i].step(this._params[i], this._grads[i]);
  }

  /**
   * PPO update.
   * @param {{obs:Float32Array, actions:Uint8Array, logp:Float32Array, adv:Float32Array,
   *          ret:Float32Array, n:number}} batch
   */
  update(batch, cfg = this.cfg, rng = this.rng) {
    const rl = cfg.rl;
    const n = batch.n;
    if (!n) return { samples: 0 };
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    // Fisher–Yates with the env rng (deterministic given the seed)
    for (let i = n - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const t = order[i]; order[i] = order[j]; order[j] = t;
    }
    let policyLoss = 0;
    let valueLoss = 0;
    let entropySum = 0;
    let clipFrac = 0;
    let klSum = 0;
    let seen = 0;
    const dLogits = new Float32Array(this.K);
    const mb = Math.min(rl.minibatch, n);
    for (let epoch = 0; epoch < rl.epochs; epoch++) {
      for (let start = 0; start < n; start += mb) {
        this.zeroGrad();
        const end = Math.min(n, start + mb);
        for (let bi = start; bi < end; bi++) {
          const i = order[bi];
          const obs = batch.obs.subarray(i * this.obsDim, (i + 1) * this.obsDim);
          const value = this.forward(obs);
          const adv = clampf(batch.adv[i], -5, 5);
          const oldLogp = batch.logp[i];
          const ret = clampf(batch.ret[i], -10, 10);
          dLogits.fill(0);
          let newLogp = 0;
          let entropy = 0;
          for (let h = 0; h < this.heads.length; h++) {
            const k = this.heads[h];
            const off = this.headOffset[h];
            const a = batch.actions[i * this.heads.length + h];
            const lse = logSumExp(this.lastLogits.subarray(off), 0, k);
            const p = this.lastProbHeads[h];
            softmaxInto(this.lastLogits.subarray(off), p, 0, k);
            newLogp += this.lastLogits[off + a] - lse;
            let H = 0;
            for (let j = 0; j < k; j++) H -= p[j] * Math.log(Math.max(1e-12, p[j]));
            entropy += H;
          }
          const ratio = Math.exp(clampf(newLogp - oldLogp, -20, 20));
          const unclipped = ratio * adv;
          const clipped = clampf(ratio, 1 - rl.clip, 1 + rl.clip) * adv;
          const useUnclipped = unclipped <= clipped;
          const dLogp = useUnclipped ? -adv * ratio : 0;
          if (!useUnclipped) clipFrac++;
          for (let h = 0; h < this.heads.length; h++) {
            const k = this.heads[h];
            const off = this.headOffset[h];
            const a = batch.actions[i * this.heads.length + h];
            const p = this.lastProbHeads[h];
            let H = 0;
            for (let j = 0; j < k; j++) H -= p[j] * Math.log(Math.max(1e-12, p[j]));
            for (let j = 0; j < k; j++) {
              const pg = dLogp * ((j === a ? 1 : 0) - p[j]);
              const ent = rl.entropy * p[j] * (Math.log(Math.max(1e-12, p[j])) + H);
              dLogits[off + j] += pg + ent;
            }
          }
          policyLoss += -Math.min(unclipped, clipped);
          entropySum += entropy;
          klSum += oldLogp - newLogp;
          const dValue = rl.valueCoef * (value - ret);
          valueLoss += 0.5 * rl.valueCoef * (value - ret) * (value - ret);
          this._backward(obs, dLogits, dValue);
          seen++;
        }
        const gn = this.gradNorm();
        if (gn > rl.maxGradNorm) {
          const k2 = rl.maxGradNorm / (gn + 1e-9);
          for (const g of this._grads) for (let i = 0; i < g.length; i++) g[i] *= k2;
        }
        this.step();
      }
    }
    return {
      samples: seen,
      policyLoss: policyLoss / (seen || 1),
      valueLoss: valueLoss / (seen || 1),
      entropy: entropySum / (seen || 1),
      clipFrac: clipFrac / (seen || 1),
      approxKL: klSum / (seen || 1),
    };
  }

  toJSON() {
    return {
      obsDim: this.obsDim,
      heads: this.heads,
      hidden: this.hidden,
      genome: Array.from(this.genome),
      opt: this.opt.map((o) => o.toJSON()),
    };
  }

  loadJSON(j) {
    if (!j || !j.genome || j.genome.length !== this.nParams) return false;
    this.genome.set(j.genome);
    this._unpack();
    if (j.opt) j.opt.forEach((o, i) => this.opt[i]?.loadJSON(o));
    return true;
  }
}

/**
 * Compute GAE per agent trajectory. `transitions` are appended in decision
 * order and carry agentId; group them while preserving order.
 */
export function computeGAE(transitions, cfg) {
  const byAgent = new Map();
  for (const t of transitions) {
    let arr = byAgent.get(t.agentId);
    if (!arr) { arr = []; byAgent.set(t.agentId, arr); }
    arr.push(t);
  }
  const advById = new Float32Array(transitions.length);
  const retById = new Float32Array(transitions.length);
  let sumAdv = 0;
  let count = 0;
  const gamma = cfg.rl.gamma;
  const lambda = cfg.rl.lambda;
  for (const arr of byAgent.values()) {
    let gae = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      const t = arr[i];
      const nextV = t.done ? 0 : t.nextValue;
      const delta = t.reward + gamma * nextV - t.value;
      gae = delta + gamma * lambda * (t.done ? 0 : gae);
      t.adv = gae;
      t.ret = gae + t.value;
      sumAdv += gae;
      count++;
    }
  }
  return { advById, retById, meanAdv: sumAdv / (count || 1) };
}

/** Pack transitions into the flat batch the policy update consumes. */
export function packBatch(transitions, obsDim, heads, cfg, rng = Math.random) {
  const n = transitions.length;
  const obs = new Float32Array(n * obsDim);
  const actions = new Uint8Array(n * heads.length);
  const logp = new Float32Array(n);
  const adv = new Float32Array(n);
  const ret = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const t = transitions[i];
    obs.set(t.obs, i * obsDim);
    actions.set(t.action, i * heads.length);
    logp[i] = t.logp;
    adv[i] = t.adv;
    ret[i] = t.ret;
    mean += t.adv;
  }
  mean /= n || 1;
  let varA = 0;
  for (let i = 0; i < n; i++) varA += (adv[i] - mean) ** 2;
  const std = Math.sqrt(varA / (n || 1)) + 1e-6;
  for (let i = 0; i < n; i++) adv[i] = clampf((adv[i] - mean) / std, -5, 5);
  return { obs, actions, logp, adv, ret, n };
}

export function headSizesFrom(cfg) {
  return HEAD_NAMES.map((n) => cfg.heads?.[n] ?? [9, 3, 2, 6, 4][HEAD_NAMES.indexOf(n)]);
}
