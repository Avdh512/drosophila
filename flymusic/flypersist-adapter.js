// flymusic/flypersist-adapter.js — mirrors the seven-stage learning state
// (per-fly weights/Q-tables/optimizer, stage, episodes, songs, histories) into
// the shared layer. Flymusic keeps its own server/IndexedDB checkpoints.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.__flymusic?.state && !!window.__flymusic?.getState;
}

export function getState() {
  return window.__flymusic.getState();
}

export function setState(state) {
  return window.__flymusic.applyState(state);
}

export function getMetrics() {
  return window.__flymusic.metrics();
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flymusic',
    schemaVersion: 1,
    url: location.href,
    ready: isReady,
    getState,
    setState,
    getMetrics,
    mode: 'native',
    metric: 'score',
    autosaveMs: 30000,
    nativeSavedAt: () => {
      const t = window.__flymusic?.state?.updatedAt;
      return t ? Date.parse(t) : 0;
    },
    control: {
      start: () => window.__flymusic?.setTraining(true),
      resume: () => window.__flymusic?.setTraining(true),
      pause: () => window.__flymusic?.setTraining(false),
      stop: () => window.__flymusic?.setTraining(false),
      speed: (v) => {
        const cfg = window.__flymusic?.state?.config?.learning;
        if (cfg) cfg.trainSpeed = Math.max(1, Math.min(8, Math.round(v)));
      },
    },
    onFresh: () => {},
  });
}
