// flycore/collision.js — sphere vs static AABB resolution with slide + bounce.
// Used by the flight controller and by rays; pure maths, no renderer.

/**
 * Push a sphere out of every overlapping box and reflect the normal component
 * of its velocity. Returns how hard it hit (m/s) and the hit count.
 *
 * @param {{x:number,y:number,z:number}} pos
 * @param {{x:number,y:number,z:number}} vel
 * @param {number} radius
 * @param {Array<{b:number[],payload?:any}>} entries  spatial-hash entries
 * @param {object} [opt]
 */
export function resolveSphere(pos, vel, radius, entries, opt = {}) {
  const restitution = opt.restitution ?? 0.28;
  const friction = opt.friction ?? 0.86;
  const maxImpacts = opt.maxImpacts ?? 3;
  const filter = opt.filter || null;
  let hits = 0;
  let impact = 0;
  let ground = false;
  let ceiling = false;
  let lastNormal = null;

  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (filter && !filter(e)) continue;
      const b = e.b;
      const cx = pos.x < b[0] ? b[0] : pos.x > b[3] ? b[3] : pos.x;
      const cy = pos.y < b[1] ? b[1] : pos.y > b[4] ? b[4] : pos.y;
      const cz = pos.z < b[2] ? b[2] : pos.z > b[5] ? b[5] : pos.z;
      let dx = pos.x - cx;
      let dy = pos.y - cy;
      let dz = pos.z - cz;
      let d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= radius * radius) continue;

      let nx;
      let ny;
      let nz;
      let pen;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        nx = dx / d;
        ny = dy / d;
        nz = dz / d;
        pen = radius - d;
      } else {
        // centre inside the box: eject along the shallowest face
        const dxl = pos.x - b[0];
        const dxr = b[3] - pos.x;
        const dyl = pos.y - b[1];
        const dyr = b[4] - pos.y;
        const dzl = pos.z - b[2];
        const dzr = b[5] - pos.z;
        const m = Math.min(dxl, dxr, dyl, dyr, dzl, dzr);
        nx = ny = nz = 0;
        if (m === dxl) nx = -1;
        else if (m === dxr) nx = 1;
        else if (m === dyl) ny = -1;
        else if (m === dyr) ny = 1;
        else if (m === dzl) nz = -1;
        else nz = 1;
        pen = m + radius;
      }

      pos.x += nx * pen;
      pos.y += ny * pen;
      pos.z += nz * pen;

      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) {
        const tx = vel.x - vn * nx;
        const ty = vel.y - vn * ny;
        const tz = vel.z - vn * nz;
        const bounce = -vn * (1 + restitution);
        vel.x = tx * friction + nx * bounce;
        vel.y = ty * friction + ny * bounce;
        vel.z = tz * friction + nz * bounce;
        if (-vn > impact) impact = -vn;
      }
      if (ny > 0.55) ground = true;
      if (ny < -0.55) ceiling = true;
      lastNormal = { x: nx, y: ny, z: nz };
      hits++;
      moved = true;
    }
    if (!moved) break;
  }

  return {
    hits,
    impact,
    ground,
    ceiling,
    normal: lastNormal,
    crashed: impact > (opt.crashImpact ?? 3.3) && hits > 0 && hits <= maxImpacts,
  };
}

/** Is a point inside any enabled box (cheap, for triggers/zones)? */
export function pointInEntries(x, y, z, entries, filter = null) {
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (filter && !filter(e)) continue;
    const b = e.b;
    if (x >= b[0] && x <= b[3] && y >= b[1] && y <= b[4] && z >= b[2] && z <= b[5]) {
      return e;
    }
  }
  return null;
}
