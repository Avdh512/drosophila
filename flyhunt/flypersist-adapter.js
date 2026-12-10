// flyhunt/flypersist-adapter.js — the 63-parameter autopilot policy and its
// learning curve. The Worker is re-initialised with the saved generation,
// which recreates the population from the best policy and continues evolving.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.__flyhunt?.getTraining;
}

export function getState() {
  const t = window.__flyhunt.getTraining();
  return {
    format: 'flyhunt.state/1',
    training: t || null,
    score: window.__flyhunt.score,
    catches: window.__flyhunt.catches,
    escapes: window.__flyhunt.escapes,
    savedAt: new Date().toISOString(),
  };
}

export function setState(state) {
  if (!state) return false;
  return window.__flyhunt.applyTraining(state.training);
}

export function getMetrics() {
  return window.__flyhunt.metrics();
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flyhunt',
    schemaVersion: 1,
    url: location.href,
    ready: isReady,
    getState,
    setState,
    getMetrics,
    mode: 'native',
    metric: 'catchRate',
    autosaveMs: 30000,
    control: {
      start: () => window.__flyhunt?.setPaused(false),
      pause: () => window.__flyhunt?.setPaused(true),
      resume: () => window.__flyhunt?.setPaused(false),
      stop: () => window.__flyhunt?.setPaused(true),
    },
    onFresh: () => {
      try { localStorage.removeItem('flyhunt.training.v1'); } catch {}
    },
  });
}
