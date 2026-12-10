// flycolony/sim/biology.js — life cycle math, inherited traits and metabolism.
// Real Drosophila facts used here (scaled to sim days):
//   egg ≈ 1 day, larva ≈ 4 days, pupa ≈ 4 days at 25 °C, adult ≈ 40–50 days.
// The sim compresses that to 0.16 / 1.25 / 1.1 / 9–15 days so a generation is
// watchable. Cold slows development; humid warmth speeds rot and mould.

import { clamp, lerp } from '../../flycore/math.js';
import { makeGaussian } from '../../flycore/rng.js';

export const TRAIT_KEYS = Object.freeze([
  'speed',
  'efficiency',
  'size',
  'aggression',
  'sociability',
  'longevity',
  'metabolism',
]);

export function randomTraits(rng, centre = 0.5, spread = 0.16) {
  const g = makeGaussian(rng);
  const t = {};
  for (const k of TRAIT_KEYS) t[k] = clamp(centre + g() * spread, 0.05, 0.95);
  return t;
}

export function traitsFromParents(a, b, rng, rate, sigma) {
  const g = makeGaussian(rng);
  const t = {};
  for (const k of TRAIT_KEYS) {
    const base = a && b ? (a[k] + b[k]) * 0.5 : (a?.[k] ?? b?.[k] ?? 0.5);
    t[k] = clamp(base + (rng() < 0.5 ? -1 : 1) * rng() * sigma + (rng() < rate ? g() * sigma * 2 : 0), 0.05, 0.95);
  }
  return t;
}

export function mutateTraits(t, rng, rate, sigma) {
  const g = makeGaussian(rng);
  const out = { ...t };
  for (const k of TRAIT_KEYS) {
    if (rng() < rate) out[k] = clamp(out[k] + g() * sigma, 0.05, 0.95);
  }
  return out;
}

/** Map 0..1 traits to multipliers used by the sim. */
export function traitEffects(t) {
  const f = (v, lo = 0.72, hi = 1.28) => lo + (hi - lo) * clamp(v, 0, 1);
  return {
    speed: f(t.speed, 0.78, 1.3),
    eat: f(t.efficiency, 0.75, 1.35),
    drain: f(t.metabolism, 1.25, 0.78), // high metabolism = more drain
    health: f(t.size, 0.8, 1.3),
    attack: f(t.aggression, 0.6, 1.7),
    social: f(t.sociability, 0.7, 1.3),
    lifespan: f(t.longevity, 0.78, 1.3),
  };
}

export function averageTraits(list) {
  if (!list.length) return randomTraits(() => 0.5);
  const t = {};
  for (const k of TRAIT_KEYS) {
    let s = 0;
    for (const tr of list) s += tr[k] ?? 0.5;
    t[k] = s / list.length;
  }
  return t;
}

export function lifespanDays(cfg, traits) {
  const e = traitEffects(traits);
  return lerp(cfg.life.adultDays[0], cfg.life.adultDays[1], clamp(traits.longevity, 0, 1)) * e.lifespan;
}

/** Development multiplier: cold slows, heat accelerates (bounded). */
export function developmentRate(temp) {
  return clamp(1 + (22 - temp) * 0.035, 0.55, 1.55);
}

export function stageDayLengths(cfg, temp) {
  const r = developmentRate(temp);
  return {
    egg: cfg.life.eggDays / r,
    larva: cfg.life.larvaDays / r,
    pupa: cfg.life.pupaDays / r,
  };
}

export function broodSurvival(stage, cfg, { nursery = 0, humidity = 0.6, temp = 24, techBrood = false } = {}) {
  let p = stage === 'egg' ? cfg.life.eggSurvivalBase : stage === 'larva' ? cfg.life.larvaSurvivalBase : cfg.life.pupaSurvivalBase;
  p += nursery * 0.12;
  if (techBrood) p += 0.16;
  if (stage === 'larva') {
    p -= Math.max(0, 0.82 - humidity) * 0.5; // desiccation
    p -= Math.max(0, temp - 30) * 0.02;
    p += Math.max(0, temp - 31) < 0 ? 0 : 0;
  }
  p += Math.max(0, temp - 12) * 0.006; // cold is hard on brood
  return clamp(p, 0.04, 0.97);
}

/** Energy per second for an adult, split into base/walk/fly/thermal parts. */
export function energyDrain(cfg, agent, climate) {
  const e = traitEffects(agent.traits);
  const base = cfg.life.metabolism * e.drain;
  const motion = agent.mode === 'fly' ? cfg.life.flyDrain : cfg.life.walkDrain;
  let thermal = 0;
  if (climate.temp > 31) thermal = cfg.life.heatDrain * ((climate.temp - 31) / 8);
  if (climate.temp < 15) thermal = cfg.life.coldDrain * ((15 - climate.temp) / 10);
  return (base + motion + thermal) * (agent.health < 40 ? 1.25 : 1);
}

export function eggEnergy(cfg, motherTraits) {
  const e = traitEffects(motherTraits);
  return cfg.life.eggCost * (1 / e.eat);
}

/** Chance a fly catches a disease in a hot, crowded, humid cell. */
export function diseaseRisk(cfg, climate, localDensity) {
  const humid = Math.max(0, climate.humidity - 0.6);
  const heat = Math.max(0, climate.temp - 26) / 10;
  return clamp(0.00000018 * (1 + localDensity * 2.5) * (1 + humid * 4) * (1 + heat * 3), 0, 0.000009);
}

/** Mutation of a flat policy delta (used by PBT). */
export function mutateDelta(delta, rng, rate, sigma) {
  const g = makeGaussian(rng);
  const out = Float32Array.from(delta);
  for (let i = 0; i < out.length; i++) {
    if (rng() < rate) out[i] = clamp(out[i] + g() * sigma, -1.5, 1.5);
  }
  return out;
}

export function combineDelta(a, b, rng) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = rng() < 0.5 ? a[i] : b[i];
  return out;
}
