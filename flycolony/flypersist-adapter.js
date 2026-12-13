// flycolony/flypersist-adapter.js — the browser viewer now exists, so wire it
// to the repo-wide layer as well as the headless runner. Flycolony keeps its
// own store; this mirrors the full simulation (world, agents, brood, colonies,
// policy/coordinator, RNG, generations) into flypersist.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.flycolony?.sim;
}

export function getState() {
  const c = window.flycolony;
  return {
    format: 'flycolony.flypersist/1',
    sim: c.sim.toJSON({ includePolicy: true }),
    config: c.sim.cfg,
    savedAt: new Date().toISOString(),
  };
}

export function setState(state) {
  if (!state?.sim) return false;
  const c = window.flycolony;
  // flypersist keeps its own IndexedDB copy. An older copy can outlive the
  // flycolony store's own version gate and silently restore a collapsed
  // colony, so apply the same rule here.
  if (state.sim.version !== c.cfg.version) {
    console.info(`[flycolony] ignoring flypersist state from version ${state.sim.version || 'unknown'} (want ${c.cfg.version})`);
    return false;
  }
  const ok = c.sim.loadJSON(state.sim);
  if (ok && state.config) {
    Object.assign(c.sim.cfg.rewards, state.config.rewards || {});
    if (state.config.viewer?.pheromoneOpacity != null) {
      c.sim.cfg.viewer.pheromoneOpacity = state.config.viewer.pheromoneOpacity;
    }
  }
  if (ok) {
    const first = c.sim.agents.find((a) => a.alive);
    if (first) c.selectFly?.(first.id, true);
  }
  return ok;
}

export function getMetrics() {
  const c = window.flycolony;
  const s = c.sim.summary();
  const stats = Array.isArray(c.sim.stats) ? c.sim.stats : [];
  const totalSteps = (c.sim.decisions || 0) + Math.round((c.sim.time || 0) * 10);
  return {
    score: s.score || 0,
    best: Math.max(s.score || 0, Number(c.sim.colonies?.A?.score || 0)),
    stage: c.sim.cfg?.stageKey || c.sim.cfg?.stage?.key || 'stage',
    step: totalSteps,
    episode: c.sim.generation || 0,
    season: s.season,
    generation: c.sim.generation || 0,
    metric: 'score',
    totalSteps,
    config: { preset: c.cfg?.preset || 'colony', stage: c.sim.cfg?.stageKey, seed: c.sim.seed },
    curves: {
      score: stats.slice(-160).map((p) => ({ step: Math.round((p.t || 0) * 10), value: p.score || 0 })),
      population: stats.slice(-160).map((p) => ({ step: Math.round((p.t || 0) * 10), value: p.pop || 0 })),
    },
  };
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flycolony',
    schemaVersion: 1,
    url: location.href,
    ready: isReady,
    getState,
    setState,
    getMetrics,
    mode: 'native',
    metric: 'score',
    autosaveMs: 120000,
    nativeSavedAt: () => {
      const t = window.flycolony?.lastSavedAt;
      return t ? Date.parse(t) : 0;
    },
    control: {
      start: () => window.flycolony?.setPaused(false),
      resume: () => window.flycolony?.setPaused(false),
      pause: () => window.flycolony?.setPaused(true),
      stop: () => window.flycolony?.setPaused(true),
      speed: (v) => window.flycolony?.setSpeed?.(v),
    },
    onFresh: () => {},
  });
}
