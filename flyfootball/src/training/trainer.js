// flyfootball/src/training/trainer.js — headless MAPPO trainer with curriculum,
// self-play pool, Elo, atomic checkpoints, runs/ artifacts and replays.

import path from 'node:path';
import { CONFIG, withOverrides } from '../../config.js';
import { mulberry32 } from '../../../flycore/rng.js';
import { FlyFootballEnv } from '../env/flyfootball_env.js';
import { MAPPO } from '../agents/ppo.js';
import { PolicyRuntime } from '../agents/policy.js';
import { observationSize, globalStateSize } from '../core/observation.js';
import { EloTable } from './elo.js';
import { analyzeTactics } from './tactics.js';
import {
  CheckpointStore, ReplayStore, makeRunDir, atomicWrite, environmentInfo,
  appendCSV, writeLineChartPNG, ensureDir, pathExists, readJSON, readCSV,
} from './persistence.js';

export class Trainer {
  constructor(opts = {}) {
    this.opts = opts;
    this.cfg = withOverrides(CONFIG, opts.overrides || {});
    if (opts.teamSize) {
      const n = Math.max(1, Math.min(12, opts.teamSize));
      this.cfg.match.teamSize = n;
      this.cfg.match.maxTeamSize = Math.max(3, n);
      this.cfg.obs.maxTeamSize = Math.max(3, n);
    }
    this.teamSize = opts.teamSize ?? this.cfg.match.teamSize;
    this.seed = opts.seed ?? this.cfg.meta.seed;
    this.rng = mulberry32(this.seed);
    this.obsDim = observationSize(this.cfg);
    this.stateDim = globalStateSize(this.cfg);
    this.mappo = new MAPPO(this.cfg, this.obsDim, this.stateDim, this.rng);
    this.store = new CheckpointStore(process.cwd(), this.cfg);
    this.replayStore = new ReplayStore(this.cfg);
    this.elo = new EloTable(this.cfg.league.initialElo, this.cfg.league.eloK);
    this.elo.set('current', this.cfg.league.initialElo);
    this.envs = [];
    this.pool = [];
    this.poolCache = new Map();
    this.iteration = 0;
    this.episode = 0;
    this.stage = opts.stage ?? 1;
    this.season = 0;
    this.best = { score: -Infinity, iteration: 0, elo: this.cfg.league.initialElo };
    this.curve = { iter: [], ret: [], goals: [], conceded: [], win: [], elo: [] };
    this.rewardWeights = JSON.parse(JSON.stringify(this.cfg.rewards));
    this.runDir = null;
    this.resumedFrom = null;
    this.lastEval = null;
    this.saveEvery = opts.saveEvery ?? this.cfg.persistence.saveEveryIters;
    this.evalEvery = opts.evalEvery ?? this.cfg.curriculum.evalEvery;
    this.autoAdvance = opts.autoAdvance ?? this.cfg.curriculum.autoAdvance;
    this.evalEpisodes = opts.evalEpisodes ?? this.cfg.curriculum.evalEpisodes;
    this.botDifficulty = opts.botDifficulty ?? null;
    this.csvHeader = false;
    this.startTime = Date.now();
  }

  async init() {
    await ensureDir(path.resolve(this.cfg.persistence.checkpointDir));
    await ensureDir(path.resolve(this.cfg.persistence.runDir));
    await ensureDir(path.resolve(this.cfg.persistence.replayDir));
    await ensureDir(path.resolve(this.cfg.persistence.leagueDir));
    await this.store.init();
    await this.replayStore.init();

    if (!this.opts.fresh) {
      const latest = await this.store.loadLatest();
      if (latest) {
        this._load(latest);
        this.resumedFrom = latest.name;
        console.log(`[flyfootball] resumed latest: iter ${this.iteration}, episode ${this.episode}, stage ${this.stage}`);
      }
    }
    if (this.opts.resume && this.opts.resume !== true) {
      const ck = await this.store.load(this.opts.resume);
      if (ck) {
        this._load(ck);
        this.resumedFrom = ck.name;
        console.log(`[flyfootball] resumed ${ck.name}`);
      } else {
        console.warn(`[flyfootball] resume checkpoint not found: ${this.opts.resume}`);
      }
    }
    if (this.opts.stage != null) this.stage = this.opts.stage;
    if (this.loadedStage != null && this.loadedStage !== this.stage) {
      // new curriculum stage: keep the weights, calm the exploration back down
      this.mappo.resetActorOptimizers();
      console.log('[flyfootball] stage changed: reset actor optimiser + exploration');
    }

    if (!this.runDir || !(await pathExists(this.runDir))) {
      this.runDir = await makeRunDir(this.cfg);
    }
    await this._writeRunMeta();
    this._makeEnvs();
    if (this.opts.bc) await this.runBC(Number(this.opts.bc) || 30);
    if (this.resumedFrom) {
      await this.saveCheckpoint('resume', { note: `resumed from ${this.resumedFrom}`, milestone: true });
    }
  }

  async runBC(episodes = 30) {
    const { behaviorClone } = await import('./bc.js');
    const stage = this.stage < 2 ? 2 : this.stage;
    const st = this._stageCfg(stage);
    const teamSize = stage <= 2 ? 1 : this.teamSize;
    const env = new FlyFootballEnv(this.cfg, {
      stage,
      teamSize,
      opponents: teamSize,
      halfSeconds: 20,
      maxDecisions: 600,
      seed: (this.seed ^ 0xabc123) >>> 0,
      botDifficulty: this.botDifficulty ?? st.bot,
      record: false,
    });
    console.log(`[flyfootball] behaviour cloning: ${episodes} scripted episodes…`);
    const res = await behaviorClone({
      actor: this.mappo.actor, env, episodes, cfg: this.cfg, rng: this.rng,
      epochs: 6, lr: 8e-4, maxSamples: 100000,
    });
    this.mappo.resetActorOptimizers();
    console.log(`[flyfootball] BC done: ${res.samples} samples, MSE ${res.loss.toFixed(4)}`);
    await this.saveCheckpoint(`bc-stage${this.stage}`, { note: `BC warm start (${res.loss.toFixed(4)})`, milestone: true });
  }

  _load(ckpt) {
    const p = ckpt.payload;
    if (!p.agent) throw new Error('checkpoint has no agent');
    if (p.agent.obsDim !== this.obsDim || p.agent.stateDim !== this.stateDim) {
      throw new Error(
        `checkpoint observation mismatch (ckpt ${p.agent.obsDim}/${p.agent.stateDim}, `
        + `current ${this.obsDim}/${this.stateDim}). Use the same --team-size.`,
      );
    }
    this.mappo.load(p.agent);
    this.mappo.rng = this.rng;
    this.iteration = p.counter?.iteration ?? 0;
    this.episode = p.counter?.episode ?? 0;
    this.stage = p.counter?.stage ?? this.stage;
    this.loadedStage = p.counter?.stage ?? null;
    this.season = p.counter?.season ?? 0;
    if (p.rng?.train != null) this.rng.state = p.rng.train;
    this.elo = EloTable.fromJSON(p.elo);
    if (!this.elo.ratings.has('current')) this.elo.set('current', this.cfg.league.initialElo);
    this.pool = Array.isArray(p.pool) ? p.pool.slice() : [];
    this.best = p.best || this.best;
    this.curve = p.curve || this.curve;
    this.runDir = p.runDir || null;
    this.rewardWeights = p.rewardWeights || this.rewardWeights;
  }

  async _writeRunMeta() {
    await atomicWrite(path.join(this.runDir, 'config.json'), this.cfg);
    await atomicWrite(path.join(this.runDir, 'env.json'), environmentInfo({ seed: this.seed }));
    await atomicWrite(path.join(this.runDir, 'versions.json'), {
      flyfootball: this.cfg.meta.version,
      checkpointFormat: 'flyfootball.ckpt',
      replayFormat: 'flyfootball.replay',
      node: process.version,
      module: 'ESM, no dependencies',
      renderer: 'three.js r180 (vendored by flycore)',
      physics: `${this.cfg.physics.decisionHz} Hz policy / ${Math.round(1 / this.cfg.physics.dt)} Hz physics`,
      seed: this.seed,
      createdAt: new Date().toISOString(),
    });
    await atomicWrite(path.join(this.runDir, 'seed.txt'), String(this.seed));
    await atomicWrite(path.join(this.runDir, 'reward-weights.json'), this.cfg.rewards);
  }

  _stageCfg(stage = this.stage) {
    return this.cfg.curriculum.stages.find((s) => s.stage === stage) || this.cfg.curriculum.stages[2];
  }

  _envTeamSize(stage = this.stage) {
    const st = this._stageCfg(stage);
    return st.teamSize <= 1 ? 1 : this.teamSize;
  }

  _makeEnvs() {
    const st = this._stageCfg();
    const n = this.opts.envs ?? 4;
    const teamSize = this._envTeamSize();
    const opponents = st.opponents === 0 ? 0 : teamSize;
    this.envs = [];
    for (let i = 0; i < n; i++) {
      this.envs.push(new FlyFootballEnv(this.cfg, {
        stage: this.stage,
        teamSize,
        opponents,
        halfSeconds: this.opts.halfSeconds ?? this.cfg.match.halfSeconds,
        maxDecisions: this.opts.maxDecisions ?? st.maxDecisions,
        seed: (this.seed + i * 1013) >>> 0,
        botDifficulty: this.botDifficulty ?? st.bot,
        record: false,
      }));
    }
  }

  _seedForEpisode() {
    return (this.seed + Math.imul(this.episode + 1, 2654435761)) >>> 0;
  }

  async _pickOpponent() {
    if (this.stage < 4) return null;
    const pool = this.pool.filter((p) => p.name && p.name !== 'latest');
    if (!pool.length) return null;
    // 25% current snapshot, 75% a past checkpoint
    if (this.rng() < 0.25) {
      const ck = {
        name: 'current-snapshot',
        meta: { elo: this.elo.get('current'), iteration: this.iteration },
        payload: { agent: this.mappo.state() },
      };
      this.currentOpponent = { name: 'current-snapshot', elo: this.elo.get('current') };
      return new PolicyRuntime(ck, this.cfg);
    }
    const entry = pool[Math.min(pool.length - 1, (this.rng() * pool.length) | 0)];
    let ck = this.poolCache.get(entry.name);
    if (ck === undefined) {
      ck = await this.store.load(entry.name);
      this.poolCache.set(entry.name, ck);
    }
    if (!ck) return null;
    this.currentOpponent = { name: entry.name, elo: entry.elo ?? this.elo.get(entry.name) };
    return new PolicyRuntime(ck, this.cfg);
  }

  async train(iters = 20) {
    const end = this.iteration + iters;
    while (this.iteration < end) {
      const t0 = Date.now();
      const trajs = [];
      for (let e = 0; e < this.envs.length; e++) {
        const env = this.envs[e];
        if (this.stage >= 4) env.opponentPolicy = await this._pickOpponent();
        const seed = this._seedForEpisode();
        const tr = this.mappo.collectEpisode(env, { seed });
        this.episode++;
        trajs.push(tr);
      }
      const upd = this.mappo.update(trajs);
      this.iteration++;
      const m = this._aggregate(trajs, upd);
      m.wall = (Date.now() - t0) / 1000;
      this.recordMetric(m);
      this._logIter(m);

      if (this.iteration % this.evalEvery === 0) {
        const ev = await this.evaluate();
        this.lastEval = ev;
        this.elo.set('current', this._evalElo(ev));
        if (ev.score > this.best.score) {
          this.best = { score: ev.score, iteration: this.iteration, elo: this.elo.get('current') };
          await this.saveCheckpoint('best', { note: `best eval ${ev.score.toFixed(3)}`, best: true });
        }
        if (this.autoAdvance && this.stage < 5 && ev.winRate >= this.cfg.curriculum.advanceWinRate) {
          await this._advanceStage(ev);
        }
      }

      if (this.iteration % this.saveEvery === 0) {
        await this.saveLatest();
        await this._writeCurves();
      }
      if (this.stage === 5 && this.iteration % this.cfg.league.seasonLength === 0) {
        await this._maybeSeason();
      }
    }
    await this.saveLatest();
    await this._writeCurves();
    return this;
  }

  _aggregate(trajs, upd) {
    let ret = 0;
    let goals = 0;
    let conceded = 0;
    let wins = 0;
    let draws = 0;
    let possession = 0;
    let flight = 0;
    let flightTotal = 0;
    let passes = 0;
    let shots = 0;
    let samples = 0;
    for (const tr of trajs) {
      ret += tr.rewards.reduce((a, b) => a + b, 0);
      const s = tr.score || [0, 0];
      goals += s[0];
      conceded += s[1];
      if (s[0] > s[1]) wins++;
      else if (s[0] === s[1]) draws++;
      const mt = tr.metrics?.stats || tr.metrics || {};
      if (mt.possession) {
        const p = mt.possession;
        possession += p[0] + p[1] > 0 ? p[0] / (p[0] + p[1]) : 0.5;
      }
      if (mt.flightTime) {
        flight += mt.flightTime[0];
        flightTotal += mt.flightTime[0] + mt.flightTime[1];
      }
      if (mt.passes) passes += mt.passes[0];
      if (mt.shots) shots += mt.shots[0];
      samples += tr.rewards.length;
    }
    const n = Math.max(1, trajs.length);
    return {
      iteration: this.iteration,
      episode: this.episode,
      stage: this.stage,
      ret: ret / n,
      goals: goals / n,
      conceded: conceded / n,
      winRate: (wins + draws * 0.5) / n,
      possession: possession / n,
      flightShare: flightTotal > 0 ? flight / flightTotal : 0,
      passes: passes / n,
      shots: shots / n,
      samples,
      kl: upd.kl ?? 0,
      entropy: upd.entropy ?? 0,
      valueLoss: upd.valueLoss ?? 0,
      clipFrac: upd.clipFrac ?? 0,
      samplesUpd: upd.samples ?? 0,
    };
  }

  _logIter(m) {
    console.log(
      `[it ${String(m.iteration).padStart(4)}] s${m.stage} ret ${m.ret.toFixed(2).padStart(7)} `
      + `score ${m.goals.toFixed(1)}-${m.conceded.toFixed(1)} win ${m.winRate.toFixed(2)} `
      + `pos ${(m.possession * 100).toFixed(0)}% fly ${(m.flightShare * 100).toFixed(0)}% `
      + `kl ${m.kl.toFixed(3)} ent ${m.entropy.toFixed(2)} ${m.wall.toFixed(1)}s`,
    );
  }

  async evaluate(opts = {}) {
    const stage = opts.stage ?? this.stage;
    const st = this._stageCfg(stage);
    const teamSize = this._envTeamSize(stage);
    const opponents = st.opponents === 0 ? 0 : teamSize;
    const episodes = opts.episodes ?? this.evalEpisodes;
    const env = new FlyFootballEnv(this.cfg, {
      stage,
      teamSize,
      opponents,
      halfSeconds: this.cfg.match.halfSeconds,
      maxDecisions: opts.maxDecisions ?? st.maxDecisions,
      seed: (this.seed ^ 0x5bd1e995) >>> 0,
      botDifficulty: this.botDifficulty ?? st.bot,
      record: true,
      recordEvery: 1,
    });
    let opp = null;
    let oppName = 'bot';
    let oppElo = opponents === 0 ? this.elo.get('current') : 1000 + 400 * st.bot;
    if (stage >= 4) {
      opp = await this._pickOpponent();
      if (opp) {
        oppName = this.currentOpponent?.name || 'pool';
        oppElo = this.currentOpponent?.elo ?? 1200;
      }
    }
    if (opp) env.opponentPolicy = opp;

    let wins = 0;
    let draws = 0;
    let losses = 0;
    let gf = 0;
    let ga = 0;
    let possession = 0;
    let flight = 0;
    let flightTotal = 0;
    let passes = 0;
    let shots = 0;
    let saves = 0;
    let firstReplay = null;
    for (let e = 0; e < episodes; e++) {
      const seed = (this.seed + 0x1234 + e * 7919 + stage * 104729) >>> 0;
      const start = env.reset({ seed });
      let obs = start.obs;
      let state = start.state;
      let done = false;
      let guard = 0;
      while (!done && guard++ < 5000) {
        const train = env.trainIndices;
        const acts = [];
        for (const i of train) acts.push(this.mappo.act(obs[i], state, true).a);
        const out = env.step(acts);
        obs = out.obs;
        state = out.state;
        done = out.done;
      }
      const s = env.match.score;
      gf += s[0];
      ga += s[1];
      if (s[0] > s[1]) wins++;
      else if (s[0] === s[1]) draws++;
      else losses++;
      const mt = env.match.metrics();
      const p = mt.possession;
      possession += p[0] + p[1] > 0 ? p[0] / (p[0] + p[1]) : 0.5;
      flight += mt.flightTime[0];
      flightTotal += mt.flightTime[0] + mt.flightTime[1];
      passes += mt.passes[0];
      shots += mt.shots[0];
      saves += mt.saves[0];
      if (e === 0) firstReplay = env.replayMeta({ note: `eval stage ${stage} iter ${this.iteration}` });
    }
    const n = Math.max(1, episodes);
    const winRate = (wins + draws * 0.5) / n;
    // Attack-weighted selection score: a 1-0 win (2.5) must beat a 0-0 draw
    // (1.0), otherwise "best" always selects the passive, no-goals policy.
    const score = winRate * 2 + (gf - ga) * 0.5 + (possession / n) * 0.3;
    if (!this.elo.ratings.has(oppName)) this.elo.set(oppName, oppElo);
    const eloDelta = this.elo.updateSeries('current', oppName, wins, draws, losses);

    if (firstReplay) {
      firstReplay.tactics = analyzeTactics(firstReplay);
      const name = `eval-stage${stage}-iter${this.iteration}`;
      await this.replayStore.save(name, {
        ...firstReplay,
        note: `stage ${stage}, iter ${this.iteration}, ${wins}W-${draws}D-${losses}L`,
        elo: Math.round(this.elo.get('current')),
        opponent: oppName,
      });
    }

    const ev = {
      stage,
      episodes,
      wins,
      draws,
      losses,
      winRate,
      goalsFor: gf / n,
      goalsAgainst: ga / n,
      possession: possession / n,
      flightShare: flightTotal > 0 ? flight / flightTotal : 0,
      passes: passes / n,
      shots: shots / n,
      saves: saves / n,
      score,
      elo: Math.round(this.elo.get('current')),
      eloDelta: eloDelta?.delta ?? 0,
      opponent: oppName,
      iteration: this.iteration,
    };
    console.log(
      `  eval s${stage}: ${wins}W-${draws}D-${losses}L  ${(gf / n).toFixed(1)}-${(ga / n).toFixed(1)}  `
      + `win ${winRate.toFixed(2)} elo ${ev.elo} (${ev.eloDelta >= 0 ? '+' : ''}${ev.eloDelta.toFixed(1)})`,
    );
    return ev;
  }

  _evalElo(ev) {
    if (ev.elo != null) return ev.elo;
    const delta = this.cfg.league.eloK * (ev.winRate - 0.5);
    return this.elo.get('current') + delta;
  }

  async _advanceStage(ev) {
    const old = this.stage;
    this.stage = Math.min(5, this.stage + 1);
    this.season = this.stage === 5 ? 1 : this.season;
    console.log(`[flyfootball] curriculum: stage ${old} -> ${this.stage}`);
    await this.saveCheckpoint(`stage${old}_complete`, {
      note: `stage ${old} complete (win ${ev.winRate.toFixed(2)})`, milestone: true,
    });
    this._makeEnvs();
    await this.saveLatest();
  }

  async _maybeSeason() {
    if (this._seasonRunning) return;
    this._seasonRunning = true;
    try {
      const { runSeason } = await import('./league.js');
      await runSeason(this);
    } catch (err) {
      console.error('[flyfootball] season failed:', err.message);
    } finally {
      this._seasonRunning = false;
    }
  }

  checkpointPayload() {
    return {
      agent: this.mappo.state(),
      counter: {
        iteration: this.iteration,
        episode: this.episode,
        stage: this.stage,
        season: this.season,
      },
      rng: { train: this.rng.state },
      config: this.cfg,
      elo: this.elo.toJSON(),
      pool: this.pool,
      best: this.best,
      curve: this.curve,
      rewardWeights: this.rewardWeights,
      runDir: this.runDir,
      seed: this.seed,
    };
  }

  async saveCheckpoint(name, meta = {}) {
    const payload = this.checkpointPayload();
    const res = await this.store.save(name, payload, {
      elo: Math.round(this.elo.get('current')),
      stage: this.stage,
      iteration: this.iteration,
      episode: this.episode,
      note: meta.note || '',
      score: meta.score ?? this.lastEval?.score ?? null,
      seed: this.seed,
      obsDim: this.obsDim,
      teamSize: this.teamSize,
    });
    console.log(`[flyfootball] saved ${name} ✓  (${(res.entry.size / 1e6).toFixed(1)} MB)`);
    if (meta.milestone || /^stage/.test(name) || /^milestone/.test(name)) {
      if (!this.pool.some((p) => p.name === name)) {
        this.pool.push({
          name, elo: this.elo.get('current'), stage: this.stage, iteration: this.iteration,
        });
      }
      if (this.pool.length > this.cfg.league.poolSize) {
        this.pool = this.pool.slice(-this.cfg.league.poolSize);
      }
    }
    return res;
  }

  async saveLatest() {
    await this.saveCheckpoint('latest', { note: 'autosave' });
  }

  async _writeCurves() {
    const dir = this.runDir;
    const c = this.curve;
    const series = [
      { name: 'EP RETURN', color: [224, 112, 90], points: c.iter.map((x, i) => [x, c.ret[i]]) },
      { name: 'GOALS', color: [224, 178, 58], points: c.iter.map((x, i) => [x, c.goals[i]]) },
      { name: 'CONCEDED', color: [111, 159, 224], points: c.iter.map((x, i) => [x, c.conceded[i]]) },
      { name: 'WIN RATE X10', color: [157, 187, 149], points: c.iter.map((x, i) => [x, c.win[i] * 10]) },
    ];
    await writeLineChartPNG(path.join(dir, 'learning.png'), {
      title: 'FLY FOOTBALL — LEARNING CURVE', series,
    }).catch((e) => console.warn('plot failed', e.message));
    const eloPts = [];
    for (const h of this.elo.history) {
      if (h.a === 'current') eloPts.push([eloPts.length, h.ra + h.delta]);
    }
    if (eloPts.length) {
      await writeLineChartPNG(path.join(dir, 'elo.png'), {
        title: 'FLY FOOTBALL — ELO', series: [{ name: 'ELO', color: [224, 178, 58], points: eloPts }],
      }).catch(() => {});
    }
    await atomicWrite(path.join(dir, 'curve.json'), c);
  }

  recordMetric(m) {
    this.curve.iter.push(m.iteration);
    this.curve.ret.push(m.ret);
    this.curve.goals.push(m.goals);
    this.curve.conceded.push(m.conceded);
    this.curve.win.push(m.winRate);
    this.curve.elo.push(this.elo.get('current'));
    const header = ['iteration', 'stage', 'episode', 'return', 'goals', 'conceded', 'winRate', 'possession',
      'flightShare', 'passes', 'shots', 'kl', 'entropy', 'valueLoss', 'clipFrac', 'elo'];
    const first = !this.csvHeader;
    this.csvHeader = true;
    return appendCSV(path.join(this.runDir, 'metrics.csv'), [
      m.iteration, m.stage, m.episode, m.ret, m.goals, m.conceded, m.winRate,
      m.possession, m.flightShare, m.passes, m.shots, m.kl, m.entropy,
      m.valueLoss, m.clipFrac, this.elo.get('current'),
    ], first ? header : null);
  }

  status() {
    return {
      iteration: this.iteration,
      episode: this.episode,
      stage: this.stage,
      season: this.season,
      elo: Math.round(this.elo.get('current')),
      best: this.best,
      pool: this.pool.length,
      runDir: this.runDir,
      rewardWeights: this.rewardWeights,
    };
  }
}
