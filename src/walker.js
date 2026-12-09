import { clamp, wrapPi } from './rng.js';
import { N_SENS } from './brain.js';
import { ARENA_RADIUS } from './levels.js';

// Six legs, arranged like a fly: front / middle / rear on each side.
export const N_LEGS = 6;
const HIP_X = [-0.052, 0.052, -0.062, 0.062, -0.050, 0.050];
const HIP_Z = [0.080, 0.080, 0.000, 0.000, -0.080, -0.080];
const SIDE = [-1, 1, -1, 1, -1, 1];
// The gait the flies have to (re)discover: two alternating tripods.
export const TRIPOD = [0, 0.5, 0.5, 0, 0, 0.5];

const KP = 34; // stance spring, per leg
const KD = 8.0; // body damping
const DUTY = 0.62; // fraction of the cycle a foot is down
const MAX_SPEED = 1.8;
const EDGE = ARENA_RADIUS - 0.26;

// The spider: orbits the plate, but turns tail and runs along the rim when
// the fly gets close. A fixed precomputed path would be too easy to memorise,
// and it let the spider spawn on top of the fly. This is a tiny dynamic model:
// pick the tangent direction that increases the distance from the fly.
export class Prey {
  constructor() {
    this.th = 0;
    this.r = 1.2;
    this.dir = 1;
    this.x = 0;
    this.z = 0;
    this.level = null;
    this.speed = 0;
    this.charge = 0;
    this.escaping = false;
    this.escaped = false;
  }

  reset(phase, level) {
    this.th = phase;
    this.r = level.orbit[0];
    this.dir = 1;
    this.level = level;
    this.speed = level.rate;
    this.charge = 0;
    this.escaping = false;
    this.escaped = false;
    this.x = Math.cos(this.th) * this.r;
    this.z = Math.sin(this.th) * this.r * 0.96;
  }

  step(dt, fx, fz) {
    if (this.escaped) return this.r;
    const lv = this.level;
    const tx = -Math.sin(this.th);
    const tz = Math.cos(this.th);
    let dx = this.x - fx;
    let dz = this.z - fz;
    let d = Math.sqrt(dx * dx + dz * dz) || 1e-5;

    // which way round the rim puts more distance between us?
    const away = (dx * tx + dz * tz) / d;
    const want = away >= 0 ? 1 : -1;
    this.dir += (want - this.dir) * Math.min(1, 3.2 * dt);

    // cornered long enough and it bolts for the edge
    if (!this.escaping) {
      if (d < 0.72) this.charge += dt;
      else this.charge = Math.max(0, this.charge - dt * 1.4);
      if (this.charge > 0.62) this.escaping = true;
    }

    if (this.escaping) {
      this.r += 3.2 * dt;
      this.th += lv.rate * 0.2 * this.dir * dt;
      if (this.r > ARENA_RADIUS - 0.06) {
        this.escaped = true;
        this.r = ARENA_RADIUS + 0.6;
      }
      this.speed = 3.2;
    } else {
      const panic = d < 0.8 ? 1.3 : 1;
      this.th += lv.rate * this.dir * panic * dt;
      const targetR =
        d < 1.35 ? lv.orbit[1] : lv.orbit[0] + 0.45 * (lv.orbit[1] - lv.orbit[0]);
      this.r += (targetR - this.r) * Math.min(1, 0.9 * dt);
      this.speed = lv.rate * this.r * panic;
    }

    this.x = Math.cos(this.th) * this.r;
    this.z = Math.sin(this.th) * this.r * 0.96;
    return d;
  }
}


export class Walker {
  constructor() {
    this.x = 0;
    this.z = 0;
    this.vx = 0;
    this.vz = 0;
    this.psi = 0;
    this.omega = 0;
    this.gait = 0;
    this.t = 0;
    this.dist = 1;
    this.hit = false;
    this.stride = 0.135;
    this.freq = 4.9;
    this.splay = 0.012;

    this.planted = new Uint8Array(N_LEGS);
    this.frac = new Float32Array(N_LEGS);
    this.phase = new Float32Array(N_LEGS);
    this.ax = new Float32Array(N_LEGS);
    this.az = new Float32Array(N_LEGS);
    this.lx = new Float32Array(N_LEGS);
    this.lz = new Float32Array(N_LEGS);
    this.fx = new Float32Array(N_LEGS);
    this.fz = new Float32Array(N_LEGS);
    this.fy = new Float32Array(N_LEGS);
    this.hipX = new Float32Array(N_LEGS);
    this.hipZ = new Float32Array(N_LEGS);

    this.input = new Float32Array(N_SENS);
    this.out = new Float32Array(10);
    this.prey = new Prey();
    this.preyOwned = true;
    this.level = null;
  }

  reset(psi, enemyPhase, level, sharedPrey = null, sx = 0, sz = 0) {
    this.x = sx;
    this.z = sz;
    this.vx = 0;
    this.vz = 0;
    this.psi = psi;
    this.omega = 0;
    this.gait = 0;
    this.t = 0;
    this.stride = 0.135;
    this.freq = 4.9;
    this.splay = 0.012;
    this.hit = false;
    this.level = level;
    this.preyOwned = !sharedPrey;
    if (sharedPrey) this.prey = sharedPrey;
    else this.prey.reset(enemyPhase, level);
    this._hips();
    for (let i = 0; i < N_LEGS; i++) {
      this.planted[i] = 1;
      this.ax[i] = this.hipX[i];
      this.az[i] = this.hipZ[i];
      this.lx[i] = this.hipX[i];
      this.lz[i] = this.hipZ[i];
      this.fx[i] = this.hipX[i];
      this.fz[i] = this.hipZ[i];
      this.fy[i] = 0;
      this.frac[i] = 0;
    }
    const ddx = this.prey.x - this.x;
    const ddz = this.prey.z - this.z;
    this.dist = Math.sqrt(ddx * ddx + ddz * ddz);
    return this;
  }

  // a compound-eye retina: 16 rays across the visual field.
  // Any ray that hits the spider lights a sensory cell. No distance, no
  // world bearing -- only what the eyes can see.
  _retina(dx, dz) {
    const inp = this.input;
    const dist = Math.sqrt(dx * dx + dz * dz) || 1e-4;
    const rel = wrapPi(Math.atan2(dx, dz) - this.psi);
    const half = Math.atan2(0.3, Math.max(dist, 0.25));
    const span = 2.65;
    for (let i = 0; i < N_SENS; i++) {
      const ray = -span + (i / (N_SENS - 1)) * span * 2;
      inp[i] = Math.abs(wrapPi(ray - rel)) <= half ? 1 : 0;
    }
  }

  _hips() {
    const s = Math.sin(this.psi);
    const c = Math.cos(this.psi);
    for (let i = 0; i < N_LEGS; i++) {
      const lx = HIP_X[i];
      const lz = HIP_Z[i];
      this.hipX[i] = this.x + lx * c + lz * s;
      this.hipZ[i] = this.z - lx * s + lz * c;
    }
  }

  // One 1/60 s step. Returns the distance to the spider afterwards.
  step(brain, level, dt) {
    const ex = this.prey.x;
    const ez = this.prey.z;
    const dx = ex - this.x;
    const dz = ez - this.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const rel = wrapPi(Math.atan2(dx, dz) - this.psi);

    const fx = Math.sin(this.psi);
    const fz = Math.cos(this.psi);
    const rx = Math.cos(this.psi);
    const rz = -Math.sin(this.psi);

    this._retina(dx, dz);

    const o = brain.think(this.input, dt);
    this.out.set(o);

    const strideT = 0.085 + 0.105 * (0.5 + 0.5 * o[6]);
    const freqT = 3.4 + 3.0 * (0.5 + 0.5 * o[7]);
    const yawT = o[8] * 2.8;
    const splayT = 0.005 + 0.02 * (0.5 + 0.5 * o[9]);
    const k = Math.min(1, 6 * dt);
    this.stride += (strideT - this.stride) * k;
    this.freq += (freqT - this.freq) * k;
    this.splay += (splayT - this.splay) * k;

    this.gait += this.freq * dt;
    if (this.gait > 1e6) this.gait -= 1e6;

    this._hips();

    let Fx = 0;
    let Fz = 0;
    for (let i = 0; i < N_LEGS; i++) {
      const ph = this.gait + brain.gait[i] + o[i] * 0.3;
      const frac = ph - Math.floor(ph);
      this.frac[i] = frac;
      const down = frac < DUTY;
      if (down) {
        if (!this.planted[i]) {
          this.planted[i] = 1;
          this.ax[i] = this.hipX[i] + fx * this.stride * 0.55 + rx * this.splay * SIDE[i];
          this.az[i] = this.hipZ[i] + fz * this.stride * 0.55 + rz * this.splay * SIDE[i];
        }
        let ex2 = this.ax[i] - this.hipX[i];
        let ez2 = this.az[i] - this.hipZ[i];
        const len = Math.sqrt(ex2 * ex2 + ez2 * ez2);
        if (len > 0.16) {
          const s = 0.16 / len;
          ex2 *= s;
          ez2 *= s;
        }
        Fx += KP * ex2;
        Fz += KP * ez2;
      } else if (this.planted[i]) {
        this.planted[i] = 0;
        this.lx[i] = this.fx[i];
        this.lz[i] = this.fz[i];
      }
    }

    this.vx += (Fx - this.vx * KD) * dt;
    this.vz += (Fz - this.vz * KD) * dt;
    const sp = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    if (sp > MAX_SPEED) {
      const s = MAX_SPEED / sp;
      this.vx *= s;
      this.vz *= s;
    }
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    this.omega += (yawT - this.omega) * Math.min(1, 14 * dt);
    this.psi += this.omega * dt;

    const rr = Math.sqrt(this.x * this.x + this.z * this.z);
    if (rr > EDGE) {
      const s = EDGE / rr;
      this.x *= s;
      this.z *= s;
      const nx = this.x / rr;
      const nz = this.z / rr;
      const vn = this.vx * nx + this.vz * nz;
      if (vn > 0) {
        this.vx -= 1.7 * vn * nx;
        this.vz -= 1.7 * vn * nz;
      }
    }

    this.t += dt;
    this._hips();
    this._poseFeet();

    if (this.preyOwned) this.prey.step(dt, this.x, this.z);
    const ndx = this.prey.x - this.x;
    const ndz = this.prey.z - this.z;
    this.dist = Math.sqrt(ndx * ndx + ndz * ndz);
    if (this.dist < level.reach) this.hit = true;
    return this.dist;
  }

  _poseFeet() {
    const fx = Math.sin(this.psi);
    const fz = Math.cos(this.psi);
    const rx = Math.cos(this.psi);
    const rz = -Math.sin(this.psi);
    for (let i = 0; i < N_LEGS; i++) {
      if (this.planted[i]) {
        this.fx[i] = this.ax[i];
        this.fz[i] = this.az[i];
        this.fy[i] = 0;
      } else {
        const frac = this.frac[i];
        let u = (frac - DUTY) / (1 - DUTY);
        if (u < 0) u = 0;
        if (u > 1) u = 1;
        const e = u * u * (3 - 2 * u);
        const tx = this.hipX[i] + fx * this.stride * 0.55 + rx * this.splay * SIDE[i];
        const tz = this.hipZ[i] + fz * this.stride * 0.55 + rz * this.splay * SIDE[i];
        this.fx[i] = this.lx[i] + (tx - this.lx[i]) * e;
        this.fz[i] = this.lz[i] + (tz - this.lz[i]) * e;
        this.fy[i] = Math.sin(Math.PI * u) * 0.055;
      }
    }
  }
}

// Episode helper: build the path, drive a walker, return a shaped score.
export function makeEpisode(level, steps, seedPhase, seedPsi) {
  const path = buildPath(seedPhase, level, steps);
  return { path, steps };
}
