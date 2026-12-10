// flyfootball/tests/league.test.mjs — Elo, a tiny round-robin season, table
// persistence, champion and PBT replacement.

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Trainer } from '../src/training/trainer.js';
import { runSeason } from '../src/training/league.js';
import { EloTable } from '../src/training/elo.js';
import { CONFIG } from '../config.js';

test('Elo updates are zero-sum and sensible', () => {
  const t = new EloTable(1200, 24);
  const r = t.update('a', 'b', 1);
  assert.ok(r.delta > 0);
  assert.equal(t.get('a') + t.get('b'), 2400);
  const before = t.get('a');
  t.update('a', 'b', 0);
  assert.ok(t.get('a') < before);
});

test('a tiny season writes a table, Elo and a champion', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flyfootball-league-'));
  const overrides = {
    persistence: {
      checkpointDir: path.join(tmp, 'checkpoints'),
      runDir: path.join(tmp, 'runs'),
      replayDir: path.join(tmp, 'replays'),
      leagueDir: path.join(tmp, 'league'),
    },
    league: { ...CONFIG.league, matchesPerPair: 1, exploiterCount: 0, pbtKeep: 2, pbtReplace: 1 },
  };
  const t = new Trainer({
    stage: 5, fresh: true, envs: 1, seed: 77, teamSize: 1,
    autoAdvance: false, evalEvery: 99999, overrides,
  });
  await t.init();
  // a second entrant in the pool
  await t.saveCheckpoint('milestone_test', { note: 'pool mate', milestone: true });
  t.stage = 5;
  t.season = 1;
  const season = await runSeason(t, { maxDecisions: 50, halfSeconds: 2, matchesPerPair: 1, exploiters: 0 });
  assert.equal(season.season, 1);
  assert.ok(season.table.length >= 1);
  assert.ok(season.champion);
  assert.ok(season.matches.length >= 1);
  assert.ok(Number.isFinite(season.table[0].elo));

  const idx = JSON.parse(await fs.readFile(path.join(tmp, 'league', 'index.json'), 'utf8'));
  assert.equal(idx.seasons.length, 1);
  assert.equal(idx.hall.length, 1);
  assert.ok(idx.hall[0].champion);
  const csv = await fs.readFile(path.join(tmp, 'league', 'season-01.csv'), 'utf8');
  assert.match(csv, /policy,played/);
  const elo = JSON.parse(await fs.readFile(path.join(tmp, 'league', 'elo.json'), 'utf8'));
  assert.ok(elo.ratings.current);

  await fs.rm(tmp, { recursive: true, force: true });
});
