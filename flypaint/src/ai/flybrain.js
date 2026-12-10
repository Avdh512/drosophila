// The fly's painting muse: a real 720-neuron / 19,512-synapse MaleCNS v1.0
// subgraph. The fixed connectome is driven by what the fly is looking at
// (stage, target, palette, attempt), and its pooled activity + readout shape
// the ten style knobs the landscape planner uses. The learned Policy still
// does the drawing; the connectome decides the mood, composition bias and
// micro-variation so every attempt is a different painting.

import { FlyBrain, N_N, N_SENS, N_OUT } from '../../../flycore/connectomeBrain.js';
import { mulberry32, makeGaussian, clamp } from '../../../flycore/rng.js';

const STYLE_DIMS = 10;
const SYNAPSES = 19512;

export class PaintBrain {
  constructor(seed = 1) {
    this.seed = seed >>> 0;
    this.brain = new FlyBrain();
    this.attempt = 0;
    this.totalSpikes = 0;
    this.activityAvg = 0;
    this.lastStyle = null;
    this.lastSeed = this.seed;
    this.readout = null;
    this._seedReadout(this.seed);
  }

  _seedReadout(seed) {
    const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    const gauss = makeGaussian(rng);
    const size = this.brain.w1.length + this.brain.b.length + this.brain.gait.length;
    const w = new Float32Array(size);
    for (let i = 0; i < size; i++) w[i] = gauss() * 0.1;
    this.readout = w;
    this.brain.load(w, 0);
  }

  // A new attempt gets a fresh membrane and a readout derived from the seed,
  // so the connectome is the same real circuit but its mood is not.
  beginAttempt(seed = this.seed, attempt = 0) {
    this.attempt = attempt >>> 0;
    this.seed = seed >>> 0;
    this.lastSeed = this.seed;
    this.totalSpikes = 0;
    this.activityAvg = 0;
    this.brain.reset();
    this._seedReadout((this.seed ^ Math.imul(this.attempt + 1, 0x9e3779b1)) >>> 0);
    return this;
  }

  // 16 sensory values: what the fly is looking at, plus stage and attempt.
  sense(ctx = {}) {
    const style = Array.isArray(ctx.style) ? ctx.style : this.lastStyle || new Array(STYLE_DIMS).fill(0.5);
    const seed = (ctx.seed ?? this.seed) >>> 0;
    const stage = clamp(Number(ctx.stage) || 6, 1, 6);
    const index = Number(ctx.index) || 0;
    const phase = Number(ctx.phase) || 0;
    const x = new Float32Array(N_SENS);
    const put = (i, v) => {
      if (i < N_SENS) x[i] = clamp(v, 0, 1);
    };
    put(0, stage / 6);
    put(1, (seed & 0xffff) / 0xffff);
    put(2, ((seed >>> 16) & 0xffff) / 0xffff);
    put(3, (index % 8) / 8);
    put(4, Math.sin(phase * Math.PI * 2) * 0.5 + 0.5);
    put(5, Math.cos(phase * Math.PI * 2) * 0.5 + 0.5);
    put(6, style[0] ?? 0.5); // warmth
    put(7, style[1] ?? 0.5); // horizon
    put(8, style[2] ?? 0.5); // mountain
    put(9, style[4] ?? 0.5); // snow
    put(10, style[6] ?? 0.5); // trees
    put(11, style[8] ?? 0.5); // clouds
    put(12, style[9] ?? 0.5); // cabin
    put(13, (this.attempt % 17) / 17);
    put(14, 0.5);
    put(15, 1);

    // Let the fixed circuit settle. Each step is one 45 ms frame.
    const steps = 5;
    let activity = 0;
    for (let k = 0; k < steps; k++) {
      x[14] = (k + 1) / steps;
      this.brain.think(x, 0.045);
      activity += this.brain.activity();
      this.totalSpikes += this.brain.spikeCount;
    }
    this.activityAvg = activity / steps;
    this.lastStyle = style.slice();
    return {
      activity: this.activityAvg,
      spikes: this.totalSpikes,
      steps: this.brain.steps,
      pools: this.brain.poolRate,
      out: this.brain.out,
    };
  }

  // The connectome's current mood as ten 0..1 knobs. Pooled descending
  // activity is mixed with the tiny readout; no randomness is used here, so
  // the same seed and senses give the same mood.
  muse() {
    const pools = this.brain.poolRate;
    const out = this.brain.out;
    const raw = new Array(STYLE_DIMS);
    for (let i = 0; i < STYLE_DIMS; i++) {
      const p = pools.length ? pools[i % pools.length] : 0;
      const o = out[i % N_OUT] || 0;
      raw[i] = Math.tanh(o * 1.15 + p * 5.5 + (this.activityAvg - 0.05) * 7);
    }
    // Centre the mood around 0.5 so the connectome pushes some knobs up and
    // others down, instead of lifting every knob at once.
    const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
    const mood = new Array(STYLE_DIMS);
    for (let i = 0; i < STYLE_DIMS; i++) {
      mood[i] = clamp(0.5 + (raw[i] - mean) * 1.75, 0.02, 0.98);
    }
    return mood;
  }

  // Blend the learned style with the connectome mood. `strength` is how much
  // of the painting the brain owns; `jitter` is per-stroke hand variation.
  modulate(base, ctx = {}) {
    const info = this.sense(ctx);
    const mood = this.muse();
    const strength = clamp(ctx.strength ?? 0.34, 0, 0.65);
    const jitter = clamp(ctx.jitter ?? 0.05, 0, 0.14);
    const seed = (this.seed ^ (Number(ctx.seed) >>> 0) ^ Math.imul(this.attempt + 1, 0x85ebca6b)) >>> 0;
    const rng = mulberry32(seed);
    const out = base.map((v, i) =>
      clamp(Number(v) * (1 - strength) + mood[i] * strength + (rng() - 0.5) * jitter, 0, 1),
    );
    this.lastMood = mood;
    this.lastInfo = info;
    return out;
  }

  metrics() {
    return {
      neurons: N_N,
      synapses: SYNAPSES,
      activity: this.activityAvg,
      spikes: this.totalSpikes,
      steps: this.brain.steps,
      seed: this.seed,
      attempt: this.attempt,
    };
  }
}

// Drop-in policy wrapper: every style request goes through the connectome, so
// all six stages (and every stroke in them) feel the brain's mood.
export class BrainPolicy {
  constructor(policy, brain, ctx = {}) {
    this.policy = policy;
    this.brain = brain;
    this.ctx = ctx;
  }

  style(ctx = {}) {
    const base = this.policy.style(ctx);
    return this.brain.modulate(base, {
      ...this.ctx,
      ...ctx,
      stage: ctx.stage ?? this.ctx.stage,
      seed: ctx.seed ?? this.ctx.seed,
    });
  }

  get weights() {
    return this.policy.weights;
  }
}
