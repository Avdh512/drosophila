// Evolution Strategies trainer. Runs off the main thread so the classroom keeps
// its 60 fps while a stage learns. Everything here is deterministic for a given
// seed: same weights + same target seed = same strokes, same score.

import { CONFIG } from '../../config.js';
import { Policy, PARAM_COUNT, gaussianVector, addWeights } from './policy.js';
import { makeSpec, targetPlan, makePlan, scorePlan } from '../curriculum/targets.js';
import { renderPlanToCanvas } from '../paint/fastpaint.js';
import { mulberry32 } from '../../../flycore/rng.js';

let cancelled = false;
let running = false;

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (m.type === 'start') {
    if (running) {
      cancelled = true;
      // wait a beat for the loop to notice
      await new Promise((r) => setTimeout(r, 30));
    }
    cancelled = false;
    running = true;
    try {
      await run(m);
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err && err.stack ? err.stack : err) });
    } finally {
      running = false;
    }
  }
};

function prepData(stage, seeds) {
  const out = [];
  for (const seed of seeds) {
    const spec = makeSpec(stage, seed >>> 0);
    const tplan = targetPlan(stage, spec);
    const target = renderPlanToCanvas(tplan, CONFIG.training.scoreRes.width, CONFIG.training.scoreRes.height, { background: false });
    out.push({ seed, spec, target, targetMeta: tplan.meta });
  }
  return out;
}

function evaluate(weights, stage, data) {
  const policy = new Policy(weights);
  let total = 0;
  let last = null;
  for (const ds of data) {
    const plan = makePlan(stage, policy, ds.spec, ds.seed);
    const s = scorePlan(plan, ds.target, stage, plan.meta, ds.spec, ds.targetMeta);
    total += s.score;
    last = s;
  }
  return { score: total / data.length, last };
}

async function run(msg) {
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const stage = msg.stage || 1;
  const generations = msg.generations || CONFIG.training.generationsPerBatch;
  const population = Math.max(4, (msg.population || CONFIG.training.population) & ~1);
  const elite = Math.max(1, Math.min(population, msg.elite || CONFIG.training.elite));
  const sigma0 = msg.sigma ?? CONFIG.training.sigma;
  const lr = msg.learningRate ?? CONFIG.training.learningRate;
  const threshold = msg.threshold ?? 0.65;
  const stopAt = threshold + 0.035;
  const seeds = msg.seeds && msg.seeds.length ? msg.seeds : [CONFIG.staging.masterSeed, CONFIG.staging.masterSeed + 17];
  const data = prepData(stage, seeds);

  let mean = msg.mean || msg.initialWeights || new Policy(null).weights;
  if (!(mean instanceof Float32Array)) mean = Float32Array.from(mean);
  if (mean.length !== PARAM_COUNT) mean = Policy.initWeights(msg.seed || 1234, CONFIG.training.initScale);
  let sigma = sigma0;
  let generation = msg.generation || 0;
  let bestWeights = Float32Array.from(mean);
  let best = evaluate(bestWeights, stage, data);
  let bestScore = best.score;
  const curve = Array.isArray(msg.curve) ? msg.curve.slice() : [];
  const noiseSeed = msg.seed || 0x1234abcd;
  let attempts = msg.attempts || 0;

  self.postMessage({
    type: 'started',
    stage,
    generation,
    bestScore,
    sigma,
    curve,
    weights: Array.from(bestWeights),
    mean: Array.from(mean),
  });

  for (let g = 0; g < generations; g++) {
    if (cancelled) break;
    generation++;
    const candidates = [];
    for (let p = 0; p < population / 2; p++) {
      const noise = gaussianVector((noiseSeed + generation * 7919 + p * 104729) >>> 0, PARAM_COUNT, 1);
      const plus = addWeights(mean, noise, sigma);
      const minus = addWeights(mean, noise, -sigma);
      const sp = evaluate(plus, stage, data);
      const sm = evaluate(minus, stage, data);
      candidates.push({ weights: plus, score: sp.score });
      candidates.push({ weights: minus, score: sm.score });
      attempts += data.length * 2;
      if (sp.score > bestScore) {
        bestScore = sp.score;
        bestWeights = plus;
        best = sp;
      }
      if (sm.score > bestScore) {
        bestScore = sm.score;
        bestWeights = minus;
        best = sm;
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const top = candidates.slice(0, elite);
    const eliteMean = new Float32Array(PARAM_COUNT);
    let wsum = 0;
    for (let i = 0; i < top.length; i++) {
      const w = Math.exp((top[i].score - top[0].score) * 18) + 0.15;
      wsum += w;
      for (let k = 0; k < PARAM_COUNT; k++) eliteMean[k] += top[i].weights[k] * w;
    }
    for (let k = 0; k < PARAM_COUNT; k++) eliteMean[k] /= wsum || 1;
    // Blend the old mean with the elite mean, then shrink the search.
    const blend = Math.max(0.07, lr * (0.55 + 0.45 * (1 - bestScore)));
    for (let k = 0; k < PARAM_COUNT; k++) mean[k] = mean[k] * (1 - blend) + eliteMean[k] * blend;
    sigma = Math.max(0.028, sigma * CONFIG.training.sigmaDecay);
    // Re-evaluate the new mean; it becomes the shipped policy if it is better.
    const mid = evaluate(mean, stage, data);
    attempts += data.length;
    curve.push(Number(mid.score.toFixed(4)));
    if (mid.score > bestScore) {
      bestScore = mid.score;
      bestWeights = Float32Array.from(mean);
      best = mid;
    }
    self.postMessage({
      type: 'progress',
      stage,
      generation,
      score: mid.score,
      bestScore,
      sigma,
      weights: Array.from(bestWeights),
      mean: Array.from(mean),
      curve: curve.slice(-180),
      attempts,
      last: best.last,
      passed: bestScore >= stopAt,
      elapsed: ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) / 1000,
    });
    await new Promise((r) => setTimeout(r, 0));
    if (cancelled) break;
    if (bestScore >= stopAt) break;
  }

  self.postMessage({
    type: 'done',
    stage,
    generation,
    bestScore,
    sigma,
    weights: Array.from(bestWeights),
    mean: Array.from(mean),
    curve: curve.slice(-180),
    attempts,
    cancelled,
    last: best.last,
    elapsed: ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) / 1000,
  });
}
