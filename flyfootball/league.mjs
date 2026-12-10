#!/usr/bin/env node
// flyfootball/league.mjs — run Hive League seasons from the CLI.
//
//   node flyfootball/league.mjs --seasons 3
//   node flyfootball/league.mjs --seasons 1 --team-size 3 --checkpoint latest
//
// Each season is a round robin between the current policy, past checkpoints and
// mutated exploiters. Results go to flyfootball/league/ (JSON + CSV + index),
// and the winner is carried forward.

import { Trainer } from './src/training/trainer.js';
import { runSeason } from './src/training/league.js';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const num = (name, dflt) => (arg(name) == null ? dflt : Number(arg(name)));

const seasons = num('seasons', 1);
const teamSize = num('team-size', 3);

const trainer = new Trainer({
  stage: 5,
  teamSize,
  fresh: false,
  resume: arg('checkpoint', 'latest'),
  envs: 1,
  autoAdvance: false,
  evalEvery: 9999,
});
await trainer.init();
trainer.stage = 5;
if (!trainer.season || trainer.season < 1) trainer.season = 1;

console.log(`🪰 Hive League — ${seasons} season(s), ${teamSize}v${teamSize}`);
for (let s = 0; s < seasons; s++) {
  const season = await runSeason(trainer, { maxDecisions: num('decisions', 700), halfSeconds: num('half', 20) });
  console.log(`\nSeason ${season.season}`);
  console.log('  #  policy                         P   W   D   L   GF  GA  PTS  ELO');
  season.table.forEach((r, i) => {
    console.log(`  ${String(i + 1).padStart(2)} ${r.name.padEnd(30)} ${String(r.played).padStart(2)} ${String(r.wins).padStart(3)} ${String(r.draws).padStart(3)} ${String(r.losses).padStart(3)} ${String(r.gf).padStart(4)} ${String(r.ga).padStart(3)} ${String(r.points).padStart(4)} ${String(Math.round(r.elo)).padStart(5)}`);
  });
}
await trainer.saveLatest();
console.log(`\nSaved: flyfootball/league/ · checkpoint: flyfootball/checkpoints/latest.json`);
