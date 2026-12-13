// fly-lab/projects/fly-algebra/flypersist-adapter.js
// Minimal wiring: read the inline app's debug handle, save the searched policy
// (mu/sigma), level, memory, semester, counters and reward curve. Resume
// restores the policy in place, so the next generation continues the search.

import { mount } from '../../../flypersist/src/bridge.js';

const LEVELS = 9;

export function isReady() {
  return typeof window !== 'undefined' && !!window.__dbg?.getPolicy;
}

export function getState() {
  const d = window.__dbg;
  const S = d.S;
  const p = d.getPolicy();
  const record = d.getRecord?.() || {};
  return {
    format: 'flyacademy.state/1',
    level: S.level,
    memory: S.memory.slice(),
    stage: S.stage,
    session: S.session,
    semester: S.semester,
    passed: S.passed,
    streak: S.streak,
    hist: S.hist.slice(-200),
    acc: S.acc,
    loss: S.loss,
    testLoss: S.testLoss,
    learned: S.learned,
    gen: p.gen,
    bestReward: p.bestReward,
    mu: p.mu,
    sig: p.sig,
    record,
    savedAt: new Date().toISOString(),
  };
}

export function setState(state) {
  if (!state) return;
  const d = window.__dbg;
  const S = d.S;
  S.level = clampInt(state.level, 0, LEVELS - 1);
  if (Array.isArray(state.memory)) S.memory = state.memory.slice();
  if (Number.isFinite(state.stage)) S.stage = state.stage;
  if (Number.isFinite(state.session)) S.session = state.session;
  if (Number.isFinite(state.semester)) S.semester = state.semester;
  if (Number.isFinite(state.passed)) S.passed = state.passed;
  if (Number.isFinite(state.streak)) S.streak = state.streak;
  if (Array.isArray(state.hist)) S.hist = state.hist.slice(-200);
  if (Number.isFinite(state.acc)) S.acc = state.acc;
  if (Number.isFinite(state.loss)) S.loss = state.loss;
  if (Number.isFinite(state.testLoss)) S.testLoss = state.testLoss;
  if (typeof state.learned === 'boolean') S.learned = state.learned;
  if (state.record) d.setRecord?.(state.record);
  d.setPolicy?.({ mu: state.mu, sig: state.sig, bestReward: state.bestReward, gen: state.gen });
  // A resumed policy must not be judged on the test set it was selected on.
  d.newTestSet?.();
  d.refresh?.();
  console.info(`[flyacademy] resumed level ${S.level + 1}, generation ${state.gen}, best ${state.bestReward}`);
}

function clampInt(v, lo, hi) {
  v = Number.isFinite(v) ? Math.round(v) : 0;
  return Math.max(lo, Math.min(hi, v));
}

export function getMetrics() {
  const d = window.__dbg;
  const S = d.S;
  const p = d.getPolicy();
  const record = d.getRecord?.() || {};
  const passedGens = Object.values(record.gens || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const totalSteps = passedGens + (Number(p.gen) || 0);
  return {
    score: Number(p.bestReward) || 0,
    stage: S.level + 1,
    step: totalSteps,
    episode: S.passed,
    generation: p.gen,
    metric: 'reward',
    totalSteps,
    config: { levels: LEVELS, population: 36, elite: 9, batch: 10, seed: 'Math.random (browser RNG)' },
    curves: {
      reward: S.hist.map((value, i) => ({ step: Math.max(0, totalSteps - S.hist.length + i), value })),
    },
  };
}

export function control() {
  return {
    start: () => window.__dbg?.setRunning?.(true),
    pause: () => window.__dbg?.setRunning?.(false),
    resume: () => window.__dbg?.setRunning?.(true),
    stop: () => window.__dbg?.setRunning?.(false),
    speed: (v) => {
      const n = Math.max(1, Math.round(v));
      window.__dbg.S.speed = n;
      const el = document.getElementById('speed');
      if (el) { el.value = String(n); }
      const label = document.getElementById('speedVal');
      if (label) label.textContent = n + '×';
    },
  };
}

if (typeof document !== 'undefined') {
  // GitHub Pages is static and has no /api; file:// has no relative module
  // loading either.  Keep the optional bridge off in both cases so the page
  // stays quiet.  Append ?persist=1 to force it on a static host.
  const params = new URLSearchParams(location.search);
  const forced = params.get('persist') === '1';
  const off = params.get('persist') === '0';
  const staticHost = !/^https?:$/.test(location.protocol) || /\.github\.io$/i.test(location.hostname);
  if (!off && (!staticHost || forced)) {
    mount({
      name: 'flyacademy',
      schemaVersion: 1,
      url: location.href,
      ready: isReady,
      getState,
      setState,
      getMetrics,
      mode: 'native',
      control: control(),
      autosaveMs: 30000,
      metric: 'reward',
      onFresh: () => window.__dbg?.reset?.(),
    });
  }
}
