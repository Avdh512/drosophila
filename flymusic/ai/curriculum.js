// flymusic/ai/curriculum.js — seven stages, scoring, exams and report cards.
// Pure state + deterministic RNG: the same attempt number always produces the
// same lesson on resume. Audio is scheduled by the band module from `events`.

import { hashSeed, makeGaussian, mulberry32, pick } from '../../flycore/rng.js';
import {
  CHORD_SHAPES, UKULELE, chordStringNotes, fretNote, nearestPlayable, noteName,
  quantize, scaleNotes, shapeForChord,
} from '../audio/theory.js';
import { agentFromJSON, makeStageAgent } from './agents.js';
import { composeSong, evaluateSong, melodyExercise } from './composer.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const gaussFrom = (rng) => makeGaussian(rng)();

export const STAGES = [
  {
    id: 1, key: 'touch', title: 'Touching the string',
    lesson: 'Land on the ukulele without falling. Find the string. Pluck it once, cleanly.',
    examQuestion: 'Land on any string, hold contact, and make one clean sound.',
    threshold: 0.62, target: 'contact + strength', agent: 'CEM',
    metrics: ['contact', 'strength', 'steadiness'],
  },
  {
    id: 2, key: 'notes', title: 'Single notes',
    lesson: 'The chalkboard shows a note. Put a foot on the right string, at the right fret.',
    examQuestion: 'Hit five requested notes on the correct string and fret.',
    threshold: 0.66, target: 'note accuracy', agent: 'Q-learning',
    metrics: ['noteAccuracy', 'fretError'],
  },
  {
    id: 3, key: 'rhythm', title: 'Rhythm',
    lesson: 'Tap on the beat. First at 70 BPM, then at 110. We measure the milliseconds.',
    examQuestion: 'Keep the beat for eight taps; the score is the mean timing error.',
    threshold: 0.68, target: 'timing error', agent: '(1+1)-ES',
    metrics: ['timingErrorMs', 'hitRate'],
  },
  {
    id: 4, key: 'chords', title: 'Chords',
    lesson: 'Sweep all four strings. C, G, Am, F. Every string should ring; none should mute.',
    examQuestion: 'Strum C, G, Am and F cleanly, in time.',
    threshold: 0.7, target: 'chord cleanliness', agent: 'CEM',
    metrics: ['cleanliness', 'mutedStrings'],
  },
  {
    id: 5, key: 'melodies', title: 'Melodies',
    lesson: 'Read the sheet. Twinkle Twinkle, one small phrase at a time. Notes and timing.',
    examQuestion: 'Play the phrase with the right notes and the right rhythm.',
    threshold: 0.72, target: 'notes + timing', agent: 'Q + imitation',
    metrics: ['noteAccuracy', 'timingErrorMs'],
  },
  {
    id: 6, key: 'band', title: 'Band play',
    lesson: 'Everyone follows the same clock. The drummer keeps time; lead and rhythm lock in.',
    examQuestion: 'Play one full loop in sync with the whole band.',
    threshold: 0.74, target: 'sync + notes + rhythm', agent: 'cooperative CEM',
    metrics: ['sync', 'noteAccuracy', 'timingErrorMs'],
  },
  {
    id: 7, key: 'compose', title: 'Original compositions',
    lesson: 'Write a short verse/chorus song from the chords and scale you know. Give it a seed.',
    examQuestion: 'Compose and perform an original song that sounds musical.',
    threshold: 0.7, target: 'musical score', agent: 'CEM + rules',
    metrics: ['scale', 'chordTone', 'range', 'cadence'],
  },
];

export function stageDef(stage) {
  return STAGES[Math.max(0, Math.min(STAGES.length - 1, stage - 1))];
}

const ACTIONS = [];
for (let s = 0; s < 4; s++) for (let f = 0; f <= UKULELE.frets; f++) ACTIONS.push(`${s}:${f}`);
const ACTION_TO_NOTE = new Map(ACTIONS.map((a) => {
  const [s, f] = a.split(':').map(Number);
  return [a, fretNote(s, f)];
}));

function actionNote(a) {
  return ACTION_TO_NOTE.get(a) ?? 60;
}

function noteActionTarget(midi) {
  const n = nearestPlayable(midi);
  return `${n.string}:${n.fret}`;
}

const DEFAULT_MELODY = [
  { beat: 0, dur: 1, midi: 60 }, { beat: 1, dur: 1, midi: 60 }, { beat: 2, dur: 1, midi: 67 },
  { beat: 3, dur: 1, midi: 67 }, { beat: 4, dur: 1, midi: 69 }, { beat: 5, dur: 1, midi: 69 },
  { beat: 6, dur: 2, midi: 67 }, { beat: 8, dur: 1, midi: 65 }, { beat: 9, dur: 1, midi: 65 },
  { beat: 10, dur: 1, midi: 64 }, { beat: 11, dur: 1, midi: 64 }, { beat: 12, dur: 1, midi: 62 },
  { beat: 13, dur: 1, midi: 62 }, { beat: 14, dur: 2, midi: 60 },
];

function makeRng(seed, flyId, stage, attempt) {
  return mulberry32(hashSeed(`${seed >>> 0}:${flyId}:${stage}:${attempt}`));
}

function copyEvent(e) {
  return { ...e };
}

function clampEvents(events) {
  return (events || []).slice(0, 48).map(copyEvent);
}

export class Curriculum {
  constructor(opts = {}) {
    this.config = opts.config;
    this.state = opts.state;
    this.onAttempt = opts.onAttempt || (() => {});
    this.onStagePass = opts.onStagePass || (() => {});
    this.onSong = opts.onSong || (() => {});
    this.onLog = opts.onLog || ((...a) => console.log('[curriculum]', ...a));
    this._lastResult = null;
    this.contextSong = null; // imitation melody used by stage 5
  }

  setSongContext(song) {
    this.contextSong = song;
  }

  /** Learn a melody the user clicked: behaviour-cloning prior for stage 5. */
  teachMelody(flyId, melody) {
    const fly = this.fly(flyId);
    const agent = this.agent(fly, 5);
    for (const n of melody || []) {
      const midi = quantize(n.midi, this.config.music.key, this.config.music.scale);
      agent.observeImitation?.(`s5:${midi}`, String(midi), 1);
    }
    agent.applyImitation?.(0.9);
    agent.imitationApplied = true;
    this.saveAgent(fly, 5, agent);
    const d = this.data(fly, 5);
    d.ready = true;
    this.contextSong = {
      title: 'Your melody',
      bpm: this.config.music.tempo,
      key: this.config.music.key,
      scale: this.config.music.scale,
      sheet: (melody || []).map((n) => ({
        beat: n.beat, dur: n.dur, midi: n.midi,
        note: noteName(quantize(n.midi, this.config.music.key, this.config.music.scale)),
      })),
    };
    this.onLog(`${fly.name} learned a ${melody.length}-note melody by imitation`);
    return agent;
  }

  get flies() {
    return this.state.band;
  }

  fly(id) {
    return this.state.band.find((f) => f.id === id) || this.state.band[0];
  }

  stageOf(fly) {
    return clamp(Number(fly.currentStage || this.state.stage || 1), 1, 7);
  }

  /** The note actions stage 2/5 choose between (scale-constrained). */
  noteActions() {
    const pool = scaleNotes(this.config.music.key, this.config.music.scale, 60, 76);
    const list = pool.length >= 5 ? pool : [60, 62, 64, 67, 69, 72, 74, 76];
    return list.map((m) => String(m));
  }

  data(fly, stage = this.stageOf(fly)) {
    const key = String(stage);
    if (!fly.stages[key]) {
      fly.stages[key] = {
        agent: null,
        attempts: 0,
        passes: 0,
        best: 0,
        last: null,
        first: null,
        curve: [],
        exam: null,
        passed: false,
        startedAt: new Date().toISOString(),
      };
    }
    return fly.stages[key];
  }

  agent(fly, stage = this.stageOf(fly)) {
    const d = this.data(fly, stage);
    if (!d.agent) {
      const seed = hashSeed(`${this.state.seed}:${fly.id}:${stage}`) >>> 0;
      const a = makeStageAgent(stage, {
        seed,
        actions: stage === 2 || stage === 5 ? this.noteActions() : ACTIONS,
        epsilon: this.config.learning.epsilon,
        population: this.config.learning.cemPopulation,
        elite: this.config.learning.cemElite,
        sigma: this.config.learning.cemSigma,
      });
      if (stage === 2 || stage === 5) {
        // shaping prior: start from the physically nearest string/fret, but
        // keep the Q-table free to learn something else.
        d.agent = a.toJSON();
      } else {
        d.agent = a.toJSON();
      }
    }
    return agentFromJSON(d.agent);
  }

  saveAgent(fly, stage, agent) {
    this.data(fly, stage).agent = agent.toJSON();
  }

  /** Run one audible/simulated practice attempt. */
  practice(flyId, opts = {}) {
    const fly = typeof flyId === 'string' ? this.fly(flyId) : flyId;
    const stage = clamp(opts.stage || this.stageOf(fly), 1, 7);
    const d = this.data(fly, stage);
    const attemptNo = d.attempts + 1;
    const rng = makeRng(this.state.seed, fly.id, stage, attemptNo);
    const agent = this.agent(fly, stage);
    const ctx = opts.context || {};
    if (stage === 5 && !ctx.song && this.contextSong) ctx.song = this.contextSong;
    const result = this.runAttempt({ fly, stage, agent, attemptNo, rng, explore: opts.explore !== false, context: ctx });
    result.simulate = !!opts.simulate;
    this.record(fly, stage, result, agent);
    this._lastResult = result;
    this.onAttempt(result, fly, stage);
    return result;
  }

  /** Fast loop for the graph: no audio, same learning math. */
  train(flyId, n = 10, opts = {}) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(this.practice(flyId, { ...opts, simulate: true }));
    return out;
  }

  runAttempt({ fly, stage, agent, attemptNo, rng, explore = true, context = {} }) {
    const personality = fly.personality || {};
    const nervous = clamp(personality.nervousness ?? 0.3, 0, 1);
    const rhythmSkill = clamp(personality.rhythm ?? 0.6, 0, 1);
    const creativity = clamp(personality.creativity ?? 0.6, 0, 1);
    const config = this.config;
    const base = {
      stage, flyId: fly.id, attempt: attemptNo, at: new Date().toISOString(),
      events: [], metrics: {}, narration: '', score: 0, reward: 0,
    };

    if (stage === 1) return this._stage1({ ...base, agent, rng, nervous, explore });
    if (stage === 2) return this._stage2({ ...base, agent, rng, explore, nervous });
    if (stage === 3) return this._stage3({ ...base, agent, rng, nervous, rhythmSkill, attemptNo, explore });
    if (stage === 4) return this._stage4({ ...base, agent, rng, nervous, attemptNo, explore });
    if (stage === 5) return this._stage5({ ...base, agent, rng, explore, nervous, context });
    if (stage === 6) return this._stage6({ ...base, agent, rng, nervous, rhythmSkill, context, explore });
    return this._stage7({ ...base, agent, rng, nervous, creativity, context, explore });
  }

  _stage1({ agent, rng, nervous, explore = true, ...base }) {
    const p = explore ? (agent.sample ? agent.sample() : [0, 0, 0, 0, 0, 0]) : (agent.preview ? agent.preview() : agent.mean);
    const height = p[0] ?? 0;
    const angle = p[1] ?? 0;
    const speed = p[2] ?? 0;
    const strength = p[3] ?? 0;
    const contact = p[4] ?? 0;
    const steady = p[5] ?? 0;
    // The goal is a specific contact gesture. At p=0 the fly is unskilled
    // (a wobbly, slightly hard landing), then CEM learns the gesture.
    const skill = clamp(1 - (
      Math.abs(height - 0.15) + Math.abs(angle) + Math.abs(speed - 0.1) +
      Math.abs(strength - 0.65) + Math.abs(contact - 0.7) + Math.abs(steady - 0.55)
    ) / 4.8, 0, 1);
    const contactProb = clamp(0.16 + skill * 0.78 - nervous * 0.08 + (rng() - 0.5) * 0.1, 0.03, 0.98);
    const strengthScore = clamp(1 - Math.abs(strength - 0.65) * 0.8, 0, 1);
    const muteProb = clamp(0.4 - skill * 0.32 + Math.abs(strength) * 0.12 + Math.abs(angle) * 0.1, 0, 0.85);
    const bounceProb = clamp(0.28 - skill * 0.22 + Math.abs(speed) * 0.12, 0, 0.7);
    // Exams replay the learned gesture deterministically; practice keeps the
    // clumsy randomness (miss / mute / bounce) that makes the first attempts fun.
    const landed = explore ? rng() < contactProb : skill > 0.36;
    const muted = landed && (explore ? rng() < muteProb : muteProb > 0.44);
    const bounced = landed && !muted && (explore ? rng() < bounceProb : bounceProb > 0.46);
    const steadyScore = clamp(0.38 + steady * 0.4, 0, 1);
    let score = landed
      ? 0.2 + 0.32 * skill + 0.18 * (1 - muteProb) + 0.16 * (1 - bounceProb) + 0.14 * steadyScore
      : 0.04 + 0.16 * skill;
    if (bounced) score *= 0.72;
    score = clamp(score, 0, 1);
    agent.reward?.(score);
    const note = 60 + [0, 2, 4, 7, 9][Math.floor(rng() * 5)];
    const events = [];
    if (landed && !bounced) {
      events.push({ beat: 0, midi: note, voice: 'ukulele', string: 1, fret: 0, velocity: 0.75, muted: muted || undefined, note: noteName(note) });
    }
    const narration = !landed
      ? 'missed the string — bumped the soundboard'
      : bounced
        ? 'landed, then bounced off the rim'
        : muted
          ? 'touched the string but muted it'
          : 'clean contact — the string rang';
    return {
      ...base, score, reward: score, events,
      metrics: { contact: round(landed ? contactProb : 0), strength: round(strengthScore), steadiness: round(steadyScore), muted: muted ? 1 : 0, bounced: bounced ? 1 : 0 },
      narration,
    };
  }

  _stage2({ agent, rng, explore, nervous, ...base }) {
    const noteActions = this.noteActions();
    const pool = noteActions.map(Number);
    const target = pick(rng, pool);
    const stateKey = `s2:${target}`;
    if (!agent.q) agent.q = {};
    if (!agent.q[stateKey]) agent.q[stateKey] = { [String(target)]: 0.05 };
    // explore broadly while the ear is new, then exploit what it has learned
    agent.epsilon = clamp(0.78 - (base.attempt || 0) * 0.006, 0.07, 0.8);
    const action = agent.act ? agent.act(stateKey, noteActions, explore) : pick(rng, noteActions);
    const actual = Number(action);
    const diff = Math.abs(actual - target);
    const exact = actual === target;
    const octave = !exact && diff % 12 === 0 && diff <= 24;
    const near = !exact && diff <= 2;
    const noteAcc = exact ? 1 : octave ? 0.4 : near ? 0.22 : 0;
    const reward = exact ? 1.2 : octave ? 0.28 : near ? 0.1 : -0.22;
    agent.learn?.(stateKey, action, reward, stateKey, noteActions, true);
    const score = clamp(0.82 * noteAcc + 0.18 * (1 - Math.min(1, diff / 12)), 0, 1);
    const played = nearestPlayable(actual);
    return {
      ...base, score, reward, targetNote: target, targetName: noteName(target),
      events: [{ beat: 0, midi: actual, string: played.string, fret: played.fret, voice: 'ukulele', velocity: 0.72, note: noteName(actual), target }],
      metrics: { noteAccuracy: round(noteAcc), fretError: diff, target, actual, action },
      narration: exact ? `found ${noteName(target)}` : octave ? `right note name, wrong octave (${noteName(actual)})` : `played ${noteName(actual)} instead of ${noteName(target)}`,
    };
  }

  _stage3({ agent, rng, nervous, rhythmSkill, attemptNo, explore = true, ...base }) {
    const tempo = attemptNo <= 8 ? 70 : 110;
    const p = explore ? (agent.sample ? agent.sample() : [0, 0]) : (agent.preview ? agent.preview() : agent.bestX);
    const bias = (p[0] ?? 0) * 95;
    const jitter = Math.abs(p[1] ?? 0) * 55 + 10;
    const nerveNoise = (rng() * 2 - 1) * jitter * (0.7 + nervous * 0.5);
    const error = Math.abs(bias + nerveNoise) * (1.08 - rhythmSkill * 0.12);
    const window = this.config.learning.timingWindowMs;
    const hit = error <= window;
    const score = clamp(Math.exp(-error / window) * 0.96, 0, 1);
    agent.reward?.(score);
    return {
      ...base, score, reward: score, tempo,
      events: [{ beat: 0, midi: 64, voice: 'ukulele', string: 2, fret: 0, velocity: 0.62, offsetMs: bias + nerveNoise, note: 'E4' }],
      metrics: { timingErrorMs: round(error), biasMs: round(bias), tempo, hit: hit ? 1 : 0, hitRate: hit ? 1 : 0 },
      narration: `${Math.round(error)} ms ${bias > 0 ? 'late' : 'early'} at ${tempo} BPM`,
    };
  }

  _stage4({ agent, rng, nervous, attemptNo, explore = true, ...base }) {
    const chords = ['C', 'G', 'Am', 'F'];
    const chord = chords[(attemptNo - 1) % chords.length];
    const p = explore ? (agent.sample ? agent.sample() : [0, 0, 0, 0]) : (agent.preview ? agent.preview() : agent.mean);
    const angle = p[0] ?? 0;
    const speed = p[1] ?? 0;
    const pressure = p[2] ?? 0;
    const position = p[3] ?? 0;
    const shape = CHORD_SHAPES[chord];
    const strings = chordStringNotes(chord);
    const muted = [];
    const clean = [];
    for (let i = 0; i < shape.frets.length; i++) {
      const pressureSkill = clamp(1 - Math.abs(pressure - 0.55) * 1.1, 0, 1);
      const baseClean = 0.42 + 0.46 * pressureSkill - Math.abs(angle) * 0.3 - Math.abs(position) * 0.2;
      const c = clamp(baseClean + (explore ? (rng() - 0.5) * 0.16 * nervous : 0), 0.06, 1);
      clean.push(c);
      if (explore ? rng() < (1 - c) * 0.6 : c < 0.5) muted.push(i);
    }
    const cleanliness = clean.reduce((a, b) => a + b, 0) / clean.length;
    const timing = 1 - Math.min(1, Math.abs(speed) * 0.7);
    const score = clamp(0.74 * cleanliness + 0.16 * timing + 0.1 * (1 - Math.abs(pressure - 0.2)), 0, 1);
    agent.reward?.(score);
    const when = 0;
    const events = strings.map((midi, i) => ({
      beat: when + i * (0.04 + Math.abs(speed) * 0.025),
      midi, string: i, fret: shape.frets[i], voice: 'ukulele', chord,
      velocity: 0.78, muted: muted.includes(i) || undefined, note: noteName(midi),
    }));
    return {
      ...base, score, reward: score, chord,
      events,
      metrics: {
        cleanliness: round(cleanliness), mutedStrings: muted.length,
        chord, muted: muted.map((i) => UKULELE.tuning[i].name), angle: round(angle), speed: round(speed),
      },
      narration: muted.length ? `${chord} with ${muted.length} muted string${muted.length > 1 ? 's' : ''}` : `${chord} rang clean`,
    };
  }

  _stage5({ agent, rng, explore, nervous, context, ...base }) {
    const exercise = (context.song ? melodyExercise(context.song, 8) : DEFAULT_MELODY.slice(0, 8)).map((n) => ({ ...n }));
    const noteActions = this.noteActions();
    if (!agent.imitationApplied) {
      // behaviour cloning from the sheet, applied exactly once (never compounded)
      for (const n of exercise) {
        agent.observeImitation?.(`s5:${n.midi}`, String(quantize(n.midi, this.config.music.key, this.config.music.scale)), 1);
      }
      agent.applyImitation?.(0.65);
      agent.imitationApplied = true;
    }
    const noteResults = [];
    const timingSkill = clamp(0.28 + (agent.updates || 0) * 0.0008, 0.28, 0.95);
    const slip = clamp(0.26 - (agent.updates || 0) * 0.0011 + nervous * 0.05, 0.02, 0.36);
    const altActions = noteActions.map(Number);
    for (const n of exercise) {
      const target = n.midi;
      const stateKey = `s5:${target}`;
      if (!agent.q) agent.q = {};
      if (!agent.q[stateKey]) agent.q[stateKey] = {};
      const action = agent.act ? agent.act(stateKey, noteActions, explore) : String(target);
      let actual = Number(action);
      if (explore && rng() < slip) actual = pick(rng, altActions);
      const diff = Math.abs(actual - target);
      const noteAcc = actual === target ? 1 : diff <= 2 ? 0.25 : 0;
      const reward = noteAcc === 1 ? 1 : diff <= 2 ? 0.1 : -0.25;
      agent.learn?.(stateKey, action, reward, stateKey, noteActions, true);
      const timingError = Math.abs((explore ? gaussFrom(rng) * 18 : 7) + (1 - timingSkill) * 52 + (nervous - 0.3) * 10);
      noteResults.push({ target, actual, noteAcc, timingError, beat: n.beat, dur: n.dur });
    }
    const noteAccuracy = noteResults.reduce((a, n) => a + n.noteAcc, 0) / noteResults.length;
    const timingError = noteResults.reduce((a, n) => a + n.timingError, 0) / noteResults.length;
    const timingScore = Math.exp(-timingError / this.config.learning.timingWindowMs);
    const score = clamp(0.7 * noteAccuracy + 0.3 * timingScore, 0, 1);
    const events = noteResults.map((n) => {
      const played = nearestPlayable(n.actual);
      return {
        beat: n.beat, dur: n.dur, midi: n.actual, string: played.string, fret: played.fret, voice: 'ukulele',
        velocity: 0.72, offsetMs: (gaussFrom(rng) * 12), note: noteName(n.actual), target: n.target,
      };
    });
    return {
      ...base, score, reward: score,
      events,
      metrics: {
        noteAccuracy: round(noteAccuracy), timingErrorMs: round(timingError),
        notes: noteResults.length, correct: noteResults.filter((n) => n.noteAcc === 1).length,
        melody: context.song?.title || 'Twinkle Twinkle',
      },
      narration: `${noteResults.filter((n) => n.noteAcc === 1).length}/${noteResults.length} notes · ${Math.round(timingError)} ms`,
    };
  }

  _stage6({ agent, rng, nervous, rhythmSkill, context, explore = true, ...base }) {
    const p = explore ? (agent.sample ? agent.sample() : [0, 0, 0]) : (agent.preview ? agent.preview() : agent.mean);
    const latency = Math.abs((p[0] ?? 0) * 70 + (explore ? gaussFrom(rng) * 14 : 0));
    const level = clamp(0.75 + (p[1] ?? 0) * 0.2, 0.2, 1);
    const confidence = clamp(0.5 + (p[2] ?? 0) * 0.4, 0, 1);
    const sync = clamp(0.5 + confidence * 0.2 + rhythmSkill * 0.1 - latency / 200, 0, 1);
    const noteAcc = clamp(0.6 + (context.noteAccuracy ?? 0.75) * 0.28, 0, 1);
    const timingError = latency;
    const score = clamp(0.44 * sync + 0.3 * noteAcc + 0.26 * Math.exp(-latency / 90), 0, 1);
    agent.reward?.(score);
    const chord = 'C';
    const shape = CHORD_SHAPES[chord];
    const events = [];
    // five roles, one bar
    for (let beat = 0; beat < 4; beat++) {
      events.push({ beat, midi: 60 + [0, 4, 7, 9][beat % 4], voice: 'ukulele', string: beat % 4, fret: 0, velocity: 0.55 * level, offsetMs: latency * (beat % 2 ? 1 : -1) });
      if (beat % 2 === 0) events.push({ beat, midi: 48 + [0, 2, 0, 2][beat / 2], voice: 'bass', velocity: 0.6 * level, offsetMs: latency });
      if (beat % 2 === 0) events.push({ beat, kind: 'kick', voice: 'drum', velocity: 0.8 * level });
      if (beat % 2 === 1) events.push({ beat, kind: 'snare', voice: 'drum', velocity: 0.7 * level });
      events.push({ beat: beat + 0.5, kind: 'hat', voice: 'drum', velocity: 0.3 * level });
    }
    for (let i = 0; i < 4; i++) {
      events.push({ beat: i, voice: 'hum', midi: 60 + [0, 4, 7, 12][i], velocity: 0.2 * level, offsetMs: latency });
    }
    return {
      ...base, score, reward: score, chord, events, metrics: { sync: round(sync), noteAccuracy: round(noteAcc), timingErrorMs: round(timingError), latencyMs: round(latency), level: round(level) },
      narration: `band locked at ${Math.round(latency)} ms drift`,
    };
  }

  _stage7({ agent, rng, nervous, creativity, context, explore = true, ...base }) {
    const p = explore ? (agent.sample ? agent.sample() : new Array(8).fill(0)) : (agent.preview ? agent.preview() : agent.mean);
    // Exam trials share one seed so the score reflects the learned genes, not
    // luck from drawing three different songs.
    const songSeedPart = explore ? base.attempt : 'exam';
    const seed = hashSeed(`${this.state.seed}:${base.flyId}:song:${songSeedPart}:${agent.generation ?? 0}`) >>> 0;
    const song = composeSong({
      seed, config: this.config, genes: p,
      index: this.state.songsWritten + 1,
      title: context.title,
    });
    const score = song.score;
    agent.reward?.(score);
    const events = song.tracks.lead.slice(0, 24).map((n) => ({
      beat: n.beat, dur: n.dur, midi: n.midi, voice: 'ukulele', velocity: n.velocity ?? 0.7, note: noteName(n.midi),
    }));
    return {
      ...base, score, reward: score, song, events,
      metrics: { ...song.evaluation, seed, tempo: song.bpm, title: song.title },
      narration: `“${song.title}” · musical score ${(score * 100).toFixed(0)}%`,
    };
  }

  record(fly, stage, result, agent) {
    const d = this.data(fly, stage);
    this.saveAgent(fly, stage, agent);
    d.attempts += 1;
    d.best = Math.max(d.best || 0, result.score);
    d.last = { score: result.score, metrics: result.metrics, events: clampEvents(result.events), narration: result.narration, at: result.at };
    if (!d.first) d.first = { score: result.score, metrics: result.metrics, events: clampEvents(result.events), narration: result.narration, at: result.at };
    d.curve.push({ attempt: d.attempts, score: round(result.score), noteAcc: result.metrics?.noteAccuracy ?? result.metrics?.cleanliness ?? null, timingMs: result.metrics?.timingErrorMs ?? null });
    if (d.curve.length > 420) d.curve = d.curve.slice(-420);
    fly.totalAttempts = (fly.totalAttempts || 0) + 1;
    fly.totalReward = round((fly.totalReward || 0) + (result.reward || 0));
    fly.bestScore = Math.max(fly.bestScore || 0, result.score);
    this.state.globalEpisode = (this.state.globalEpisode || 0) + 1;
    this.state.totals.attempts = (this.state.totals.attempts || 0) + 1;
    this.state.totals.notes = (this.state.totals.notes || 0) + result.events.filter((e) => e.midi !== undefined).length;
    this.state.bestScore = Math.max(this.state.bestScore || 0, result.score);
    this.state.stageScores[stage] = Math.max(this.state.stageScores[stage] || 0, result.score);
    this.state.updatedAt = new Date().toISOString();
    if ((this.state.history || []).length < 2000) {
      this.state.history.push({ episode: this.state.globalEpisode, stage, fly: fly.id, score: round(result.score), at: result.at });
    }
    if (d.attempts >= this.config.learning.practiceAttemptsBeforeExam) d.ready = true;
  }

  registerComposition(song, flyId) {
    const fly = this.fly(flyId);
    this._registerSong(song, fly);
    return song;
  }

  _registerSong(song, fly) {
    this.state.songsWritten = (this.state.songsWritten || 0) + 1;
    song.index = this.state.songsWritten;
    this.state.lastSong = {
      title: song.title, seed: song.seed, score: song.score, bpm: song.bpm,
      key: song.key, scale: song.scale, index: song.index, at: new Date().toISOString(), fly: fly.id,
    };
    fly.songs = fly.songs || [];
    fly.songs.push({ title: song.title, seed: song.seed, score: song.score, index: song.index });
    this.onSong(song, fly);
  }

  stageThreshold(stage) {
    return this.config.learning.stagePass?.[stage] ?? stageDef(stage).threshold;
  }

  /** Exam: `examTrials` attempts with the learned parameters (no exploration). */
  exam(flyId, stage = null) {
    const fly = typeof flyId === 'string' ? this.fly(flyId) : flyId;
    const st = clamp(stage || this.stageOf(fly), 1, 7);
    const d = this.data(fly, st);
    const trials = [];
    for (let i = 0; i < this.config.learning.examTrials; i++) {
      trials.push(this.practice(fly, { stage: st, explore: false }));
    }
    const avg = trials.reduce((a, t) => a + t.score, 0) / trials.length;
    const threshold = this.stageThreshold(st);
    const passed = avg >= threshold;
    d.exam = {
      passed, score: round(avg), threshold, at: new Date().toISOString(),
      trials: trials.map((t) => ({ score: round(t.score), metrics: t.metrics, narration: t.narration })),
      attempts: d.attempts,
    };
    if (passed && !d.passed) {
      d.passed = true;
      d.passes += 1;
      this.state.examPassed[st] = true;
      this.state.stageScores[st] = Math.max(this.state.stageScores[st] || 0, avg);
      fly.currentStage = Math.min(7, Math.max(fly.currentStage || 1, st + 1));
      this.state.stage = Math.max(this.state.stage || 1, fly.currentStage);
      this.state.totals.stagePasses = (this.state.totals.stagePasses || 0) + 1;
      if (st === 7) {
        const bestSong = trials.filter((t) => t.song).sort((a, b) => b.score - a.score)[0]?.song;
        if (bestSong) this._registerSong(bestSong, fly);
      }
      const report = this.report(fly, st);
      this.state.reportCards[`${fly.id}:${st}`] = report;
      try {
        this.onStagePass({ fly, stage: st, score: avg, threshold, report, trials, state: this.state });
      } catch (err) {
        console.error('[curriculum] onStagePass', err);
      }
      this.onLog(`${fly.name} passed stage ${st} — ${(avg * 100).toFixed(1)}% (needed ${(threshold * 100).toFixed(0)}%)`);
    } else if (!passed) {
      this.onLog(`${fly.name} failed stage ${st} exam — ${(avg * 100).toFixed(1)}% (needed ${(threshold * 100).toFixed(0)}%)`);
    }
    return { fly, stage: st, passed, score: avg, threshold, trials, report: this.report(fly, st) };
  }

  report(fly, stage = this.stageOf(fly)) {
    const d = this.data(fly, stage);
    const def = stageDef(stage);
    const last = d.last?.score ?? 0;
    const best = d.best ?? 0;
    const pct = Math.round(best * 100);
    const grade = pct >= 92 ? 'A+' : pct >= 86 ? 'A' : pct >= 78 ? 'B' : pct >= 68 ? 'C' : pct >= 55 ? 'D' : 'E';
    const lines = [];
    lines.push(`Stage ${stage} · ${def.title}`);
    lines.push(`Attempts: ${d.attempts} · best ${pct}% · latest ${Math.round(last * 100)}%`);
    if (d.exam) lines.push(`Exam: ${d.exam.passed ? 'PASS' : 'not yet'} (${Math.round(d.exam.score * 100)}% / need ${Math.round(d.exam.threshold * 100)}%)`);
    const m = d.last?.metrics || {};
    if (m.timingErrorMs !== undefined) lines.push(`Timing error: ${Math.round(m.timingErrorMs)} ms`);
    if (m.noteAccuracy !== undefined) lines.push(`Note accuracy: ${Math.round(m.noteAccuracy * 100)}%`);
    if (m.cleanliness !== undefined) lines.push(`Chord cleanliness: ${Math.round(m.cleanliness * 100)}% (${m.mutedStrings ?? 0} muted)`);
    if (m.sync !== undefined) lines.push(`Band sync: ${Math.round(m.sync * 100)}%`);
    if (m.scale !== undefined) lines.push(`Scale ${Math.round(m.scale * 100)}% · chord tones ${Math.round((m.chordTone ?? 0) * 100)}%`);
    lines.push(d.passed ? (stage === 7 ? 'Teacher note: the Hall of Songs is open. Bravo.' : 'Teacher note: ready for the next stage.') : `Teacher note: ${def.examQuestion}`);
    return {
      fly: fly.name, stage, title: def.title, grade, best: round(best), last: round(last),
      attempts: d.attempts, passed: d.passed, exam: d.exam, lines,
      metrics: m, at: new Date().toISOString(),
    };
  }

  beforeAfter(flyId, stage) {
    const fly = typeof flyId === 'string' ? this.fly(flyId) : flyId;
    const d = this.data(fly, stage);
    return { first: d.first, last: d.last, delta: (d.last?.score ?? 0) - (d.first?.score ?? 0) };
  }

  progress() {
    const per = this.state.band.map((f) => {
      const current = f.currentStage || 1;
      const passed = Object.entries(f.stages || {}).filter(([, v]) => v.passed).map(([k]) => Number(k));
      return { id: f.id, name: f.name, current, passed, best: f.bestScore || 0 };
    });
    return {
      stage: this.state.stage || 1,
      passed: this.state.examPassed.filter(Boolean).length,
      average: per.reduce((a, p) => a + p.current, 0) / Math.max(1, per.length),
      per,
    };
  }
}

function round(v) {
  return Math.round(Number(v) * 1000) / 1000;
}

export { ACTIONS, actionNote, noteActionTarget, DEFAULT_MELODY };
