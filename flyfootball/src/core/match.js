// flyfootball/src/core/match.js — one fly football match: physics loop, rules,
// rewards, observations and stats. This is the single source of truth used by
// the headless trainer, the scripted bot and the browser viewer.
//
// Fixed order per physics tick: fly actions -> ball integration -> contacts ->
// rules (goal/out/half) -> shaping rewards -> clock.

import { mulberry32 } from '../../../flycore/rng.js';
import { Ball } from './ball.js';
import { Fly, MODE_FLY } from './fly.js';
import { Pitch, roleClass, TEAM_HOME, TEAM_AWAY } from './pitch.js';
import { globalState, observeFly, observationSize, globalStateSize } from './observation.js';
import { clamp, copy, dist2D, dot, len } from './vec.js';

export class FlyFootballMatch {
  constructor(cfg, opts = {}) {
    this.cfg = cfg;
    this.opts = opts;
    this.pitch = new Pitch(cfg.pitch);
    this.ball = new Ball(cfg.physics.ball, this.pitch);
    this.colliders = this.pitch.colliders();
    this.world = {
      gravity: cfg.physics.gravity,
      pitch: this.pitch,
      wind: { ...cfg.physics.wind },
      rain: !!cfg.physics.rain,
      rainFrictionScale: cfg.physics.rainFrictionScale,
      colliders: this.colliders,
    };
    this.rng = mulberry32(opts.seed ?? cfg.meta.seed);
    this.teamSize = Math.min(opts.teamSize ?? cfg.match.teamSize, cfg.obs.maxTeamSize);
    this.opponents = opts.opponents ?? this.teamSize; // 0 = solo
    this.halfSeconds = opts.halfSeconds ?? cfg.match.halfSeconds;
    this.totalSeconds = this.halfSeconds * cfg.match.halves;
    this.decisionSteps = Math.max(1, Math.round(1 / (cfg.physics.dt * cfg.physics.decisionHz)));
    this.dt = cfg.physics.dt;
    this.decisionDt = this.decisionSteps * this.dt;

    this.flies = [];
    this.homeCount = 0;
    this.awayCount = 0;
    this._buildTeams();
    this.agentIds = this.flies.map((f) => `${f.team === TEAM_HOME ? 'home' : 'away'}_${f.index}`);
    this.obsDim = observationSize(cfg);
    this.stateDim = globalStateSize(cfg);
    this.reset();
  }

  _buildTeams() {
    const n = this.teamSize;
    const awayN = Math.min(this.opponents, n);
    const mk = (team, count) => {
      const dir = team === TEAM_HOME ? 1 : -1;
      const form = this.pitch.formation(team, count, dir);
      for (let i = 0; i < count; i++) {
        const f = new Fly(this.cfg.physics.fly, this.cfg.physics.energy, this.pitch, {
          team, index: i, id: this.flies.length, role: form[i].role,
        });
        this.flies.push(f);
      }
    };
    mk(TEAM_HOME, n);
    this.homeCount = n;
    if (awayN > 0) {
      mk(TEAM_AWAY, awayN);
      this.awayCount = awayN;
    }
  }

  reset() {
    this.time = 0;
    this.half = 0;
    this.swapped = false;
    this.score = [0, 0];
    this.state = 'kickoff';
    this.freeze = this.cfg.match.kickoffFreeze;
    this.done = false;
    this.decision = 0;
    this.events = [];
    this.lastRestart = null;
    this.possessionTeam = null;
    this.possessionTime = [0, 0];
    this.stats = {
      possession: [0, 0], shots: [0, 0], passes: [0, 0], touches: [0, 0],
      goals: [0, 0], saves: [0, 0], flightTime: [0, 0], distance: [0, 0],
      tackles: [0, 0],
    };
    this._teamRew = [0, 0];
    this._indivRew = new Float64Array(this.flies.length);
    for (const f of this.flies) f.reset(0, 0, 0);
    this.kickoffTeam = this.rng() < 0.5 ? TEAM_HOME : TEAM_AWAY;
    this.ball.reset(0, 0);
    this.ball.lastTouch = null;
    this._placeTeams(this.kickoffTeam);
    this.prevBallZ = this.ball.pos.z;
    this._event({ type: 'kickoff', team: this.kickoffTeam, text: 'Kick-off!' });
    return this._result(0);
  }

  _placeTeams(kickoffTeam = 0) {
    const dirs = [this.pitch.attackDir(TEAM_HOME, this.swapped), this.pitch.attackDir(TEAM_AWAY, this.swapped)];
    for (const team of [TEAM_HOME, TEAM_AWAY]) {
      const fs = this.flies.filter((f) => f.team === team);
      if (!fs.length) continue;
      const form = this.pitch.formation(team, fs.length, dirs[team]);
      for (let i = 0; i < fs.length; i++) {
        const f = fs[i];
        f.place(form[i].x, form[i].z, dirs[team] > 0 ? 0 : Math.PI);
        f.role = form[i].role;
        f.index = i;
      }
    }
    // kickoff taker just inside its own half, everyone else in formation
    const takers = this.flies.filter((f) => f.team === kickoffTeam && f.role !== 'GK');
    const taker = takers.sort((a, b) => Math.abs(a.pos.z) - Math.abs(b.pos.z))[0] || this.flies.find((f) => f.team === kickoffTeam);
    if (taker) {
      taker.pos.x = 0;
      taker.pos.z = -dirs[kickoffTeam] * 2.2;
      taker.yaw = dirs[kickoffTeam] > 0 ? 0 : Math.PI;
    }
    this.ball.reset(0, 0);
  }

  /**
   * One policy decision = `decisionSteps` physics ticks.
   * @param {Array<Array<number>>} actions one 9-vector per fly (home then away)
   * @param {{maxDecisions?:number}} [opt]
   */
  step(actions, opt = {}) {
    if (this.done) return this._result(0);
    const n = this.flies.length;
    for (let s = 0; s < this.decisionSteps; s++) {
      this._physicsTick(actions, n);
      if (this.done) break;
    }
    this.decision++;
    const maxDecisions = opt.maxDecisions ?? this.opts.maxDecisions;
    const truncated = maxDecisions ? this.decision >= maxDecisions : false;
    if (truncated) this.done = true;

    const rewards = new Float64Array(n);
    const scale = this._shapingScale();
    const clampStep = this.cfg.rewards.clampStep;
    for (let i = 0; i < n; i++) {
      const f = this.flies[i];
      let r = this.cfg.rewards.teamMix * this._teamRew[f.team]
        + (1 - this.cfg.rewards.teamMix) * this._indivRew[i];
      r *= scale;
      rewards[i] = clamp(r, -clampStep, clampStep);
    }
    this._teamRew[0] = this._teamRew[1] = 0;
    this._indivRew.fill(0);
    return this._result(rewards, truncated);
  }

  _result(rewards, truncated = false) {
    const obs = new Array(this.flies.length);
    for (let i = 0; i < this.flies.length; i++) obs[i] = observeFly(this, this.flies[i]);
    return {
      obs,
      state: globalState(this),
      rewards: rewards instanceof Float64Array ? rewards : new Float64Array(this.flies.length),
      dones: this.done,
      truncated,
      info: {
        score: this.score.slice(),
        time: this.time,
        state: this.state,
        half: this.half,
        possession: this.possessionTime.slice(),
        stats: this.metrics(),
        events: this.events.slice(-30),
      },
    };
  }

  _physicsTick(actions, n) {
    const dt = this.dt;
    if (this.freeze > 0) {
      this.freeze = Math.max(0, this.freeze - dt);
      this.time += dt;
      if (this.freeze === 0) {
        this.state = this.state === 'fulltime' ? 'fulltime' : 'play';
      }
      this._checkHalf();
      return;
    }

    // 1. fly actions
    const tickEvents = [];
    for (let i = 0; i < n; i++) {
      const f = this.flies[i];
      const a = actions[i] || ZERO_ACTION;
      f.step(a, dt, this.world, this.ball, this.time, tickEvents);
    }

    // 2. ball
    this.ball.step(dt, this.world);
    for (const e of tickEvents) {
      if (e.type === 'kick') this.registerKick(e);
    }

    // 3. contacts
    this._flyBallContacts(tickEvents);
    this._flyFlyContacts(tickEvents);

    // 4. boundaries for flies
    this._flyBounds();

    // 5. rules
    this._checkGoal();
    if (!this.done && this.freeze <= 0) this._checkOut();

    // 6. shaping + stats
    if (this.freeze <= 0) this._shaping(dt);

    // 7. events
    for (const e of tickEvents) this._event(e);

    // 8. clock
    this.time += dt;
    this._checkHalf();
    this.prevBallZ = this.ball.pos.z;
    this._updatePossession(dt);
  }

  _shaping(dt) {
    const w = this.cfg.rewards;
    const b = this.ball;
    const dz = b.pos.z - this.prevBallZ;
    for (const team of [0, 1]) {
      const a = this.pitch.attackDir(team, this.swapped);
      this._teamRew[team] += w.ballProgress * dz * a;
      this._teamRew[team] += w.ballTowardGoal * Math.max(0, a * b.vel.z) * dt;
    }

    // possession
    if (this.possessionTeam !== null) {
      const t = this.possessionTeam;
      this._teamRew[t] += w.possession * dt;
      this.possessionTime[t] += dt;
    }

    // spacing and shape
    for (const team of [0, 1]) {
      const fs = this.flies.filter((f) => f.team === team);
      for (let i = 0; i < fs.length; i++) {
        for (let j = i + 1; j < fs.length; j++) {
          if (dist2D(fs[i].pos, fs[j].pos) < w.spacingMin) this._teamRew[team] -= w.spacing * dt;
        }
      }
      const a = this.pitch.attackDir(team, this.swapped);
      for (const f of fs) {
        if (f.flying) this._indivRew[f.id] -= w.energyWaste * dt;
        const d = dist2D(f.pos, b.pos);
        if (f.prevBallDist != null && d < f.prevBallDist) {
          this._indivRew[f.id] += w.approach * (f.prevBallDist - d);
        }
        f.prevBallDist = d;
        if (this.cfg.match.roleMode === 'assigned') {
          const sameRole = fs.filter((x) => x.role === f.role);
          const anchor = this.pitch.roleAnchor(team, f.role, f.index, a, b.pos, fs.length, sameRole.indexOf(f), sameRole.length);
          const d = Math.hypot(f.pos.x - anchor.x, f.pos.z - anchor.z);
          if (d > 18) this._indivRew[f.id] -= w.shape * dt * (d - 18);
        }
      }
    }
  }

  _updatePossession(dt) {
    const b = this.ball;
    let best = null;
    let bestD = 2.7;
    for (const f of this.flies) {
      if (f.pos.y > 3.2) continue;
      const d = dist2D(f.pos, b.pos);
      if (d < bestD) { bestD = d; best = f; }
    }
    if (best) {
      this.possessionTeam = best.team;
      this.stats.possession[best.team] += dt;
    } else if (b.lastTouch && this.time - b.lastTouch.time < 2.5) {
      this.possessionTeam = b.lastTouch.team;
      this.stats.possession[b.lastTouch.team] += dt;
    } else {
      this.possessionTeam = null;
    }
  }

  _flyBallContacts(events) {
    const b = this.ball;
    const c = this.cfg.physics.contact;
    for (const f of this.flies) {
      const dx = b.pos.x - f.pos.x;
      const dy = b.pos.y - f.pos.y;
      const dz = b.pos.z - f.pos.z;
      const d = Math.hypot(dx, dy, dz);
      const rSum = f.radius + b.r;
      if (d >= rSum) continue;
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      const nz = d > 1e-6 ? dz / d : 0;
      const pen = rSum - d;
      b.pos.x += nx * pen;
      b.pos.y += ny * pen;
      b.pos.z += nz * pen;

      const rvx = b.vel.x - f.vel.x;
      const rvy = b.vel.y - f.vel.y;
      const rvz = b.vel.z - f.vel.z;
      const vn = rvx * nx + rvy * ny + rvz * nz;
      if (vn < 0) {
        const j = -(1 + c.ballRestitution) * vn / (1 / b.mass + 1 / f.cfg.mass);
        b.vel.x += (j / b.mass) * nx;
        b.vel.y += (j / b.mass) * ny;
        b.vel.z += (j / b.mass) * nz;
        f.vel.x -= (j / f.cfg.mass) * nx;
        f.vel.z -= (j / f.cfg.mass) * nz;
      }
      if (this.time - f.lastTouchAt > 0.14) {
        if (this._offsideTouch(f)) return;
        f.lastTouchAt = this.time;
        f.stats.touches++;
        this.stats.touches[f.team]++;
        b.lastTouch = {
          team: f.team, agent: f.id, time: this.time, kind: 'body',
          travel: b.travel,
        };
        this._indivRew[f.id] += this.cfg.rewards.touch * 0.5;
        if (f.flying && len(f.vel) > 3) {
          this._indivRew[f.id] += this.cfg.rewards.intercept;
          events.push({ type: 'header', fly: f, speed: len(f.vel) });
        }
        this._saveCheck(f, events);
      }
    }
  }

  _flyFlyContacts(events) {
    const fs = this.flies;
    const e = this.cfg.physics.contact;
    for (let i = 0; i < fs.length; i++) {
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i];
        const b = fs[j];
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dy, dz);
        const rSum = a.radius + b.radius;
        if (d >= rSum) continue;
        const nx = d > 1e-6 ? dx / d : 1;
        const ny = d > 1e-6 ? dy / d : 0;
        const nz = d > 1e-6 ? dz / d : 0;
        const pen = (rSum - d) * 0.5;
        a.pos.x -= nx * pen; a.pos.z -= nz * pen;
        b.pos.x += nx * pen; b.pos.z += nz * pen;
        const vn = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny + (b.vel.z - a.vel.z) * nz;
        if (vn < 0) {
          const imp = -(1 + e.flyRestitution) * vn * 0.5;
          a.vel.x -= imp * nx; a.vel.z -= imp * nz;
          b.vel.x += imp * nx; b.vel.z += imp * nz;
          const closing = -vn;
          if (closing > 2.2) {
            this._indivRew[a.id] += this.cfg.rewards.collision;
            this._indivRew[b.id] += this.cfg.rewards.collision;
            this.stats.tackles[a.team]++;
            events.push({ type: 'collision', a, b, speed: closing });
          }
          if (closing > this.cfg.physics.fly.knockdownSpeed && a.stun === 0 && b.stun === 0) {
            a.knock(closing, -nx, -nz);
            b.knock(closing, nx, nz);
            events.push({ type: 'knockdown', a, b, speed: closing });
          }
        }
      }
    }
  }

  _flyBounds() {
    const limX = this.pitch.halfW + this.cfg.pitch.outerMargin - 1.5;
    const limZ = this.pitch.halfL + this.cfg.pitch.outerMargin - 1.5;
    for (const f of this.flies) {
      if (f.pos.x > limX) { f.pos.x = limX; f.vel.x = Math.min(0, f.vel.x); }
      if (f.pos.x < -limX) { f.pos.x = -limX; f.vel.x = Math.max(0, f.vel.x); }
      if (f.pos.z > limZ) { f.pos.z = limZ; f.vel.z = Math.min(0, f.vel.z); }
      if (f.pos.z < -limZ) { f.pos.z = -limZ; f.vel.z = Math.max(0, f.vel.z); }
      if (Math.abs(f.pos.x) > this.pitch.halfW || Math.abs(f.pos.z) > this.pitch.halfL) {
        this._indivRew[f.id] -= this.cfg.rewards.outOfBounds * this.dt;
      }
    }
  }

  _checkGoal() {
    const b = this.ball;
    const p = this.pitch;
    let side = 0;
    if (b.prev.z <= p.halfL && b.pos.z > p.halfL) side = 1;
    else if (b.prev.z >= -p.halfL && b.pos.z < -p.halfL) side = -1;
    else if (b.pos.z > p.halfL + b.r * 0.5) side = 1;
    else if (b.pos.z < -p.halfL - b.r * 0.5) side = -1;
    if (!side) return;
    const denom = b.pos.z - b.prev.z;
    const t = denom !== 0 ? clamp((side * p.halfL - b.prev.z) / denom, 0, 1) : 1;
    const x = b.prev.x + (b.pos.x - b.prev.x) * t;
    const y = b.prev.y + (b.pos.y - b.prev.y) * t;
    if (!p.inGoalMouth(x, y, side)) return;

    const homeAttacks = this.pitch.attackDir(TEAM_HOME, this.swapped);
    const scorerTeam = homeAttacks === side ? TEAM_HOME : TEAM_AWAY;
    const conceding = 1 - scorerTeam;
    const lastTouch = b.lastTouch;
    const ownGoal = !!(lastTouch && lastTouch.team === conceding);
    let scorer = null;
    if (lastTouch && lastTouch.agent >= 0 && this.flies[lastTouch.agent]) scorer = this.flies[lastTouch.agent];
    let assister = null;
    if (lastTouch && lastTouch.assist != null && this.flies[lastTouch.assist]) assister = this.flies[lastTouch.assist];

    this.score[scorerTeam]++;
    this.stats.goals[scorerTeam]++;
    if (scorer) {
      scorer.stats.goals++;
      this._indivRew[scorer.id] += this.cfg.rewards.goal * 0.25;
    }
    if (assister) {
      assister.stats.assists++;
      this._indivRew[assister.id] += this.cfg.rewards.assist;
    }
    const w = this.cfg.rewards;
    this._teamRew[scorerTeam] += w.goal;
    this._teamRew[conceding] += ownGoal ? w.ownGoal : w.concede;
    this._event({
      type: 'goal', team: scorerTeam, agent: lastTouch?.agent ?? -1, ownGoal,
      scorer: scorer ? `${scorer.team === 0 ? 'home' : 'away'}_${scorer.index}` : null,
      score: this.score.slice(), t: this.time,
      text: ownGoal ? 'OWN GOAL!' : 'GOAL!',
    });
    this._restart('goal', conceding, { x: 0, z: 0 }, this.cfg.match.goalFreeze);
  }

  _checkOut() {
    const b = this.ball;
    const p = this.pitch;
    const last = b.lastTouch;
    const lastTeam = last ? last.team : (this.rng() < 0.5 ? 0 : 1);

    if (Math.abs(b.pos.x) > p.halfW + b.r * 0.5) {
      const team = 1 - lastTeam;
      const z = clamp(b.pos.z, -p.halfL + 2, p.halfL - 2);
      this._event({ type: 'throwin', team, text: 'Throw-in.' });
      this._restart('throwin', team, { x: Math.sign(b.pos.x || 1) * (p.halfW - 0.7), z }, this.cfg.match.restartFreeze);
      return;
    }
    if (Math.abs(b.pos.z) > p.halfL + b.r * 0.5) {
      const side = Math.sign(b.pos.z);
      const homeAttacks = p.attackDir(TEAM_HOME, this.swapped);
      const defending = homeAttacks === side ? TEAM_AWAY : TEAM_HOME;
      if (lastTeam === defending) {
        const team = 1 - defending;
        this._event({ type: 'corner', team, text: 'Corner.' });
        this._restart('corner', team, {
          x: Math.sign(b.pos.x || 1) * (p.halfW - 0.8),
          z: side * (p.halfL - 0.8),
        }, this.cfg.match.restartFreeze);
      } else {
        this._event({ type: 'goalkick', team: defending, text: 'Goal kick.' });
        this._restart('goalkick', defending, { x: 0, z: side * (p.halfL - 6) }, this.cfg.match.restartFreeze);
      }
    }
  }

  _restart(kind, team, pos, freeze) {
    this.ball.reset(pos.x, pos.z);
    this.ball.lastTouch = { team, agent: -1, time: this.time, kind: 'restart', travel: 0 };
    this.state = kind;
    this.freeze = freeze;
    this.lastRestart = { kind, team };
    if (kind === 'kickoff' || kind === 'goal' || kind === 'halftime') {
      this._placeTeams(team);
      this.ball.reset(0, 0);
      this.ball.lastTouch = { team, agent: -1, time: this.time, kind: 'restart', travel: 0 };
    } else {
      // give the restart to the nearest player of the awarded team
      const fs = this.flies.filter((f) => f.team === team && f.role !== 'GK');
      const taker = fs.sort((a, b) => dist2D(a.pos, pos) - dist2D(b.pos, pos))[0];
      if (taker) {
        taker.pos.x = pos.x - Math.sin(taker.yaw) * 0.7;
        taker.pos.z = pos.z - Math.cos(taker.yaw) * 0.7;
      }
    }
  }

  _checkHalf() {
    const halves = this.cfg.match.halves;
    const halfLen = this.totalSeconds / halves;
    if (this.done) return;
    if (this.time >= this.totalSeconds) {
      this.done = true;
      this.state = 'fulltime';
      this._event({ type: 'fulltime', score: this.score.slice(), text: 'Full time.' });
      return;
    }
    if (this.half < halves - 1 && this.time >= (this.half + 1) * halfLen) {
      this.half++;
      this.swapped = !this.swapped;
      this._event({ type: 'halftime', score: this.score.slice(), text: 'Half time — ends switch.' });
      this._restart('halftime', this.kickoffTeam, { x: 0, z: 0 }, 2.0);
    }
  }

  _offsideTouch(f) {
    if (!this.cfg.match.offside) return false;
    if (!(f.offsideUntil > this.time)) return false;
    const defending = 1 - f.team;
    f.offsideUntil = 0;
    this._event({
      type: 'offside', team: defending, fly: f, t: this.time,
      text: 'Offside — indirect free kick.',
    });
    this._restart('freekick', defending, {
      x: clamp(this.ball.pos.x, -this.pitch.halfW + 1, this.pitch.halfW - 1),
      z: clamp(this.ball.pos.z, -this.pitch.halfL + 1, this.pitch.halfL - 1),
    }, this.cfg.match.restartFreeze);
    return true;
  }

  _markOffside(kicker) {
    if (!this.cfg.match.offside) return;
    const attack = this.pitch.attackDir(kicker.team, this.swapped);
    const defenders = this.flies.filter((f) => f.team !== kicker.team)
      .sort((a, b) => b.pos.z * attack - a.pos.z * attack);
    if (defenders.length < 2) return;
    const secondLast = defenders[1].pos.z * attack;
    const ballLine = this.ball.pos.z * attack;
    for (const m of this.flies) {
      if (m === kicker || m.team !== kicker.team) continue;
      const z = m.pos.z * attack;
      if (z > 0.5 && z > ballLine + 0.4 && z > secondLast + 0.4) {
        m.offsideUntil = this.time + 5;
      }
    }
  }

  _saveCheck(f, events) {    const b = this.ball;
    const ownZ = this.pitch.ownGoalZ(f.team, this.swapped);
    const toGoal = Math.abs(b.pos.z - ownZ);
    const toward = Math.sign(ownZ - b.pos.z) * b.vel.z;
    if (toGoal < 14 && toward > 5 && b.pos.y < this.pitch.gh) {
      this._indivRew[f.id] += this.cfg.rewards.save;
      f.stats.saves++;
      this.stats.saves[f.team]++;
      events.push({ type: 'save', fly: f, speed: len(b.vel) });
    }
  }

  /** Called by the environment for every kick event (pass/shot/clearance). */
  registerKick(event) {
    const f = event.fly;
    const w = this.cfg.rewards;
    const b = this.ball;
    if (this._offsideTouch(f)) return;
    this._indivRew[f.id] += w.touch;
    this.stats.touches[f.team]++;
    const prev = event.prevTouch;
    const attack = this.pitch.attackDir(f.team, this.swapped);

    if (prev && prev.team === f.team && prev.agent !== f.id && prev.agent >= 0
      && this.time - prev.time < w.passWindow
      && b.travel - (prev.travel || 0) > w.passMinTravel) {
      this._indivRew[f.id] += w.pass;
      const mate = this.flies[prev.agent];
      if (mate && mate.team === f.team) {
        this._indivRew[mate.id] += w.pass * 0.4;
        mate.stats.passes++;
        this.stats.passes[f.team]++;
        b.lastTouch.assist = mate.id;
      }
    }

    // shot: ball leaves the kick toward the opponent goal above shotSpeed
    const goalZ = this.pitch.oppGoalZ(f.team, this.swapped);
    const distGoal = Math.abs(goalZ - b.pos.z);
    const toward = attack * b.vel.z;
    if (distGoal < w.shotRange && toward > w.shotSpeed && b.pos.y < this.pitch.gh + 2) {
      if (this.time - (f.lastShotAt ?? -99) > 1.6) {
        f.lastShotAt = this.time;
        f.stats.shots++;
        this.stats.shots[f.team]++;
        this._indivRew[f.id] += w.shot;
        this._event({ type: 'shot', fly: f, speed: Math.hypot(b.vel.x, b.vel.y, b.vel.z), t: this.time });
      }
    }

    // clearance: defender hoofs it away from own third
    const ownThird = b.pos.z * attack < -this.pitch.halfL / 3;
    if (ownThird && toward > 5 && f.role === 'DEF') {
      this._indivRew[f.id] += w.clearance;
    }
    this._markOffside(f);
  }

  _event(e) {
    e.t = e.t ?? this.time;
    this.events.push(e);
    if (this.events.length > 2000) this.events.splice(0, 500);
  }

  _shapingScale() {
    const idx = clamp((this.opts.stage ?? 3) - 1, 0, this.cfg.rewards.shaping.length - 1);
    return this.cfg.rewards.shaping[idx];
  }

  metrics() {
    const p = this.stats;
    const totalPoss = p.possession[0] + p.possession[1] || 1;
    const flight = [0, 0];
    const distance = [0, 0];
    const spread = [0, 0];
    for (const team of [0, 1]) {
      const fs = this.flies.filter((f) => f.team === team);
      if (!fs.length) continue;
      const cx = fs.reduce((a, f) => a + f.pos.x, 0) / fs.length;
      const cz = fs.reduce((a, f) => a + f.pos.z, 0) / fs.length;
      spread[team] = fs.reduce((a, f) => a + Math.hypot(f.pos.x - cx, f.pos.z - cz), 0) / fs.length;
    }
    for (const f of this.flies) {
      flight[f.team] += f.stats.flightTime;
      distance[f.team] += f.stats.distance;
    }
    return {
      score: this.score.slice(),
      possessionPct: [Math.round((p.possession[0] / totalPoss) * 100), Math.round((p.possession[1] / totalPoss) * 100)],
      possession: p.possession.slice(),
      shots: p.shots.slice(),
      passes: p.passes.slice(),
      touches: p.touches.slice(),
      saves: p.saves.slice(),
      goals: p.goals.slice(),
      flightTime: flight.map((v) => Math.round(v * 10) / 10),
      distance: distance.map((d) => Math.round(d)),
      tackles: p.tackles.slice(),
      positionalSpread: spread.map((s) => Math.round(s * 10) / 10),
      time: this.time,
      half: this.half,
      state: this.state,
    };
  }
}

const ZERO_ACTION = new Float32Array(9);
