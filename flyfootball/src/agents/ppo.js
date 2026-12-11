// flyfootball/src/agents/ppo.js — MAPPO: shared tanh-Gaussian actor, centralised
// critic, GAE(λ), clipped PPO, Adam. Equations follow CleanRL/MAPPO; the
// implementation is independent and dependency-free.
//
// Training data is one trajectory per environment per iteration. The actor is
// shared by every home fly; the critic sees the global state.

import { clamp } from '../core/vec.js';
import { Actor, Critic, Adam } from './nn.js';

export class MAPPO {
  constructor(cfg, obsDim, stateDim, rng, nActions = 9) {
    this.cfg = cfg;
    this.obsDim = obsDim;
    this.stateDim = stateDim;
    this.nActions = nActions;
    this.rng = rng;
    this.actor = new Actor(obsDim, nActions, cfg.ppo.actorHidden, rng);
    this.critic = new Critic(stateDim, cfg.ppo.criticHidden, rng);
    this.actorAdam = new Adam(this.actor.net.nParams, cfg.ppo.lr);
    this.criticAdam = new Adam(this.critic.net.nParams, cfg.ppo.criticLr);
    this.logStdAdam = new Adam(this.nActions, cfg.ppo.lr);
    this.updates = 0;
    this.lastMetrics = {};
  }

  /** Sample one action for training/play. */
  act(obs, state, deterministic = false) {
    let a;
    let u = null;
    let logp = 0;
    if (deterministic) {
      a = Float32Array.from(this.actor.deterministic(obs));
    } else {
      const s = this.actor.sample(obs, this.rng);
      a = Float32Array.from(s.a);
      u = Float32Array.from(s.u);
      logp = s.logp;
    }
    const value = this.critic.value(state);
    return { a, u, logp, value };
  }

  /** Deterministic batch actions for a frozen opponent. */
  actBatch(obsList, state = null, rng = null, deterministic = true) {
    return obsList.map((o) => {
      if (deterministic) return Float32Array.from(this.actor.deterministic(o));
      const s = this.actor.sample(o, rng || this.rng);
      return Float32Array.from(s.a);
    });
  }

  /**
   * Run one full episode in `env`, sampling every home fly.
   * @returns {object} trajectory
   */
  collectEpisode(env, opts = {}) {
    const start = env.reset({ seed: opts.seed });
    let obs = start.obs;
    let state = start.state;
    const traj = {
      x: [], states: [], u: [], logp: [], rewards: [], values: [],
      score: start.info?.score || [0, 0],
      events: [],
      finalState: null,
      fulltime: false,
      metrics: null,
      seed: start.info?.seed,
    };
    const train = env.trainIndices;
    let done = false;
    let guard = 0;
    while (!done && guard++ < 5000) {
      const actions = [];
      for (let k = 0; k < train.length; k++) {
        const i = train[k];
        const { a, u, logp, value } = this.act(obs[i], state, false);
        traj.x.push(obs[i]);
        traj.states.push(state);
        traj.u.push(u);
        traj.logp.push(logp);
        traj.values.push(value);
        actions.push(a);
      }
      const out = env.step(actions);
      for (let k = 0; k < train.length; k++) {
        traj.rewards.push(out.rewards[train[k]]);
      }
      obs = out.obs;
      state = out.state;
      done = out.done;
      traj.finalState = state;
      traj.metrics = out.info;
      traj.events = out.info.events || [];
      traj.fulltime = out.info.state === 'fulltime';
      traj.score = out.info.score || traj.score;
    }
    traj.bootstrap = traj.fulltime ? 0 : this.critic.value(traj.finalState);
    this._gae(traj);
    return traj;
  }

  _gae(traj) {
    const n = traj.rewards.length;
    const gamma = this.cfg.ppo.gamma;
    const lam = this.cfg.ppo.gae;
    const adv = new Float32Array(n);
    const ret = new Float32Array(n);
    let gae = 0;
    let nextV = traj.bootstrap;
    for (let t = n - 1; t >= 0; t--) {
      const delta = traj.rewards[t] + gamma * nextV - traj.values[t];
      gae = delta + gamma * lam * gae;
      adv[t] = gae;
      ret[t] = gae + traj.values[t];
      nextV = traj.values[t];
    }
    traj.adv = adv;
    traj.ret = ret;
    return traj;
  }

  /** Update from a list of trajectories (one per parallel env). */
  update(trajs) {
    const p = this.cfg.ppo;
    const flat = [];
    let n = 0;
    for (const tr of trajs) {
      for (let t = 0; t < tr.rewards.length; t++) {
        flat.push({ tr, t });
        n++;
      }
    }
    if (!n) return { samples: 0 };
    let mean = 0;
    let m2 = 0;
    for (const it of flat) {
      const a = it.tr.adv[it.t];
      mean += a;
      m2 += a * a;
    }
    mean /= n;
    const std = Math.sqrt(Math.max(1e-8, m2 / n - mean * mean));
    if (p.normalizeAdvantage) {
      for (const it of flat) it.tr.adv[it.t] = clamp((it.tr.adv[it.t] - mean) / std, -5, 5);
    }

    let kl = 0;
    let clipFrac = 0;
    let entropy = 0;
    let vLoss = 0;
    let ratioMean = 1;
    let updates = 0;
    const mb = Math.min(p.minibatch, n);
    let early = false;

    for (let epoch = 0; epoch < p.epochs && !early; epoch++) {
      shuffle(flat, this.rng);
      for (let s = 0; s < n; s += mb) {
        const batch = flat.slice(s, s + mb);
        this.actor.zeroGrad();
        this.actor.logStdGrad.fill(0);
        this.critic.zeroGrad();
        let bKl = 0;
        let bClip = 0;
        let bEnt = 0;
        let bV = 0;
        for (const it of batch) {
          const tr = it.tr;
          const t = it.t;
          const out = this.actor.accumulate(
            tr.x[t], tr.u[t], tr.logp[t], tr.adv[t], p.clip, p.entropy,
          );
          const v = this.critic.accumulate(tr.states[t], tr.ret[t], p.valueCoef);
          bKl += out.kl;
          bClip += out.clipped ? 1 : 0;
          bEnt += out.entropy;
          bV += v.err * v.err;
        }
        // average gradients by batch size for stable step sizes
        const inv = 1 / batch.length;
        for (let i = 0; i < this.actor.net.g.length; i++) this.actor.net.g[i] *= inv;
        for (let i = 0; i < this.critic.net.g.length; i++) this.critic.net.g[i] *= inv;
        this.actor.apply(this.actorAdam, p.maxGradNorm);
        // separate Adam for logStd (scales its own gradient once)
        this._stepLogStd(inv);
        this.critic.apply(this.criticAdam, p.maxGradNorm);
        kl += bKl * inv;
        clipFrac += bClip * inv;
        entropy += bEnt * inv;
        vLoss += bV * inv;
        updates++;
        if (bKl * inv > p.targetKl * 1.6) early = true;
      }
    }
    this.updates++;
    const denom = Math.max(1, updates);
    this.lastMetrics = {
      samples: n,
      kl: kl / denom,
      clipFrac: clipFrac / denom,
      entropy: entropy / denom,
      valueLoss: vLoss / denom,
      updates: denom,
      meanAdv: mean,
      stdAdv: std,
    };
    return this.lastMetrics;
  }

  _stepLogStd(inv) {
    // The log-std has its own Adam; the batch gradient was not scaled yet.
    for (let i = 0; i < this.nActions; i++) this.actor.logStdGrad[i] *= inv;
    this.logStdAdam.step(this.actor.logStd, this.actor.logStdGrad, 0.5);
    for (let i = 0; i < this.nActions; i++) {
      this.actor.logStd[i] = clamp(this.actor.logStd[i], -2.5, 0.28);
    }
  }

  state() {
    return {
      obsDim: this.obsDim,
      stateDim: this.stateDim,
      nActions: this.nActions,
      actor: this.actor.state(),
      critic: this.critic.state(),
      actorAdam: this.actorAdam.state(),
      criticAdam: this.criticAdam.state(),
      logStdAdam: this.logStdAdam.state(),
      updates: this.updates,
    };
  }

  resetActorOptimizers() {
    this.actorAdam = new Adam(this.actor.net.nParams, this.cfg.ppo.lr);
    this.logStdAdam = new Adam(this.nActions, this.cfg.ppo.lr);
    this.actor.logStd.fill(-0.8);
  }

  load(state) {
    if (!state) return this;
    this.actor = Actor.fromState(state.actor);
    this.critic = Critic.fromState(state.critic);
    this.actorAdam = new Adam(this.actor.net.nParams, this.cfg.ppo.lr);
    this.criticAdam = new Adam(this.critic.net.nParams, this.cfg.ppo.criticLr);
    this.logStdAdam = new Adam(this.nActions, this.cfg.ppo.lr);
    this.actorAdam.restore(state.actorAdam);
    this.criticAdam.restore(state.criticAdam);
    this.logStdAdam.restore(state.logStdAdam);
    // The live config owns the step size; checkpoints only carry Adam moments.
    this.actorAdam.lr = this.cfg.ppo.lr;
    this.criticAdam.lr = this.cfg.ppo.criticLr;
    this.logStdAdam.lr = this.cfg.ppo.lr;
    this.updates = state.updates || 0;
    return this;
  }
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
}
