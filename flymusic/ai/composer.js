// flymusic/ai/composer.js — seeded, rule-guided original songs.
// The learned part is an 8-gene preference vector (CEM, stage 7) that chooses
// progression, density, register, contour, syncopation, dynamics and cadence.
// Every note is still constrained to the selected key/scale and chord tones.

import { mulberry32, pick } from '../../flycore/rng.js';
import {
  CHORD_SHAPES, SCALES, chordMidiSet, fretNote, noteName, parseKey, scaleNotes, shapeForChord,
} from '../audio/theory.js';

const PROGRESSIONS = [
  ['C', 'Am', 'F', 'G'],
  ['C', 'F', 'Am', 'G'],
  ['Am', 'F', 'C', 'G'],
  ['C', 'G', 'Am', 'F'],
  ['C', 'Em', 'F', 'G'],
  ['C', 'Am', 'Dm', 'G7'],
  ['C', 'F', 'G', 'C'],
];

const TITLE_A = ['Little', 'Velvet', 'Paper', 'Tiny', 'Golden', 'Midnight', 'Honey', 'Rainy', 'Soft', 'Neon', 'Warm', 'Dusty'];
const TITLE_B = ['Window', 'Lamp', 'Wing', 'Sugar', 'Static', 'Postcard', 'Antenna', 'Pocket', 'Cloud', 'Thread', 'Corner', 'Radio'];
const TITLE_C = ['Song', 'Loop', 'Waltz', 'Hum', 'Tune', 'Groove', 'Lullaby', 'Study'];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// Stage-7 gene mapping. All values are expected in [-1, 1].
export function genesToPlan(genes, config) {
  const g = Array.isArray(genes) ? genes : [];
  const at = (i, fallback = 0) => {
    const v = Number(g[i]);
    return Number.isFinite(v) ? clamp(v, -1, 1) : fallback;
  };
  const pIdx = Math.max(0, Math.min(PROGRESSIONS.length - 1, Math.round(((at(0) + 1) / 2) * (PROGRESSIONS.length - 1))));
  const progression = PROGRESSIONS[pIdx];
  const bpm = Math.round(clamp((config?.music?.tempo ?? 92) + at(1) * 16, 58, 132));
  const density = clamp(0.5 + at(2) * 0.28, 0.18, 0.9);
  const register = Math.round(at(3) * 7);
  const contour = clamp(0.5 + at(4) * 0.38, 0.1, 0.95); // 0 stepwise .. 1 leapy
  const syncopation = clamp(0.2 + at(5) * 0.22, 0, 0.48);
  const dynamics = clamp(0.68 + at(6) * 0.16, 0.45, 0.95);
  const cadence = at(7) >= 0 ? 'authentic' : 'plagal';
  return { progression, bpm, density, register, contour, syncopation, dynamics, cadence };
}

function chordNotesFor(label, octave = 4) {
  const shape = shapeForChord(label);
  return chordMidiSet(shape);
}

/** Choose a scale pitch near `target` with a contour preference. */
function pickPitch(rng, pool, target, contour, lo, hi) {
  const sorted = pool.filter((m) => m >= lo && m <= hi).sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  const width = contour > 0.7 ? 8 : contour > 0.4 ? 4 : 2;
  const near = sorted.slice(0, Math.max(2, width));
  return pick(rng, near);
}

/**
 * Compose a complete song.
 * @param {{seed:number, config:object, genes?:number[], index?:number,
 *          title?:string, key?:string, scale?:string, stage?:number}} opts
 */
export function composeSong(opts = {}) {
  const config = opts.config;
  const seed = (opts.seed ?? 1) >>> 0;
  const rng = mulberry32(seed);
  const key = opts.key || config?.music?.key || 'C';
  const scale = opts.scale || config?.music?.scale || 'majorPentatonic';
  const plan = genesToPlan(opts.genes, config);
  const bpm = plan.bpm;
  const rootPc = parseKey(key);
  const pool = scaleNotes(rootPc, scale, 55, 88);
  const beatsPerBar = 4;
  const sections = [
    { name: 'verse', startBeat: 0, beats: 16 },
    { name: 'chorus', startBeat: 16, beats: 16 },
    { name: 'outro', startBeat: 32, beats: 4 },
  ];
  const totalBeats = 36;

  // chord per bar (4 beats), 9 bars
  const progression = plan.progression;
  const chords = [];
  for (let bar = 0; bar < 9; bar++) {
    const label = progression[bar % progression.length];
    chords.push({ beat: bar * 4, shape: shapeForChord(label), label, dur: 4 });
  }
  if (plan.cadence === 'plagal') {
    chords[8] = { beat: 32, shape: 'F', label: 'F', dur: 2 };
    chords.push({ beat: 34, shape: 'C', label: 'C', dur: 2 });
  } else {
    chords[8] = { beat: 32, shape: 'G', label: 'G', dur: 2 };
    chords.push({ beat: 34, shape: 'C', label: 'C', dur: 2 });
  }

  const lead = [];
  const motifs = [];
  for (let m = 0; m < 3; m++) {
    const motif = [];
    let target = 72 + plan.register + pick(rng, [-2, 0, 2, 4]);
    for (let i = 0; i < 4; i++) {
      target = pickPitch(rng, pool, target + (rng() * 2 - 1) * (3 + plan.contour * 7), plan.contour, 57, 86);
      motif.push(target);
    }
    motifs.push(motif);
  }

  const rhythmForBar = (barIdx, section) => {
    const beats = [];
    const density = plan.density * (section === 'chorus' ? 1.12 : 0.92);
    const steps = 8; // eighth-note grid
    for (let s = 0; s < steps; s++) {
      const on = rng() < density * 0.78 || s % 2 === 0;
      if (!on) continue;
      let b = s * 0.5;
      if (rng() < plan.syncopation) b += 0.25;
      const dur = rng() < 0.22 ? 1.0 : rng() < 0.55 ? 0.5 : 0.75;
      beats.push({ beat: barIdx * 4 + b, dur });
    }
    return beats;
  };

  for (let sectionIdx = 0; sectionIdx < 2; sectionIdx++) {
    const section = sectionIdx === 0 ? 'verse' : 'chorus';
    const motif = motifs[sectionIdx];
    for (let bar = 0; bar < 4; bar++) {
      const globalBar = sectionIdx * 4 + bar;
      const evs = rhythmForBar(globalBar, section);
      evs.forEach((ev, i) => {
        let midi = motif[(i + bar) % motif.length];
        if (bar === 3 && i === evs.length - 1) {
          // cadence: land on a chord tone of the current chord
          const tones = chordNotesFor(chords[globalBar]?.label || 'C', 4);
          midi = tones[tones.length - 1] + (plan.register > 3 ? 12 : 0);
        }
        lead.push({ beat: ev.beat, dur: ev.dur, midi, velocity: plan.dynamics - (i % 3) * 0.05 });
      });
    }
  }
  // outro: one long tonic note
  const tonic = pool.find((m) => m % 12 === rootPc && m >= 60) || 72;
  lead.push({ beat: 32, dur: 3.5, midi: tonic, velocity: plan.dynamics * 0.8 });
  lead.sort((a, b) => a.beat - b.beat);

  const bass = [];
  for (const c of chords) {
    const shape = CHORD_SHAPES[c.shape];
    const root = shape ? fretNote(1, shape.frets[1]) : 48;
    const rootLow = root - 24;
    bass.push({ beat: c.beat, dur: 1.8, midi: rootLow, velocity: 0.62 });
    bass.push({ beat: c.beat + 2, dur: 1.5, midi: rootLow, velocity: 0.52 });
    if (rng() < plan.density * 0.7) bass.push({ beat: c.beat + 2.5, dur: 0.8, midi: rootLow + 7, velocity: 0.4 });
  }

  const drums = [];
  for (let bar = 0; bar < 9; bar++) {
    const base = bar * 4;
    drums.push({ beat: base, kind: 'kick', velocity: 0.92 });
    drums.push({ beat: base + 2, kind: 'kick', velocity: 0.7 });
    drums.push({ beat: base + 1, kind: 'snare', velocity: 0.78 });
    drums.push({ beat: base + 3, kind: 'snare', velocity: 0.74 });
    for (let h = 0; h < 4; h++) drums.push({ beat: base + h, kind: 'hat', velocity: h % 2 ? 0.28 : 0.38 });
    if (rng() < plan.syncopation * 2) drums.push({ beat: base + 1.5, kind: 'shaker', velocity: 0.22 });
    if (rng() < plan.syncopation * 1.6) drums.push({ beat: base + 3.5, kind: 'snare', velocity: 0.32 });
    if (bar === 8) drums.push({ beat: base + 3.5, kind: 'crash', velocity: 0.3 });
  }

  const hum = [];
  for (const c of chords) {
    const tones = chordNotesFor(c.label, 4);
    for (const t of tones) hum.push({ beat: c.beat, dur: c.dur - 0.1, midi: t + 12, velocity: 0.16 });
  }

  const sheet = lead.map((n) => ({
    beat: n.beat,
    dur: n.dur,
    midi: n.midi,
    note: noteName(n.midi),
    velocity: n.velocity,
  }));

  const title = opts.title || `${pick(rng, TITLE_A)} ${pick(rng, TITLE_B)} ${pick(rng, TITLE_C)}`;
  const song = {
    id: `original-${seed}`,
    title,
    subtitle: `an original by the fly band · ${key} ${scale}`,
    bpm,
    key,
    scale,
    beatsPerBar,
    level: 7,
    seed,
    source: 'rule-guided + evolved preference genes (stage 7)',
    sections,
    totalBeats,
    chords: chords.map((c) => ({ beat: c.beat, shape: c.shape, label: c.label, dur: c.dur })),
    tracks: { lead, bass, drums, hum },
    sheet,
    plan,
    genes: opts.genes ? [...opts.genes] : null,
    index: opts.index ?? 0,
    createdAt: new Date().toISOString(),
  };
  const evaluation = evaluateSong(song);
  song.score = evaluation.score;
  song.evaluation = evaluation.detail;
  song.metadata = {
    stage: 7,
    seed,
    tempo: bpm,
    key,
    scale,
    chords: song.chords.map((c) => c.label),
    sections: sections.map((s) => s.name),
    notes: sheet.length,
    durationSeconds: (totalBeats / beatsPerBar) * (60 / bpm),
    genes: song.genes,
    score: evaluation.score,
    title,
    createdAt: song.createdAt,
  };
  return song;
}

/** Musical-rules scoring. Deterministic, no audio needed. */
export function evaluateSong(song) {
  const root = parseKey(song.key);
  const pcs = new Set((SCALES[song.scale] || SCALES.major).map((i) => (root + i) % 12));
  const lead = song.tracks?.lead || [];
  const chords = song.chords || [];
  let inScale = 0;
  let strongChordTone = 0;
  let strongBeats = 0;
  let leaps = 0;
  let rangeLo = 127;
  let rangeHi = 0;
  for (let i = 0; i < lead.length; i++) {
    const n = lead[i];
    const pc = ((n.midi % 12) + 12) % 12;
    if (pcs.has(pc)) inScale++;
    rangeLo = Math.min(rangeLo, n.midi);
    rangeHi = Math.max(rangeHi, n.midi);
    const chord = chords.find((c) => n.beat >= c.beat && n.beat < c.beat + c.dur) || chords[0];
    const tones = chord ? chordNotesFor(chord.label, 4).map((m) => ((m % 12) + 12) % 12) : [];
    const strong = Math.abs(n.beat % 1) < 0.01;
    if (strong) {
      strongBeats++;
      if (tones.includes(pc)) strongChordTone++;
    }
    if (i > 0) {
      const leap = Math.abs(n.midi - lead[i - 1].midi);
      if (leap > 7) leaps++;
    }
  }
  const noteCount = Math.max(1, lead.length);
  const scaleScore = inScale / noteCount;
  const chordScore = strongBeats ? strongChordTone / strongBeats : 0.5;
  const range = rangeHi - rangeLo;
  const rangeScore = range >= 7 && range <= 26 ? 1 : Math.max(0.25, 1 - Math.abs(range - 15) / 22);
  const leapScore = Math.max(0.25, 1 - leaps / Math.max(4, noteCount * 0.45));
  const density = lead.length / (song.totalBeats || 36);
  const densityScore = Math.max(0.2, 1 - Math.abs(density - 0.32) / 0.4);
  const motifs = [];
  for (let i = 0; i + 3 < lead.length; i += 4) motifs.push(lead.slice(i, i + 4).map((n) => n.midi).join(','));
  const motifRepeat = motifs.length > 1 && new Set(motifs).size < motifs.length ? 1 : 0.5;
  const last = lead[lead.length - 1];
  const cadenceScore = last && (last.midi % 12) === root ? 1 : 0.45;
  const durationScore = song.bpm >= 60 && song.bpm <= 124 ? 1 : 0.5;
  const score =
    0.24 * scaleScore +
    0.22 * chordScore +
    0.15 * rangeScore +
    0.12 * leapScore +
    0.12 * densityScore +
    0.05 * motifRepeat +
    0.06 * cadenceScore +
    0.04 * durationScore;
  return {
    score: Math.round(clamp(score, 0, 1) * 1000) / 1000,
    detail: {
      scale: round(scaleScore), chordTone: round(chordScore), range: range, rangeScore: round(rangeScore),
      leaps, leapScore: round(leapScore), density: round(density), densityScore: round(densityScore),
      motifRepeat, cadenceScore, durationScore, notes: lead.length,
    },
  };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

/** Build a short melody exercise from a song sheet (used by stage 5). */
export function melodyExercise(song, maxNotes = 8) {
  return (song.sheet || []).slice(0, maxNotes).map((n, i) => ({
    ...n,
    index: i,
    beatOffset: n.beat - (song.sheet[0]?.beat || 0),
  }));
}
