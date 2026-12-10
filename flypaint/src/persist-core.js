// Pure checkpoint helpers. No DOM and no filesystem, so the same code is used
// by the browser, the Node server and the resume test.

export const CHECKPOINT_VERSION = 1;

export function makeRunStamp(date = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function checkpointPayload(state, now = new Date()) {
  return {
    version: CHECKPOINT_VERSION,
    savedAt: now.toISOString(),
    stage: state.stage ?? 1,
    episode: state.episode ?? 0,
    attempt: state.attempt ?? 0,
    seed: state.seed ?? 0,
    brainSeed: state.brainSeed ?? state.seed ?? 0,
    rng: {
      global: state.rng?.global ?? 0,
      episode: state.rng?.episode ?? 0,
    },
    config: state.config ? JSON.parse(JSON.stringify(state.config)) : null,
    weights: deepClone(state.weights || {}),
    optimizer: deepClone(state.optimizer || {}),
    rewards: deepClone(state.rewards || {}),
    scores: deepClone(state.scores || {}),
    passed: Array.isArray(state.passed) ? state.passed.slice() : [],
    best: deepClone(state.best || null),
    gallery: Array.isArray(state.gallery) ? state.gallery.slice(-200) : [],
    galleryCounter: state.galleryCounter ?? 0,
    promptMemory: Array.isArray(state.promptMemory) ? state.promptMemory.slice(-30) : [],
    lastPrompt: state.lastPrompt || '',
    stats: deepClone(state.stats || {}),
    env: deepClone(state.env || null),
  };
}

export function checkpointScore(cp) {
  const best = Number(cp?.best?.score);
  if (Number.isFinite(best)) return best;
  const scores = Object.values(cp?.scores || {})
    .map(Number)
    .filter((v) => Number.isFinite(v));
  return scores.length ? Math.max(...scores) : -1;
}

export function validateCheckpoint(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not an object' };
  if (obj.version !== CHECKPOINT_VERSION) return { ok: false, reason: `unsupported version ${obj.version}` };
  if (!obj.stage || obj.stage < 1 || obj.stage > 6) return { ok: false, reason: 'bad stage' };
  if (!obj.weights || typeof obj.weights !== 'object') return { ok: false, reason: 'no weights' };
  if (!obj.config) return { ok: false, reason: 'no config' };
  return { ok: true };
}

export function milestoneName(stage, existingNames = [], now = new Date()) {
  const base = `stage_${stage}.ckpt`;
  if (!existingNames.includes(base)) return base;
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  let name = `stage_${stage}_${stamp}.ckpt`;
  let i = 2;
  while (existingNames.includes(name)) name = `stage_${stage}_${stamp}_${i++}.ckpt`;
  return name;
}

export function galleryBaseName(stage, counter, seed) {
  return `stage${stage}_${String(counter).padStart(4, '0')}_${seed >>> 0}`;
}

export function deepClone(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

export function approxEqual(a, b, eps = 1e-6) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= eps;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!approxEqual(a[i], b[i], eps)) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) if (!approxEqual(a[k], b[k], eps)) return false;
    return true;
  }
  return a === b;
}
