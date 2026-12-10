#!/usr/bin/env node
// flyfootball/eval.mjs — head-to-head evaluation between two checkpoints.
//
//   node flyfootball/eval.mjs --a latest --b best --games 5
//   node flyfootball/eval.mjs --a season01_end --b season05_end --record
//
// Prints W-D-L, goals, possession, flight share and saves one replay.

import path from 'node:path';
import { CONFIG, withOverrides } from './config.js';
import { CheckpointStore, ReplayStore } from './src/training/persistence.js';
import { FlyFootballEnv } from './src/env/flyfootball_env.js';
import { PolicyRuntime } from './src/agents/policy.js';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const num = (name, dflt) => (arg(name) == null ? dflt : Number(arg(name)));

const aName = arg('a', 'latest');
const bName = arg('b', 'best');
const games = num('games', 5);
const teamSize = num('team-size', 3);
const store = new CheckpointStore(process.cwd(), CONFIG);
const replayStore = new ReplayStore(CONFIG);
await store.init();

const aCk = await store.load(aName);
const bCk = await store.load(bName);
if (!aCk || !bCk) {
  console.error(`missing checkpoint: ${!aCk ? aName : bName}`);
  process.exit(1);
}
const c = aCk.payload.config || CONFIG;
const cfg = withOverrides(CONFIG, {
  obs: { maxTeamSize: c.obs?.maxTeamSize ?? 3 },
  match: { maxTeamSize: c.match?.maxTeamSize ?? 3, teamSize },
});
const A = new PolicyRuntime(aCk, cfg);
const B = new PolicyRuntime(bCk, cfg);
if (A.actor.nIn !== B.actor.nIn) {
  console.error('checkpoints have different observation sizes');
  process.exit(1);
}

const env = new FlyFootballEnv(cfg, {
  stage: 3, teamSize, opponents: teamSize, halfSeconds: 45,
  maxDecisions: 2000, seed: 424242, botDifficulty: 0.5, record: true,
});
let wins = 0; let draws = 0; let losses = 0;
let gf = 0; let ga = 0; let poss = 0; let flight = 0; let flightTotal = 0;
let replay = null;
for (let g = 0; g < games; g++) {
  const swap = g % 2 === 1;
  const home = swap ? B : A;
  const away = swap ? A : B;
  env.opponentPolicy = away;
  env.record = true;
  const start = env.reset({ seed: 9000 + g * 37 });
  let obs = start.obs; let state = start.state; let done = false; let guard = 0;
  while (!done && guard++ < 4000) {
    const acts = env.trainIndices.map((i) => home.act(obs[i]));
    const out = env.step(acts);
    obs = out.obs; state = out.state; done = out.done;
  }
  const s = env.match.score;
  const sa = swap ? s[1] : s[0];
  const sb = swap ? s[0] : s[1];
  gf += sa; ga += sb;
  if (sa > sb) wins++; else if (sa === sb) draws++; else losses++;
  const m = env.match.metrics();
  poss += (m.possession[0] + m.possession[1]) > 0 ? m.possession[0] / (m.possession[0] + m.possession[1]) : 0.5;
  flight += m.flightTime[0]; flightTotal += m.flightTime[0] + m.flightTime[1];
  if (g === 0) replay = env.replayMeta({ note: `${aName} vs ${bName}`, home: aName, away: bName });
  console.log(`game ${g + 1}: ${sa} - ${sb}${swap ? ' (swapped)' : ''}`);
}
const n = Math.max(1, games);
console.log(`\n${aName} vs ${bName}: ${wins}W-${draws}D-${losses}L  ${(gf / n).toFixed(1)}-${(ga / n).toFixed(1)}  possession ${(poss / n * 100).toFixed(0)}%  flight ${(flightTotal ? flight / flightTotal * 100 : 0).toFixed(0)}%`);
if (replay) {
  const name = `h2h-${aName}-vs-${bName}-${Date.now()}`;
  await replayStore.save(name, replay);
  console.log(`replay: flyfootball/replays/${name}.json`);
}
