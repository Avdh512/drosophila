// flypaint/flypersist-adapter.js — mirrors Flypaint's checkpoint payload
// (policy weights + ES optimizer per stage, episode/attempt, rewards, passed
// stages, gallery/prompt memory) into the shared layer.

import { mount } from '../flypersist/src/bridge.js';

export function isReady() {
  return typeof window !== 'undefined' && !!window.__flypaint?.state && !!window.__flypaint?.snapshot;
}

export function getState() {
  return window.__flypaint.snapshot();
}

export function setState(state) {
  return window.__flypaint.applyState(state);
}

export function getMetrics() {
  return window.__flypaint.metrics();
}

if (typeof document !== 'undefined') {
  mount({
    name: 'flypaint',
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
      const t = window.__flypaint?.state?.stats?.lastSave;
      return t ? Date.parse(t) : 0;
    },
    control: {
      start: () => window.__flypaint?.setTraining(true),
      resume: () => window.__flypaint?.setTraining(true),
      pause: () => window.__flypaint?.setTraining(false),
      stop: () => window.__flypaint?.setTraining(false),
      speed: () => {},
    },
    onFresh: () => {},
  });
}
