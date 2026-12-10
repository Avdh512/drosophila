// flycolony/tools/test-ppo.mjs — verifies the hand-written PPO gradient path on
// a tiny contextual bandit. If this fails, nothing downstream is trustworthy.

import { LowPolicy } from '../rl/ppo.js';
import { resolveConfig } from '../config.js';
import { mulberry32 } from '../../flycore/rng.js';

const cfg = resolveConfig('training', 1, { seed: 1 });
cfg.rl.hidden = 16;
cfg.rl.lr = 0.01;
cfg.rl.epochs = 4;
cfg.rl.minibatch = 256;
cfg.rl.entropy = 0.001;

const heads = [2, 1, 1, 1, 1];
const rng = mulberry32(5);
const pol = new LowPolicy(cfg, 6, heads, rng);
const N = 256;
let firstAcc = 0;
let lastAcc = 0;

for (let it = 0; it < 60; it++) {
  const tr = [];
  let correct = 0;
  for (let i = 0; i < N; i++) {
    const obs = new Float32Array(6);
    obs[0] = rng() < 0.5 ? -1 : 1;
    obs[1] = 1;
    const out = pol.act(obs, rng, false);
    const good = (obs[0] > 0 ? 1 : 0) === out.action[0];
    if (good) correct++;
    tr.push({ obs, action: out.action, logp: out.logp, value: out.value, reward: good ? 1 : -1, done: true });
  }
  const acc = correct / N;
  if (it === 0) firstAcc = acc;
  lastAcc = acc;
  let mean = 0;
  for (const t of tr) mean += t.reward;
  mean /= N;
  let v = 0;
  for (const t of tr) v += (t.reward - mean) ** 2;
  const std = Math.sqrt(v / N) + 1e-6;
  for (const t of tr) { t.adv = (t.reward - mean) / std; t.ret = t.reward; }
  const obs = new Float32Array(N * 6);
  const actions = new Uint8Array(N * 5);
  const logp = new Float32Array(N);
  const adv = new Float32Array(N);
  const ret = new Float32Array(N);
  tr.forEach((t, i) => { obs.set(t.obs, i * 6); actions.set(t.action, i * 5); logp[i] = t.logp; adv[i] = t.adv; ret[i] = t.ret; });
  pol.update({ obs, actions, logp, adv, ret, n: N }, cfg, rng);
}

let ok = 0;
for (let i = 0; i < 200; i++) {
  const o = new Float32Array(6);
  o[0] = i % 2 ? 1 : -1;
  o[1] = 1;
  const a = pol.act(o, rng, true);
  if ((o[0] > 0 ? 1 : 0) === a.action[0]) ok++;
}
const detAcc = ok / 200;
const pass = detAcc >= 0.95 && lastAcc > firstAcc;
console.log(JSON.stringify({ firstAcc, lastAcc, detAcc, pass }));
process.exit(pass ? 0 : 1);
