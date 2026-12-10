import test from 'node:test';
import assert from 'node:assert/strict';

import { Curriculum, STAGES } from '../ai/curriculum.js';
import { createLearningState } from '../persistence/checkpointSchema.js';
import { composeSong, evaluateSong } from '../ai/composer.js';
import { quantize, chordStringNotes, noteName } from '../audio/theory.js';

const config = {
  version: '1.0.0',
  music: { key: 'C', scale: 'majorPentatonic', tempo: 92, beatsPerBar: 4 },
  learning: {
    practiceAttemptsBeforeExam: 16, examTrials: 3, timingWindowMs: 110,
    stagePass: [0, 0.55, 0.6, 0.6, 0.66, 0.64, 0.7, 0.75],
    cemPopulation: 10, cemElite: 3, cemSigma: 0.3, epsilon: 0.2,
  },
};

function makeBand() {
  return [
    { id: 'pipa', name: 'Pipa', role: 'lead', color: '#e0705a', accessory: 'beanie', personality: { rhythm: 0.62, creativity: 0.86, nervousness: 0.22, focus: 0.71 } },
    { id: 'momo', name: 'Momo', role: 'strummer', color: '#6f9fe0', accessory: 'bandana', personality: { rhythm: 0.78, creativity: 0.55, nervousness: 0.38, focus: 0.66 } },
  ];
}

function makeCurriculum(seed = 4242) {
  const band = makeBand();
  const state = createLearningState({ config, seed, band });
  const songs = [];
  const passes = [];
  const cur = new Curriculum({
    config, state,
    onStagePass: (e) => passes.push(e),
    onSong: (s) => songs.push(s),
    onLog: () => {},
  });
  return { cur, state, band, songs, passes };
}

test('theory: quantizer and ukulele chords are real notes', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(69), 'A4');
  assert.equal(quantize(60.4, 'C', 'majorPentatonic'), 60);
  assert.deepEqual(chordStringNotes('C'), [67, 60, 64, 72]);
  assert.deepEqual(chordStringNotes('Am'), [69, 60, 64, 69]);
});

test('every stage learns and can pass its exam', () => {
  const { cur, state } = makeCurriculum(1234);
  const fly = state.band[0];
  // deterministic practice loops; the graph must climb
  const stageBest = [];
  for (let st = 1; st <= 7; st++) {
    fly.currentStage = st;
    for (let i = 0; i < 90; i++) cur.practice(fly, { stage: st, explore: true });
    const d = cur.data(fly, st);
    stageBest[st] = d.best;
    assert.ok(d.curve.length >= 90);
    assert.ok(d.best > 0.5, `stage ${st} best ${d.best} should improve`);
    const exam = cur.exam(fly, st);
    if (!exam.passed) {
      // a couple more practice rounds should be enough; exams are stochastic
      for (let i = 0; i < 80; i++) cur.practice(fly, { stage: st });
      const retry = cur.exam(fly, st);
      assert.ok(retry.passed, `stage ${st} exam ${retry.score} (need ${retry.threshold})`);
    }
  }
  assert.equal(state.examPassed[7], true);
  assert.ok(state.songsWritten >= 1);
  assert.ok(state.band[0].stages[7].passed);
  const report = cur.report(fly, 7);
  assert.ok(['A+', 'A', 'B', 'C', 'D', 'E'].includes(report.grade));
});

test('stage-specific metrics look like the brief', () => {
  const { cur, state } = makeCurriculum(99);
  const fly = state.band[0];
  const r3 = cur.practice(fly, { stage: 3 });
  assert.ok(r3.metrics.timingErrorMs >= 0);
  assert.ok(r3.metrics.tempo === 70 || r3.metrics.tempo === 110);
  const r4 = cur.practice(fly, { stage: 4 });
  assert.ok(r4.metrics.cleanliness >= 0 && r4.metrics.cleanliness <= 1);
  assert.ok(['C', 'G', 'Am', 'F'].includes(r4.metrics.chord));
  const r2 = cur.practice(fly, { stage: 2 });
  assert.ok(/^[0-9]+$/.test(r2.metrics.action));
  assert.ok(r2.targetName);
});

test('composer is seeded, rule-compliant and saves a full sheet', () => {
  const a = composeSong({ seed: 777, config, genes: [0.2, -0.1, 0.4, 0.2, 0.1, 0.3, 0.1, 0.5], index: 7 });
  const b = composeSong({ seed: 777, config, genes: [0.2, -0.1, 0.4, 0.2, 0.1, 0.3, 0.1, 0.5], index: 7 });
  assert.equal(a.title, b.title);
  assert.deepEqual(a.tracks.lead, b.tracks.lead);
  assert.ok(a.tracks.lead.length > 8);
  assert.ok(a.tracks.bass.length > 4);
  assert.ok(a.tracks.drums.length > 8);
  assert.ok(a.sheet.length === a.tracks.lead.length);
  assert.equal(a.sections[0].name, 'verse');
  assert.equal(a.sections[1].name, 'chorus');
  const ev = evaluateSong(a);
  assert.ok(ev.score > 0.45);
  assert.ok(ev.detail.scale > 0.8);
  assert.ok(a.metadata.chords.length >= 8);
  const c = composeSong({ seed: 778, config, genes: [0.9, 0.8, -0.8, -0.6, 0.9, 0.8, -0.9, -0.9], index: 8 });
  assert.notDeepEqual(a.tracks.lead, c.tracks.lead);
});

test('all seven stages are described', () => {
  assert.equal(STAGES.length, 7);
  for (const s of STAGES) {
    assert.ok(s.title && s.lesson && s.examQuestion && s.agent);
    assert.ok(s.threshold > 0 && s.threshold < 1);
  }
});
