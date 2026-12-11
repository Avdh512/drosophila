#!/usr/bin/env node
// flyfootball/train.mjs — headless MAPPO trainer.
//
// Examples:
//   node flyfootball/train.mjs --stage 1 --iters 120 --envs 8
//   node flyfootball/train.mjs --stage 3 --iters 300 --envs 4 --max-decisions 600
//   node flyfootball/train.mjs --fresh --stage 3 --iters 50
//   node flyfootball/train.mjs --resume stage2_complete --stage 3
//   node flyfootball/train.mjs --stage 5 --iters 200        (league seasons)
//   node flyfootball/train.mjs --resume bc-stage3 --lr 5e-5 --log-std -1.5
//                                 (gentle fine-tune of the BC policy)
//   node flyfootball/train.mjs --bot 0.12   (override scripted-opponent skill)
//
// Auto-resumes flyfootball/checkpoints/latest.json unless --fresh. Every save
// is atomic (temp file + rename) and writes a run folder under flyfootball/runs/.

import { Trainer } from './src/training/trainer.js';
import { withOverrides } from './config.js';
import { attach } from './flypersist-adapter.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt = undefined) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return dflt;
};
const flag = (name) => argv.includes(`--${name}`);
const num = (name, dflt) => {
  const v = arg(name);
  return v == null ? dflt : Number(v);
};

const stage = num('stage', undefined);
const iters = num('iters', 24);
const envs = num('envs', 4);
const seed = num('seed', undefined);
const teamSize = num('team-size', undefined);
const halfSeconds = num('half-seconds', undefined);
const maxDecisions = num('max-decisions', undefined);
const evalEvery = num('eval-every', undefined);
const evalEpisodes = num('eval-episodes', undefined);
const saveEvery = num('save-every', undefined);
const bc = num('bc', undefined);
const lr = num('lr', undefined);
const logStd = num('log-std', undefined);
const bot = num('bot', undefined);

const overrides = {};
const rewardOverride = arg('reward');
if (rewardOverride) {
  for (const pair of rewardOverride.split(',')) {
    const [k, v] = pair.split('=');
    if (k && v != null && Number.isFinite(Number(v))) {
      overrides.rewards = overrides.rewards || {};
      overrides.rewards[k] = Number(v);
    }
  }
}
if (flag('rain')) overrides.physics = { ...(overrides.physics || {}), rain: true };
if (arg('wind')) {
  const w = Number(arg('wind'));
  overrides.physics = { ...(overrides.physics || {}), wind: { x: w, z: 0 } };
}
if (lr != null && Number.isFinite(lr)) overrides.ppo = { ...(overrides.ppo || {}), lr };

const opts = {
  stage,
  fresh: flag('fresh'),
  resume: arg('resume', undefined),
  envs,
  seed,
  teamSize,
  halfSeconds,
  maxDecisions,
  autoAdvance: !flag('no-advance'),
  evalEvery,
  evalEpisodes,
  saveEvery,
  bc,
  botDifficulty: bot,
  overrides,
};

console.log('🪰 Fly Football — Hive League trainer');
console.log(`   stage ${stage ?? 'auto'} · ${iters} iters · ${envs} envs · seed ${seed ?? 'config'}`);

const trainer = new Trainer(opts);
await trainer.init();
if (logStd != null && Number.isFinite(logStd)) {
  trainer.mappo.actor.logStd.fill(logStd);
  console.log(`[flyfootball] exploration logStd = ${logStd} (std ${Math.exp(logStd).toFixed(2)})`);
}
let persist = null;
try {
  persist = await attach(trainer);
  await persist.handle.init();
} catch (err) {
  if (/already running/i.test(err.message)) {
    console.error(`[flyfootball] ${err.message}`);
    process.exit(3);
  }
  console.warn(`[flyfootball] flypersist attach failed: ${err.message}`);
}

let stopping = false;
process.on('SIGINT', async () => {
  if (stopping) process.exit(1);
  stopping = true;
  console.log('\n[flyfootball] saving before exit…');
  try {
    await trainer.saveLatest();
    await trainer._writeCurves();
    await persist?.handle.save('sigint');
    console.log('[flyfootball] saved ✓');
  } catch (e) {
    console.error(e);
  }
  await persist?.release();
  process.exit(0);
});
process.on('SIGTERM', () => process.kill(process.pid, 'SIGINT'));

const continuous = flag('continuous');
const chunk = Math.max(1, Number(arg('chunk', iters)) || iters);

if (persist) await persist.handle.save('attach').catch((e) => console.warn(`[flyfootball] initial flypersist save failed: ${e.message}`));

if (continuous) {
  console.log('   continuous mode: episodes/stages/seasons advance until SIGINT');
  while (!stopping) {
    await trainer.train(chunk);
    await trainer.saveLatest();
    await trainer._writeCurves();
    await persist?.handle.save('continuous-chunk');
    await persist?.handle.set_speed?.(1);
    await new Promise((r) => setTimeout(r, 50));
  }
} else {
  await trainer.train(iters);
  await trainer.saveLatest();
  await trainer._writeCurves();
  await trainer.saveCheckpoint(`milestone_iter${trainer.iteration}`, {
    note: 'end of training run', milestone: true,
  });
  await persist?.handle.save('run-complete');
}

const st = trainer.status();
console.log('\n[flyfootball] done');
console.log(`   iteration ${st.iteration} · episode ${st.episode} · stage ${st.stage} · elo ${st.elo}`);
console.log(`   run folder: ${st.runDir}`);
console.log(`   latest checkpoint: flyfootball/checkpoints/latest.json`);
console.log('   watch: python -m http.server 8000 → http://localhost:8000/flyfootball/');
await persist?.release();
