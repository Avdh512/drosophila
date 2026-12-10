// FLYHUNT — one place for every tunable.
// Units: 1 world unit ≈ 10 cm. The fly is ≈ 0.9 units long.

export const ROOM = {
  w: 28, // x: -14 .. 14
  d: 28, // z: -14 .. 14
  h: 11, // y: 0 .. 11
  halfW: 14,
  halfD: 14,
  wall: 0.35,
};

export const FLY = {
  modelUrl: './assets/drosophila.glb',
  scale: 0.46, // GLB is ~2.2 units nose-to-tail → ~1.0 unit here
  bodyLength: 1.0,
  start: { x: 0, y: 4.4, z: 7.2 },
  cruiseSpeed: 5.6,
  boostSpeed: 9.2,
  minSpeed: 1.6,
  maxSpeed: 11.5,
  accel: 10,
  drag: 1.9,
  yawRate: 2.9,
  pitchRate: 2.3,
  rollRate: 5.2,
  saccadeRate: 8.5,
  saccadeTime: 0.17,
  turnThreshold: 0.72, // rad; bigger error → saccade
  staminaMax: 100,
  staminaDrain: 3.2,
  staminaBoostDrain: 8.0,
  staminaGlideDrain: 0.7,
  staminaRecover: 20,
  staminaLow: 24,
  grabRange: 0.95,
  grabRelSpeed: 5.2,
  trailPoints: 110,
  eyeFacets: 700,
  eyeRadius: 0.052, // local GLB units, before FLY.scale
};

export const VISION = {
  eyeRts: 112, // square render target per eye
  hexCols: 44, // fine enough for a crisp full-screen eye, ~2.7° per lens
  fov: 118,
  near: 0.035,
  far: 90,
  retinaCols: 4,
  retinaRows: 4,
  pip: true,
  flow: false,
  loomingGain: 1.35,
  inset: { w: 0.31, h: 0.19 }, // fallback fractions of stage
};

export const FLIGHT = {
  boundsPad: 1.1,
  ceilingPad: 1.4,
  floorPad: 1.0,
  wallRepel: 7.5,
  wallRepelRange: 4.5,
  dodgeRange: 2.3,
  dodgeStrength: 15,
  bob: 0.035,
  pitchClamp: 1.12,
};

export const STAMINA = {
  start: 100,
  feedPerSecond: 21,
  lowSeek: 28,
  lowLeave: 86,
};

export const PREY = {
  variants: [
    {
      key: 'fat',
      name: 'fat bug',
      points: 3,
      color: 0x8fe0a8,
      emissive: 0x2f7f4f,
      scale: 1.18,
      speed: 2.5,
      spookDist: 3.0,
      spookSpeed: 2.1,
      looming: 0.45,
      sitTime: [3.2, 6.5],
      grab: 0.95,
    },
    {
      key: 'mosquito',
      name: 'mosquito',
      points: 5,
      color: 0x9ad7ff,
      emissive: 0x2c6090,
      scale: 0.92,
      speed: 4.4,
      spookDist: 3.9,
      spookSpeed: 1.45,
      looming: 0.28,
      sitTime: [1.4, 3.0],
      grab: 0.8,
    },
    {
      key: 'decoy',
      name: 'decoy',
      points: 0,
      color: 0xd8b9ff,
      emissive: 0x5a3d80,
      scale: 1.0,
      speed: 3.0,
      spookDist: 2.7,
      spookSpeed: 2.4,
      looming: 0.55,
      sitTime: [2.0, 5.0],
      grab: 0.9,
    },
  ],
  odourLife: 5.5,
  odourEvery: 0.22,
  odourMax: 70,
  perchLearn: 0.22,
  fleeMemory: 8,
  catchCooldown: 2.4,
  returnDelay: [1.0, 2.3],
};

export const PERCHES = [
  { pos: [0.4, 3.15, -11.6], normal: [0, 1, 0], label: 'fruit bowl' },
  { pos: [-12.7, 5.2, 5.6], normal: [1, 0, 0], label: 'shelf' },
  { pos: [-5.4, 9.15, 1.9], normal: [0, 1, 0], label: 'lamp' },
  { pos: [13.2, 2.85, -0.4], normal: [-1, 0, 0], label: 'window sill' },
  { pos: [9.6, 2.9, -11.4], normal: [0, 1, 0], label: 'counter corner' },
  { pos: [6.8, 1.05, 8.4], normal: [0, 1, 0], label: 'crate' },
  { pos: [-2.4, 5.8, -12.9], normal: [0, 0, 1], label: 'spice shelf' },
  { pos: [12.6, 6.9, 8.8], normal: [-1, 0, 0], label: 'web corner' },
];

export const HAZARDS = {
  fan: { pos: [0, 10.15, 6.5], radius: 3.05, speed: 2.4, blades: 4, damage: 26, knock: 9 },
  hand: { period: 9.5, telegraph: 1.15, reach: 4.6, damage: 38, knock: 13 },
  paper: { pos: [12.7, 4.6, -4.6], size: [0.62, 2.25, 0.05], slow: 0.34, stick: 0.55 },
  web: { pos: [12.6, 3.4, 10.0], radius: 2.25, slow: 0.28 },
  frog: { pos: [6.4, 2.75, -12.2], range: 6.5, period: 5.2, damage: 24, knock: 7 },
};

export const WIND = {
  strength: 0.7,
  gustStrength: 4.6,
  gustEvery: [7, 15],
  gustTime: [1.6, 3.4],
  swirl: 0.8,
};

export const LIGHT = {
  dayLength: 100, // seconds for a full day (day → dusk → night → dawn)
  start: 0.12,
  nightAt: 0.66,
};

export const SCORE = {
  looseBug: 12,
  catch: { fat: 30, mosquito: 55, decoy: 0 },
  hazard: -15,
  comboWindow: 5.0,
};

export const RACE = {
  enabled: false,
  ghostHz: 18,
  ghostMax: 1000,
};

export const UI = {
  hudHz: 10,
  mapHz: 14,
  brainHz: 7,
  flowHz: 12,
  toastTime: 3.2,
};

export const TRAIN = {
  enabled: true,
  population: 16,
  elite: 4,
  sigma: 0.28,
  episodes: 3,
  steps: 540, // 18 s at 30 Hz
  dt: 1 / 30,
  seed: 1337,
};
