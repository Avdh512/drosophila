// flyfootball/src/core/observation.js — egocentric actor observations and the
// centralised critic's global state. Fixed layout, documented in README/PLAN.
//
// Actor (64 dims at 3v3, vision off):
//   proprio 10 | ball 9 | goals 6 | teammates 12 | opponents 18 | match 4 | role 5
// Critic: every fly slot (12) + ball (6) + match (4), zero-padded.

import { clamp, dist2D, localize } from './vec.js';
import { roleClass } from './pitch.js';

const _tmp = [0, 0, 0];
const _tmp2 = [0, 0, 0];

export function observationSize(cfg) {
  const maxT = cfg.obs.maxTeamSize;
  return 10 + 9 + 6 + (maxT - 1) * 6 + maxT * 6 + 4 + 5 + (cfg.obs.visionRays || 0);
}

export function globalStateSize(cfg) {
  return cfg.obs.maxTeamSize * 2 * 12 + 6 + 4;
}

function put(out, i, v) {
  out[i] = Number.isFinite(v) ? v : 0;
  return i + 1;
}

/** World -> egocentric [right, up, forward], optionally divided by scale. */
function rel(out, i, v, yaw, scale) {
  localize(v, yaw, _tmp);
  out[i++] = clamp(_tmp[0] / scale, -4, 4);
  out[i++] = clamp(_tmp[1] / scale, -4, 4);
  out[i++] = clamp(_tmp[2] / scale, -4, 4);
  return i;
}

export function observeFly(match, fly, out = null) {
  const cfg = match.cfg;
  const maxT = cfg.obs.maxTeamSize;
  const dim = observationSize(cfg);
  const o = out || new Float32Array(dim);
  o.fill(0);
  let i = 0;

  const other = 1 - fly.team;
  const ownGoal = match.pitch.ownGoal(fly.team, match.swapped);
  const oppGoal = match.pitch.oppGoal(fly.team, match.swapped);
  const ball = match.ball;

  // ---- proprioception (10) -----------------------------------------------
  const fwd = { x: Math.sin(fly.yaw), y: 0, z: Math.cos(fly.yaw) };
  const right = { x: Math.cos(fly.yaw), y: 0, z: -Math.sin(fly.yaw) };
  const lv = localize(fly.vel, fly.yaw, _tmp2);
  i = put(o, i, lv[0] / 10);
  i = put(o, i, lv[1] / 10);
  i = put(o, i, lv[2] / 10);
  i = put(o, i, fly.altitude / 8);
  i = put(o, i, fly.energy);
  i = put(o, i, fly.flying ? 1 : 0);
  i = put(o, i, fly.grounded ? 1 : 0);
  i = put(o, i, fly.stun / cfg.physics.fly.stunMax);
  i = put(o, i, fly.kickCd <= 0 ? 1 : 0);
  i = put(o, i, fly.wing);

  // ---- ball (9) ----------------------------------------------------------
  i = rel(o, i, { x: ball.pos.x - fly.pos.x, y: ball.pos.y - fly.pos.y, z: ball.pos.z - fly.pos.z }, fly.yaw, 40);
  i = rel(o, i, { x: ball.vel.x - fly.vel.x, y: ball.vel.y - fly.vel.y, z: ball.vel.z - fly.vel.z }, fly.yaw, 12);
  if (cfg.obs.includeSpin) {
    const sp = localize(ball.spin, fly.yaw, _tmp2);
    i = put(o, i, sp[0] / 20);
    i = put(o, i, sp[1] / 20);
    i = put(o, i, sp[2] / 20);
  } else {
    i += 3;
  }

  // ---- goals (6) ---------------------------------------------------------
  i = rel(o, i, { x: ownGoal.x - fly.pos.x, y: 0, z: ownGoal.z - fly.pos.z }, fly.yaw, 60);
  i = rel(o, i, { x: oppGoal.x - fly.pos.x, y: 0, z: oppGoal.z - fly.pos.z }, fly.yaw, 60);

  // ---- teammates (maxT-1 × 6) -------------------------------------------
  const mates = match.flies
    .filter((f) => f.team === fly.team && f !== fly)
    .sort((a, b) => dist2D(a.pos, ball.pos) - dist2D(b.pos, ball.pos));
  for (let k = 0; k < maxT - 1; k++) {
    const m = mates[k];
    if (!m) { i += 6; continue; }
    i = rel(o, i, { x: m.pos.x - fly.pos.x, y: m.pos.y - fly.pos.y, z: m.pos.z - fly.pos.z }, fly.yaw, 40);
    i = rel(o, i, { x: m.vel.x - fly.vel.x, y: m.vel.y - fly.vel.y, z: m.vel.z - fly.vel.z }, fly.yaw, 12);
  }

  // ---- opponents (maxT × 6) ---------------------------------------------
  const opps = match.flies
    .filter((f) => f.team === other)
    .sort((a, b) => dist2D(a.pos, ball.pos) - dist2D(b.pos, ball.pos));
  for (let k = 0; k < maxT; k++) {
    const m = opps[k];
    if (!m) { i += 6; continue; }
    i = rel(o, i, { x: m.pos.x - fly.pos.x, y: m.pos.y - fly.pos.y, z: m.pos.z - fly.pos.z }, fly.yaw, 40);
    i = rel(o, i, { x: m.vel.x - fly.vel.x, y: m.vel.y - fly.vel.y, z: m.vel.z - fly.vel.z }, fly.yaw, 12);
  }

  // ---- match (4) ---------------------------------------------------------
  const total = match.totalSeconds;
  i = put(o, i, clamp((total - match.time) / total, 0, 1));
  i = put(o, i, clamp((match.score[fly.team] - match.score[other]) / 5, -2, 2));
  const poss = match.possessionTeam;
  i = put(o, i, poss === fly.team ? 1 : poss === other ? -1 : 0);
  let nearest = Infinity;
  for (const m of opps) nearest = Math.min(nearest, dist2D(m.pos, fly.pos));
  i = put(o, i, clamp(nearest / 30, 0, 1));

  // ---- role embedding (5) -----------------------------------------------
  if (cfg.match.roleMode === 'assigned') {
    const rc = roleClass(fly.role);
    i = put(o, i, rc === 0 ? 1 : 0);
    i = put(o, i, rc === 1 ? 1 : 0);
    i = put(o, i, rc === 2 ? 1 : 0);
  } else {
    i += 3;
  }
  i = put(o, i, maxT > 1 ? fly.index / (maxT - 1) : 0);
  i = put(o, i, fly.team === 0 ? 1 : -1);

  // ---- optional vision rays (8) -----------------------------------------
  const rays = cfg.obs.visionRays || 0;
  if (rays) i = _vision(match, fly, o, i, rays);

  return o;
}

function _vision(match, fly, o, i, rays) {
  const cfg = match.cfg;
  const range = cfg.obs.visionRange;
  const halfW = match.pitch.halfW;
  const halfL = match.pitch.halfL;
  const fx = Math.sin(fly.yaw);
  const fz = Math.cos(fly.yaw);
  for (let r = 0; r < rays; r++) {
    const ang = (r / rays) * Math.PI * 2;
    const dx = Math.sin(fly.yaw + ang);
    const dz = Math.cos(fly.yaw + ang);
    let best = range;
    // fence
    if (dx > 1e-5) best = Math.min(best, (halfW - fly.pos.x) / dx);
    if (dx < -1e-5) best = Math.min(best, (-halfW - fly.pos.x) / dx);
    if (dz > 1e-5) best = Math.min(best, (halfL - fly.pos.z) / dz);
    if (dz < -1e-5) best = Math.min(best, (-halfL - fly.pos.z) / dz);
    // other flies as discs
    for (const f of match.flies) {
      if (f === fly) continue;
      const ox = f.pos.x - fly.pos.x;
      const oz = f.pos.z - fly.pos.z;
      const proj = ox * dx + oz * dz;
      if (proj <= 0) continue;
      const perp2 = ox * ox + oz * oz - proj * proj;
      const rr = f.radius * 2.2;
      if (perp2 < rr * rr) best = Math.min(best, proj - Math.sqrt(rr * rr - perp2));
    }
    o[i++] = clamp(best / range, 0, 1);
  }
  return i;
}

export function globalState(match, out = null) {
  const cfg = match.cfg;
  const dim = globalStateSize(cfg);
  const s = out || new Float32Array(dim);
  s.fill(0);
  let i = 0;
  const maxT = cfg.obs.maxTeamSize;
  const slots = maxT * 2;
  for (let k = 0; k < slots; k++) {
    const f = match.flies[k];
    if (!f) { i += 12; continue; }
    i = put(s, i, 1);
    i = put(s, i, f.team === 0 ? 1 : -1);
    i = put(s, i, roleClass(f.role) / 2);
    i = put(s, i, f.pos.x / 60);
    i = put(s, i, f.pos.y / 20);
    i = put(s, i, f.pos.z / 60);
    i = put(s, i, f.vel.x / 10);
    i = put(s, i, f.vel.y / 10);
    i = put(s, i, f.vel.z / 10);
    i = put(s, i, f.energy);
    i = put(s, i, f.flying ? 1 : 0);
    i = put(s, i, f.stun > 0 ? 1 : 0);
  }
  const b = match.ball;
  i = put(s, i, b.pos.x / 60);
  i = put(s, i, b.pos.y / 20);
  i = put(s, i, b.pos.z / 60);
  i = put(s, i, b.vel.x / 10);
  i = put(s, i, b.vel.y / 10);
  i = put(s, i, b.vel.z / 10);
  i = put(s, i, (match.score[0] - match.score[1]) / 5);
  i = put(s, i, clamp((match.totalSeconds - match.time) / match.totalSeconds, 0, 1));
  i = put(s, i, match.possessionTeam === 0 ? 1 : match.possessionTeam === 1 ? -1 : 0);
  i = put(s, i, match.freeze > 0 ? 1 : 0);
  return s;
}
