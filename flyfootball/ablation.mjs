#!/usr/bin/env node
// flyfootball/ablation.mjs — walk-only vs hybrid walk+fly, same checkpoint,
// same seeds, same scripted opponents. Writes a small report under runs/.

import path from 'node:path';
import { CONFIG, withOverrides } from './config.js';
import { CheckpointStore, makeRunDir, atomicWrite } from './src/training/persistence.js';
import { FlyFootballEnv } from './src/env/flyfootball_env.js';
import { PolicyRuntime } from './src/agents/policy.js';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const name = arg('checkpoint', 'latest');
const games = Number(arg('games', 6));
const teamSize = Number(arg('team-size', 3));

const store = new CheckpointStore(process.cwd(), CONFIG);
await store.init();
const ck = await store.load(name);
if (!ck) { console.error(`checkpoint not found: ${name}`); process.exit(1); }
const pc = ck.payload.config || CONFIG;
const cfg = withOverrides(CONFIG, {
  obs: { maxTeamSize: pc.obs?.maxTeamSize ?? 3 },
  match: { maxTeamSize: pc.match?.maxTeamSize ?? 3, teamSize },
});
const policy = new PolicyRuntime(ck, cfg);

async function run(mode) {
  // Legacy toggle for the ablation: the shipping default is walk-only.
  cfg.physics.fly.flightEnabled = mode === 'hybrid';
  const env = new FlyFootballEnv(cfg, {
    stage: 3, teamSize, opponents: teamSize, halfSeconds: 30,
    maxDecisions: 900, seed: 9001, botDifficulty: 0.45, record: false,
  });
  let gf = 0; let ga = 0; let wins = 0; let draws = 0; let losses = 0;
  let poss = 0; let flight = 0; let flightTotal = 0; let shots = 0; let passes = 0;
  for (let g = 0; g < games; g++) {
    const envOut = env.reset({ seed: 9001 + g * 97 });
    let obs = envOut.obs;
    let done = false;
    let guard = 0;
    while (!done && guard++ < 3000) {
      const acts = env.trainIndices.map((i) => {
        const a = Float32Array.from(policy.act(obs[i]));
        if (mode === 'walk') {
          a[3] = -1;            // wing 0
          a[6] = Math.min(a[6], -0.1);
          a[8] = Math.min(a[8], -0.1); // never request take-off
        }
        return a;
      });
      const out = env.step(acts);
      obs = out.obs;
      done = out.done;
    }
    const s = env.match.score;
    gf += s[0]; ga += s[1];
    if (s[0] > s[1]) wins++; else if (s[0] === s[1]) draws++; else losses++;
    const m = env.match.metrics();
    const p = m.possession;
    poss += p[0] + p[1] > 0 ? p[0] / (p[0] + p[1]) : 0.5;
    flight += m.flightTime[0];
    flightTotal += m.flightTime[0] + m.flightTime[1];
    shots += m.shots[0]; passes += m.passes[0];
  }
  return {
    mode,
    games,
    wins, draws, losses,
    goalsFor: gf / games,
    goalsAgainst: ga / games,
    possession: poss / games,
    flightShare: flightTotal > 0 ? flight / flightTotal : 0,
    shots: shots / games,
    passes: passes / games,
  };
}

console.log(`ablation: ${name}, ${games} games, ${teamSize}v${teamSize}`);
const hybrid = await run('hybrid');
const walk = await run('walk');
const runDir = await makeRunDir(cfg);
const report = { checkpoint: name, createdAt: new Date().toISOString(), hybrid, walk };
await atomicWrite(path.join(runDir, 'ablation.json'), report);
const pct = (x) => `${(x * 100).toFixed(0)}%`;
const md = `# Ablation — walk-only vs hybrid

Checkpoint: \`${name}\` · ${games} games · ${teamSize}v${teamSize} · same seeds.

| Metric | Hybrid walk+fly | Walk only |
|---|---:|---:|
| Record | ${hybrid.wins}W-${hybrid.draws}D-${hybrid.losses}L | ${walk.wins}W-${walk.draws}D-${walk.losses}L |
| Goals for / against | ${hybrid.goalsFor.toFixed(2)} / ${hybrid.goalsAgainst.toFixed(2)} | ${walk.goalsFor.toFixed(2)} / ${walk.goalsAgainst.toFixed(2)} |
| Possession | ${pct(hybrid.possession)} | ${pct(walk.possession)} |
| Shots | ${hybrid.shots.toFixed(2)} | ${walk.shots.toFixed(2)} |
| Passes | ${hybrid.passes.toFixed(2)} | ${walk.passes.toFixed(2)} |
| Flight share | ${pct(hybrid.flightShare)} | ${pct(walk.flightShare)} |

Walk-only is implemented by forcing wing=0, disabling take-off and climb on
the home team, with the same checkpoint and the same scripted opponents.
`;
await atomicWrite(path.join(runDir, 'report.md'), md);
console.log(md);
console.log(`saved: ${runDir}`);
