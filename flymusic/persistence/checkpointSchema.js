// flymusic/persistence/checkpointSchema.js — portable checkpoint envelope.
// The browser equivalent of a model checkpoint: weights, optimizer state,
// counters, RNG state, config, history and per-fly data in one JSON document.

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const CHECKPOINT_FORMAT = 'flymusic.ckpt';
export const CHECKPOINT_VERSION = 1;

export function makeCheckpoint(state, meta = {}) {
  const body = JSON.stringify(state);
  return {
    format: CHECKPOINT_FORMAT,
    version: CHECKPOINT_VERSION,
    savedAt: new Date().toISOString(),
    meta: {
      app: 'flymusic',
      ...meta,
    },
    checksum: fnv1a(body),
    state,
  };
}

export function verifyCheckpoint(env) {
  if (!env || typeof env !== 'object') return { ok: false, error: 'empty checkpoint' };
  if (env.format !== CHECKPOINT_FORMAT) return { ok: false, error: 'not a flymusic checkpoint' };
  if (!env.state || typeof env.state !== 'object') return { ok: false, error: 'missing state' };
  const body = JSON.stringify(env.state);
  const sum = fnv1a(body);
  if (env.checksum && env.checksum !== sum) {
    return { ok: false, error: `checksum mismatch (${env.checksum} != ${sum})` };
  }
  return { ok: true, state: env.state, meta: env.meta || {}, savedAt: env.savedAt };
}

/** Stable, readable summary for the Files / checkpoint menus. */
export function summarizeCheckpoint(env) {
  const s = env?.state || {};
  return {
    name: env?.meta?.name || 'unknown',
    savedAt: env?.savedAt || '',
    kind: env?.meta?.kind || 'manual',
    stage: s.stage ?? 1,
    episode: s.globalEpisode ?? 0,
    bestScore: s.bestScore ?? 0,
    songs: s.songsWritten ?? 0,
    seed: s.seed ?? null,
    flies: Array.isArray(s.band) ? s.band.length : 0,
  };
}

/** Default, complete learning state. Every new run starts from this. */
export function createLearningState({ config, seed, band }) {
  return {
    appVersion: config?.version || '1.0.0',
    seed: seed >>> 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    stage: 1,
    globalEpisode: 0,
    bestScore: 0,
    stageScores: [0, 0, 0, 0, 0, 0, 0, 0],
    examPassed: [false, false, false, false, false, false, false, false],
    reportCards: {},
    songsWritten: 0,
    lastSong: null,
    history: [],
    config: JSON.parse(JSON.stringify(config)),
    rng: { seed: seed >>> 0, state: seed >>> 0 },
    band: band.map((f) => ({
      id: f.id,
      name: f.name,
      role: f.role,
      color: f.color,
      accessory: f.accessory,
      personality: { ...f.personality },
      stages: {},
      totalAttempts: 0,
      totalReward: 0,
      bestScore: 0,
      currentStage: 1,
      notesPlayed: 0,
      songs: [],
    })),
    totals: { attempts: 0, notes: 0, secondsPracticed: 0, stagePasses: 0 },
  };
}
