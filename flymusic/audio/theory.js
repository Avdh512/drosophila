// flymusic/audio/theory.js — notes, scales, chords and the quantizer.
// Pure JS, no Web Audio, so it can be unit-tested in Node.

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export const SCALE_LABELS = {
  major: 'Major',
  minor: 'Natural minor',
  harmonicMinor: 'Harmonic minor',
  dorian: 'Dorian',
  mixolydian: 'Mixolydian',
  majorPentatonic: 'Major pentatonic',
  minorPentatonic: 'Minor pentatonic',
  blues: 'Blues',
  chromatic: 'Chromatic',
};

export const UKULELE = {
  // low-to-high physical order, standard reentrant GCEA tuning
  tuning: [
    { name: 'G', midi: 67 },
    { name: 'C', midi: 60 },
    { name: 'E', midi: 64 },
    { name: 'A', midi: 69 },
  ],
  frets: 12,
  maxFret: 12,
};

// fret per string, index 0..3 = G,C,E,A
export const CHORD_SHAPES = {
  C: { frets: [0, 0, 0, 3], label: 'C', degree: 1 },
  G: { frets: [0, 2, 3, 2], label: 'G', degree: 5 },
  Am: { frets: [2, 0, 0, 0], label: 'Am', degree: 6 },
  F: { frets: [2, 0, 1, 0], label: 'F', degree: 4 },
  Dm: { frets: [2, 2, 1, 0], label: 'Dm', degree: 2 },
  Em: { frets: [0, 4, 3, 2], label: 'Em', degree: 3 },
  G7: { frets: [0, 2, 1, 2], label: 'G7', degree: 5 },
  C7: { frets: [0, 0, 0, 1], label: 'C7', degree: 1 },
  A: { frets: [2, 1, 0, 0], label: 'A', degree: 6 },
  D: { frets: [2, 2, 2, 0], label: 'D', degree: 2 },
  E7: { frets: [1, 2, 0, 2], label: 'E7', degree: 3 },
  Bb: { frets: [3, 2, 1, 1], label: 'Bb', degree: 4 },
  Fmaj7: { frets: [2, 4, 1, 0], label: 'Fmaj7', degree: 4 },
};

const CHORD_INTERVALS = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
};

export function parseKey(name) {
  const m = /^([A-Ga-g])([#b]?)$/.exec(String(name).trim());
  if (!m) return 0;
  const base = LETTER_PC[m[1].toUpperCase()];
  if (m[2] === '#') return (base + 1) % 12;
  if (m[2] === 'b') return (base + 11) % 12;
  return base;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

export function noteName(midi, flats = false) {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const oct = Math.floor(Math.round(midi) / 12) - 1;
  return `${(flats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP)[pc]}${oct}`;
}

export function parseNote(str) {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(str).trim());
  if (!m) return 60;
  const base = LETTER_PC[m[1].toUpperCase()];
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (parseInt(m[3], 10) + 1) * 12 + base + acc;
}

export function scalePcs(root, scaleName = 'majorPentatonic') {
  const rootPc = typeof root === 'number' ? root : parseKey(root);
  const intervals = SCALES[scaleName] || SCALES.major;
  return intervals.map((i) => (rootPc + i) % 12);
}

/** All scale notes in [lo, hi], inclusive. */
export function scaleNotes(root, scaleName, lo = 48, hi = 96) {
  const pcs = new Set(scalePcs(root, scaleName));
  const out = [];
  for (let m = Math.floor(lo); m <= Math.ceil(hi); m++) {
    if (pcs.has(((m % 12) + 12) % 12)) out.push(m);
  }
  return out;
}

/**
 * Nearest scale pitch. Ties resolve upward (a fly reaching for a note tends to
 * overshoot, and upward feels brighter).
 */
export function quantize(midi, root, scaleName, direction = 'nearest') {
  const pcs = scalePcs(root, scaleName);
  const base = Math.round(midi);
  let best = base;
  let bestD = Infinity;
  for (let d = 0; d <= 6; d++) {
    for (const s of direction === 'up' ? [1] : direction === 'down' ? [-1] : [1, -1]) {
      const m = base + d * s;
      if (pcs.includes(((m % 12) + 12) % 12)) {
        const dist = Math.abs(m - midi);
        if (dist < bestD) {
          bestD = dist;
          best = m;
        }
      }
    }
    if (bestD < Infinity) break;
  }
  return best;
}

export function isInScale(midi, root, scaleName) {
  return scalePcs(root, scaleName).includes(((Math.round(midi) % 12) + 12) % 12);
}

export function chordInterval(name = '') {
  const m = /^(.*?)(maj7|m7|7|m|dim|aug|sus2|sus4)?$/.exec(name);
  const suffix = m && m[2] ? m[2] : '';
  return CHORD_INTERVALS[suffix] || CHORD_INTERVALS[''];
}

/** Chord tones for a chord name such as "C", "Am", "Fmaj7". */
export function chordTones(name, octave = 4) {
  const rootName = String(name).replace(/(maj7|m7|7|m|dim|aug|sus2|sus4)$/, '');
  const rootPc = parseKey(rootName);
  const rootMidi = 12 * (octave + 1) + rootPc;
  return chordInterval(name).map((i) => rootMidi + i);
}

/** Fret positions → real notes for the ukulele. */
export function fretNote(stringIndex, fret) {
  const s = UKULELE.tuning[stringIndex];
  return s ? s.midi + fret : 60;
}

export function ukuleleChordNotes(shapeName) {
  const shape = CHORD_SHAPES[shapeName];
  if (!shape) return [];
  return shape.frets.map((f, i) => (f < 0 ? null : fretNote(i, f)));
}

/** Notes currently in a chord shape, including doubled strings. */
export function chordStringNotes(shapeName) {
  return ukuleleChordNotes(shapeName).filter((n) => n !== null);
}

export function chordMidiSet(shapeName) {
  return [...new Set(ukuleleChordNotes(shapeName).filter((n) => n !== null))];
}

/** Build diatonic triads for the current key/scale (used by the composer). */
export function diatonicChords(root, scaleName = 'major', octave = 4) {
  const intervals = SCALES[scaleName] || SCALES.major;
  const rootPc = typeof root === 'number' ? root : parseKey(root);
  const degrees = [];
  const names = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  for (let d = 0; d < intervals.length; d++) {
    const pick = [0, 2, 4].map((k) => intervals[(d + k) % intervals.length] + 12 * Math.floor((d + k) / intervals.length));
    const pcs = pick.map((i) => (rootPc + i) % 12);
    const quality = (pcs[1] - pcs[0] + 12) % 12 === 4 ? ((pcs[2] - pcs[0] + 12) % 12 === 7 ? '' : 'aug') : ((pcs[2] - pcs[0] + 12) % 12 === 6 ? 'dim' : 'm');
    const chordRoot = NOTE_NAMES_SHARP[pcs[0]];
    const label = `${chordRoot}${quality}`;
    degrees.push({
      degree: d + 1,
      roman: names[d],
      label,
      root: 12 * (octave + 1) + pcs[0],
      notes: pick.map((i) => 12 * (octave + 1) + (rootPc + i) % 12 + (i >= 12 ? 12 : 0)),
    });
  }
  return degrees;
}

/** Map a chord label from a song sheet to a ukulele shape. */
export function shapeForChord(label, fallback = 'C') {
  if (CHORD_SHAPES[label]) return label;
  const root = label.replace(/(maj7|m7|7|m|dim|aug|sus2|sus4)$/, '');
  const quality = label.slice(root.length);
  const candidates = [`${root}${quality}`, root, `${root}${quality === 'm' ? '' : 'm'}`];
  for (const c of candidates) if (CHORD_SHAPES[c]) return c;
  return fallback;
}

export function chordLabelFromShape(shape) {
  return CHORD_SHAPES[shape]?.label || shape;
}

/** Nearest requested note for a fly, constrained to playable frets. */
export function nearestPlayable(midi) {
  const all = [];
  for (let s = 0; s < 4; s++) {
    for (let f = 0; f <= UKULELE.frets; f++) all.push({ midi: fretNote(s, f), string: s, fret: f });
  }
  all.sort((a, b) => Math.abs(a.midi - midi) - Math.abs(b.midi - midi) || a.fret - b.fret);
  return all[0];
}

export function noteDistance(a, b) {
  return Math.abs(a - b);
}

export function hzToNoteName(f) {
  return noteName(Math.round(freqToMidi(f)));
}
