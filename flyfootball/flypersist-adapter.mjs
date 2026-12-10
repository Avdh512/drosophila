// flyfootball/flypersist-adapter.mjs — attaches the headless trainer to the
// shared repo layer. The trainer keeps its own atomic checkpoints under
// flyfootball/checkpoints/; flypersist stores the same weights/optimizer/RNG
// payload as the unified latest/best/milestone set and feeds the Hub registry.

import path from 'node:path';
import { NodeStore, REPO_ROOT } from '../flypersist/src/node-store.mjs';
import { configure, register_module } from '../flypersist/src/api.js';
import { acquireLock } from '../flypersist/node/lock.mjs';

export async function attach(trainer, opts = {}) {
  const store = await new NodeStore({ root: opts.root || path.join(REPO_ROOT, 'flypersist') }).init();
  configure({ store });

  let lock = null;
  if (!opts.skipLock) {
    lock = await acquireLock('flyfootball', opts.lockDir ? { dir: opts.lockDir } : {});
    if (!lock.ok && !opts.allowSecond) {
      throw new Error(lock.error);
    }
  }

  const handle = register_module(
    'flyfootball',
    1,
    () => trainer.checkpointPayload(),
    (state) => trainer._load({ payload: state }),
    () => {
      const st = trainer.status();
      const curve = Array.isArray(trainer.curve) ? trainer.curve : [];
      const last = curve[curve.length - 1] || {};
      return {
        score: Number(last.winRate ?? trainer.lastEval?.winRate ?? 0),
        best: Number(trainer.best?.score ?? 0),
        stage: trainer.stage,
        season: trainer.season,
        step: trainer.iteration,
        episode: trainer.episode,
        generation: trainer.season,
        metric: 'winRate',
        totalSteps: trainer.iteration,
        config: { stage: trainer.stage, teamSize: trainer.teamSize, seed: trainer.seed },
        curves: {
          winRate: curve.slice(-160).map((c) => ({ step: c.iteration, value: c.winRate })),
          elo: curve.slice(-160).map((c) => ({ step: c.iteration, value: c.elo })),
        },
      };
    },
    {
      mode: 'native',
      metric: 'winRate',
      url: '/flyfootball/',
      autosaveMs: 60000,
      milestoneOnStage: true,
      onStatus: () => {},
    },
  );
  await handle.init();
  return { store, handle, lock, release: () => lock?.release?.() };
}
