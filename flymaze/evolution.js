// flymaze/evolution.js — pure selection / breeding / stats.
// Kept separate from the simulation so it can be unit-tested and reused.

import { crossoverGenomes, mutateGenome } from '../flycore/brain.js';
import { crossoverGenes, mutateGenes } from '../flycore/flight.js';

/** Score one finished fly run. Higher is better. */
export function fitnessOf(fly, cfg) {
  const evo = cfg.evolution;
  const progress = Math.max(0, fly.progress || 0);
  let f = progress * evo.progressWeight;
  f += (fly.visitedCount || 0) * evo.noveltyWeight;
  if (fly.hubReached) f += evo.hubReward || 260;
  if (fly.escaped) {
    f += evo.escapeBonus;
    f += Math.max(0, evo.timeBonus - (fly.escapeTime || 0) * 2.4);
  } else {
    f += progress * 0.35;
  }
  f -= (fly.crashes || 0) * evo.crashPenalty;
  f -= (fly.stuckTime || 0) * evo.stuckPenalty;
  return Math.max(0, f);
}

export function rankFlies(flies) {
  return flies.slice().sort((a, b) => b.fitness - a.fitness || b.progress - a.progress);
}

function tournament(pool, rng, k = 3) {
  let best = null;
  for (let i = 0; i < k; i++) {
    const c = pool[(rng() * pool.length) | 0];
    if (!best || c.fitness > best.fitness) best = c;
  }
  return best;
}

/**
 * Build the next generation from finished flies.
 * Elites keep their brain + genes unchanged; the rest are bred from the top
 * half. The number of flies is preserved exactly.
 */
export function breedPopulation(flies, cfg, rng, hallOfFame = null) {
  const ranked = rankFlies(flies);
  const n = cfg.fly.count;
  const eliteN = Math.min(n, Math.max(1, Math.round(cfg.evolution.elite)));
  const parentPool = ranked.slice(0, Math.max(2, Math.min(ranked.length, cfg.evolution.parents)));
  const out = [];
  if (hallOfFame && hallOfFame.genome) {
    out.push({
      genome: Float32Array.from(hallOfFame.genome),
      genes: { ...hallOfFame.genes },
      elite: true,
      parentFitness: hallOfFame.fitness,
    });
  }
  for (let i = 0; i < eliteN && i < ranked.length && out.length < n; i++) {
    const src = ranked[i];
    if (hallOfFame && src.fitness >= hallOfFame.fitness - 1e-6 && src.genome) {
      // avoid cloning the same champion twice
      continue;
    }
    out.push({
      genome: Float32Array.from(src.genome),
      genes: { ...src.genes },
      elite: true,
      parentFitness: src.fitness,
    });
  }
  while (out.length < n) {
    const a = tournament(parentPool, rng, cfg.evolution.tournament);
    const b = tournament(parentPool, rng, cfg.evolution.tournament);
    const genome = crossoverGenomes(a.genome, b.genome, rng);
    mutateGenome(genome, rng, cfg.evolution.mutationRate, cfg.evolution.mutationSigma, genome);
    const genes = mutateGenes(
      crossoverGenes(a.genes, b.genes, rng),
      rng,
      cfg.evolution.geneMutationRate,
      cfg.evolution.geneSigma,
    );
    out.push({ genome, genes, elite: false, parentFitness: Math.max(a.fitness, b.fitness) });
  }
  return out;
}

/** Aggregate stats for the dashboard, graph and checkpoint history. */
export function generationStats(flies, generation, cfg) {
  const escaped = flies.filter((f) => f.escaped);
  const hubReached = flies.filter((f) => f.hubReached).length;
  const times = escaped.map((f) => f.escapeTime).filter((t) => Number.isFinite(t));
  const fits = flies.map((f) => f.fitness);
  const progresses = flies.map((f) => f.progress || 0);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  return {
    generation,
    population: flies.length,
    escaped: escaped.length,
    hubReached,
    successRate: flies.length ? escaped.length / flies.length : 0,
    bestFitness: fits.length ? Math.max(...fits) : 0,
    avgFitness: fits.length ? sum(fits) / fits.length : 0,
    bestTime: times.length ? Math.min(...times) : null,
    avgTime: times.length ? sum(times) / times.length : null,
    avgProgress: progresses.length ? sum(progresses) / progresses.length : 0,
    bestProgress: progresses.length ? Math.max(...progresses) : 0,
    crashes: sum(flies.map((f) => f.crashes || 0)),
    stuck: sum(flies.map((f) => (f.stuckTime || 0) > 4 ? 1 : 0)),
    at: Date.now(),
  };
}

/** A compact one-line CSV row for runs/<id>/stats.csv. */
export function statsCSVHeader() {
  return 'generation,population,escaped,hubReached,successRate,bestFitness,avgFitness,bestTime,avgTime,avgProgress,crashes,stuck,at';
}

export function statsCSVRow(s) {
  const n = (v) => (v === null || v === undefined ? '' : Number(v).toFixed(4));
  return [
    s.generation,
    s.population,
    s.escaped,
    s.hubReached ?? 0,
    n(s.successRate),
    n(s.bestFitness),
    n(s.avgFitness),
    n(s.bestTime),
    n(s.avgTime),
    n(s.avgProgress),
    s.crashes,
    s.stuck,
    s.at,
  ].join(',');
}

export function bestOfGeneration(flies) {
  return rankFlies(flies)[0] || null;
}
