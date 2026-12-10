// FLY LEARN TO FLY — autopilot trainer (Web Worker).
// Evolves the 63-number shared policy on a headless, geometry-matched pursuit
// sim. The live fly uses the best weights, blended with its innate stabiliser.

import { TRAIN, ROOM } from '../config.js';
import { initPolicy, mutate, crossover, policyAct, N_IN, N_PARAMS } from './policy.js';
import { mulberry32 } from './rng.js';

let running = true;
let seed = TRAIN.seed;
let rng = mulberry32(seed);
let population = [];
let best = null;
let bestScore = -Infinity;
let gen = 0;
let curve = [];
let lastCatchRate = 0;
let initialised = false;
let runToken = 0;

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}
function wrap(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function evaluateEpisode(p, episodeSeed) {
  const r = mulberry32(episodeSeed);
  const pos = { x: (r() - 0.5) * 12, y: 3 + r() * 4, z: (r() - 0.5) * 12 };
  const vel = { x: 0, y: 0, z: 0 };
  let yaw = r() * Math.PI * 2;
  let pitch = (r() - 0.5) * 0.5;
  let stamina = 70 + r() * 30;
  const bug = { x: (r() - 0.5) * 16, y: 2 + r() * 6, z: (r() - 0.5) * 16 };
  let bugState = r() < 0.55 ? 'sit' : 'fly';
  let sitT = 1.5 + r() * 3;
  let spook = 0;
  let prevD = Math.hypot(bug.x - pos.x, bug.y - pos.y, bug.z - pos.z);
  let catches = 0;
  let minD = prevD;
  let outside = 0;
  let dTotal = 0;
  const dt = TRAIN.dt;
  const feats = new Float32Array(N_IN);

  for (let s = 0; s < TRAIN.steps; s++) {
    const dx = bug.x - pos.x;
    const dy = bug.y - pos.y;
    const dz = bug.z - pos.z;
    const dist = Math.hypot(dx, dy, dz) || 1e-4;
    const relYaw = wrap(Math.atan2(dx, dz) - yaw);
    const el = Math.asin(clamp(dy / dist, -1, 1));
    feats.fill(0);
    // bilinear splat into the 4×4 retina
    const fx = clamp((relYaw / (Math.PI * 0.66)) * 2 + 2, 0, 3.999);
    const fy = clamp((el / (Math.PI * 0.66)) * 2 + 2, 0, 3.999);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const ax = fx - x0;
    const ay = fy - y0;
    for (let yy = 0; yy < 2; yy++) {
      for (let xx = 0; xx < 2; xx++) {
        const gx = clamp(x0 + xx, 0, 3);
        const gy = clamp(y0 + yy, 0, 3);
        feats[gy * 4 + gx] += (xx ? ax : 1 - ax) * (yy ? ay : 1 - ay);
      }
    }
    // smell
    feats[16] = (dx / dist) * 0.8;
    feats[17] = (dy / dist) * 0.8;
    feats[18] = (dz / dist) * 0.8;
    feats[19] = stamina / 100;

    const out = policyAct(p, feats);
    let yawErr = relYaw;
    const yawRate = clamp(yawErr * 2.4 + out[0] * 0.65, -2.9, 2.9);
    yaw += yawRate * dt;
    pitch = clamp(pitch + (clamp(el - pitch, -1, 1) * 2.2 + out[1] * 0.45) * dt, -1.1, 1.1);
    const targetSpeed = 3.6 + 4.8 * clamp(out[2] * 0.5 + 0.5, 0, 1);
    const fwd = { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
    vel.x += (fwd.x * targetSpeed - vel.x) * Math.min(1, dt * 3);
    vel.y += (fwd.y * targetSpeed - vel.y) * Math.min(1, dt * 3);
    vel.z += (fwd.z * targetSpeed - vel.z) * Math.min(1, dt * 3);
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;

    // soft bounds
    if (Math.abs(pos.x) > ROOM.halfW - 1.2) {
      pos.x = clamp(pos.x, -ROOM.halfW + 1.2, ROOM.halfW - 1.2);
      vel.x *= -0.2;
      outside++;
    }
    if (Math.abs(pos.z) > ROOM.halfD - 1.2) {
      pos.z = clamp(pos.z, -ROOM.halfD + 1.2, ROOM.halfD - 1.2);
      vel.z *= -0.2;
      outside++;
    }
    if (pos.y < 1.0) {
      pos.y = 1.0;
      vel.y = Math.abs(vel.y) * 0.2;
      outside++;
    }
    if (pos.y > ROOM.h - 1.4) {
      pos.y = ROOM.h - 1.4;
      vel.y = -Math.abs(vel.y) * 0.2;
      outside++;
    }
    stamina = clamp(stamina - (0.9 + targetSpeed * 0.10) * dt, 0, 100);
    dTotal += dist * dt;
    minD = Math.min(minD, dist);

    // bug
    if (bugState === 'sit') {
      sitT -= dt;
      const risk = clamp(1 - dist / 3.0, 0, 1) * 0.6 + clamp((prevD - dist) / dt / 2.5, 0, 1) * 0.35;
      spook += (risk - spook) * Math.min(1, dt * 8);
      if (spook > 0.52 || dist < 1.0) {
        bugState = 'flee';
        const ax2 = bug.x - pos.x;
        const az2 = bug.z - pos.z;
        bug.vx = (ax2 / (Math.hypot(ax2, az2) || 1)) * 3.4 + (r() - 0.5) * 2;
        bug.vz = (az2 / (Math.hypot(ax2, az2) || 1)) * 3.4 + (r() - 0.5) * 2;
        bug.vy = 1 + r() * 1.2;
        sitT = 1.5 + r() * 1.5;
      } else if (sitT <= 0) {
        bugState = 'fly';
        sitT = 1.5 + r() * 2;
      }
    } else if (bugState === 'flee') {
      sitT -= dt;
      bug.x += bug.vx * dt;
      bug.y += bug.vy * dt;
      bug.z += bug.vz * dt;
      bug.vy -= 0.9 * dt;
      bug.vx *= 1 - dt * 0.7;
      bug.vz *= 1 - dt * 0.7;
      if (bug.y < 1.2) bug.y = 1.2;
      if (Math.abs(bug.x) > ROOM.halfW - 1.5) bug.vx *= -1;
      if (Math.abs(bug.z) > ROOM.halfD - 1.5) bug.vz *= -1;
      if (sitT <= 0) bugState = 'fly';
    } else {
      // fly to a new random spot
      sitT -= dt;
      const tx = Math.sin(s * 0.017 + episodeSeed) * 10;
      const tz = Math.cos(s * 0.013 + episodeSeed) * 10;
      const ty = 2.5 + Math.sin(s * 0.021) * 2.5;
      bug.x += (tx - bug.x) * dt * 0.6;
      bug.y += (ty - bug.y) * dt * 0.6;
      bug.z += (tz - bug.z) * dt * 0.6;
      if (sitT <= 0) {
        bugState = 'sit';
        sitT = 1.5 + r() * 3;
      }
    }
    prevD = dist;
    if (dist < 1.0 && bugState !== 'caught') {
      catches++;
      bugState = 'caught';
      break;
    }
  }
  const fit =
    catches * 220 +
    (14 - minD) * 8 +
    (1 - clamp(dTotal / (TRAIN.steps * 0.6), 0, 1)) * 30 -
    outside * 1.2 +
    stamina * 0.02;
  return { fit, catches, minD, outside };
}

function evaluate(p) {
  let fit = 0;
  let catches = 0;
  for (let e = 0; e < TRAIN.episodes; e++) {
    const r = evaluateEpisode(p, (seed + gen * 9781 + e * 131) | 0);
    fit += r.fit;
    catches += r.catches;
  }
  return { fit: fit / TRAIN.episodes, catches: catches / TRAIN.episodes };
}

function stepGeneration() {
  if (!initialised) {
    best = initPolicy();
    population = [best];
    for (let i = 1; i < TRAIN.population; i++) population.push(mutate(best, rng, TRAIN.sigma));
    initialised = true;
  }
  const scored = population.map((p) => {
    const r = evaluate(p);
    return { p, ...r };
  });
  scored.sort((a, b) => b.fit - a.fit);
  const elites = scored.slice(0, TRAIN.elite);
  if (elites[0].fit > bestScore) {
    bestScore = elites[0].fit;
    best = elites[0].p;
  }
  gen++;
  const catchRate =
    scored.reduce((a, b) => a + b.catches, 0) / Math.max(1, scored.length * TRAIN.episodes);
  lastCatchRate += (catchRate - lastCatchRate) * 0.35;
  // plot the population catch rate: it moves as the search learns, unlike the
  // best-of-all-time score which tends to sit flat for long stretches.
  curve.push(Math.round(lastCatchRate * 1000) / 10);
  if (curve.length > 120) curve.shift();

  // CEM-ish refit: keep elites, fill with crossover + mutation.
  const next = elites.map((e) => e.p);
  while (next.length < TRAIN.population) {
    const a = elites[(rng() * elites.length) | 0].p;
    const b = elites[(rng() * elites.length) | 0].p;
    let child = rng() < 0.35 ? crossover(a, b, rng) : Float32Array.from(a);
    child = mutate(child, rng, TRAIN.sigma * (1 - Math.min(0.55, gen / 400)));
    // clamp to a sane range so the policy cannot explode
    for (let i = 0; i < child.length; i++) child[i] = clamp(child[i], -3.5, 3.5);
    next.push(child);
  }
  population = next;

  self.postMessage({
    type: 'progress',
    gen,
    best: bestScore,
    catchRate: lastCatchRate,
    curve: curve.slice(),
    params: Array.from(best),
    state: lastCatchRate > 0.7 ? 'catching' : lastCatchRate > 0.3 ? 'improving' : 'exploring',
  });
}

function loop() {
  const token = runToken;
  const step = () => {
    if (token !== runToken) return;
    if (!running) {
      setTimeout(step, 140);
      return;
    }
    stepGeneration();
    // ~2 generations / second: a live curve without competing with the render loop
    setTimeout(step, 520);
  };
  step();
}

self.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.type === 'init') {
    runToken++;
    running = false;
    seed = m.seed || TRAIN.seed;
    rng = mulberry32(seed);
    initialised = false;
    population = [];
    best = null;
    bestScore = -Infinity;
    gen = 0;
    curve = [];
    lastCatchRate = 0;
    if (m.saved?.params) {
      // resume the saved curve and best policy
      best = Float32Array.from(m.saved.params);
      bestScore = Number(m.saved.training?.best) || 0;
      gen = Number(m.saved.training?.gen) || 0;
      curve = Array.isArray(m.saved.training?.curve) ? m.saved.training.curve.slice() : [];
      lastCatchRate = Number(m.saved.training?.catchRate) || 0;
      initialised = true;
      population = [best];
      for (let i = 1; i < TRAIN.population; i++) population.push(mutate(best, rng, TRAIN.sigma));
      self.postMessage({
        type: 'progress',
        gen,
        best: bestScore,
        catchRate: lastCatchRate,
        curve: curve.slice(),
        params: Array.from(best),
        state: 'restored',
      });
    }
    running = true;
    loop();
  } else if (m.type === 'pause') {
    running = !m.value;
  } else if (m.type === 'reset') {
    seed = (Math.random() * 1e9) | 0;
    rng = mulberry32(seed);
    initialised = false;
    population = [];
    best = null;
    bestScore = -Infinity;
    gen = 0;
    curve = [];
    lastCatchRate = 0;
  }
};
