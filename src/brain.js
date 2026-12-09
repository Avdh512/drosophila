// The real thing: a 720-neuron, 19,512-synapse subgraph of the MaleCNS v1.0
// connectome (FlyEM / Janelia, Cambridge, MRC LMB, Google; CC BY 4.0).
// Real cell types, real wiring, real signs. The graph is fixed; only the small
// readout below is trained. The 16 "sensory" cells are driven by the retina.
//
// Blob layout (little-endian): n u32, edges u32, nTypes u32, nIn u8, nPools u8,
// start u32[n+1], targets u16[edges], counts i16[edges], then per neuron
// (x f32, y f32, type u8, sign i8), inputs u16[nIn], pools (u16..., 0xFFFF),
// type names, per-neuron type names.

import { DATA } from './connectome.js';
import { mulberry32 } from './rng.js';

const raw = Uint8Array.from(atob(DATA), (c) => c.charCodeAt(0));
const dv = new DataView(raw.buffer);
let p = 0;
const u32 = () => {
  const v = dv.getUint32(p, true);
  p += 4;
  return v;
};
const u16 = () => {
  const v = dv.getUint16(p, true);
  p += 2;
  return v;
};
const i16 = () => {
  const v = dv.getInt16(p, true);
  p += 2;
  return v;
};
const f32 = () => {
  const v = dv.getFloat32(p, true);
  p += 4;
  return v;
};
const u8 = () => dv.getUint8(p++);
const i8 = () => dv.getInt8(p++);

export const N_N = u32();
const EDGE_N = u32();
const N_TYPES = u32();
export const N_SENS = u8();
export const N_POOL = u8();

const START = new Uint32Array(N_N + 1);
for (let i = 0; i <= N_N; i++) START[i] = u32();
const TARGET = new Uint16Array(EDGE_N);
for (let i = 0; i < EDGE_N; i++) TARGET[i] = u16();
const COUNT = new Int16Array(EDGE_N);
for (let i = 0; i < EDGE_N; i++) COUNT[i] = i16();

export const POS = new Float32Array(N_N * 2);
export const TYPES = new Uint8Array(N_N);
export const SIGN = new Int8Array(N_N);
for (let i = 0; i < N_N; i++) {
  POS[i * 2] = f32();
  POS[i * 2 + 1] = f32();
  TYPES[i] = u8();
  SIGN[i] = i8();
}

export const INPUTS = new Uint16Array(N_SENS);
for (let i = 0; i < N_SENS; i++) INPUTS[i] = u16();

export const POOLS = [];
for (let k = 0; k < N_POOL; k++) {
  const arr = [];
  for (;;) {
    const v = u16();
    if (v === 0xffff) break;
    arr.push(v);
  }
  POOLS.push(arr);
}

export const TYPE_NAMES = [];
for (let k = 0; k < N_TYPES; k++) {
  const len = u8();
  let s = '';
  for (let j = 0; j < len; j++) s += String.fromCharCode(u8());
  TYPE_NAMES.push(s);
}
// per-neuron type names are present in the blob; skip them
for (let i = 0; i < N_N; i++) {
  const len = u8();
  p += len;
}

export const N_OUT = 10;
export const N_GAIT = 6;
export const READOUT_IN = N_SENS + N_POOL + 1; // retina + pools + bias
export const GENOME_SIZE = READOUT_IN * N_OUT + N_OUT + N_GAIT;

// weights are synapse counts; one calibrated gain for all of them
const GAIN = 0.03;
const TAU = 0.024;
const V_TH = 1;
const TONIC = 0.2;
const DRIVE = 2.2;

// deterministic per-neuron "warmth" so the fixed graph is not silent
const WARM = new Float32Array(N_N);
{
  const rng = mulberry32(0x51f1e);
  for (let i = 0; i < N_N; i++) WARM[i] = rng() < 0.45 ? 0.04 + rng() * 0.16 : 0;
}

export class FlyBrain {
  constructor() {
    this.v = new Float32Array(N_N);
    this.refr = new Uint8Array(N_N);
    this.spike = new Uint8Array(N_N);
    this.prev = new Uint8Array(N_N);
    this.rate = new Float32Array(N_N);
    this.current = new Float32Array(N_N);
    this.poolRate = new Float32Array(N_POOL);

    this.w1 = new Float32Array(READOUT_IN * N_OUT);
    this.b = new Float32Array(N_OUT);
    this.gait = new Float32Array(N_GAIT);
    this.readIn = new Float32Array(READOUT_IN);
    this.out = new Float32Array(N_OUT);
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
    this.prev.fill(0);
    this.rate.fill(0);
    this.current.fill(0);
    this.poolRate.fill(0);
    this.spikeCount = 0;
    this.steps = 0;
  }

  think(x, dt) {
    const v = this.v;
    const refr = this.refr;
    const spike = this.spike;
    const cur = this.current;
    const rate = this.rate;
    const prev = this.prev;

    spike.fill(0);
    cur.fill(0);

    // the retina drives 16 real sensory cells
    for (let j = 0; j < N_SENS; j++) {
      if (x[j] > 0) cur[INPUTS[j]] += DRIVE;
      cur[INPUTS[j]] += 0.28;
    }
    // a little background so the fixed circuit is alive
    for (let i = 0; i < N_N; i++) cur[i] += TONIC + WARM[i];

    // deliver last step's spikes
    for (let i = 0; i < N_N; i++) {
      if (!prev[i]) continue;
      const s = SIGN[i] || 1;
      for (let e = START[i]; e < START[i + 1]; e++) {
        cur[TARGET[e]] += s * COUNT[e] * GAIN;
      }
    }

    const decay = dt / TAU;
    let fired = 0;
    for (let i = 0; i < N_N; i++) {
      if (refr[i] > 0) {
        refr[i]--;
        v[i] = 0;
        rate[i] *= 0.9;
        continue;
      }
      v[i] += decay * (cur[i] - v[i]);
      if (v[i] >= V_TH) {
        v[i] = 0;
        refr[i] = 1;
        spike[i] = 1;
        fired++;
      }
      rate[i] = rate[i] * 0.9 + spike[i] * 0.1;
    }

    prev.set(spike);
    this.spikeCount = fired;

    // readout: retina + pooled descending activity + bias
    const ri = this.readIn;
    for (let j = 0; j < N_SENS; j++) ri[j] = x[j];
    for (let k = 0; k < N_POOL; k++) {
      let sum = 0;
      const arr = POOLS[k];
      for (let m = 0; m < arr.length; m++) sum += rate[arr[m]];
      const r = arr.length ? sum / arr.length : 0;
      this.poolRate[k] = r;
      ri[N_SENS + k] = r * 0.0;
    }
    ri[READOUT_IN - 1] = 1;

    const w1 = this.w1;
    const o = this.out;
    for (let k = 0; k < N_OUT; k++) {
      let acc = this.b[k];
      const row = k * READOUT_IN;
      for (let j = 0; j < READOUT_IN; j++) acc += w1[row + j] * ri[j];
      o[k] = Math.tanh(acc);
    }

    this.steps++;
    return o;
  }

  activity() {
    return this.spikeCount / N_N;
  }
}

// a small sample of real edges, for the brain panel
export const EDGE_SRC = new Uint16Array(360);
export const EDGE_DST = new Uint16Array(360);
{
  let k = 0;
  const step = Math.max(1, Math.floor(EDGE_N / 360));
  for (let i = 0; i < N_N && k < 360; i++) {
    for (let e = START[i]; e < START[i + 1] && k < 360; e += step) {
      EDGE_SRC[k] = i;
      EDGE_DST[k] = TARGET[e];
      k++;
    }
  }
}
