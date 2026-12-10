// flycademy/flypersist-adapter.js — four learners, one checkpoint.
// Saves the four families' weights (mean and best), level/generation/cohort,
// match/points/escapes, reward curves and the training seed. Resume re-inits
// the Worker from the saved generation instead of starting over.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.__fc?.saveState;
}

export function getState() {
  return window.__fc.saveState();
}

export function setState(state) {
  return window.__fc.applyState(state);
}

export function getMetrics() {
  return window.__fc.metrics();
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flycademy',
    schemaVersion: 1,
    url: location.href,
    ready: isReady,
    getState,
    setState,
    getMetrics,
    mode: 'native',
    metric: 'catchRate',
    autosaveMs: 30000,
    speeds: [1, 2, 4, 8, 0.5],
    control: {
      start: () => window.__fc?.setPaused(false),
      pause: () => window.__fc?.setPaused(true),
      resume: () => window.__fc?.setPaused(false),
      stop: () => window.__fc?.setPaused(true),
      speed: (v) => window.__fc?.setSpeed(v),
    },
    onFresh: () => {
      try { localStorage.removeItem('flycademy.v4'); } catch {}
    },
  });
}
