// flycolony/config.js — THE config file. Every tunable in one place, shared by
// the browser viewer, the headless trainer and the tests.
//
// Units: 1 world unit ≈ 6 cm. Grid cell = 0.45 units. One sim day = 120 s at 1×.
// A fly is ~0.5 units long, so the 32×32-unit world is roughly a 2 m corner of
// an orchard — small enough that a walking fly can cross it, big enough that
// flight is clearly worth it.

import { hashSeed } from '../flycore/rng.js';

export const VERSION = '1.1.1';

// Multi-discrete action heads: [move, vertical, mode, interact, signal].
export const ACTION_HEADS = Object.freeze([9, 3, 2, 6, 4]);
export const ACTION_NAMES = Object.freeze({
  move: ['stay', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
  vertical: ['down', 'level', 'up'],
  mode: ['walk', 'fly'],
  interact: ['none', 'eat', 'grab/drop', 'feed/mate', 'build/farm', 'attack'],
  signal: ['none', 'food trail', 'alarm', 'recruit'],
});

export const CONFIG = {
  version: VERSION,
  seed: 20261210,
  fresh: false,
  colonyName: 'Hive of Flies',
  rivalName: 'Ember Comb',

  // ---------------------------------------------------------------- world ----
  world: {
    cells: 72, // 72 × 72 pheromone grid
    cell: 0.45, // world units per cell → 32.4 × 32.4 units
    wallMargin: 0.5,
    ceiling: 8.6,
    fruitCount: 120,
    fruitRespawnPerDay: 140,
    fruitMass: [1.2, 3.2],
    // compost heap: a dome the flies can walk over and burrow into
    heap: { cx: 45, cz: 17, radius: 9.5, peak: 2.1 },
    // elevated kitchen shelf: a solid cabinet top, no walking underneath
    shelf: { x0: 56, z0: 2, x1: 70, z1: 26, height: 4.3 },
    gardenWall: { x0: 2, z0: 44, x1: 4, z1: 70, height: 2.6 },
    branch: { x: 20, z: 8, length: 14, y: 3.1, width: 0.55 },

    // zones use grid-cell rectangles; `climate` multiplies the global weather
    zones: [
      { id: 'orchard', label: 'Orchard floor', x0: 2, z0: 2, x1: 34, z1: 40, base: 0, temp: 1.0, humidity: 0.55, light: 1.0, food: 1.0 },
      { id: 'compost', label: 'Compost heap', x0: 36, z0: 4, x1: 54, z1: 34, base: 0, temp: 1.12, humidity: 0.85, light: 0.55, food: 0.8 },
      { id: 'kitchen', label: 'Kitchen shelf', x0: 56, z0: 2, x1: 70, z1: 26, base: 4.3, temp: 1.06, humidity: 0.5, light: 0.9, food: 1.2 },
      { id: 'garden', label: 'Garden wall', x0: 2, z0: 44, x1: 32, z1: 70, base: 0, temp: 0.9, humidity: 0.65, light: 1.25, food: 0.85 },
      { id: 'open', label: 'Open ground', x0: 34, z0: 36, x1: 71, z1: 71, base: 0, temp: 1.05, humidity: 0.3, light: 1.4, food: 0.15 },
    ],

    nest: {
      start: { x: 43, z: 27 }, // compost edge
      rival: { x: 24, z: 22 }, // orchard
      radius: 5.5, // world units of colony territory
    },
  },

  // -------------------------------------------------------------- climate ----
  climate: {
    dayLength: 120, // sim seconds per day
    daysPerSeason: 6,
    seasonNames: ['spring', 'summer', 'autumn', 'winter'],
    // food multiplier and temperature offset per season
    seasons: [
      { food: 1.05, temp: 0.35, humidity: 0.05 },
      { food: 1.35, temp: 1.0, humidity: -0.1 },
      { food: 0.85, temp: 0.2, humidity: 0.15 },
      { food: 0.3, temp: -0.8, humidity: 0.0 },
    ],
    tempBase: 24,
    tempSwing: 5.5,
    rotRate: 0.00035, // per second, multiplied by warmth/humidity
    yeastGrowth: 0.00022,
    moldRate: 0.00006,
  },

  // --------------------------------------------------------------- fields ----
  fields: {
    diffusion: 0.16, // per update
    decay: 0.010, // trail decay per second
    alarmDecay: 0.035,
    cap: 6,
    trailDeposit: 1.35,
    alarmDeposit: 2.2,
    recruitDeposit: 0.9,
    wind: 0.16, // base advection, units per second
    gust: 0.09,
    updateHz: 2,
  },

  // ------------------------------------------------------------------ life ---
  life: {
    eggDays: 0.12,
    larvaDays: 0.7,
    pupaDays: 0.6,
    adultDays: [9, 15],
    energyMax: 100,
    metabolism: 0.03, // energy/s just existing
    walkDrain: 0.085,
    flyDrain: 0.6,
    heatDrain: 0.06,
    coldDrain: 0.05,
    signalCost: 0.06, // energy per pheromone broadcast (was effectively 0.35/decision)
    eatRate: 30, // energy per fruit-mass unit
    pickAmount: 1.0,
    eggCost: 12,
    mateCost: 5,
    larvaFoodRate: 0.012, // fruit mass per second, per larva
    larvaStarveSeconds: 55,
    eggSurvivalBase: 0.72,
    larvaSurvivalBase: 0.62,
    pupaSurvivalBase: 0.8,
    maturityEnergy: 42,
    maxBrood: 400,
    sexRatio: 0.5,
  },

  // --------------------------------------------------------------- agents ----
  agents: {
    founders: 24,
    maxAgents: 1200,
    trainingAgents: 44,
    radius: 0.11,
    walkSpeed: 0.8,
    flySpeed: 2.8,
    climbSpeed: 1.4,
    decisionHz: 4,
    liteDecisionHz: 1,
    interactRange: 0.75,
    nestRange: 2.6,
    visionCells: 7,
    trailSampleCells: 3,
    // Innate hunger reflex: a starving fly walks toward the nearest fruit it
    // can smell, even when the learned policy has collapsed onto nest chores.
    // Without this, a colony can sit in a tight cluster and starve beside an
    // orchard full of fruit.
    forageReflexRange: 13,
    forageReflexEnergy: 34,
    heroFlight: true, // selected fly uses flycore FlyBody physics
  },

  // -------------------------------------------------------------- colonies ---
  colony: {
    founders: 24,
    stockStart: { fruit: 70, yeast: 14, water: 40, material: 18 },
    storageCap: 220,
    // Soft carrying capacity: breeding slows as the colony approaches it, so
    // the population settles instead of overshooting and eating the orchard
    // bare. Deaths reopen space for the next generation.
    softCap: 64,
    spoilagePerDay: 0.012,
    structureMaterial: 6,
    structureRadius: 3.0,
    structureCostRP: { nursery: 0, storage: 0, wall: 0, farm: 6 },
    territoryRadius: 5.5,
    maxStructuresPerType: 8,
    researchPassive: 0.012, // RP/s per adult when fed
    researchActionRP: 1.6,
    researchFruitCost: 1.0,
    tech: {
      farming: { label: 'Yeast farming', cost: 35, effect: 'yeast yield ×1.9' },
      masonry: { label: 'Pulp masonry', cost: 55, effect: 'walls +80% slow' },
      scouting: { label: 'Wing scouting', cost: 48, effect: 'sight +45%' },
      broodcare: { label: 'Brood care', cost: 65, effect: 'larva survival +22%' },
      fermentation: { label: 'Fermentation', cost: 80, effect: 'spoilage −45%' },
      diplomacy: { label: 'Scent diplomacy', cost: 95, effect: 'trade value +60%' },
    },
  },

  // ------------------------------------------------------------- predators ---
  predators: {
    spider: { count: 1, speed: 1.15, sight: 6.0, damage: 34, cooldown: 2.6, hp: 60 },
    frog: { count: 1, speed: 0.7, sight: 4.2, damage: 46, cooldown: 3.4, hp: 80 },
    wasp: { count: 1, speed: 2.4, sight: 5.5, damage: 22, cooldown: 2.0, hp: 34, targets: 'brood' },
    mold: { growth: 0.0009, damage: 0.7 },
  },

  // -------------------------------------------------------------------- rl ---
  rl: {
    hidden: 48,
    lr: 0.0018,
    gamma: 0.985,
    lambda: 0.94,
    clip: 0.2,
    epochs: 2,
    minibatch: 4096,
    entropy: 0.002,
    valueCoef: 0.5,
    maxGradNorm: 1.0,
    obsClip: 4,
    rewardClip: 2.5,
    trainingSteps: 320, // decisions per episode
    trainEpisodes: 1,
    updateEveryDecisions: 900, // live browser update cadence
    liveTraining: true,
  },

  coordinator: {
    hidden: 32,
    lr: 0.0025,
    sigma: 0.22,
    sigmaMin: 0.06,
    sigmaDecay: 0.9995,
    intervalSeconds: 6,
    entropy: 0.01,
    priorities: ['forage', 'nurse', 'build', 'scout', 'guard', 'research'],
  },

  evolution: {
    generationDays: 2,
    mutationRate: 0.18,
    mutationSigma: 0.06,
    colonyMutateSigma: 0.035,
    eliteColonies: 1,
    hallSize: 6,
    replaceWeakest: true,
  },

  // --------------------------------------------------------------- rewards ---
  // Editable live in the Reward Lab. `shaping` is multiplied by the curriculum
  // fade (1 → 0.25) so agents move from dense help to sparse colony success.
  rewards: {
    shaping: 1.0,
    eat: 0.05, // per energy unit absorbed (scaled up when hungry)
    pick: 0.1,
    deposit: 0.4,
    feed: 0.7,
    build: 0.8,
    mate: 0.7,
    egg: 1.1,
    attack: 0.28,
    kill: 1.6,
    signal: 0.04,
    fly: -0.02, // per decision spent airborne
    starving: -0.02,
    hunger: 0.0025, // per energy point below 55, per second
    injury: -0.5,
    death: -2.0,
    team: 0.035, // per colony-score point, shared
    alive: 0.008, // per second survived
  },

  // ----------------------------------------------------------- curriculum ----
  curriculum: {
    autoAdvance: false,
    advanceScore: [110, 170, 260, 340, 460, 600],
    minStageIterations: 12,
    confirmEvals: 2,
    stages: [
      {
        id: 1, key: 'survive', label: 'Survive & forage',
        flags: { brood: false, predators: false, wasps: false, seasons: false, farming: false, building: false, tech: false, rival: false, trade: false },
        foodMul: 1.35, shaping: 1.0,
      },
      {
        id: 2, key: 'brood', label: 'Carry & feed brood',
        flags: { brood: true, predators: false, wasps: false, seasons: false, farming: false, building: false, tech: false, rival: false, trade: false },
        foodMul: 1.15, shaping: 0.85,
      },
      {
        id: 3, key: 'build', label: 'Farming, building & tech',
        flags: { brood: true, predators: false, wasps: false, seasons: false, farming: true, building: true, tech: true, rival: false, trade: false },
        foodMul: 1.0, shaping: 0.7,
      },
      {
        id: 4, key: 'defend', label: 'Predators & wasps',
        flags: { brood: true, predators: true, wasps: true, seasons: false, farming: true, building: true, tech: true, rival: false, trade: false },
        foodMul: 0.95, shaping: 0.6,
      },
      {
        id: 5, key: 'seasons', label: 'Full colony, day/night & seasons',
        flags: { brood: true, predators: true, wasps: true, seasons: true, farming: true, building: true, tech: true, rival: false, trade: false },
        foodMul: 0.9, shaping: 0.45,
      },
      {
        id: 6, key: 'colonies', label: 'Rival colony: trade & war',
        flags: { brood: true, predators: true, wasps: true, seasons: true, farming: true, building: true, tech: true, rival: true, trade: true },
        foodMul: 0.85, shaping: 0.35,
      },
    ],
  },

  // --------------------------------------------------------------- viewer ----
  viewer: {
    fog: 34,
    shadow: false,
    pixelRatioMax: 1.25,
    maxDetailedFlies: 1,
    crowdMax: 1200,
    pheromoneOpacity: 0.55,
    roleColors: ['#e0a34a', '#7fc8a9', '#8fa8e0', '#e0705a', '#c58fe0', '#8fd6e0', '#d7c25a', '#b0b0b0'],
    zoneTint: {
      orchard: '#3f5a35', compost: '#4a3a26', kitchen: '#6b5a3c', garden: '#46543a', open: '#5a4c3a',
    },
    camera: { fov: 55, topHeight: 30, followDistance: 2.4, antView: 0.55 },
    speeds: [0, 1, 5, 20, 100],
    uiHz: 8,
    graphPoints: 180,
  },

  // ---------------------------------------------------------- persistence ----
  persistence: {
    enabled: true,
    autoResume: true,
    autosaveSeconds: 90,
    keepMilestones: 60,
    prefix: '',
    outputRoot: 'flycolony',
    runsDir: 'runs',
    checkpointDir: 'checkpoints',
    keepRuns: 40,
  },

  theme: {
    bg: '#0c0a08',
    ink: '#f2e3c8',
    dim: '#a08e76',
    honey: '#e0a34a',
    amber: '#c9762f',
    leaf: '#7fae6a',
    rust: '#c2543f',
    cool: '#7fa8c8',
    violet: '#a98fc4',
  },
};

// ---------------------------------------------------------------- presets ----

export const PRESETS = {
  colony: { label: 'Hive of Flies', seed: 20261210, stage: 5 },
  training: {
    label: 'Training orchard', seed: 1207, stage: 1,
    overrides: {
      world: { fruitCount: 34 },
      agents: { trainingAgents: 40, founders: 20 },
      rl: { trainingSteps: 300 },
    },
  },
  war: { label: 'Two colonies', seed: 424242, stage: 6 },
  winter: { label: 'Winter scarcity', seed: 913377, stage: 5, overrides: { climate: { daysPerSeason: 3 } } },
};

// ------------------------------------------------------------ config utils --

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

export function stageByKey(key) {
  return CONFIG.curriculum.stages.find((s) => s.key === key || s.id === Number(key)) || CONFIG.curriculum.stages[0];
}

/** Resolve preset + stage + overrides into one deep-cloned config. */
export function resolveConfig(presetKey = 'colony', stage = null, overrides = {}) {
  const preset = PRESETS[presetKey] || PRESETS.colony;
  let merged = deepMerge(CONFIG, preset.overrides || {});
  merged = deepMerge(merged, overrides);
  const stageDef = stage != null ? stageByKey(stage) : stageByKey(preset.stage ?? 1);
  merged.seed = overrides.seed ?? preset.seed ?? merged.seed;
  merged.stageKey = stageDef.key;
  merged.stage = stageDef;
  merged.flags = { ...stageDef.flags };
  merged.stageLabel = stageDef.label;
  merged.rewardShaping = stageDef.shaping ?? 1;
  merged.foodMul = stageDef.foodMul ?? 1;
  return merged;
}

export function configSignature(cfg) {
  const pick = {
    v: cfg.version,
    seed: cfg.seed,
    stage: cfg.stageKey,
    world: { cells: cfg.world.cells, cell: cfg.world.cell, fruitCount: cfg.world.fruitCount },
    agents: { founders: cfg.agents.founders, maxAgents: cfg.agents.maxAgents },
    rl: { hidden: cfg.rl.hidden, lr: cfg.rl.lr },
  };
  return hashSeed(JSON.stringify(pick)).toString(16);
}

export function dailySeed(date = new Date()) {
  const d = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  return { key: d, seed: hashSeed(`flycolony-${d}`) };
}
