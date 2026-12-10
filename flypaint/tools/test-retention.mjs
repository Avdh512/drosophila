import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flypaint-prune-'));
const srv = await startServer({ port: 0, dataDir: dir, quiet: true });
const post = async (name, score) => {
  const body = { kind: 'checkpoints', name, data: JSON.stringify({ version: 1, stage: 3, weights: {}, config: {}, best: { score }, savedAt: new Date().toISOString() }) };
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
};
await post('latest.ckpt', 0.1);
await post('best.ckpt', 0.95);
for (let i = 1; i <= 8; i++) await post(`stage_${i}.ckpt`, i / 10);
const list = await (await fetch(`http://127.0.0.1:${srv.port}/api/list?kind=checkpoints`)).json();
const names = list.files.map((f) => f.name).sort();
const scores = {};
for (const n of names) scores[n] = JSON.parse(await (await fetch(`http://127.0.0.1:${srv.port}/api/load?kind=checkpoints&name=${n}`)).text()).best.score;
const fail = [];
if (names.length !== 5) fail.push(`expected 5 checkpoints, got ${names.length}`);
if (!names.includes('latest.ckpt')) fail.push('latest.ckpt was deleted');
if (!names.includes('best.ckpt')) fail.push('best.ckpt was deleted');
for (const n of ['stage_6.ckpt', 'stage_7.ckpt', 'stage_8.ckpt']) {
  if (!names.includes(n)) fail.push(`${n} should survive as a top score`);
}
for (const n of ['stage_1.ckpt', 'stage_2.ckpt', 'stage_3.ckpt']) {
  if (names.includes(n)) fail.push(`${n} should have been pruned`);
}
console.log('kept:', names.join(', '));
console.log('scores:', scores);
if (fail.length) {
  console.error('FAIL:', fail.join('; '));
  process.exitCode = 1;
} else {
  console.log('RESULT: retention passed');
}
await srv.close();
fs.rmSync(dir, { recursive: true, force: true });
