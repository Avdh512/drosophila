// flymaze/config.js — THE config file. Every tunable lives here.
// Units: 1 world unit ≈ 10 cm. Cell 2.4 units ≈ a 24 cm maze corridor.

import { hashSeed } from '../flycore/rng.js';

export const VERSION = '1.0.0';

export const CONFIG = {
  seed: 20261210,
  preset: 'training',
  difficulty: 3, // 1..5
  mode: 'rl', // 'rl' (default) | 'evolution'
  randomSeedOnNewMaze: false,

  fly: {
    count: 4,
    maxCount: 100,
    bodyLength: 1.0,
    radius: 0.24,
    spawnJitter: 0.55,
    sensorHz: 15,
    decisionHz: 10, // brain acts 10x/s; physics still 60x/s
    startYawSpread: Math.PI * 2,
    innateThrust: 0.22, // small forward bias so generation 0 is not comatose
    maxCrashesBeforeStunLock: 999,
    playerBoost: 1.55,
    playerThrust: 0.85,
  },

  maze: {
    width: 13, // odd; overridden by difficulty unless a preset fixes it
    depth: 13,
    levels: 3,
    cell: 2.4,
    levelHeight: 3.15,
    wallHeight: 2.7,
    wallThickness: 0.2,
    floorThickness: 0.14,
    braid: 0.08, // 0 = perfect maze, 1 = many loops
    shaftCount: 3, // per floor gap
    atriumCount: 1,
    tunnelCount: 3,
    ventCount: 2,
    gapCount: 2,
    dropCount: 1,
    propDensity: 0.14,
    exitRadius: 1.35,
    startPadRadius: 1.1,
    hubRadius: 1.55,
    smellRange: 24, // cells BFS cap (visual only)
    windStrength: 0.55,
    windSwirl: 0.9,
    odorNoise: 0.06,
    pheromoneDecay: 0.985,
    pheromoneCap: 3,
    deadEndPheromone: 1.6,
    crashPheromone: 0.9,
  },

  evolution: {
    population: 4,
    elite: 2, // kept unchanged
    parents: 3,
    mutationRate: 0.06,
    mutationSigma: 0.14,
    geneMutationRate: 0.25,
    geneSigma: 0.08,
    tournament: 3,
    noveltyWeight: 0.8,
    crashPenalty: 2.4,
    stuckPenalty: 4,
    timeBonus: 220,
    escapeBonus: 600,
    hubReward: 260,
    progressWeight: 9,
    autoAdvance: true,
    maxGenerationSeconds: 120,
    minGenerationSeconds: 8,
  },

  rl: {
    hidden: 8,
    sigma: 0.2,
    gamma: 0.99,
    lr: 0.01,
    clip: 5,
    maxStepsPerFly: 700,
    stepRewardScale: 1.0,
    terminalReward: 180,
    updateEachGeneration: true,
  },

  sensors: {
    rays: 12,
    pheromoneDirs: 6,
    smellDirs: 6,
    includeSpeedHeight: true,
  },

  hazards: {
    enabled: true,
    fan: { count: 2, radius: 1.55, speed: 5.2, force: 11, stun: 0.35 },
    paper: { count: 2, drag: 0.22, hold: 1.6, size: 1.5 },
    hand: { count: 1, period: 10.5, telegraph: 1.3, down: 0.6, radius: 1.3 },
    web: { count: 2, radius: 1.45, drag: 0.18, hold: 1.9 },
    wind: { count: 3, force: 7.5, radius: 1.5 },
    door: { count: 2, period: 9, closedFraction: 0.45 },
    switch: { count: 2, radius: 0.9 },
  },

  experiments: {
    blindLeftEye: false,
    weakWings: false,
    smell: true,
    pheromone: true,
    windScale: 1,
  },

  memory: {
    persist: true,
    key: 'flymaze.memory.v1',
    maxAgeDays: 45,
  },

  camera: {
    followDistance: 3.4,
    followMin: 0.8,
    followMax: 16,
    fov: 62,
    topHeight: 52,
    freeSpeed: 10,
    eyeHz: 15,
    eyeSize: 32, // 32x32 per eye, as specified
  },

  loop: {
    dt: 1 / 60,
    speeds: [1, 2, 5, 10],
    maxStepsPerFrame: 14,
    uiHz: 12,
    mapHz: 12,
    graphEveryGeneration: true,
  },

  ui: {
    toastSeconds: 3.4,
    minimapSize: 220,
    showCeilings: false,
    autoFollowNewFly: true,
    maxTrailPoints: 240,
  },

  persistence: {
    enabled: true,
    autoResume: true,
    autosaveSeconds: 30,
    saveEveryEpisodes: 50, // mandatory default
    keepMilestones: 200,
    checkpointPrefix: 'ckpt/',
    outputRoot: 'flymaze',
    maxPathPoints: 1200,
  },

  theme: {
    bg: '#0a0f0c',
    fog: '#0a0f0c',
    floor: '#1b2a24',
    wall: '#263b31',
    wallWarm: '#3b3324',
    accent: '#e0705a',
    cool: '#6f9fe0',
    glow: '#ffd28a',
    exit: '#8fffc4',
    hazard: '#ff8a6a',
    paper: '#e8d27a',
    web: '#cbd8d4',
    start: '#7fd0ff',
  },
};

/**
 * Presets. `curated` entries are hand-authored overrides on top of the
 * generator (fixed seed, chosen shafts/switches/hazard anchors), i.e. the
 * "hand-designed levels" from the brief.
 */
export const PRESETS = {
  training: {
    label: 'Training Box',
    seed: 1207,
    difficulty: 1,
    maze: { width: 9, depth: 9, levels: 6, shaftCount: 4, braid: 0.2, tunnelCount: 1, ventCount: 1 },
    curated: { start: [1, 1, 0], exit: [7, 1, 5] },
  },
  warehouse: {
    label: 'The Warehouse',
    seed: 20261210,
    difficulty: 3,
    maze: { width: 13, depth: 13, levels: 10, shaftCount: 6, braid: 0.07 },
    curated: null,
  },
  cabinet: {
    label: 'The Cabinet',
    seed: 424242,
    difficulty: 4,
    maze: { width: 15, depth: 15, levels: 12, shaftCount: 8, braid: 0.03, atriumCount: 2 },
    curated: {
      // authored anchor points (cell x, cell z, level)
      start: [1, 13, 0],
      exit: [13, 1, 11],
      forcedShafts: [
        [3, 3, 0],
        [11, 3, 2],
        [5, 11, 4],
        [11, 11, 6],
      ],
      forcedSwitch: [7, 7, 3],
    },
  },
  'the-vent': {
    label: 'The Vent',
    seed: 913377,
    difficulty: 5,
    maze: {
      width: 17,
      depth: 17,
      levels: 14,
      shaftCount: 6,
      ventCount: 4,
      tunnelCount: 5,
      gapCount: 4,
      braid: 0.02,
    },
    curated: {
      start: [1, 15, 0],
      exit: [15, 1, 13],
      forcedShafts: [
        [3, 13, 0],
        [13, 3, 3],
        [3, 3, 6],
        [13, 13, 9],
      ],
    },
  },
};

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!patch) return out;
  for (const [k, v] of Object.entries(patch)) {
    if (isObj(v) && isObj(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = Array.isArray(v) ? v.slice() : v;
  }
  return out;
}

/**
 * Resolve preset + difficulty + user overrides into one plain config object.
 * Deterministic: the same arguments always return the same maze dimensions.
 */
export function resolveConfig(presetKey = CONFIG.preset, difficulty = null, overrides = {}) {
  const preset = PRESETS[presetKey] || PRESETS.warehouse;
  const diff = difficulty ?? preset.difficulty ?? CONFIG.difficulty;
  const size = 9 + Math.max(1, Math.min(5, diff)) * 2;
  const levels = Math.max(3, Math.min(5, 2 + Math.ceil(diff / 1.6)));
  const scaled = {
    preset: presetKey,
    difficulty: diff,
    seed: preset.seed ?? CONFIG.seed,
    maze: {
      width: preset.maze?.width ?? (size % 2 ? size : size + 1),
      depth: preset.maze?.depth ?? (size % 2 ? size : size + 1),
      levels: preset.maze?.levels ?? levels,
      shaftCount: Math.max(2, Math.round(1.2 + diff * 0.8)),
      atriumCount: diff >= 3 ? 1 + Math.floor(diff / 3) : 1,
      tunnelCount: Math.round(1 + diff * 1.1),
      ventCount: 1 + Math.floor(diff * 0.7),
      gapCount: Math.round(0.5 + diff * 0.6),
      dropCount: Math.max(1, Math.round(diff * 0.55)),
      braid: Math.max(0, 0.16 - diff * 0.03),
      propDensity: 0.08 + diff * 0.025,
    },
    hazards: {
      fan: { count: Math.max(0, diff - 1) },
      paper: { count: Math.max(0, diff - 2) },
      hand: { count: diff >= 3 ? 1 : 0 },
      web: { count: Math.max(0, diff - 1) },
      wind: { count: Math.max(0, diff - 1) },
      door: { count: diff >= 2 ? 1 + Math.floor((diff - 2) / 2) : 0 },
      switch: { count: diff >= 2 ? 1 : 0 },
    },
  };
  const merged = deepMerge(deepMerge(CONFIG, preset.maze ? { maze: preset.maze } : {}), scaled);
  merged.fly.count = Math.min(merged.fly.maxCount, merged.fly.count);
  merged.evolution.population = merged.fly.count;
  merged.presetLabel = preset.label;
  merged.curated = preset.curated || null;
  merged.maze.width = merged.maze.width % 2 ? merged.maze.width : merged.maze.width + 1;
  merged.maze.depth = merged.maze.depth % 2 ? merged.maze.depth : merged.maze.depth + 1;
  merged.maze.levels = Math.max(3, Math.min(40, merged.maze.levels));
  return deepMerge(merged, overrides);
}

/** Daily seed challenge, e.g. 2026-12-10 -> stable uint32. */
export function dailySeed(date = new Date()) {
  const d = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
  return { key: d, seed: hashSeed(`flymaze-${d}`) };
}

export function configSignature(cfg) {
  const pick = {
    preset: cfg.preset,
    seed: cfg.seed,
    difficulty: cfg.difficulty,
    maze: cfg.maze,
    hazards: cfg.hazards,
    mode: cfg.mode,
    experiments: cfg.experiments,
  };
  return hashSeed(JSON.stringify(pick)).toString(16);
}
