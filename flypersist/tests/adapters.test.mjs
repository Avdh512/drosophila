// Per-module adapter round-trip tests. These exercise the exact get_state /
// set_state code each browser module uses, with a fake module handle. The
// browser close/reopen test covers the real page + IndexedDB path.
import test from 'node:test';
import assert from 'node:assert/strict';

function withWindow(obj, fn) {
  const prev = globalThis.window;
  globalThis.window = obj;
  try { return fn(); } finally { globalThis.window = prev; }
}

test('flyacademy adapter round-trips policy, level and record', async () => {
  const store = {
    S: { level: 3, memory: ['linear'], stage: 1, session: 2, semester: 3, passed: 4, streak: 2, hist: [0.2, 0.4], acc: 0.8, loss: 0.1, testLoss: 0.2, learned: false },
    policy: { mu: new Array(62).fill(0.1), sig: new Array(62).fill(0.2), bestReward: 0.5, gen: 7 },
    record: { best: 0.5, passed: 4, gens: { linear: 3 } },
    getPolicy() { return this.policy; },
    setPolicy(p) { this.policy = { ...this.policy, ...p }; },
    getRecord() { return this.record; },
    setRecord(r) { this.record = r; this.called = true; },
    refresh() {},
    reset() { this.resetCalled = true; },
  };
  const mod = await import('../../fly-lab/projects/fly-academy/flypersist-adapter.js');
  const state = withWindow({ __dbg: store }, () => mod.getState());
  assert.equal(state.level, 3);
  assert.equal(state.gen, 7);
  store.policy = { mu: [], sig: [], bestReward: 0, gen: 0 };
  store.S.level = 0;
  withWindow({ __dbg: store }, () => mod.setState(state));
  assert.equal(store.S.level, 3);
  assert.equal(store.policy.gen, 7);
  assert.equal(store.called, true);
});

test('flycademy adapter round-trips four families and match counters', async () => {
  const saved = {
    v: 5, seedBase: 42, board: [['Ada', 1]], matchNo: 9,
    wins: [1, 2, 3, 4], points: [3, 2, 1, 0], escapes: [0, 1, 2, 3],
    flies: [0, 1, 2, 3].map((i) => ({ name: `f${i}`, level: i, gen: 10 * i, cohort: i, best: 0.5, weights: [0.1, 0.2], curve: [0.1], status: 'learning' })),
  };
  let applied = null;
  const fake = { saveState: () => saved, applyState: (s) => { applied = s; return true; }, metrics: () => ({ stage: 4, step: 60, score: 0.5 }), setPaused() {}, setSpeed() {} };
  const mod = await import('../../flycademy/flypersist-adapter.js');
  const state = withWindow({ __fc: fake }, () => mod.getState());
  assert.equal(state.matchNo, 9);
  withWindow({ __fc: fake }, () => mod.setState(state));
  assert.deepEqual(applied.wins, [1, 2, 3, 4]);
  assert.equal(applied.flies[3].gen, 30);
});

test('flyhunt adapter round-trips the 63-parameter policy and curve', async () => {
  const training = { training: { gen: 12, best: 0.8, catchRate: 0.4, curve: [1, 2, 3] }, params: new Array(63).fill(0.01) };
  let applied = null;
  const fake = {
    getTraining: () => training,
    applyTraining: (s) => { applied = s; return true; },
    metrics: () => ({ stage: 12, step: 12, score: 0.4 }),
    score: 10, catches: 2, escapes: 1,
    setPaused() {},
  };
  const mod = await import('../../flyhunt/flypersist-adapter.js');
  const state = withWindow({ __flyhunt: fake }, () => mod.getState());
  assert.equal(state.training.training.gen, 12);
  withWindow({ __flyhunt: fake }, () => mod.setState(state));
  assert.equal(applied.params.length, 63);
});

test('flymaze adapter round-trips a full simulation snapshot', async () => {
  const snapshot = { generation: 14, episodeCounter: 280, rngState: 99, policy: [1, 2, 3], optimizer: { m: 1 }, flies: [{ genes: {} }] };
  let applied = null;
  const fake = {
    sim: { snapshot: () => snapshot, mode: 'rl' },
    maze: { seed: 7 }, cfg: { preset: '10' },
    applyState: (s) => { applied = s; return true; },
    metrics: () => ({ stage: 14, step: 280, score: 300, curves: { fitness: [] } }),
    setPausedFlag() {},
  };
  const mod = await import('../../flymaze/flypersist-adapter.js');
  const state = withWindow({ __flymaze: fake }, () => mod.getState());
  assert.equal(state.snapshot.rngState, 99);
  withWindow({ __flymaze: fake }, () => mod.setState(state));
  assert.equal(applied.snapshot.generation, 14);
});

test('flymusic adapter round-trips per-fly stage/optimizer state', async () => {
  const learning = {
    stage: 5, globalEpisode: 320, bestScore: 0.77,
    band: [{ id: 0, currentStage: 5, stages: { 5: { best: 0.7, curve: [0.1, 0.2], q: { 1: 2 } } } }],
    history: [{ episode: 320, stage: 5, score: 0.7 }],
    config: { music: { tempo: 92 } },
  };
  let applied = null;
  const fake = {
    getState: () => learning,
    applyState: (s) => { applied = s; return true; },
    metrics: () => ({ stage: learning.stage, step: learning.globalEpisode, score: learning.bestScore }),
    setTraining() {},
  };
  const mod = await import('../../flymusic/flypersist-adapter.js');
  const state = withWindow({ __flymusic: fake }, () => mod.getState());
  assert.equal(state.globalEpisode, 320);
  withWindow({ __flymusic: fake }, () => mod.setState(state));
  assert.equal(applied.band[0].stages[5].q[1], 2);
});

test('flypaint adapter round-trips weights, optimizer, rewards and passed stages', async () => {
  const payload = {
    version: 1, stage: 4, episode: 55, attempt: 9, seed: 123,
    weights: { 4: [0.1, 0.2, 0.3] }, optimizer: { 4: { mean: [0.1], sigma: 0.2, generation: 9 } },
    rewards: { 4: [0.2, 0.4, 0.6] }, scores: { 4: 0.6 }, passed: [1, 2, 3],
    best: { score: 0.7, stage: 4 }, config: { version: 'x' }, stats: {}, rng: { global: 1, episode: 2 },
  };
  let applied = null;
  const fake = {
    snapshot: () => payload,
    applyState: (p) => { applied = p; return true; },
    metrics: () => ({ stage: 4, step: 3, score: 0.6, best: 0.7 }),
    setTraining() {},
  };
  const mod = await import('../../flypaint/flypersist-adapter.js');
  const state = withWindow({ __flypaint: fake }, () => mod.getState());
  assert.equal(state.optimizer[4].generation, 9);
  withWindow({ __flypaint: fake }, () => mod.setState(state));
  assert.equal(applied.rewards[4][2], 0.6);
});

test('flycolony browser adapter round-trips the full simulation payload', async () => {
  const sim = {
    toJSON: () => ({ time: 12.5, decisions: 50, agents: [{ id: 1 }], colonies: { A: { score: 7 } }, rng: 9 }),
    loadJSON: (j) => { sim.loaded = j; return true; },
    summary: () => ({ score: 7, season: 'summer' }),
    stats: [{ t: 1, score: 2, pop: 10 }, { t: 2, score: 7, pop: 12 }],
    cfg: { stageKey: 'survive', rewards: {}, viewer: {} },
    decisions: 50, time: 12.5, generation: 3, seed: 5,
    agentList: [{ id: 1, alive: true }],
    agents: [{ id: 1, alive: true }],
  };
  const c = { sim, cfg: { preset: 'colony' }, selectFly() {}, lastSavedAt: null, setPaused() {}, setSpeed() {} };
  const mod = await import('../../flycolony/flypersist-adapter.js');
  const state = withWindow({ flycolony: c }, () => mod.getState());
  assert.equal(state.sim.rng, 9);
  withWindow({ flycolony: c }, () => mod.setState(state));
  assert.equal(sim.loaded.decisions, 50);
  const m = withWindow({ flycolony: c }, () => mod.getMetrics());
  assert.equal(m.generation, 3);
  assert.equal(m.curves.score.length, 2);
});

test('flycolony Simulation.toJSON/loadJSON round-trips counters, RNG and policy', async () => {
  const { resolveConfig } = await import('../../flycolony/config.js');
  const { Simulation } = await import('../../flycolony/sim/sim.js');
  const cfg = resolveConfig('colony', 1, { agents: { trainingAgents: 8, founders: 6 } });
  const sim = new Simulation(cfg, { training: true, record: false });
  for (let i = 0; i < 40; i++) sim.step(0.2);
  const json = sim.toJSON();
  const clone = new Simulation(cfg, { training: true, record: false });
  clone.loadJSON(json);
  assert.equal(clone.time, sim.time);
  assert.equal(clone.decisions, sim.decisions);
  assert.equal(clone.rng.state, sim.rng.state);
  assert.equal(clone.policyRng.state, sim.policyRng.state);
  assert.equal(clone.policy.toJSON().genome.length, sim.policy.toJSON().genome.length);
  assert.equal(clone.agents.length, sim.agents.length);
});
