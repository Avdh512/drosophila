// flycore/decimate.js — vertex-cluster decimation for instancing.
// The repo GLB is a 22k-vertex hero mesh. Twenty of those is 1.4M triangles,
// so the swarm uses a clustered copy of the SAME geometry while the followed
// fly keeps the full-resolution mesh.

/**
 * Cluster vertices on a voxel grid, average each cluster, rebuild triangles and
 * drop degenerate faces. UVs are intentionally dropped (the fly has no maps).
 *
 * @param {import('./vendor/three.module.min.js').BufferGeometry} geometry
 * @param {number} resolution  cells along the longest axis (higher = more detail)
 */
export function clusterDecimate(geometry, resolution = 22) {
  const src = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const pos = src.attributes.position;
  const n = pos.count;
  src.computeBoundingBox();
  const bb = src.boundingBox;
  const sx = bb.max.x - bb.min.x || 1;
  const sy = bb.max.y - bb.min.y || 1;
  const sz = bb.max.z - bb.min.z || 1;
  const maxDim = Math.max(sx, sy, sz) || 1;
  const cell = maxDim / Math.max(6, resolution);

  const map = new Map();
  const verts = [];
  const remap = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ix = Math.floor((x - bb.min.x) / cell);
    const iy = Math.floor((y - bb.min.y) / cell);
    const iz = Math.floor((z - bb.min.z) / cell);
    const key = `${ix},${iy},${iz}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = verts.length / 4;
      map.set(key, idx);
      verts.push(0, 0, 0, 0);
    }
    verts[idx * 4] += x;
    verts[idx * 4 + 1] += y;
    verts[idx * 4 + 2] += z;
    verts[idx * 4 + 3]++;
    remap[i] = idx;
  }
  const vCount = verts.length / 4;
  const positions = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const k = verts[i * 4 + 3] || 1;
    positions[i * 3] = verts[i * 4] / k;
    positions[i * 3 + 1] = verts[i * 4 + 1] / k;
    positions[i * 3 + 2] = verts[i * 4 + 2] / k;
  }

  const out = [];
  const seen = new Set();
  for (let t = 0; t < n; t += 3) {
    const a = remap[t];
    const b = remap[t + 1];
    const c = remap[t + 2];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a, b, c);
  }

  const g = new geometry.constructor();
  g.setAttribute('position', new (geometry.attributes.position.constructor)(positions, 3));
  g.setIndex(out);
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  src.dispose?.();
  return g;
}

/** Merge two non-indexed position-only geometries (small eye pair helper). */
export function mergePositions(geos) {
  let count = 0;
  for (const g of geos) count += g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  let o = 0;
  for (const g of geos) {
    arr.set(g.attributes.position.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new geos[0].constructor();
  out.setAttribute('position', new (geos[0].attributes.position.constructor)(arr, 3));
  out.computeVertexNormals();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
