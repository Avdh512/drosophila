// flycore/rng.js — seedable PRNG shared by every fly module.
// Deterministic across runs and workers. State is serialisable so a checkpoint
// can resume exactly where it left off.

/** FNV-1a string hash -> uint32 seed. */
export function hashSeed(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * mulberry32. `rng.state` is the full internal state (uint32) and can be
 * written back when restoring a checkpoint.
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  const rng = function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Object.defineProperty(rng, 'state', {
    get: () => a,
    set: (v) => {
      a = v >>> 0;
    },
  });
  Object.defineProperty(rng, 'seed', { value: seed >>> 0 });
  return rng;
}

/** Box-Muller with a cached spare, one generator per trainer. */
export function makeGaussian(rng) {
  let spare = null;
  return function gauss() {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u === 0) u = rng();
    const v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

export function randomSeed() {
  const c = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto : null;
  if (c) {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return (buf[0] ^ (Date.now() & 0xffffffff)) >>> 0;
  }
  return (Math.random() * 0xffffffff) >>> 0;
}

export function pick(rng, arr) {
  return arr[Math.min(arr.length - 1, (rng() * arr.length) | 0)];
}

export function shuffle(rng, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function wrapPi(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

