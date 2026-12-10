// FLYHUNT — the tiny shared policy used by the live auto-fly and the worker
// trainer. Inputs: 4×4 retina + 3 odour gradient + stamina. Outputs: yaw,
// pitch, throttle. 63 numbers. The live fly blends this with its innate
// stabiliser, so it is safe before training converges.

export const N_IN = 20;
export const N_OUT = 3;
export const N_PARAMS = N_IN * N_OUT + N_OUT;

export function initPolicy() {
  const p = new Float32Array(N_PARAMS);
  const w = (out, i) => out * N_IN + i;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const i = y * 4 + x;
      const cx = x - 1.5;
      const cy = y - 1.5;
      // yaw: look at the horizontal offset of the lit ommatidia
      p[w(0, i)] += cx * 0.42;
      // pitch: look at the vertical offset
      p[w(1, i)] += cy * 0.42;
      // throttle: anything visible means go
      p[w(2, i)] += 0.16;
    }
  }
  // smell: steer up the gradient
  p[w(0, 16)] = 0.55;
  p[w(1, 17)] = 0.45;
  p[w(2, 18)] = 0.10;
  p[w(2, 19)] = 0.12; // low stamina → a little less throttle
  p[N_IN * N_OUT + 0] = 0.0;
  p[N_IN * N_OUT + 1] = 0.05;
  p[N_IN * N_OUT + 2] = 0.55;
  return p;
}

export function policyAct(p, feats, out = null) {
  const o = out || new Float32Array(N_OUT);
  for (let k = 0; k < N_OUT; k++) {
    let acc = p[N_IN * N_OUT + k];
    const row = k * N_IN;
    for (let i = 0; i < N_IN; i++) acc += p[row + i] * feats[i];
    o[k] = Math.tanh(acc);
  }
  return o;
}

export function clonePolicy(p) {
  return new Float32Array(p);
}

export function mutate(p, rng, sigma) {
  const q = clonePolicy(p);
  for (let i = 0; i < q.length; i++) q[i] += gauss(rng) * sigma;
  return q;
}

export function crossover(a, b, rng) {
  const q = new Float32Array(a.length);
  for (let i = 0; i < q.length; i++) q[i] = rng() < 0.5 ? a[i] : b[i];
  return q;
}

function gauss(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
