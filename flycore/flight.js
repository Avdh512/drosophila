// flycore/flight.js — generic fly flight controller.
// Sensors/brains decide three normalised controls; this module turns them into
// forces and resolves collisions. It knows nothing about mazes or evolution.

import { clamp, damp, forwardFrom, wrapPi } from './math.js';
import { resolveSphere } from './collision.js';

export const DEFAULT_GENES = Object.freeze({
  wingPower: 1.0, // thrust / top speed (0.6 .. 1.5)
  turnSpeed: 1.0, // yaw + pitch rate (0.6 .. 1.5)
  visionRange: 11, // metres used to normalise depth sensors
  caution: 0.5, // 0..1, how strongly looming is obeyed
  curiosity: 0.5, // 0..1, exploration / pheromone weighting
});

export function randomGenes(rng) {
  return {
    wingPower: 0.75 + rng() * 0.7,
    turnSpeed: 0.72 + rng() * 0.7,
    visionRange: 8 + rng() * 7,
    caution: 0.15 + rng() * 0.8,
    curiosity: 0.2 + rng() * 0.8,
  };
}

/** Gaussian drift with hard bounds; preserves the "DNA" feel. */
export function mutateGenes(genes, rng, rate = 0.35, sigma = 0.12) {
  const g = { ...genes };
  const add = (key, lo, hi, s = sigma) => {
    if (rng() < rate) g[key] = clamp(g[key] + (rng() * 2 - 1) * s * (hi - lo), lo, hi);
  };
  add('wingPower', 0.55, 1.6);
  add('turnSpeed', 0.55, 1.7);
  add('visionRange', 6, 18, 0.25);
  add('caution', 0, 1);
  add('curiosity', 0, 1);
  return g;
}

export function crossoverGenes(a, b, rng) {
  const g = {};
  for (const k of Object.keys(DEFAULT_GENES)) {
    g[k] = rng() < 0.5 ? a[k] : b[k];
    if (rng() < 0.1) g[k] = (a[k] + b[k]) * 0.5;
  }
  return g;
}

export class FlyBody {
  constructor(opts = {}) {
    this.radius = opts.radius ?? 0.19;
    this.genes = { ...DEFAULT_GENES, ...(opts.genes || {}) };
    this.pos = { x: opts.x || 0, y: opts.y || 1, z: opts.z || 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = opts.yaw || 0;
    this.pitch = 0;
    this.roll = 0;
    this.wingPhase = 0;
    this.stun = 0;
    this.crashes = 0;
    this.alive = true;
    this.maxSpeed = 8;
    this._fwd = { x: 0, y: 0, z: 0 };
    this._right = { x: 0, y: 0, z: 0 };
    this.control = { thrust: 0.3, yaw: 0, pitch: 0, roll: 0 };
    this.lastImpact = 0;
    this.speed = 0;
    this.ground = false;
  }

  reset(x, y, z, yaw = 0) {
    this.pos.x = x;
    this.pos.y = y;
    this.pos.z = z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.stun = 0;
    this.crashes = 0;
    this.alive = true;
    this.wingPhase = 0;
    this.lastImpact = 0;
  }

  forward(out = this._fwd) {
    return forwardFrom(this.yaw, this.pitch, out);
  }

  /**
   * @param {number} dt
   * @param {{thrust:number,yaw:number,pitch:number,roll:number}} control
   * @param {{entries?:Array,wind?:{x:number,y:number,z:number},force?:{x:number,y:number,z:number},
   *          dragMul?:number, speedMul?:number, filter?:Function}} env
   */
  step(dt, control, env = {}) {
    const g = this.genes;
    const c = this.control;
    c.thrust = clamp(control ? control.thrust : 0, 0, 1);
    c.yaw = clamp(control ? control.yaw : 0, -1, 1);
    c.pitch = clamp(control ? control.pitch : 0, -1, 1);
    c.roll = clamp(control ? control.roll : 0, -1, 1);

    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      c.thrust *= 0.15;
      c.yaw *= 0.2;
      c.pitch *= 0.2;
    }

    // saccadic yaw: flies turn in quick bursts, not a smooth tank
    const yawRate = 3.1 * g.turnSpeed;
    this.yaw = wrapPi(this.yaw + c.yaw * yawRate * dt);
    this.pitch = clamp(this.pitch + c.pitch * 2.5 * g.turnSpeed * dt, -1.15, 1.15);
    const rollTarget = -c.yaw * 0.55 + c.roll * 0.25;
    this.roll = damp(this.roll, rollTarget, 9, dt);

    const f = forwardFrom(this.yaw, this.pitch, this._fwd);
    const speedMul = env.speedMul ?? 1;
    const boost = env.boost ? 1.55 : 1;
    const thrust = (1.2 + 8.2 * g.wingPower) * c.thrust * speedMul;
    const lift = thrust * 0.95;
    const gravity = -2.8;
    const dragK = 1.25 * (env.dragMul ?? 1);

    let ax = f.x * thrust;
    let ay = f.y * thrust + lift + gravity;
    let az = f.z * thrust;

    // body drag (quadratic-ish, stable at 60 Hz)
    const sp = Math.hypot(this.vel.x, this.vel.y, this.vel.z);
    const drag = dragK * sp;
    ax -= this.vel.x * drag;
    ay -= this.vel.y * drag;
    az -= this.vel.z * drag;

    // passive lift so a stunned fly glides instead of dropping like a stone
    if (c.thrust < 0.12) ay += 1.4;

    if (env.wind) {
      ax += env.wind.x;
      ay += env.wind.y;
      az += env.wind.z;
    }
    if (env.force) {
      ax += env.force.x;
      ay += env.force.y;
      az += env.force.z;
    }

    this.vel.x += ax * dt;
    this.vel.y += ay * dt;
    this.vel.z += az * dt;

    const maxSpeed = (5.4 + 4.4 * g.wingPower) * boost * speedMul;
    const v = Math.hypot(this.vel.x, this.vel.y, this.vel.z);
    if (v > maxSpeed) {
      const k = maxSpeed / v;
      this.vel.x *= k;
      this.vel.y *= k;
      this.vel.z *= k;
    }

    // sub-step position so a 10x fast-forward can never tunnel a wall
    const stepLen = Math.hypot(this.vel.x, this.vel.y, this.vel.z) * dt;
    const sub = Math.max(1, Math.ceil(stepLen / (this.radius * 0.7)));
    const sdt = dt / sub;
    let impact = 0;
    let hits = 0;
    let ground = false;
    for (let i = 0; i < sub; i++) {
      this.pos.x += this.vel.x * sdt;
      this.pos.y += this.vel.y * sdt;
      this.pos.z += this.vel.z * sdt;
      if (env.entries && env.entries.length) {
        const r = resolveSphere(this.pos, this.vel, this.radius, env.entries, {
          filter: env.filter,
          restitution: 0.22,
          friction: 0.82,
          crashImpact: 3.4,
        });
        if (r.impact > impact) impact = r.impact;
        hits += r.hits;
        ground = ground || r.ground;
      }
    }
    this.lastImpact = impact;
    if (impact > 3.4) {
      this.crashes++;
      this.stun = Math.min(0.55, 0.18 + impact * 0.04);
    }

    this.ground = ground;
    this.speed = Math.hypot(this.vel.x, this.vel.y, this.vel.z);
    this.wingPhase += dt * (80 + 50 * c.thrust) * Math.sqrt(g.wingPower);
    if (this.wingPhase > 1e6) this.wingPhase -= 1e6;
    return { impact, hits, ground, speed: this.speed };
  }

  get forwardVec() {
    return forwardFrom(this.yaw, this.pitch, this._fwd);
  }
}
