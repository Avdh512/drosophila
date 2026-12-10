// flyfootball/src/env/flyfootball_env.js — PettingZoo-style parallel wrapper
// around FlyFootballMatch. Home flies are the learners; away flies are either
// the scripted bot or a frozen opponent policy.
//
//   const env = new FlyFootballEnv(CONFIG, { stage: 3 });
//   let { obs, state } = env.reset();
//   const out = env.step(homeActions);   // homeActions[homeIndex] = 9 numbers
//
// Observations are returned for every fly (home then away) so the trainer can
// select `env.trainIndices`; the global state feeds the centralised critic.

import { mulberry32 } from '../../../flycore/rng.js';
import { FlyFootballMatch } from '../core/match.js';
import { clamp } from '../core/vec.js';
import { scriptedTeamActions } from './scripted_bot.js';

export class FlyFootballEnv {
  constructor(cfg, opts = {}) {
    this.cfg = cfg;
    this.opts = opts;
    this.stage = opts.stage ?? 3;
    const stageCfg = cfg.curriculum.stages.find((s) => s.stage === this.stage) || cfg.curriculum.stages[2];
    this.teamSize = Math.min(opts.teamSize ?? stageCfg.teamSize, cfg.obs.maxTeamSize);
    this.opponents = opts.opponents ?? stageCfg.opponents;
    this.halfSeconds = opts.halfSeconds ?? cfg.match.halfSeconds;
    this.maxDecisions = opts.maxDecisions ?? stageCfg.maxDecisions;
    this.botDifficulty = opts.botDifficulty ?? stageCfg.bot;
    this.seed = opts.seed ?? cfg.meta.seed;
    this.episode = 0;
    this.rng = mulberry32((this.seed ^ 0x9e3779b9) >>> 0);
    this.match = new FlyFootballMatch(cfg, {
      teamSize: this.teamSize,
      opponents: this.opponents,
      halfSeconds: this.halfSeconds,
      seed: this.seed,
      stage: this.stage,
      maxDecisions: this.maxDecisions,
    });
    this.trainIndices = this.match.flies
      .map((f, i) => (f.team === 0 ? i : -1))
      .filter((i) => i >= 0);
    this.obsDim = this.match.obsDim;
    this.stateDim = this.match.stateDim;
    this.opponentPolicy = opts.opponentPolicy || null;
    this.record = !!opts.record;
    this.recordEvery = opts.recordEvery ?? 1;
    this.frames = [];
    this.lastObs = null;
    this.lastState = null;
    this.totalReturn = 0;
  }

  reset(opts = {}) {
    this.episode++;
    const seed = opts.seed != null ? opts.seed : (this.seed + Math.imul(this.episode, 2654435761)) >>> 0;
    this.match.rng.state = seed >>> 0;
    this.rng = mulberry32((seed ^ 0x85ebca6b) >>> 0);
    this.match.reset();
    this._randomize(seed);
    if (this.opponents === 0 && this.match.flies.length === 1) {
      // Solo skill stage: put the ball near the goal so reach -> touch ->
      // dribble -> shoot can all happen inside a short episode.
      const m = this.match;
      const dir = m.pitch.attackDir(0, m.swapped);
      m.ball.reset(0, dir * m.pitch.halfL * 0.72);
      m.flies[0].place(0, dir * m.pitch.halfL * 0.55, dir > 0 ? 0 : Math.PI);
      m.prevBallZ = m.ball.pos.z;
      m.ball.lastTouch = null;
    } else if (this.stage === 2 && this.teamSize === 1 && this.match.flies.length === 2) {
      // 1v1 finishing drill: 15 u to goal, a passive defender in the way.
      const m = this.match;
      const dir = m.pitch.attackDir(0, m.swapped);
      m.ball.reset(0, dir * 30);
      m.flies[0].place(0, dir * 24, dir > 0 ? 0 : Math.PI);
      m.flies[1].place(6, dir * 38, dir > 0 ? Math.PI : 0);
      m.flies[1].yaw = dir > 0 ? Math.PI : 0;
      m.prevBallZ = m.ball.pos.z;
      m.ball.lastTouch = null;
    }
    this.frames = [];
    this.totalReturn = 0;
    this.recordDecision = 0;
    this._recordFrame();
    const res = this.match._result(new Float64Array(this.match.flies.length));
    this.lastObs = res.obs;
    this.lastState = res.state;
    return {
      obs: res.obs,
      state: res.state,
      trainIndices: this.trainIndices,
      agentIds: this.match.agentIds,
      info: { ...res.info, episode: this.episode, seed },
    };
  }

  /**
   * @param {Array<Array<number>>|Float32Array[]} homeActions one per home fly
   */
  step(homeActions) {
    const m = this.match;
    const all = new Array(m.flies.length);
    if (homeActions.length === m.flies.length) {
      for (let i = 0; i < all.length; i++) all[i] = homeActions[i];
    } else {
      for (const f of m.flies) {
        if (f.team === 0) all[f.id] = homeActions[f.index] || ZERO9;
      }
    }

    // away team
    const awayFlies = m.flies.filter((f) => f.team === 1);
    if (awayFlies.length) {
      if (this.opponentPolicy) {
        const obsAway = awayFlies.map((f) => this.lastObs[f.id]);
        const acts = this.opponentPolicy.actBatch(obsAway, this.lastState, this.rng, true);
        awayFlies.forEach((f, k) => { all[f.id] = acts[k]; });
      } else {
        const bot = scriptedTeamActions(m, 1, this.botDifficulty, this.rng);
        awayFlies.forEach((f, k) => { all[f.id] = bot[k] || ZERO9; });
      }
    }
    for (let i = 0; i < all.length; i++) if (!all[i]) all[i] = ZERO9;

    const res = m.step(all, { maxDecisions: this.maxDecisions });
    this.lastObs = res.obs;
    this.lastState = res.state;
    let teamReward = 0;
    for (const i of this.trainIndices) teamReward += res.rewards[i];
    this.totalReturn += teamReward;
    this.recordDecision++;
    if (this.record && this.recordDecision % this.recordEvery === 0) this._recordFrame();
    return {
      obs: res.obs,
      state: res.state,
      rewards: res.rewards,
      dones: res.dones,
      done: res.dones,
      trainIndices: this.trainIndices,
      info: { ...res.info, episodeReturn: this.totalReturn, episode: this.episode },
    };
  }

  _randomize(seed) {
    const dr = this.cfg.domainRandomization;
    const m = this.match;
    if (!dr.enabled) {
      m.world.wind = { ...this.cfg.physics.wind };
      m.world.rain = !!this.cfg.physics.rain;
      m.world.frictionScale = 1;
      m.ball.mass = this.cfg.physics.ball.mass;
      return;
    }
    const r = mulberry32((seed ^ 0xdeadbeef) >>> 0);
    m.world.wind = {
      x: (r() * 2 - 1) * dr.windMax,
      z: (r() * 2 - 1) * dr.windMax,
    };
    m.world.rain = r() < dr.rainProbability;
    m.world.frictionScale = dr.frictionScale[0] + r() * (dr.frictionScale[1] - dr.frictionScale[0]);
    m.ball.mass = this.cfg.physics.ball.mass * (dr.ballMassScale[0] + r() * (dr.ballMassScale[1] - dr.ballMassScale[0]));
  }

  _recordFrame() {
    const m = this.match;
    this.frames.push({
      t: Math.round(m.time * 100) / 100,
      ball: {
        p: [round(m.ball.pos.x), round(m.ball.pos.y), round(m.ball.pos.z)],
        v: [round(m.ball.vel.x), round(m.ball.vel.y), round(m.ball.vel.z)],
      },
      flies: m.flies.map((f) => ({
        team: f.team, index: f.index, role: f.role,
        p: [round(f.pos.x), round(f.pos.y), round(f.pos.z)],
        yaw: round(f.yaw), pitch: round(f.pitchAngle), roll: round(f.roll),
        mode: f.mode, energy: round(f.energy), wing: round(f.wing), gait: round(f.gait),
      })),
      score: m.score.slice(),
      state: m.state,
      freeze: m.freeze > 0,
    });
  }

  /** Everything a replay needs. */
  replayMeta(extra = {}) {
    const m = this.match;
    return {
      format: 'flyfootball.replay',
      version: 1,
      createdAt: new Date().toISOString(),
      config: {
        teamSize: this.teamSize,
        opponents: this.opponents,
        halfSeconds: this.halfSeconds,
        stage: this.stage,
        seed: this.seed,
      },
      score: m.score.slice(),
      metrics: m.metrics(),
      events: m.events.map(cleanEvent),
      frames: this.frames,
      ...extra,
    };
  }

  /** Simple single-agent view for the solo skill curriculum. */
  soloStep(action) {
    const out = this.step([action]);
    const i = this.trainIndices[0];
    return {
      obs: out.obs[i],
      state: out.state,
      reward: out.rewards[i],
      done: out.done,
      info: out.info,
    };
  }

  soloReset() {
    const out = this.reset();
    return {
      obs: out.obs[this.trainIndices[0]],
      state: out.state,
      info: out.info,
    };
  }
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

function cleanEvent(e) {
  const out = { type: e.type, t: Math.round((e.t ?? 0) * 100) / 100 };
  if (e.team != null) out.team = e.team;
  if (e.fly?.team != null) out.team = e.fly.team;
  if (e.text) out.text = e.text;
  if (e.score) out.score = e.score;
  if (e.ownGoal) out.ownGoal = true;
  if (e.fly) out.agent = `${e.fly.team === 0 ? 'home' : 'away'}_${e.fly.index}`;
  if (e.a) out.a = `${e.a.team === 0 ? 'home' : 'away'}_${e.a.index}`;
  if (e.b) out.b = `${e.b.team === 0 ? 'home' : 'away'}_${e.b.index}`;
  const speed = e.speed ?? e.ballSpeed;
  if (speed != null) out.speed = Math.round(speed * 10) / 10;
  return out;
}

export { clamp };
const ZERO9 = new Float32Array(9);
