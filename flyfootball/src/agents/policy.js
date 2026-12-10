// flyfootball/src/agents/policy.js — frozen actor for evaluation, self-play
// opponents, tournaments and the viewer. Reads a flyfootball.ckpt payload.

import { Actor } from './nn.js';

export class PolicyRuntime {
  constructor(ckpt, cfg) {
    if (!ckpt || !ckpt.payload || !ckpt.payload.agent) {
      throw new Error('not a flyfootball checkpoint with an agent');
    }
    const st = ckpt.payload.agent;
    this.actor = Actor.fromState(st.actor);
    this.meta = ckpt.meta || {};
    this.name = ckpt.name;
    this.cfg = cfg;
    this.nActions = this.actor.nActions;
  }

  act(obs, deterministic = true) {
    const a = this.actor.deterministic(obs);
    return Float32Array.from(a);
  }

  actBatch(obsList, state = null, rng = null, deterministic = true) {
    return obsList.map((o) => {
      if (deterministic) return Float32Array.from(this.actor.deterministic(o));
      const s = this.actor.sample(o, rng || Math.random);
      return Float32Array.from(s.a);
    });
  }

  /** Brain view: mean, std and a fresh sample per action dim. */
  distribution(obs) {
    const mu = Float32Array.from(this.actor.deterministic(obs));
    const std = Float32Array.from(this.actor.logStd, (v) => Math.exp(v));
    return { mu, std };
  }
}

export function policyFromCheckpoint(ckpt, cfg) {
  return new PolicyRuntime(ckpt, cfg);
}
