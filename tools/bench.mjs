// Headless check: does the little brain actually learn to walk at the spider?
// Run: node tools/bench.mjs [level] [generations]
import { ES, Reinforce, CEM, ARS, score, exam, scenariosFor } from '../src/trainer.js';
import { LEVELS } from '../src/levels.js';
import { GENOME_SIZE } from '../src/brain.js';

const levelIndex = Number(process.argv[2] ?? 0);
const GENS = Number(process.argv[3] ?? 160);
const level = LEVELS[levelIndex] ?? LEVELS[0];
const algo = (process.argv[4] || 'es').toLowerCase();

const Opt = { es: ES, pg: Reinforce, reinforce: Reinforce, cem: CEM, ars: ARS }[algo] || ES;
const es = new Opt(GENOME_SIZE, 12345);
console.log('algorithm:', algo);
es.init(0.45);
const train = scenariosFor(level);

let steps = 0;
const t0 = performance.now();

for (let g = 0; g < GENS; g++) {
  const cands = es.ask();
  const scores = new Float32Array(cands.length);
  for (let c = 0; c < cands.length; c++) {
    const sc = [train[(g + c) % 16], train[(g + c + 5) % 16], train[(g + c + 9) % 16], train[(g + c + 13) % 16]];
    const s = score(cands[c], level, sc);
    scores[c] = s.ret;
    steps += sc.length * Math.round(level.duration * 60);
  }
  es.tell(scores);

  // evaluate the mean on two scenarios it is not being trained on right now
  const evalSc = [train[(g + 3) % 16], train[(g + 11) % 16]];
  const m = score(es.mean, level, evalSc);
  steps += evalSc.length * Math.round(level.duration * 60);
  const improved = es.consider(es.mean, m.ret);
  if (g % 30 === 0 && m.ret < es.bestScore * 0.6) es.resetToBest();

  if (g % 10 === 0 || g === GENS - 1) {
    const e = exam(es.best, level, 1000 + g);
    console.log(
      `g${String(g).padStart(3)}  mean ${m.ret.toFixed(2).padStart(7)}  best ${es.bestScore
        .toFixed(2)
        .padStart(7)}  trainHits ${m.hits}/2  exam ${e.hits}/3  ${improved ? '*' : ''}`,
    );
  }
}

const ms = performance.now() - t0;
console.log(
  `\n${GENS} generations, ${(steps / 1e6).toFixed(2)}M sim steps in ${(ms / 1000).toFixed(
    1,
  )}s  ->  ${Math.round(steps / (ms / 1000) / 1000)}k steps/s, ${(GENS / (ms / 1000)).toFixed(
    1,
  )} gen/s`,
);

// what gait did it settle on?
console.log('\nlearned leg phase offsets (0 and 0.5 = perfect tripod):');
const b = exam(es.best, level, 7);
console.log('final exam:', b);
