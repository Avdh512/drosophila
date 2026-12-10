// flyfootball/src/core/ball.js — the ball: gravity, quadratic drag, Magnus,
// rolling friction, bounce, spin, posts and net collisions. Fixed-step,
// sub-stepped by speed so a 30 u/s shot cannot tunnel a post.

import { clamp, cross, len } from './vec.js';

export class Ball {
  constructor(cfg, pitch, x = 0, z = 0) {
    this.cfg = cfg;
    this.pitch = pitch;
    this.r = cfg.radius;
    this.mass = cfg.mass;
    this.pos = { x, y: this.r, z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.spin = { x: 0, y: 0, z: 0 };
    this.prev = { x, y: this.r, z };
    this.onGround = true;
    this.lastHit = null;     // 'post' | 'crossbar' | 'net' | 'board' | 'ground'
    this.travel = 0;         // distance travelled since reset
    this.resetCount = 0;
    this.lastTouch = null;   // { team, agent, time, kind }
    this.airTime = 0;
  }

  reset(x = 0, z = 0) {
    this.pos.x = x;
    this.pos.y = this.r;
    this.pos.z = z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.spin.x = this.spin.y = this.spin.z = 0;
    this.prev.x = x;
    this.prev.y = this.r;
    this.prev.z = z;
    this.onGround = true;
    this.lastHit = null;
    this.travel = 0;
    this.airTime = 0;
    this.resetCount++;
  }

  applyImpulse(vx, vy, vz) {
    this.vel.x += vx;
    this.vel.y += vy;
    this.vel.z += vz;
    const sp = len(this.vel);
    if (sp > this.cfg.maxSpeed) {
      const k = this.cfg.maxSpeed / sp;
      this.vel.x *= k; this.vel.y *= k; this.vel.z *= k;
    }
  }

  /**
   * @param {number} dt
   * @param {{gravity:number, wind:{x:number,z:number}, colliders:Array<{b:number[],kind:string}>,
   *          rain?:boolean, rainFrictionScale?:number}} world
   */
  step(dt, world) {
    const c = this.cfg;
    this.prev.x = this.pos.x;
    this.prev.y = this.pos.y;
    this.prev.z = this.pos.z;
    this.lastHit = null;

    const g = world.gravity ?? 9.81;
    const speed = len(this.vel);
    const dragK = c.airDrag * speed;

    let ax = -this.vel.x * dragK;
    let ay = -g - this.vel.y * dragK;
    let az = -this.vel.z * dragK;

    // Magnus: spin × velocity. Optional, disabled by magnus = 0.
    if (c.magnus) {
      const m = cross(this.spin, this.vel);
      ax += m.x * c.magnus;
      ay += m.y * c.magnus;
      az += m.z * c.magnus;
    }
    if (world.wind) {
      ax += world.wind.x;
      az += world.wind.z;
    }

    this.vel.x += ax * dt;
    this.vel.y += ay * dt;
    this.vel.z += az * dt;

    // spin decays exponentially in air
    const sd = Math.exp(-c.spinDecay * dt);
    this.spin.x *= sd;
    this.spin.y *= sd;
    this.spin.z *= sd;

    const v = len(this.vel);
    if (v > c.maxSpeed) {
      const k = c.maxSpeed / v;
      this.vel.x *= k; this.vel.y *= k; this.vel.z *= k;
    }

    // Sub-step by speed: at most ~0.6 radius per integration step.
    const n = clamp(Math.ceil((v * dt) / (this.r * 0.6)), 1, 6);
    const sdt = dt / n;
    for (let i = 0; i < n; i++) {
      this.pos.x += this.vel.x * sdt;
      this.pos.y += this.vel.y * sdt;
      this.pos.z += this.vel.z * sdt;
      this._ground(sdt, world);
      this._static(world);
      this._posts(world);
    }

    this.travel += Math.hypot(
      this.pos.x - this.prev.x,
      this.pos.y - this.prev.y,
      this.pos.z - this.prev.z,
    );
    this.onGround = this.pos.y <= this.r + 1e-4;
    this.airTime = this.onGround ? 0 : this.airTime + dt;
    if (this.onGround && len(this.vel) < c.sleepSpeed) {
      this.vel.x = this.vel.y = this.vel.z = 0;
      this.spin.x *= 0.9; this.spin.z *= 0.9;
    }
    return this;
  }

  _ground(dt, world) {
    const c = this.cfg;
    if (this.pos.y > this.r) return;
    this.pos.y = this.r;

    const impact = -this.vel.y;
    if (this.vel.y < 0) {
      if (impact > 0.55) {
        this.vel.y = impact * c.restitution;
        this.lastHit = 'ground';
        // tangential contact adds spin
        this.spin.x += (this.vel.z / this.r - this.spin.x) * 0.35;
        this.spin.z += (-this.vel.x / this.r - this.spin.z) * 0.35;
      } else {
        this.vel.y = 0;
      }
    }

    // Rolling friction, scaled by rain and optional domain randomisation.
    let mu = c.rollingFriction;
    if (world.rain) mu *= (world.rainFrictionScale ?? 0.72);
    mu *= world.frictionScale ?? 1;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 1e-5) {
      const dec = mu * (world.gravity ?? 9.81) * dt;
      const k = Math.max(0, 1 - dec / hs);
      this.vel.x *= k;
      this.vel.z *= k;
    }

    // Roll without slipping: omega = (vz/r, 0, -vx/r), blended.
    const blend = Math.min(1, 9 * dt);
    this.spin.x += (this.vel.z / this.r - this.spin.x) * blend;
    this.spin.z += (-this.vel.x / this.r - this.spin.z) * blend;
    this.spin.y *= Math.exp(-2.5 * dt);
  }

  _static(world) {
    const colliders = world.colliders;
    if (!colliders || !colliders.length) return;
    for (let i = 0; i < colliders.length; i++) {
      const e = colliders[i];
      const b = e.b;
      if (this.pos.x < b[0] - this.r || this.pos.x > b[3] + this.r) continue;
      if (this.pos.y < b[1] - this.r || this.pos.y > b[4] + this.r) continue;
      if (this.pos.z < b[2] - this.r || this.pos.z > b[5] + this.r) continue;

      const cx = clamp(this.pos.x, b[0], b[3]);
      const cy = clamp(this.pos.y, b[1], b[4]);
      const cz = clamp(this.pos.z, b[2], b[5]);
      let dx = this.pos.x - cx;
      let dy = this.pos.y - cy;
      let dz = this.pos.z - cz;
      let d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= this.r * this.r) continue;

      let nx, ny, nz, pen;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        nx = dx / d; ny = dy / d; nz = dz / d;
        pen = this.r - d;
      } else {
        // centre inside the box: eject on the shallowest face
        const dxl = this.pos.x - b[0], dxr = b[3] - this.pos.x;
        const dyl = this.pos.y - b[1], dyr = b[4] - this.pos.y;
        const dzl = this.pos.z - b[2], dzr = b[5] - this.pos.z;
        const m = Math.min(dxl, dxr, dyl, dyr, dzl, dzr);
        nx = ny = nz = 0;
        if (m === dxl) nx = -1; else if (m === dxr) nx = 1;
        else if (m === dyl) ny = -1; else if (m === dyr) ny = 1;
        else if (m === dzl) nz = -1; else nz = 1;
        pen = m + this.r;
      }
      this.pos.x += nx * pen;
      this.pos.y += ny * pen;
      this.pos.z += nz * pen;
      const vn = this.vel.x * nx + this.vel.y * ny + this.vel.z * nz;
      if (vn < 0) {
        const rest = e.kind === 'net' ? 0.16 : 0.42;
        const tx = this.vel.x - vn * nx;
        const ty = this.vel.y - vn * ny;
        const tz = this.vel.z - vn * nz;
        this.vel.x = tx * 0.86 + nx * -vn * rest;
        this.vel.y = ty * 0.86 + ny * -vn * rest;
        this.vel.z = tz * 0.86 + nz * -vn * rest;
        this.lastHit = e.kind || 'net';
      }
    }
  }

  _posts(world) {
    const p = this.pitch;
    const rSum = this.r + p.postR;
    for (const side of [-1, 1]) {
      const gz = side * p.halfL;
      if (Math.abs(this.pos.z - gz) > 4) continue;
      for (const sx of [-1, 1]) {
        const px = sx * p.gw / 2;
        const dx = this.pos.x - px;
        const dz = this.pos.z - gz;
        const d = Math.hypot(dx, dz);
        if (d < rSum && this.pos.y < p.gh) {
          const nx = d > 1e-6 ? dx / d : 1;
          const nz = d > 1e-6 ? dz / d : 0;
          this.pos.x += nx * (rSum - d);
          this.pos.z += nz * (rSum - d);
          const vn = this.vel.x * nx + this.vel.z * nz;
          if (vn < 0) {
            this.vel.x -= (1 + 0.62) * vn * nx;
            this.vel.z -= (1 + 0.62) * vn * nz;
            this.lastHit = 'post';
            this.spin.y += vn * 0.3;
          }
        }
      }
      // crossbar: capsule along x at y=gh, z=gz
      const cx = clamp(this.pos.x, -p.gw / 2, p.gw / 2);
      const dx = this.pos.x - cx;
      const dy = this.pos.y - p.gh;
      const dz = this.pos.z - gz;
      const d = Math.hypot(dx, dy, dz);
      if (d < rSum) {
        const nx = d > 1e-6 ? dx / d : 1;
        const ny = d > 1e-6 ? dy / d : -1;
        const nz = d > 1e-6 ? dz / d : 0;
        this.pos.x += nx * (rSum - d);
        this.pos.y += ny * (rSum - d);
        this.pos.z += nz * (rSum - d);
        const vn = this.vel.x * nx + this.vel.y * ny + this.vel.z * nz;
        if (vn < 0) {
          this.vel.x -= 1.55 * vn * nx;
          this.vel.y -= 1.55 * vn * ny;
          this.vel.z -= 1.55 * vn * nz;
          this.lastHit = 'crossbar';
        }
      }
    }
  }
}
