// flyfootball/src/training/bc.js — optional behaviour-cloning warm start.
// The scripted bot is a competent ball-chaser; cloning its actions gives PPO a
// sane starting point for the 1v1/3v3 stages. This is supervised pretraining,
// NOT the final method: PPO + self-play follows it. Reported honestly in README.

import { Adam } from '../agents/nn.js';
import { scriptedTeamActions } from '../env/scripted_bot.js';

export async function behaviorClone({
  actor, env, episodes = 30, cfg, rng, epochs = 3, lr = 3e-4,
  maxSamples = 60000, kickWeight = 5, kickRepeat = 4,
}) {
  const xs = [];
  const ys = [];
  const push = (x, y) => {
    xs.push(x);
    ys.push(y);
    // Kicks are rare spikes in the expert data. Oversample and up-weight them
    // so plain MSE does not average the only match-winning action away.
    if ((y[7] || 0) > 0.5) {
      for (let r = 1; r < kickRepeat; r++) {
        xs.push(Float32Array.from(x));
        ys.push(Float32Array.from(y));
      }
    }
  };
  let epReturn = 0;
  for (let e = 0; e < episodes; e++) {
    const seed = (cfg.meta.seed + 1000 + e * 7919) >>> 0;
    const start = env.reset({ seed });
    let obs = start.obs;
    let done = false;
    let guard = 0;
    while (!done && guard++ < 2000) {
      const expert = scriptedTeamActions(env.match, 0, 0.65, rng);
      for (const i of env.trainIndices) {
        const f = env.match.flies[i];
        push(Float32Array.from(obs[i]), Float32Array.from(expert[f.index] || new Float32Array(9)));
      }
      const out = env.step(expert);
      obs = out.obs;
      done = out.done;
      if (xs.length >= maxSamples) break;
    }
    if (xs.length >= maxSamples) break;
  }
  const n = xs.length;
  const adam = new Adam(actor.net.nParams, lr);
  const idx = Array.from({ length: n }, (_, i) => i);
  const mb = 256;
  let loss = 0;
  const dOut = new Float32Array(actor.nActions);
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = idx.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    loss = 0;
    for (let s = 0; s < n; s += mb) {
      const batch = idx.slice(s, s + mb);
      actor.net.zeroGrad();
      for (const k of batch) {
        const mu = actor.forwardMean(xs[k]);
        for (let a = 0; a < actor.nActions; a++) {
          const err = mu[a] - ys[k][a];
          // gradient DESCENT on MSE: Adam here ascends, so negate.
          const w = a === 7 ? kickWeight : 1;
          dOut[a] = (-err * 2 * w) / actor.nActions;
          loss += err * err;
        }
        actor.net.backward(dOut);
      }
      const inv = 1 / batch.length;
      for (let g = 0; g < actor.net.g.length; g++) actor.net.g[g] *= inv;
      adam.step(actor.net.w, actor.net.g, 0.5);
    }
    loss /= Math.max(1, n * actor.nActions);
  }
  actor.logStd.fill(-0.8);
  return { samples: n, loss, adam };
}
