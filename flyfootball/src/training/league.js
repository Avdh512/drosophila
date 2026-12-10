// flyfootball/src/training/league.js — one season: round-robin, Elo, table,
// Hall of Champions and population-based replacement (mutated exploiters).
//
// Matches are headless sprint matches (default 20 s per side) so a season is
// cheap. The current policy is one entrant; past checkpoints and mutated
// exploiters are the others. The top tactics are carried forward and the worst
// pool entries are replaced, AlphaStar-lite.

import path from 'node:path';
import { FlyFootballEnv } from '../env/flyfootball_env.js';
import { PolicyRuntime } from '../agents/policy.js';
import { Actor } from '../agents/nn.js';
import { mulberry32 } from '../../../flycore/rng.js';
import { gaussian } from '../core/vec.js';
import { atomicWrite, ensureDir, readJSON, appendCSV } from './persistence.js';

export async function runSeason(trainer, opts = {}) {
  const cfg = trainer.cfg;
  const seasonNo = Math.max(1, trainer.season || 1);
  const rng = mulberry32((cfg.meta.seed ^ (seasonNo * 2654435761)) >>> 0);
  const teamSize = Math.min(cfg.obs.maxTeamSize, trainer.teamSize);
  const maxDecisions = opts.maxDecisions ?? 700;
  const halfSeconds = opts.halfSeconds ?? 20;
  const matchesPerPair = opts.matchesPerPair ?? cfg.league.matchesPerPair;

  console.log(`[league] season ${seasonNo} — round robin, ${teamSize}v${teamSize}, ${halfSeconds * 2}s sprint matches`);

  const entrants = [];
  // 1. current actor
  const currentActor = trainer.mappo.actor.state();
  const currentCritic = trainer.mappo.critic.state();
  entrants.push({
    name: 'current',
    policy: new PolicyRuntime({ name: 'current', payload: { agent: { actor: currentActor, critic: currentCritic } }, meta: {} }, cfg),
    actor: currentActor,
    critic: currentCritic,
    elo: trainer.elo.get('current'),
  });

  // 2. top past checkpoints by Elo
  const pool = (trainer.pool || [])
    .filter((p) => p.name && p.name !== 'latest' && p.name !== 'current')
    .sort((a, b) => (b.elo ?? 0) - (a.elo ?? 0))
    .slice(0, Math.max(1, cfg.league.pbtKeep - 1));
  for (const p of pool) {
    if (entrants.length >= cfg.league.pbtKeep + 1) break;
    const ck = await trainer.store.load(p.name);
    if (!ck?.payload?.agent?.actor) continue;
    entrants.push({
      name: p.name,
      policy: new PolicyRuntime(ck, cfg),
      actor: ck.payload.agent.actor,
      critic: ck.payload.agent.critic,
      elo: trainer.elo.get(p.name) || p.elo || cfg.league.initialElo,
      ckpt: ck,
    });
  }

  // 3. exploiters: mutated copies of the strongest available actor
  const base = entrants.slice().sort((a, b) => b.elo - a.elo)[0];
  const exploiters = opts.exploiters ?? cfg.league.exploiterCount;
  for (let k = 0; k < exploiters; k++) {
    const mutated = mutateActor(base.actor, cfg.league.mutationSigma * (1 + k), rng);
    const name = `exploiter-s${seasonNo}-${k + 1}`;
    const actorState = mutated;
    entrants.push({
      name,
      policy: new PolicyRuntime({ name, payload: { agent: { actor: actorState } }, meta: {} }, cfg),
      actor: actorState,
      critic: base.critic,
      elo: base.elo - 30,
      exploiter: true,
    });
    // persist the exploiter so the pool can reuse it
    try {
      await trainer.store.save(name, {
        agent: { actor: actorState, critic: base.critic },
        counter: { iteration: trainer.iteration, episode: trainer.episode, stage: 5, season: seasonNo },
        config: cfg, elo: trainer.elo.toJSON(), seed: trainer.seed,
        runDir: trainer.runDir, note: 'league exploiter',
      }, { elo: Math.round(base.elo - 30), stage: 5, iteration: trainer.iteration, episode: trainer.episode, note: 'league exploiter' });
    } catch (e) { console.warn('[league] could not save exploiter', e.message); }
  }

  // ratings for every entrant
  for (const e of entrants) {
    if (!trainer.elo.ratings.has(e.name)) trainer.elo.set(e.name, e.elo ?? cfg.league.initialElo);
  }

  const env = new FlyFootballEnv(cfg, {
    stage: 5, teamSize, opponents: teamSize,
    halfSeconds, maxDecisions, seed: (cfg.meta.seed + seasonNo) >>> 0,
    botDifficulty: 0.8, record: false,
  });

  const table = new Map();
  for (const e of entrants) {
    table.set(e.name, {
      name: e.name, played: 0, wins: 0, draws: 0, losses: 0,
      gf: 0, ga: 0, points: 0, elo: trainer.elo.get(e.name),
    });
  }
  const matches = [];
  let gameNo = 0;
  for (let i = 0; i < entrants.length; i++) {
    for (let j = i + 1; j < entrants.length; j++) {
      for (let m = 0; m < matchesPerPair; m++) {
        const swap = m % 2 === 1;
        const A = swap ? entrants[j] : entrants[i];
        const B = swap ? entrants[i] : entrants[j];
        const seed = (cfg.meta.seed + seasonNo * 100003 + gameNo * 7919) >>> 0;
        const result = simulate(env, A.policy, B.policy, seed);
        const sa = swap ? result.score[1] : result.score[0];
        const sb = swap ? result.score[0] : result.score[1];
        const ta = table.get(entrants[i].name);
        const tb = table.get(entrants[j].name);
        ta.played++; tb.played++;
        ta.gf += sa; ta.ga += sb;
        tb.gf += sb; tb.ga += sa;
        if (sa > sb) { ta.wins++; tb.losses++; ta.points += cfg.league.winPoints; }
        else if (sa < sb) { tb.wins++; ta.losses++; tb.points += cfg.league.winPoints; }
        else { ta.draws++; tb.draws++; ta.points += cfg.league.drawPoints; tb.points += cfg.league.drawPoints; }
        const elo = trainer.elo.updateSeries(entrants[i].name, entrants[j].name,
          sa > sb ? 1 : 0, sa === sb ? 1 : 0, sa < sb ? 1 : 0);
        ta.elo = trainer.elo.get(entrants[i].name);
        tb.elo = trainer.elo.get(entrants[j].name);
        matches.push({
          a: entrants[i].name, b: entrants[j].name, home: A.name, away: B.name,
          score: [sa, sb], seed, eloDelta: elo?.delta ?? 0,
        });
        gameNo++;
      }
    }
  }

  const rows = Array.from(table.values()).sort((a, b) =>
    b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || b.elo - a.elo);
  const champion = rows[0];
  const championEntrant = entrants.find((e) => e.name === champion.name) || base;

  // best-by-Elo checkpoint: the actual champion, not just the learner
  if (champion.elo > (trainer.best?.elo ?? 0)) {
    try {
      const champCk = champion.name === 'current' ? null : (championEntrant.ckpt || await trainer.store.load(champion.name));
      const payload = champion.name === 'current'
        ? {
          agent: trainer.mappo.state(),
          counter: { iteration: trainer.iteration, episode: trainer.episode, stage: 5, season: seasonNo },
          rng: { train: trainer.rng.state }, config: cfg, elo: trainer.elo.toJSON(),
          pool: trainer.pool, best: trainer.best, curve: trainer.curve,
          rewardWeights: trainer.rewardWeights, runDir: trainer.runDir, seed: trainer.seed,
        }
        : { ...(champCk?.payload || {}), counter: { iteration: trainer.iteration, episode: trainer.episode, stage: 5, season: seasonNo } };
      if (payload?.agent) {
        payload.config = payload.config || cfg;
        payload.elo = trainer.elo.toJSON();
        await trainer.store.save('best', payload, {
          elo: Math.round(champion.elo), stage: 5, iteration: trainer.iteration,
          episode: trainer.episode, note: `season ${seasonNo} Elo champion`, score: champion.points,
        });
        trainer.best = { score: champion.points, iteration: trainer.iteration, elo: Math.round(champion.elo) };
        console.log(`[league] best checkpoint <- ${champion.name} (elo ${Math.round(champion.elo)})`);
      }
    } catch (e) { console.warn('[league] best-by-Elo save failed', e.message); }
  }

  const season = {
    format: 'flyfootball.season',
    version: 1,
    season: seasonNo,
    createdAt: new Date().toISOString(),
    teamSize,
    matchesPerPair,
    halfSeconds,
    champion: champion.name,
    championElo: Math.round(champion.elo),
    table: rows,
    matches,
    ratings: trainer.elo.toJSON(),
    config: {
      winPoints: cfg.league.winPoints,
      drawPoints: cfg.league.drawPoints,
      eloK: cfg.league.eloK,
      poolSize: cfg.league.poolSize,
    },
  };

  const dir = path.resolve(cfg.persistence.leagueDir);
  await ensureDir(dir);
  await atomicWrite(path.join(dir, `season-${String(seasonNo).padStart(2, '0')}.json`), season);
  await appendCSV(path.join(dir, `season-${String(seasonNo).padStart(2, '0')}.csv`), rows.map((r) => [
    r.name, r.played, r.wins, r.draws, r.losses, r.gf, r.ga, r.gf - r.ga, r.points, Math.round(r.elo),
  ]), ['policy', 'played', 'wins', 'draws', 'losses', 'gf', 'ga', 'gd', 'points', 'elo']);

  const idx = (await readJSON(path.join(dir, 'index.json'), null)) || { seasons: [], hall: [], policies: 0 };
  idx.seasons = idx.seasons.filter((s) => s.season !== seasonNo);
  idx.seasons.push({
    season: seasonNo, champion: champion.name, elo: Math.round(champion.elo),
    points: champion.points, savedAt: season.createdAt, table: rows,
  });
  idx.hall = idx.hall.filter((h) => h.season !== seasonNo);
  idx.hall.push({ season: seasonNo, champion: champion.name, elo: Math.round(champion.elo), createdAt: season.createdAt });
  idx.seasons.sort((a, b) => a.season - b.season);
  idx.hall.sort((a, b) => a.season - b.season);
  idx.policies = new Set([...(idx.policiesList || []), ...entrants.map((e) => e.name)]).size;
  idx.policiesList = Array.from(new Set([...(idx.policiesList || []), ...entrants.map((e) => e.name)]));
  idx.updatedAt = new Date().toISOString();
  await atomicWrite(path.join(dir, 'index.json'), idx);
  await atomicWrite(path.join(dir, 'elo.json'), trainer.elo.toJSON());

  console.log(`[league] champion: ${champion.name} (${champion.points} pts, elo ${Math.round(champion.elo)})`);

  // ---- population-based replacement -------------------------------------
  const keepNames = rows.slice(0, cfg.league.pbtKeep).map((r) => r.name).filter((n) => n !== 'current');
  trainer.pool = (trainer.pool || []).filter((p) => keepNames.includes(p.name));
  for (const r of rows.slice(0, cfg.league.pbtKeep)) {
    if (r.name === 'current') continue;
    if (!trainer.pool.some((p) => p.name === r.name)) {
      trainer.pool.push({ name: r.name, elo: Math.round(r.elo), stage: 5, iteration: trainer.iteration });
    }
  }
  // replace the worst with mutated champion copies
  for (let k = 0; k < cfg.league.pbtReplace; k++) {
    const mutated = mutateActor(championEntrant.actor, cfg.league.mutationSigma * (2 + k), rng);
    const name = `league-s${seasonNo}-mutant-${k + 1}`;
    try {
      await trainer.store.save(name, {
        agent: { actor: mutated, critic: championEntrant.critic },
        counter: { iteration: trainer.iteration, episode: trainer.episode, stage: 5, season: seasonNo },
        config: cfg, elo: trainer.elo.toJSON(), seed: trainer.seed,
        runDir: trainer.runDir, note: 'PBT replacement',
      }, { elo: Math.round(champion.elo), stage: 5, iteration: trainer.iteration, episode: trainer.episode, note: 'PBT replacement' });
      trainer.pool.push({ name, elo: Math.round(champion.elo), stage: 5, iteration: trainer.iteration });
    } catch (e) { console.warn('[league] PBT save failed', e.message); }
  }
  trainer.pool = trainer.pool.slice(-cfg.league.poolSize);

  // carry the champion forward: warm-start the learner if a pool policy won
  if (champion.name !== 'current' && champion.elo > trainer.elo.get('current') + 10) {
    const ck = championEntrant.ckpt || await trainer.store.load(champion.name);
    if (ck?.payload?.agent?.critic) {
      try {
        trainer.mappo.load(ck.payload.agent);
        trainer.mappo.rng = trainer.rng;
        trainer.elo.set('current', champion.elo);
        console.log(`[league] warm-started learner from ${champion.name}`);
      } catch (e) { console.warn('[league] warm start failed', e.message); }
    }
  }

  seasonNo;
  trainer.season = seasonNo + 1;
  await trainer.saveCheckpoint(`season${String(seasonNo).padStart(2, '0')}_end`, {
    note: `season ${seasonNo} champion ${champion.name}`, milestone: true, score: champion.points,
  });
  await trainer.saveLatest();
  return season;
}

function simulate(env, homePolicy, awayPolicy, seed) {
  env.opponentPolicy = awayPolicy;
  const start = env.reset({ seed });
  let obs = start.obs;
  let state = start.state;
  let done = false;
  let guard = 0;
  while (!done && guard++ < 4000) {
    const acts = env.trainIndices.map((i) => homePolicy.act(obs[i], true));
    const out = env.step(acts);
    obs = out.obs;
    state = out.state;
    done = out.done;
  }
  return { score: env.match.score.slice(), metrics: env.match.metrics() };
}

function mutateActor(actorState, sigma, rng) {
  const a = Actor.fromState(actorState);
  for (let i = 0; i < a.net.w.length; i++) {
    if (rng() < 0.22) a.net.w[i] += gaussian(rng) * sigma;
  }
  return a.state();
}
