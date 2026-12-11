// flyfootball/src/env/scripted_bot.js — deterministic-ish scripted opponent.
// Used for curriculum stages 2-3, the "scripted bot" mode in the viewer and as
// a fallback when no checkpoint is loaded. It is intentionally simple: chase,
// formation, shoot at goal, fly when far, land when close.

import { clamp, dist2D, wrapPi } from '../core/vec.js';

export function scriptedTeamActions(match, team, difficulty = 0.55, rng = Math.random) {
  const out = [];
  const my = match.flies.filter((f) => f.team === team);
  if (!my.length) return out;
  const oppGoal = match.pitch.oppGoal(team, match.swapped);
  const ownGoal = match.pitch.ownGoal(team, match.swapped);
  const ball = match.ball;
  const dir = match.pitch.attackDir(team, match.swapped);

  const nearest = my.reduce((best, f) => {
    const d = dist2D(f.pos, ball.pos);
    return !best || d < best.d ? { f, d } : best;
  }, null);

  const noise = (1 - difficulty) * 0.55;
  const speedScale = 0.62 + 0.38 * difficulty;
  const passive = difficulty < 0.08; // stage-2 cone: hold shape, do not tackle
  const canFly = match.cfg.physics.fly.flightEnabled !== false;

  for (const f of my) {
    const a = new Float32Array(9);
    f._botClose = false;
    f._botBallTowardGoal = 0;
    const isGK = f.role === 'GK';
    const dBall = dist2D(f.pos, ball.pos);
    const isChaser = !passive && nearest && nearest.f === f;
    let tx;
    let tz;

    if (passive && !isGK) {
      // stay between the ball and the goal, but do not chase or kick
      tx = clamp(ball.pos.x * 0.3 + (f.team === 1 ? 6 : -6), -match.pitch.halfW + 2, match.pitch.halfW - 2);
      tz = ownGoal.z + dir * 10;
      f._botClose = false;
    } else if (isGK) {
      const gx = clamp(ball.pos.x * 0.45, -match.pitch.gw * 0.42, match.pitch.gw * 0.42);
      const gz = ownGoal.z + dir * 3.0;
      // rush out only when the ball is very close to the goal
      if (Math.abs(ball.pos.z - ownGoal.z) < 16 && Math.abs(ball.pos.x) < match.pitch.gw * 1.2) {
        tx = ball.pos.x;
        tz = ball.pos.z;
      } else {
        tx = gx;
        tz = gz;
      }
    } else if (isChaser) {
      // Approach the ball from the side away from the opponent goal, so the
      // next touch goes forward. Slow down and face the goal when close;
      // otherwise the bot runs through the ball and knocks it backwards.
      const gx = oppGoal.x - ball.pos.x;
      const gz = oppGoal.z - ball.pos.z;
      const gl = Math.hypot(gx, gz) || 1;
      const ux = gx / gl;
      const uz = gz / gl;
      const rx = -uz;
      const rz = ux;
      const dBall = Math.hypot(ball.pos.x - f.pos.x, ball.pos.z - f.pos.z);
      const goalYaw = Math.atan2(gx, gz);
      const flyToBallX = ball.pos.x - f.pos.x;
      const flyToBallZ = ball.pos.z - f.pos.z;
      const ballTowardGoal = flyToBallX * ux + flyToBallZ * uz;
      // desired standing point ~1 unit behind the ball on the goal line
      let bx = ball.pos.x - ux * 1.0;
      let bz = ball.pos.z - uz * 1.0;
      if (ballTowardGoal < -0.15) {
        // we are on the wrong side: loop around the ball laterally
        const side = (f.pos.x - ball.pos.x) * rx + (f.pos.z - ball.pos.z) * rz;
        bx = ball.pos.x - ux * 1.6 + rx * (side >= 0 ? 1.6 : -1.6);
        bz = ball.pos.z - uz * 1.6 + rz * (side >= 0 ? 1.6 : -1.6);
      }
      // Close play: stay goal-side of the ball, then attack it. A persistent
      // flag (with hysteresis) stops the old target-flip oscillation at the
      // ball, which used to leave the bot circling and never shooting.
      if (dBall < 2.6) {
        const side = (f.pos.x - ball.pos.x) * ux + (f.pos.z - ball.pos.z) * uz;
        if (f._botAttack == null) f._botAttack = side < 0;
        if (side > 0.45) f._botAttack = false;
        else if (side < -0.2) f._botAttack = true;
        if (f._botAttack) {
          bx = ball.pos.x;
          bz = ball.pos.z;
        } else {
          bx = ball.pos.x - ux * 1.9 + rx * (side >= 0 ? 1.9 : -1.9);
          bz = ball.pos.z - uz * 1.9 + rz * (side >= 0 ? 1.9 : -1.9);
        }
      } else {
        f._botAttack = null;
      }
      // keep the target inside the pitch
      tx = clamp(bx, -match.pitch.halfW + 1.5, match.pitch.halfW - 1.5);
      tz = clamp(bz, -match.pitch.halfL + 1.5, match.pitch.halfL - 1.5);
      // remember the close-range goal aim for the kick below
      f._botGoalYaw = goalYaw;
      f._botClose = dBall < 1.35 && f._botAttack === true;
      f._botBallTowardGoal = ballTowardGoal;
    } else {
      const anchor = match.pitch.roleAnchor(team, f.role, f.index, dir, ball.pos, my.length,
        my.filter((x) => x.role === f.role).indexOf(f), my.filter((x) => x.role === f.role).length);
      tx = anchor.x;
      tz = anchor.z;
    }

    // small noise so the bot is not perfectly repetitive
    tx += (rng() * 2 - 1) * noise * 4;
    tz += (rng() * 2 - 1) * noise * 4;

    const dx = tx - f.pos.x;
    const dz = tz - f.pos.z;
    const dist = Math.hypot(dx, dz);
    const wantYaw = Math.atan2(dx, dz);
    const diff = wrapPi(wantYaw - f.yaw);
    a[2] = clamp(diff * 2.2, -1, 1); // turn

    const facing = Math.abs(diff) < 1.15;
    let forwardCmd = facing ? clamp((dist - 0.5) * 1.4, 0.05, 1) * speedScale : 0.15;
    if (isChaser && f._botClose) {
      const gdiff = wrapPi(f._botGoalYaw - f.yaw);
      a[2] = clamp(gdiff * 3.0, -1, 1);
      if (Math.abs(gdiff) > 0.35) forwardCmd = 0.12;
      else { forwardCmd = 0.5; a[7] = 1; }
    }
    a[0] = forwardCmd;
    a[1] = 0;

    // take off when the target is far; land when close or tired
    const wantFly = canFly && !isGK && !passive && dist > 11 && f.energy > 0.34;
    if (wantFly && f.mode === 'walk') {
      a[8] = 1;
      a[3] = 0.65 + 0.3 * difficulty;
      a[6] = clamp((14 - f.altitude) * 0.15, 0, 0.8);
    } else if (f.mode === 'fly' && (dist < 4.5 || f.energy < 0.16)) {
      a[8] = -1;
      a[3] = 0.12;
      a[6] = -0.5;
    } else if (f.mode === 'fly') {
      a[3] = 0.78;
      a[6] = clamp((10 - f.altitude) * 0.12, -0.4, 0.6);
      a[4] = clamp(dz * 0.02, -0.35, 0.35);
    } else {
      a[3] = 0;
    }

    // kick: close and pointed at the opponent goal
    const toGoalYaw = Math.atan2(oppGoal.x - ball.pos.x, oppGoal.z - ball.pos.z);
    const goalDiff = Math.abs(wrapPi(toGoalYaw - f.yaw));
    if (dBall < 1.25 && Math.abs(wrapPi(Math.atan2(ball.pos.x - f.pos.x, ball.pos.z - f.pos.z) - f.yaw)) < 0.9
      && goalDiff < 0.5 && f._botBallTowardGoal > 0) {
      a[7] = 1;
    }

    // occasional header attempt when flying near the ball
    if (f.mode === 'fly' && dBall < 2.0 && ball.pos.y > 1.2) {
      a[0] = 1;
      a[7] = 1;
    }

    // avoid running into a teammate
    for (const m of my) {
      if (m === f) continue;
      if (dist2D(m.pos, f.pos) < 2.2) {
        a[1] += m.pos.x > f.pos.x ? 0.5 : -0.5;
      }
    }
    out.push(a);
  }
  return out;
}

/** Merge home actions with scripted away actions, preserving fly order. */
export function withScriptedOpponent(match, homeActions, difficulty, rng) {
  const away = scriptedTeamActions(match, 1, difficulty, rng);
  return match.flies.map((f) => (f.team === 0 ? (homeActions[f.index] || ZERO) : away[f.index] || ZERO));
}

const ZERO = new Float32Array(9);
