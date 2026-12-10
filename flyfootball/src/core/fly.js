// flyfootball/src/core/fly.js — the hybrid walker/flyer.
//
// Actions (all in [-1,1], 9 dims):
//   0 forward   walk throttle / flight forward tilt
//   1 strafe    lateral walk
//   2 turn      yaw
//   3 wing      wing power (0..1 after mapping)
//   4 pitch     flight pitch
//   5 roll      flight roll
//   6 climb     vertical flight input
//   7 kick      leg strike / body hit
//   8 mode      +1 take off, -1 land (explicit, with hysteresis)
//
// The model is deliberately compact and deterministic: walking traction,
// flight thrust/lift/drag, stamina, take-off/land and knockdowns. See PLAN.md §5.

import { clamp, damp, dot, forwardFrom, len, rightFrom, wrapPi } from './vec.js';
import { tractionScale } from './flybody_walk.js';

export const MODE_WALK = 'walk';
export const MODE_FLY = 'fly';
export const MODE_STUN = 'stun';

export class Fly {
  constructor(flyCfg, energyCfg, pitch, opts = {}) {
    this.cfg = flyCfg;
    this.energyCfg = energyCfg;
    this.pitch = pitch;
    this.team = opts.team ?? 0;
    this.index = opts.index ?? 0;
    this.id = opts.id ?? 0;
    this.role = opts.role ?? 'FWD';
    this.radius = flyCfg.radius;
    this.bodyH = flyCfg.bodyHeight;
    this.pos = { x: 0, y: this.bodyH, z: 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;
    this.pitchAngle = 0;
    this.roll = 0;
    this.energy = energyCfg.max;
    this.mode = MODE_WALK;
    this.stun = 0;
    this.grounded = true;
    this.kickCd = 0;
    this.wing = 0;
    this.wingPhase = 0;
    this.gait = 0;
    this.lastKickAt = -99;
    this.lastTouchAt = -99;
    this.outTimer = 0;
    this.stats = {
      goals: 0, assists: 0, touches: 0, passes: 0, shots: 0, saves: 0,
      distance: 0, flightTime: 0, kickTime: 0, collisions: 0,
    };
    this.prevBallDist = null;
    this.lastAction = new Float32Array(9);
  }

  reset(x, z, yaw = 0) {
    this.place(x, z, yaw);
    this.energy = this.energyCfg.max;
    this.stats = {
      goals: 0, assists: 0, touches: 0, passes: 0, shots: 0, saves: 0,
      distance: 0, flightTime: 0, kickTime: 0, collisions: 0,
    };
    this.lastAction.fill(0);
    this.prevBallDist = null;
  }

  /** Reposition without wiping match stats (used at restarts). */
  place(x, z, yaw = 0) {
    this.pos.x = x;
    this.pos.y = this.bodyH;
    this.pos.z = z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.yaw = yaw;
    this.pitchAngle = 0;
    this.roll = 0;
    this.mode = MODE_WALK;
    this.stun = 0;
    this.grounded = true;
    this.kickCd = 0;
    this.wing = 0;
    this.outTimer = 0;
    this.gait = 0;
  }

  get speed() { return len(this.vel); }
  get forward() { return forwardFrom(this.yaw, this.pitchAngle); }
  get altitude() { return Math.max(0, this.pos.y - this.bodyH); }
  get flying() { return this.mode === MODE_FLY; }

  knock(speed, dirX = 0, dirZ = 0) {
    const s = clamp(speed, 0, 14);
    this.stun = Math.min(
      this.cfg.stunMax,
      this.cfg.stunMin + (s / this.cfg.knockdownSpeed) * 0.35,
    );
    this.mode = MODE_STUN;
    const k = 0.9 / (len({ x: dirX, y: 0, z: dirZ }) || 1);
    this.vel.x += dirX * k * Math.min(4, s * 0.5);
    this.vel.z += dirZ * k * Math.min(4, s * 0.5);
    this.vel.y = Math.max(this.vel.y, 1.1);
    this.stats.collisions++;
  }

  /**
   * @param {Array|Float32Array} a actions in [-1,1], length 9
   * @param {number} dt
   * @param {{gravity:number, wind:{x:number,z:number}, pitch:Pitch}} world
   * @param {Ball} ball
   * @param {number} time match clock
   * @param {Array} events
   */
  step(a, dt, world, ball, time, events) {
    const c = this.cfg;
    const e = this.energyCfg;
    const g = world.gravity ?? 9.81;
    const px = this.pos.x;
    const pz = this.pos.z;

    const forward = clamp(a[0] ?? 0, -1, 1);
    const strafe = clamp(a[1] ?? 0, -1, 1);
    const turn = clamp(a[2] ?? 0, -1, 1);
    const wing = clamp((a[3] ?? 0) * 0.5 + 0.5, 0, 1);
    const pitchIn = clamp(a[4] ?? 0, -1, 1);
    const rollIn = clamp(a[5] ?? 0, -1, 1);
    const climb = clamp(a[6] ?? 0, -1, 1);
    const kick = clamp((a[7] ?? 0) * 0.5 + 0.5, 0, 1);
    const modeReq = clamp(a[8] ?? 0, -1, 1);
    const canFly = c.flightEnabled !== false;

    this.wing = canFly ? wing : 0;
    if (!canFly) {
      this.mode = MODE_WALK;
      this.grounded = true;
    }
    this.kickCd = Math.max(0, this.kickCd - dt);

    // ---- stunned: no control, slide, recover --------------------------------
    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      this.mode = MODE_STUN;
      this.vel.y -= g * dt;
      this.pos.x += this.vel.x * dt;
      this.pos.y += this.vel.y * dt;
      this.pos.z += this.vel.z * dt;
      this.vel.x *= 0.985;
      this.vel.z *= 0.985;
      if (this.pos.y <= this.bodyH) {
        this.pos.y = this.bodyH;
        this.vel.y = 0;
        this.grounded = true;
      }
      if (this.stun === 0) {
        this.mode = (!canFly || this.grounded) ? MODE_WALK : MODE_FLY;
        if (events) events.push({ type: 'recover', fly: this });
      }
      this._finishStep(px, pz, dt);
      return;
    }

    // ---- mode transitions (explicit channel + wing fallback) ---------------
    if (canFly && this.mode === MODE_WALK && this.grounded) {
      const wantsUp = modeReq > 0.25 || (modeReq > -0.05 && wing > 0.93);
      if (wantsUp && wing > 0.22 && this.energy > e.takeoffMin) {
        this.mode = MODE_FLY;
        this.grounded = false;
        this.vel.y = c.takeoffImpulse * (0.55 + 0.45 * wing);
        this.energy = Math.max(0, this.energy - c.takeoffCost);
        if (events) events.push({ type: 'takeoff', fly: this });
      }
    } else if (canFly && this.mode === MODE_FLY) {
      const wantsDown = modeReq < -0.25 || (wing < 0.16 && this.altitude < 0.9);
      if (wantsDown && this.altitude < 0.75) {
        this.mode = MODE_WALK;
        this.grounded = true;
        this.pos.y = this.bodyH;
        this.vel.y = 0;
        this.pitchAngle = 0;
        this.roll = 0;
        if (events) events.push({ type: 'land', fly: this });
      }
    }

    // ---- walking ------------------------------------------------------------
    if (this.mode === MODE_WALK) {
      this.yaw = wrapPi(this.yaw + turn * c.turnRate * dt);
      const fwd = { x: Math.sin(this.yaw), y: 0, z: Math.cos(this.yaw) };
      const right = rightFrom(this.yaw);
      const wet = (world.rain ? 0.78 : 1) * (world.frictionScale ?? 1);
      const traction = c.walkAccel * c.adhesion * wet * tractionScale(this.gait);
      const maxWalk = c.walkMaxSpeed * (1 - 0.25 * Math.abs(strafe));

      const dvx = fwd.x * forward * maxWalk + right.x * strafe * maxWalk * 0.62 - this.vel.x;
      const dvz = fwd.z * forward * maxWalk + right.z * strafe * maxWalk * 0.62 - this.vel.z;
      const dv = Math.hypot(dvx, dvz);
      const stepAcc = traction * dt;
      if (dv > 1e-6) {
        const k = Math.min(1, stepAcc / dv);
        this.vel.x += dvx * k;
        this.vel.z += dvz * k;
      }
      if (Math.abs(forward) < 0.05 && Math.abs(strafe) < 0.05) {
        const sp = Math.hypot(this.vel.x, this.vel.z);
        if (sp > 0) {
          const k = Math.max(0, 1 - (c.walkFriction * dt) / sp);
          this.vel.x *= k;
          this.vel.z *= k;
        }
      }
      this.vel.y = 0;
      this.pos.x += this.vel.x * dt;
      this.pos.y = this.bodyH;
      this.pos.z += this.vel.z * dt;
      this.grounded = true;
      this.pitchAngle = damp(this.pitchAngle, 0, 10, dt);
      this.roll = damp(this.roll, 0, 10, dt);
      this.energy = Math.min(e.max, this.energy + e.walkRecover * dt);
    } else {
      // ---- flight -----------------------------------------------------------
      this.yaw = wrapPi(this.yaw + turn * c.turnRate * c.flightTurnScale * dt);
      this.pitchAngle = damp(this.pitchAngle, pitchIn * 0.85, 7, dt);
      const rollTarget = -turn * 0.55 + rollIn * 0.4;
      this.roll = damp(this.roll, rollTarget, 8, dt);

      const fwd = forwardFrom(this.yaw, this.pitchAngle);
      let energyFactor = 1;
      if (this.energy < e.exhausted) energyFactor = 0.28 + 0.72 * (this.energy / e.exhausted);
      const thrust = c.flightThrust * (0.35 + 0.65 * wing) * energyFactor;
      const lift = c.flightLift * (0.3 + 0.7 * wing) * energyFactor;

      let ax = fwd.x * thrust;
      let ay = fwd.y * thrust + lift - g + climb * 6.5;
      let az = fwd.z * thrust;

      const sp = len(this.vel);
      const drag = c.flightDrag * sp;
      ax -= this.vel.x * drag;
      ay -= this.vel.y * drag;
      az -= this.vel.z * drag;
      if (world.wind && this.altitude > 0.4) {
        ax += world.wind.x * 0.45;
        az += world.wind.z * 0.45;
      }

      this.vel.x += ax * dt;
      this.vel.y += ay * dt;
      this.vel.z += az * dt;

      const v = len(this.vel);
      if (v > c.flightMaxSpeed) {
        const k = c.flightMaxSpeed / v;
        this.vel.x *= k; this.vel.y *= k; this.vel.z *= k;
      }

      this.pos.x += this.vel.x * dt;
      this.pos.y += this.vel.y * dt;
      this.pos.z += this.vel.z * dt;

      if (this.pos.y <= this.bodyH) {
        this.pos.y = this.bodyH;
        this.grounded = true;
        if (this.vel.y < -2.4) {
          this.vel.y = -this.vel.y * 0.18;
        } else {
          this.vel.y = 0;
        }
        if (wing < 0.3 || modeReq < -0.1 || this.energy < 0.03) {
          this.mode = MODE_WALK;
          this.pitchAngle = 0;
          this.roll = 0;
          this.vel.y = 0;
          if (events) events.push({ type: 'land', fly: this });
        }
      } else {
        this.grounded = false;
      }
      if (this.pos.y > c.ceiling) {
        this.pos.y = c.ceiling;
        this.vel.y = Math.min(0, this.vel.y);
      }

      const drain = e.flightDrain * (0.55 + wing) * dt;
      this.energy = clamp(this.energy - drain, 0, e.max);
      this.stats.flightTime += dt;
      if (this.energy <= 0) {
        this.vel.y -= 3.0 * dt;
        if (this.altitude < 0.6) {
          this.mode = MODE_WALK;
          this.grounded = true;
          if (events) events.push({ type: 'exhausted', fly: this });
        }
      }
    }

    // ---- kick / strike ------------------------------------------------------
    if (kick > 0.18 && this.kickCd <= 0 && ball) {
      this._tryKick(kick, ball, time, events);
    }

    this._finishStep(px, pz, dt);
  }

  _tryKick(kick, ball, time, events) {
    const c = this.cfg;
    const dx = ball.pos.x - this.pos.x;
    const dz = ball.pos.z - this.pos.z;
    const dy = ball.pos.y - this.pos.y;
    const hd = Math.hypot(dx, dz);
    const reach = this.radius + ball.r + c.kickReach;
    if (hd > reach || Math.abs(dy) > 1.1) return;
    const fwd = { x: Math.sin(this.yaw), y: 0, z: Math.cos(this.yaw) };
    const toBall = hd > 1e-5 ? { x: dx / hd, z: dz / hd } : fwd;
    const facing = toBall.x * fwd.x + toBall.z * fwd.z;
    if (facing < -0.25) return;

    const power = c.kickImpulse * (0.3 + 0.7 * kick) * (this.flying ? 1.28 : 1);
    const up = c.kickLift * (0.4 + 0.6 * kick) + (this.flying ? 0.8 : 0.15) * kick;
    const dir = { x: fwd.x * 0.82 + toBall.x * 0.18, z: fwd.z * 0.82 + toBall.z * 0.18 };
    const dl = Math.hypot(dir.x, dir.z) || 1;
    const prevTouch = ball.lastTouch ? { ...ball.lastTouch } : null;
    ball.applyImpulse((dir.x / dl) * power, up, (dir.z / dl) * power);
    // side spin from where the ball sits relative to the fly's centreline
    const lateral = dx * fwd.z - dz * fwd.x;
    ball.spin.y += clamp(-lateral * 2.2, -3, 3) * kick;
    ball.lastTouch = { team: this.team, agent: this.id, time, kind: 'kick', travel: ball.travel };
    this.lastKickAt = time;
    this.lastTouchAt = time;
    this.kickCd = c.kickCooldown;
    this.stats.kickTime += c.kickCooldown;
    this.stats.touches++;
    if (events) {
      events.push({
        type: 'kick', fly: this, power, ballSpeed: len(ball.vel), prevTouch,
        ballPos: { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z },
      });
    }
  }

  _finishStep(px, pz, dt) {
    this.wingPhase += dt * (60 + 70 * this.wing) * (this.mode === MODE_FLY ? 1 : 0.2);
    if (this.wingPhase > 1e6) this.wingPhase -= 1e6;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.gait += dt * (1.2 + speed * 2.9) * Math.PI * 2;
    if (this.gait > 1e6) this.gait -= 1e6;
    this.stats.distance += Math.hypot(this.pos.x - px, this.pos.z - pz);
  }
}
