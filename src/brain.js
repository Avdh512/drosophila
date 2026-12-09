// A compact spiking "fly brain": 48 leaky integrate-and-fire neurons wired in
// the style of the Drosophila connectome (sensory -> local interneurons ->
// descending), with a fixed random-but-structured graph and a small learned
// readout.  This is NOT the 166,700-neuron MaleCNS connectome; see README.
//
// 8 sensory neurons -> 32 local interneurons -> 8 descending neurons
// The readout sees the 8 raw senses plus 5 pooled spike rates, and turns them
// into 10 motor controls.  Only the readout + gait bias are trained.

import { mulberry32 } from './rng.js';

export const N_SENS = 16;
export const N_LOCAL = 32;
export const N_DESC = 8;
export const N_N = N_SENS + N_LOCAL + N_DESC; // 48
export const N_POOL = 5;
export const READOUT_IN = N_SENS + N_POOL + 1; // 22
export const N_OUT = 10;
export const N_GAIT = 6;
export const GENOME_SIZE = READOUT_IN * N_OUT + N_OUT + N_GAIT; // 236

const TAU = 0.028;
const V_TH = 1;
const V_RESET = 0;
const REFRACT = 1;

// --- fixed wiring, shared by every fly -------------------------------------
function buildWiring(seed) {
  const rng = mulberry32(seed);
  const outStart = new Int32Array(N_N + 1);
  const outTarget = [];
  const outWeight = [];
  const tonic = new Float32Array(N_N);
  const inh = new Uint8Array(N_N);

  // Dale's law: a neuron is excitatory or inhibitory, never both.
  for (let i = N_SENS; i < N_N; i++) inh[i] = rng() < 0.22 ? 1 : 0;
  // descending neurons are mostly output-side, keep them excitatory-ish
  for (let i = N_SENS + N_LOCAL; i < N_N; i++) inh[i] = rng() < 0.12 ? 1 : 0;

  const add = (s, t, w) => {
    outTarget.push(t);
    outWeight.push(w);
  };

  // sensory -> local (dense, topographic-ish)
  for (let s = 0; s < N_SENS; s++) {
    const base = N_SENS + Math.floor((s / N_SENS) * N_LOCAL);
    for (let l = 0; l < N_LOCAL; l++) {
      if (rng() < 0.55) {
        const v = 0.34 + rng() * 0.22;
        add(s, N_SENS + ((base + l) % N_LOCAL), v);
      }
    }
  }

  // local recurrent matrix: sparse, small-world-ish (local + a few long range)
  for (let a = 0; a < N_LOCAL; a++) {
    for (let b = 0; b < N_LOCAL; b++) {
      if (a === b) continue;
      const near = Math.abs(a - b) < 5 || Math.abs(a - b) > N_LOCAL - 5;
      const p = near ? 0.30 : 0.10;
      if (rng() < p) {
        const sign = inh[N_SENS + a] ? -1 : 1;
        add(N_SENS + a, N_SENS + b, sign * (0.20 + rng() * 0.16));
      }
    }
  }

  // local -> descending
  for (let a = 0; a < N_LOCAL; a++) {
    for (let d = 0; d < N_DESC; d++) {
      if (rng() < 0.22) {
        const sign = inh[N_SENS + a] ? -1 : 1;
        add(N_SENS + a, N_SENS + N_LOCAL + d, sign * (0.30 + rng() * 0.18));
      }
    }
  }

  // descending -> local feedback (the loop that makes it a brain, not a chain)
  for (let d = 0; d < N_DESC; d++) {
    for (let a = 0; a < N_LOCAL; a++) {
      if (rng() < 0.08) add(N_SENS + N_LOCAL + d, N_SENS + a, 0.22 + rng() * 0.12);
    }
  }

  // a little spontaneous activity so the network is alive before it is touched
  for (let i = N_SENS; i < N_N; i++) tonic[i] = rng() < 0.55 ? 1.02 + rng() * 0.45 : 0.25;

  outStart[0] = 0;
  for (let i = 0; i < N_N; i++) {
    outStart[i + 1] = outTarget.length;
  }
  // bucket edges by source using a counting sort
  const counts = new Int32Array(N_N);
  const src = new Int32Array(outTarget.length);
  for (let i = 0; i < N_N; i++) src.fill(i, outStart[i], outStart[i + 1]);
  const tgt = Int32Array.from(outTarget);
  const wgt = Float32Array.from(outWeight);
  const start = new Int32Array(N_N + 1);
  for (let i = 0; i < src.length; i++) counts[src[i]]++;
  for (let i = 0; i < N_N; i++) start[i + 1] = start[i] + counts[i];
  const pos = Int32Array.from(start.subarray(0, N_N));
  const T = new Int32Array(tgt.length);
  const W = new Float32Array(tgt.length);
  for (let i = 0; i < src.length; i++) {
    const p = pos[src[i]]++;
    T[p] = tgt[i];
    W[p] = wgt[i];
  }
  return { start, target: T, weight: W, tonic, inh };
}

const WIRING = buildWiring(0x5f3a91);

export class FlyBrain {
  constructor() {
    // membrane state
    this.v = new Float32Array(N_N);
    this.refr = new Uint8Array(N_N);
    this.spike = new Uint8Array(N_N); // 1 for the current step (for drawing)
    this.prev = new Uint8Array(N_N);
    this.rate = new Float32Array(N_N); // smoothed firing rate, 0..1
    this.current = new Float32Array(N_N);

    this.w1 = new Float32Array(READOUT_IN * N_OUT);
    this.b = new Float32Array(N_OUT);
    this.gait = new Float32Array(N_GAIT);
    this.readIn = new Float32Array(READOUT_IN);
    this.out = new Float32Array(N_OUT);

    this.poolStart = [0, 8, 16, 24, 32];
    this.poolIdx = new Int32Array(N_LOCAL);
    for (let i = 0; i < N_LOCAL; i++) this.poolIdx[i] = N_SENS + i;

    this.spikeCount = 0;
    this.steps = 0;
  }

  load(flat, offset = 0) {
    const n1 = this.w1.length;
    this.w1.set(flat.subarray(offset, offset + n1));
    this.b.set(flat.subarray(offset + n1, offset + n1 + N_OUT));
    this.gait.set(flat.subarray(offset + n1 + N_OUT, offset + n1 + N_OUT + N_GAIT));
  }

  reset() {
    this.v.fill(0);
    this.refr.fill(0);
    this.spike.fill(0);
    this.rate.fill(0);
    this.current.fill(0);
    this.prev.fill(0);
    this.spikeCount = 0;
    this.steps = 0;
  }

  // One 1/60 s of brain time. x is the eight senses, 0..1-ish.
  think(x, dt) {
    const v = this.v;
    const refr = this.refr;
    const spike = this.spike;
    const cur = this.current;
    const rate = this.rate;

    spike.fill(0);
    cur.fill(0);
    const prev = this.prev;

    // sensory drive, folded into the membrane current
    for (let s = 0; s < N_SENS; s++) cur[s] += 1.15 + x[s] * 0.85;
    // tonic drive keeps the circuit alive
    const tonic = WIRING.tonic;
    for (let i = N_SENS; i < N_N; i++) cur[i] += tonic[i];

    // deliver last step's spikes (one-step synaptic delay)
    const start = WIRING.start;
    const target = WIRING.target;
    const weight = WIRING.weight;
    for (let i = 0; i < N_N; i++) {
      if (!prev[i]) continue;
      for (let e = start[i]; e < start[i + 1]; e++) cur[target[e]] += weight[e];
    }

    const decay = dt / TAU;
    let fired = 0;
    for (let i = 0; i < N_N; i++) {
      if (refr[i] > 0) {
        refr[i]--;
        v[i] = V_RESET;
        rate[i] *= 0.9;
        continue;
      }
      v[i] += decay * (cur[i] - v[i]);
      if (v[i] >= V_TH) {
        v[i] = V_RESET;
        refr[i] = REFRACT;
        spike[i] = 1;
        fired++;
      }
      rate[i] = rate[i] * 0.9 + spike[i] * 0.1;
    }

    // swap the spike buffer (two preallocated arrays, no allocation)
    prev.set(spike);
    this.spikeCount = fired;

    // readout: raw senses + pooled rates + bias
    const ri = this.readIn;
    for (let s = 0; s < N_SENS; s++) ri[s] = x[s];
    for (let p = 0; p < N_POOL; p++) {
      let sum = 0;
      const a = this.poolStart[p];
      for (let k = 0; k < 8; k++) sum += rate[N_SENS + a + k];
      ri[N_SENS + p] = sum * 0.125;
    }
    ri[READOUT_IN - 1] = 1;

    const w1 = this.w1;
    const o = this.out;
    for (let k = 0; k < N_OUT; k++) {
      let s = this.b[k];
      const row = k * READOUT_IN;
      for (let j = 0; j < READOUT_IN; j++) s += w1[row + j] * ri[j];
      o[k] = Math.tanh(s);
    }

    this.steps++;
    return o;
  }

  // convenience for the UI: how many neurons fired in the last step
  activity() {
    return this.spikeCount / N_N;
  }
}

// --- read-only views of the fixed wiring, for the brain panel ---------------
const EDGE_N = WIRING.target.length;
const edgeSrc = new Uint8Array(EDGE_N);
const edgeDst = new Uint8Array(EDGE_N);
{
  let p = 0;
  for (let i = 0; i < N_N; i++) {
    for (let e = WIRING.start[i]; e < WIRING.start[i + 1]; e++) {
      edgeSrc[p] = i;
      edgeDst[p] = WIRING.target[e];
      p++;
    }
  }
}
export const EDGE_SRC = edgeSrc;
export const EDGE_DST = edgeDst;
export const NEURON_INH = WIRING.inh;
