// flycore/vision.js — depth rays, looming detector and low-res retina summary.
// The expensive true compound-eye render lives in the game module and is only
// used for the followed fly; all flies sense with these cheap rays.

import { clamp } from './math.js';

// Local yaw / pitch offsets of the 12 depth rays (radians).
export const RAY_LAYOUT = [
  [-1.95, 0],
  [-1.32, 0],
  [-0.72, 0],
  [-0.22, 0],
  [0.22, 0],
  [0.72, 0],
  [1.32, 0],
  [1.95, 0],
  [-1.05, 0.92],
  [1.05, 0.92],
  [-0.85, -0.85],
  [0.85, -0.85],
];

export const N_RAYS = RAY_LAYOUT.length;

export class DepthSensor {
  constructor(range = 11, rays = N_RAYS) {
    this.range = range;
    this.n = rays;
    this.values = new Float32Array(rays);
    this.dists = new Float32Array(rays);
    this.prev = new Float32Array(rays);
    this.dirs = new Float32Array(rays * 3);
    this.looming = 0;
    this.minDist = range;
    this.hitCount = 0;
    this.primed = false;
  }

  /**
   * @param {import('./math.js').SpatialHash} hash
   * @param {import('./flight.js').FlyBody} body
   * @param {number} dt seconds since previous read (for looming)
   * @param {number} rangeOverride
   */
  read(hash, body, dt, rangeOverride = null, blindLeft = false, filter = null) {
    const range = rangeOverride || this.range;
    const cp = Math.cos(body.pitch);
    let looming = 0;
    let minDist = range;
    let hits = 0;
    for (let i = 0; i < this.n; i++) {
      const [yawOff, pitchOff] = RAY_LAYOUT[i];
      const wy = body.yaw + yawOff;
      const p = clamp(body.pitch * 0.55 + pitchOff, -1.3, 1.3);
      const dx = Math.sin(wy) * Math.cos(p);
      const dy = Math.sin(p);
      const dz = Math.cos(wy) * Math.cos(p);
      const r = hash.raycast(body.pos.x, body.pos.y, body.pos.z, dx, dy, dz, range, filter);
      const d = r.dist;
      let v = 1 - clamp(d / range, 0, 1);
      if (blindLeft && yawOff < 0) v = 0;
      this.values[i] = v;
      this.dists[i] = d;
      this.dirs[i * 3] = dx;
      this.dirs[i * 3 + 1] = dy;
      this.dirs[i * 3 + 2] = dz;
      if (d < minDist) minDist = d;
      if (d < range - 0.01) hits++;

      if (this.primed && dt > 1e-5) {
        const closing = (this.prev[i] - d) / dt;
        const ratio = closing / Math.max(0.55, d);
        if (ratio > looming) looming = ratio;
      }
    }
    this.primed = true;
    for (let i = 0; i < this.n; i++) this.prev[i] = this.dists[i];
    this.looming = clamp(looming * 0.35, 0, 1.6);
    this.minDist = minDist;
    this.hitCount = hits;
    return this.values;
  }
}

/** Cheap 4x4 retina from the 12 rays, for compact RL features / the HUD. */
export function retina4x4(values, out = new Float32Array(16)) {
  out.fill(0);
  for (let i = 0; i < N_RAYS; i++) {
    const [yaw] = RAY_LAYOUT[i];
    const col = clamp(Math.round(((yaw + Math.PI) / (Math.PI * 2)) * 3), 0, 3);
    const row = i >= 8 ? (i < 10 ? 0 : 2) : 1;
    out[col + row * 4] = Math.max(out[col + row * 4], values[i]);
  }
  return out;
}

/** Avoidance strength from looming + proximity, scaled by the caution gene. */
export function avoidance(looming, minDist, visionRange, caution) {
  const near = clamp(1 - minDist / Math.max(2, visionRange * 0.6), 0, 1);
  return clamp((looming * 0.75 + near * 0.55) * (0.35 + caution * 1.1), 0, 1.5);
}
