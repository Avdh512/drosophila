// flymaze/flypersist-adapter.js — mirrors Flymaze's own snapshot into the
// shared layer so the Hub sees its generations, fitness curve, best and
// training time, and a newer shared checkpoint can be restored on open.
// Flymaze keeps its own latest/best/gen_N checkpoints; this is additive.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.__flymaze?.sim?.snapshot;
}

export function getState() {
  const m = window.__flymaze;
  return {
    format: 'flymaze.flypersist/1',
    snapshot: m.sim.snapshot(),
    mazeSeed: m.maze?.seed ?? null,
    preset: m.cfg?.preset ?? null,
    mode: m.sim.mode,
    savedAt: new Date().toISOString(),
  };
}

export function setState(state) {
  if (!state?.snapshot) return false;
  return window.__flymaze.applyState(state);
}

export function getMetrics() {
  return window.__flymaze.metrics();
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flymaze',
    schemaVersion: 1,
    url: location.href,
    ready: isReady,
    getState,
    setState,
    getMetrics,
    mode: 'native',
    metric: 'fitness',
    autosaveMs: 30000,
    milestoneOnStage: false,
    nativeSavedAt: () => {
      const t = window.__flymaze?.lastSavedAt;
      return Number(t) || 0;
    },
    control: {
      start: () => window.__flymaze?.setPausedFlag(false),
      resume: () => window.__flymaze?.setPausedFlag(false),
      pause: () => window.__flymaze?.setPausedFlag(true),
      stop: () => window.__flymaze?.setPausedFlag(true),
    },
    onFresh: () => {
      try { localStorage.removeItem('flymaze.memory.v1'); } catch {}
    },
  });
}
