// flycolony/sim/roles.js — emergent labour division.
//
// Nothing assigns a caste. Every fly maintains an exponential moving average of
// what it actually did (forage, carry, nurse, build, scout, guard, farm,
// research) plus flight share, distance from the nest and energy. k-means over
// those 12-dimensional behaviour vectors finds groups; each group is labelled by
// its dominant behaviour. The same histogram is fed back into the policy as a
// learned identity signal, so roles can reinforce or dissolve.

import { clamp } from '../../flycore/math.js';

export const ROLE_NAMES = [
  'Forager',
  'Carrier',
  'Nurse',
  'Builder',
  'Scout',
  'Guard',
  'Farmer',
  'Researcher',
  'Wanderer',
];

export function behaviourVector(agent, worldSize) {
  const beh = agent.beh;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Math.max(0, beh[i]);
  const inv = 1 / (sum || 1);
  const v = new Float32Array(12);
  for (let i = 0; i < 8; i++) v[i] = clamp(beh[i] * inv * 2, 0, 1);
  v[8] = agent.flightShare ?? 0;
  v[9] = clamp(1 - (agent.nestDist ?? 10) / worldSize, 0, 1);
  v[10] = agent.carrying ? clamp(agent.carrying.amount, 0, 1) : 0;
  v[11] = clamp(agent.energy / 100, 0, 1);
  return v;
}

function dist2(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
}

/** k-means++ style init with a seeded rng. */
function initCentroids(vecs, k, rng) {
  const cents = [];
  if (!vecs.length) return cents;
  cents.push(Float32Array.from(vecs[(rng() * vecs.length) | 0]));
  while (cents.length < k) {
    const d2 = vecs.map((v) => Math.min(...cents.map((c) => dist2(v, c))));
    let total = 0;
    for (const d of d2) total += d;
    if (total <= 1e-9) {
      cents.push(Float32Array.from(vecs[(rng() * vecs.length) | 0]));
      continue;
    }
    let r = rng() * total;
    let pick = 0;
    for (let i = 0; i < d2.length; i++) {
      r -= d2[i];
      if (r <= 0) { pick = i; break; }
    }
    cents.push(Float32Array.from(vecs[pick]));
  }
  return cents;
}

export function detectRoles(agents, rng, k = 6, iterations = 8, worldSize = 32) {
  const eligible = agents.filter((a) => a.alive);
  const vecs = eligible.map((a) => behaviourVector(a, worldSize));
  if (vecs.length < k + 1) {
    return { k: 0, counts: ROLE_NAMES.map(() => 0), centroids: [], labels: [], assignments: new Map() };
  }
  let cents = initCentroids(vecs, k, rng);
  const assign = new Int32Array(vecs.length).fill(-1);
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < vecs.length; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < cents.length; c++) {
        const d = dist2(vecs[i], cents[c]);
        if (d < bd) { bd = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; moved = true; }
    }
    const sums = cents.map(() => new Float32Array(12));
    const counts = cents.map(() => 0);
    for (let i = 0; i < vecs.length; i++) {
      const c = assign[i];
      counts[c]++;
      for (let d = 0; d < 12; d++) sums[c][d] += vecs[i][d];
    }
    for (let c = 0; c < cents.length; c++) {
      if (!counts[c]) continue;
      for (let d = 0; d < 12; d++) cents[c][d] = sums[c][d] / counts[c];
    }
    if (!moved && it > 1) break;
  }
  const labels = cents.map((c) => {
    let best = -1;
    let bv = 0.12;
    for (let i = 0; i < 8; i++) if (c[i] > bv) { bv = c[i]; best = i; }
    return best >= 0 ? ROLE_NAMES[best] : ROLE_NAMES[8];
  });
  const counts = ROLE_NAMES.map(() => 0);
  const assignments = new Map();
  for (let i = 0; i < eligible.length; i++) {
    const label = labels[assign[i]];
    eligible[i].role = label;
    assignments.set(eligible[i].id, label);
    counts[ROLE_NAMES.indexOf(label)]++;
  }
  return { k, labels, counts, centroids: cents, assignments, at: Date.now() };
}
