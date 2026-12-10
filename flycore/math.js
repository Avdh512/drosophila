// flycore/math.js — small, dependency-free maths used by flight, vision and
// collision. Kept separate from three.js so headless tests can import it.

export const TAU = Math.PI * 2;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function wrapPi(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function len3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z);
}

/** Unit forward from yaw/pitch, matching the renderer (+Z at yaw 0). */
export function forwardFrom(yaw, pitch, out = { x: 0, y: 0, z: 0 }) {
  const cp = Math.cos(pitch);
  out.x = Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = Math.cos(yaw) * cp;
  return out;
}

/** Right vector from yaw only. */
export function rightFrom(yaw, out = { x: 0, y: 0, z: 0 }) {
  out.x = Math.cos(yaw);
  out.y = 0;
  out.z = -Math.sin(yaw);
  return out;
}

// ------------------------------------------------------------------ AABB ---
// Boxes are plain arrays: [minX, minY, minZ, maxX, maxY, maxZ].

export function box(cx, cy, cz, sx, sy, sz) {
  return [
    cx - sx / 2,
    cy - sy / 2,
    cz - sz / 2,
    cx + sx / 2,
    cy + sy / 2,
    cz + sz / 2,
  ];
}

export function boxContains(b, x, y, z, pad = 0) {
  return (
    x >= b[0] - pad &&
    y >= b[1] - pad &&
    z >= b[2] - pad &&
    x <= b[3] + pad &&
    y <= b[4] + pad &&
    z <= b[5] + pad
  );
}

export function boxOverlap(a, b) {
  return !(
    a[3] < b[0] ||
    a[0] > b[3] ||
    a[4] < b[1] ||
    a[1] > b[4] ||
    a[5] < b[2] ||
    a[2] > b[5]
  );
}

export function closestPointOnBox(b, x, y, z, out = { x: 0, y: 0, z: 0 }) {
  out.x = clamp(x, b[0], b[3]);
  out.y = clamp(y, b[1], b[4]);
  out.z = clamp(z, b[2], b[5]);
  return out;
}

/**
 * Ray vs AABB (slab method). Returns distance along the ray or Infinity.
 * `dir` must be normalised.
 */
export function rayAABB(ox, oy, oz, dx, dy, dz, b) {
  let tmin = 0;
  let tmax = Infinity;
  // X
  if (Math.abs(dx) < 1e-9) {
    if (ox < b[0] || ox > b[3]) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (b[0] - ox) * inv;
    let t2 = (b[3] - ox) * inv;
    if (t1 > t2) {
      const t = t1;
      t1 = t2;
      t2 = t;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  // Y
  if (Math.abs(dy) < 1e-9) {
    if (oy < b[1] || oy > b[4]) return Infinity;
  } else {
    const inv = 1 / dy;
    let t1 = (b[1] - oy) * inv;
    let t2 = (b[4] - oy) * inv;
    if (t1 > t2) {
      const t = t1;
      t1 = t2;
      t2 = t;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  // Z
  if (Math.abs(dz) < 1e-9) {
    if (oz < b[2] || oz > b[5]) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (b[2] - oz) * inv;
    let t2 = (b[5] - oz) * inv;
    if (t1 > t2) {
      const t = t1;
      t1 = t2;
      t2 = t;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

/**
 * Uniform 3D spatial hash for static AABBs. Rebuild once per maze; query a
 * sphere cheaply per fly for both rays and collision.
 */
export class SpatialHash {
  constructor(cell = 4) {
    this.cell = cell;
    this.map = new Map();
    this.boxes = [];
  }

  _key(ix, iy, iz) {
    return `${ix},${iy},${iz}`;
  }

  insert(b, payload = null) {
    const c = this.cell;
    const x0 = Math.floor(b[0] / c);
    const y0 = Math.floor(b[1] / c);
    const z0 = Math.floor(b[2] / c);
    const x1 = Math.floor(b[3] / c);
    const y1 = Math.floor(b[4] / c);
    const z1 = Math.floor(b[5] / c);
    const idx = this.boxes.length;
    this.boxes.push(payload ? { b, payload } : { b, payload: null });
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const k = this._key(x, y, z);
          let arr = this.map.get(k);
          if (!arr) {
            arr = [];
            this.map.set(k, arr);
          }
          arr.push(idx);
        }
      }
    }
    return idx;
  }

  /** Gather (deduplicated) box entries whose bucket overlaps a sphere. */
  querySphere(x, y, z, r, out = []) {
    out.length = 0;
    const c = this.cell;
    const x0 = Math.floor((x - r) / c);
    const y0 = Math.floor((y - r) / c);
    const z0 = Math.floor((z - r) / c);
    const x1 = Math.floor((x + r) / c);
    const y1 = Math.floor((y + r) / c);
    const z1 = Math.floor((z + r) / c);
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let iz = z0; iz <= z1; iz++) {
          const arr = this.map.get(this._key(ix, iy, iz));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const id = arr[i];
            if (!seen.has(id)) {
              seen.add(id);
              out.push(this.boxes[id]);
            }
          }
        }
      }
    }
    return out;
  }

  /** Raycast against boxes in buckets along the ray (bounded by maxDist). */
  raycast(ox, oy, oz, dx, dy, dz, maxDist, filter = null) {
    const c = this.cell;
    let best = maxDist;
    let hitBox = null;
    // sample the ray's bucket cells every half cell; cheap and robust enough
    const steps = Math.ceil(maxDist / (c * 0.5));
    const seen = this._raySeen || (this._raySeen = new Set());
    seen.clear();
    for (let s = 0; s <= steps; s++) {
      const t = s * c * 0.5;
      const ix = Math.floor((ox + dx * t) / c);
      const iy = Math.floor((oy + dy * t) / c);
      const iz = Math.floor((oz + dz * t) / c);
      const k = this._key(ix, iy, iz);
      const arr = this.map.get(k);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const id = arr[i];
        if (seen.has(id)) continue;
        seen.add(id);
        const entry = this.boxes[id];
        if (filter && !filter(entry)) continue;
        const hit = rayAABB(ox, oy, oz, dx, dy, dz, entry.b);
        if (hit < best) {
          best = hit;
          hitBox = entry;
        }
      }
    }
    return { dist: best, box: hitBox };
  }
}
