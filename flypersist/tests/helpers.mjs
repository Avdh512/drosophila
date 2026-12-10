// Shared test helpers: a temp root, a demo module state, and a tiny "sim".
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NodeStore } from '../src/node-store.mjs';

export async function tempRoot(tag = 'flypersist') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `${tag}-`));
  return dir;
}

export function demoState(step = 0) {
  return {
    step,
    weights: [0.1 + step * 0.01, 0.2, 0.3],
    optimizer: { mean: [0.1, 0.2, 0.3], sigma: 0.08, gen: step },
    stage: 1 + Math.floor(step / 100),
    rng: 12345 + step,
    history: Array.from({ length: Math.min(step, 20) }, (_, i) => i / 100),
  };
}

/** A deterministic toy trainer used by continuous-run and resume tests. */
export class ToyTrainer {
  constructor(store, { name = 'toy', autosaveMs = 50, saveEverySteps = 5 } = {}) {
    this.store = store;
    this.name = name;
    this.autosaveMs = autosaveMs;
    this.saveEverySteps = saveEverySteps;
    this.state = { step: 0, episode: 0, stage: 1, rng: 7, best: 0, curve: [] };
    this.module = null;
  }

  getState() { return JSON.parse(JSON.stringify(this.state)); }
  setState(s) { this.state = JSON.parse(JSON.stringify(s)); }
  getMetrics() {
    return {
      score: this.state.best,
      stage: this.state.stage,
      step: this.state.step,
      episode: this.state.episode,
      metric: 'score',
      curves: { reward: this.state.curve.map((v, i) => ({ step: i, value: v })) },
    };
  }

  stepOnce() {
    this.state.step++;
    const reward = Math.sin(this.state.step / 10) * 0.1 + 0.5 + this.state.step * 0.001;
    this.state.curve.push(Number(reward.toFixed(4)));
    if (this.state.curve.length > 60) this.state.curve.shift();
    this.state.best = Math.max(this.state.best, reward);
    if (this.state.step % 10 === 0) {
      this.state.episode++;
      this.state.stage = 1 + Math.floor(this.state.step / 100);
    }
    return { steps: 1, stage: this.state.stage };
  }
}

export async function makeStore(root) {
  return new NodeStore({ root }).init();
}
