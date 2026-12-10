// A very small policy network. It maps "what lesson am I doing, which stroke /
// swatch / layer is this, what does the target look like, and which seed" to a
// 10-number style vector. Evolution Strategies searches its weights.
//
// This is intentionally tiny: 16 → 20 → 10 (550 parameters) so a full stage
// can be trained in a browser tab in seconds, and a checkpoint stays small.

import { mulberry32, makeGaussian, clamp } from '../../../flycore/rng.js';
import { CONFIG } from '../../config.js';

export const INPUTS = 16;
export const HIDDEN = 20;
export const OUTPUTS = 10;
export const PARAM_COUNT = INPUTS * HIDDEN + HIDDEN + HIDDEN * OUTPUTS + OUTPUTS;

export class Policy {
  constructor(weights = null) {
    this.sizes = [INPUTS, HIDDEN, OUTPUTS];
    this.weights = weights ? Float32Array.from(weights) : Policy.initWeights(CONFIG.staging.rng.global, CONFIG.training.initScale);
    if (this.weights.length !== PARAM_COUNT) {
      this.weights = Policy.initWeights(CONFIG.staging.rng.global, CONFIG.training.initScale);
    }
  }

  static initWeights(seed = 1, scale = 0.3) {
    const rng = mulberry32(seed >>> 0);
    const gauss = makeGaussian(rng);
    const w = new Float32Array(PARAM_COUNT);
    // He-ish scaling: keep activations from saturating immediately.
    const s1 = scale / Math.sqrt(INPUTS);
    const s2 = scale / Math.sqrt(HIDDEN);
    let k = 0;
    for (let i = 0; i < INPUTS * HIDDEN; i++) w[k++] = gauss() * s1;
    for (let i = 0; i < HIDDEN; i++) w[k++] = gauss() * 0.05;
    for (let i = 0; i < HIDDEN * OUTPUTS; i++) w[k++] = gauss() * s2;
    for (let i = 0; i < OUTPUTS; i++) w[k++] = gauss() * 0.05;
    return w;
  }

  static fromJSON(obj) {
    if (!obj) return new Policy();
    if (Array.isArray(obj)) return new Policy(obj);
    if (obj.weights) return new Policy(obj.weights);
    return new Policy();
  }

  clone() {
    return new Policy(this.weights);
  }

  forward(input, out = new Float32Array(OUTPUTS)) {
    const w = this.weights;
    let k = 0;
    const hidden = new Float32Array(HIDDEN);
    for (let h = 0; h < HIDDEN; h++) {
      let sum = 0;
      for (let i = 0; i < INPUTS; i++) sum += input[i] * w[k++];
      hidden[h] = Math.tanh(sum + w[INPUTS * HIDDEN + h]);
    }
    k = INPUTS * HIDDEN + HIDDEN;
    for (let o = 0; o < OUTPUTS; o++) {
      let sum = 0;
      for (let h = 0; h < HIDDEN; h++) sum += hidden[h] * w[k++];
      out[o] = Math.tanh(sum + w[INPUTS * HIDDEN + HIDDEN + HIDDEN * OUTPUTS + o]);
    }
    return out;
  }

  style(ctx) {
    const input = encodeInput(ctx);
    const raw = this.forward(input);
    const style = new Array(OUTPUTS);
    for (let i = 0; i < OUTPUTS; i++) style[i] = (raw[i] + 1) / 2;
    return style;
  }

  toJSON() {
    return { sizes: this.sizes, weights: Array.from(this.weights, (v) => Number(v.toFixed(6))) };
  }
}

export function encodeInput({ stage = 1, index = 0, phase = 0, features = [], seed = 0 }) {
  const input = new Float32Array(INPUTS);
  input[stage - 1] = 1;
  input[6] = Math.sin((index / 6) * Math.PI * 2);
  input[7] = Math.cos((index / 6) * Math.PI * 2);
  for (let i = 0; i < 4; i++) input[8 + i] = clamp((features[i] ?? 0.5) * 2 - 1, -1, 1);
  input[12] = ((seed % 1000) / 1000) * 2 - 1;
  input[13] = Math.sin(phase * Math.PI * 2);
  input[14] = Math.cos(phase * Math.PI * 2);
  input[15] = 1;
  return input;
}

export function gaussianVector(seed, length, sigma = 1) {
  const rng = mulberry32(seed >>> 0);
  const gauss = makeGaussian(rng);
  const v = new Float32Array(length);
  for (let i = 0; i < length; i++) v[i] = gauss() * sigma;
  return v;
}

export function addWeights(a, b, scale = 1) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + b[i] * scale;
  return out;
}

export function weightedMean(candidates) {
  // candidates: [{weights, weight}]
  const out = new Float32Array(PARAM_COUNT);
  let total = 0;
  for (const c of candidates) total += c.weight;
  if (!total) return out;
  for (const c of candidates) {
    const w = c.weight / total;
    for (let i = 0; i < PARAM_COUNT; i++) out[i] += c.weights[i] * w;
  }
  return out;
}

export function blendWeights(a, b, t) {
  const wa = a instanceof Policy ? a.weights : a;
  const wb = b instanceof Policy ? b.weights : b;
  const out = new Float32Array(wa.length);
  for (let i = 0; i < wa.length; i++) out[i] = wa[i] * (1 - t) + wb[i] * t;
  return out;
}
