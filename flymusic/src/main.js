// flymusic/src/main.js — the conductor.
// Boots the studio, resumes the band, schedules audio, wires the UI and saves.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { CONFIG, activeFlies } from '../config.js';
import { StudioSynth } from '../audio/synth.js';
import { TempoClock } from '../audio/clock.js';
import { WavRecorder } from '../audio/recorder.js';
import { encodeMidi, decodeMidi, midiToSheet } from '../audio/midi.js';
import { noteName, quantize, scaleNotes, nearestPlayable, shapeForChord, CHORD_SHAPES } from '../audio/theory.js';
import { Studio } from '../studio/studio.js';
import { StudioCameras } from '../studio/cameras.js';
import { Ukulele } from '../instruments/ukulele.js';
import { buildStations } from '../instruments/stations.js';
import { Band } from '../band/band.js';
import { Curriculum, STAGES } from '../ai/curriculum.js';
import { composeSong } from '../ai/composer.js';
import { createLearningState } from '../persistence/checkpointSchema.js';
import { CheckpointManager } from '../persistence/checkpointManager.js';
import { detectBackend, makeAdapter } from '../persistence/adapters.js';
import { StudioFiles, collectEnvironment, downloadBlob } from '../persistence/files.js';
import { HUD } from '../ui/hud.js';
import { drawLearningGraph } from '../ui/graph.js';
import { mountPianoRoll } from '../ui/pianoroll.js';
import { POS, TYPES, SIGN, EDGE_SRC, EDGE_DST, N_N } from '../../flycore/connectomeBrain.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const urlParam = new URLSearchParams(location.search);
const wantsFresh = urlParam.has('fresh');

// ------------------------------------------------------------------ world --
const canvas = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e9d9bf');
scene.fog = new THREE.FogExp2('#e9d9bf', 0.012);

const camera = new THREE.PerspectiveCamera(CONFIG.cameras.fov, 1, CONFIG.cameras.near, CONFIG.cameras.far);
const synth = new StudioSynth(CONFIG);
const clock = new TempoClock({ bpm: CONFIG.music.tempo, beatsPerBar: CONFIG.music.beatsPerBar });
const studio = new Studio({ scene, config: CONFIG, synth, clock });
const cameras = new StudioCameras({ camera, dom: canvas, config: CONFIG, studio });
const ukulele = new Ukulele({ config: CONFIG, synth, scene, onNote: (n) => onInstrumentNote(n) });
const stations = buildStations(CONFIG, synth, scene);
const hud = new HUD();

let band = null;
let curriculum = null;
let learningState = null;
let checkpointManager = null;
let files = null;
let backendInfo = { backend: 'memory', label: 'Temporary' };
let presets = [];
let savedSongs = [];
let started = false;
let audioReady = false;
let mode = 'free';
let selectedStage = 1;
let playerId = null;
let sessionRecorder = null;
let songQueue = [];
let songSaving = false;
let autoTrain = false;
let autoTimer = 0;
let lastHud = 0;
let lastChalk = 0;
let lastFileRefresh = 0;
let beatPulse = 0;
let time = 0;
let lastFrame = performance.now();
let pendingPlayerContact = null;
let pendingPlayerTime = 0;
let currentSong = null;
let runId = null;
let rhythm = null;
let duetState = null;
let tourTimer = null;
let generativeBar = 0;
let generativeIndex = 0;
let pianoEditor = null;
let lastSaveEpisode = 0;
let muted = false;
let selectedCamera = 'wide';
let lastNote = null;
let lastAutosave = 0;
let suppressAutosaveUntil = 0;
const keys = new Set();
const input = { keys, cameraYaw: 0, pointer: null };
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const clockBeat = { pulse: 0 };

// ------------------------------------------------------------ persistence --
function freshState() {
  return createLearningState({ config: CONFIG, seed: CONFIG.seed, band: activeFlies() });
}

function normalizeState(raw) {
  const s = raw && typeof raw === 'object' ? raw : freshState();
  s.seed = (s.seed ?? CONFIG.seed) >>> 0;
  s.stageScores = Array.isArray(s.stageScores) ? s.stageScores.slice(0, 8) : [0, 0, 0, 0, 0, 0, 0, 0];
  while (s.stageScores.length < 8) s.stageScores.push(0);
  s.examPassed = Array.isArray(s.examPassed) ? s.examPassed.slice(0, 8) : [false, false, false, false, false, false, false, false];
  while (s.examPassed.length < 8) s.examPassed.push(false);
  s.reportCards = s.reportCards || {};
  s.history = Array.isArray(s.history) ? s.history : [];
  s.songsWritten = s.songsWritten || 0;
  s.globalEpisode = s.globalEpisode || 0;
  s.bestScore = s.bestScore || 0;
  s.stage = clamp(s.stage || 1, 1, 7);
  const defs = activeFlies();
  const existing = Array.isArray(s.band) ? s.band : [];
  s.band = defs.map((def, i) => {
    const found = existing.find((b) => b && b.id === def.id) || existing[i] || {};
    return {
      ...def,
      stages: found.stages || {},
      totalAttempts: found.totalAttempts || 0,
      totalReward: found.totalReward || 0,
      bestScore: found.bestScore || 0,
      currentStage: found.currentStage || 1,
      notesPlayed: found.notesPlayed || 0,
      songs: found.songs || [],
      brain: found.brain || null,
    };
  });
  s.totals = s.totals || { attempts: 0, notes: 0, secondsPracticed: 0, stagePasses: 0 };
  return s;
}

function applyLoadedConfig(state) {
  if (state?.config?.music) Object.assign(CONFIG.music, state.config.music);
  if (state?.config?.band?.count) CONFIG.band.count = state.config.band.count;
  if (state?.config?.learning) Object.assign(CONFIG.learning, state.config.learning);
}

async function initPersistence() {
  backendInfo = await detectBackend(CONFIG.saves.apiBase);
  const adapter = makeAdapter(backendInfo.backend, {
    apiBase: CONFIG.saves.apiBase,
    dir: CONFIG.saves.checkpointDir,
    prefix: `${CONFIG.saves.checkpointDir}/`,
  });
  checkpointManager = new CheckpointManager(adapter, {
    backend: backendInfo.backend,
    onLog: (...a) => console.log('[save]', ...a),
  });
  files = new StudioFiles({
    backend: backendInfo.backend,
    apiBase: CONFIG.saves.apiBase,
    config: CONFIG,
    onSave: (info) => {
      if (info.kind === 'wav' || info.kind === 'midi' || info.kind === 'song') {
        hud.toast(`Saved ✓ ${info.name}`, 'good', 2.4);
      }
    },
    onLog: (...a) => console.log('[files]', ...a),
  });
  hud.setBackend(backendInfo.label);
  console.log(`[flymusic] storage: ${backendInfo.label}`);
}

async function resumeOrFresh() {
  const fresh = wantsFresh;
  if (!fresh) {
    try {
      if (!(await checkpointManager.exists('latest.ckpt'))) throw new Error('no latest.ckpt');
      const env = await checkpointManager.loadLatest();
      learningState = normalizeState(env.state);
      applyLoadedConfig(learningState);
      const summary = `stage ${learningState.stage} · episode ${learningState.globalEpisode} · best ${Math.round((learningState.bestScore || 0) * 100)}%`;
      console.log(`[flymusic] AUTO-RESUMED latest.ckpt (${summary})`);
      hud.toast(`Resumed latest.ckpt · ${summary}`, 'good', 4.5);
      return true;
    } catch (err) {
      console.log(`[flymusic] no usable latest.ckpt (${err.message}); starting beginner band`);
    }
  }
  learningState = freshState();
  return false;
}

function buildCheckpointState() {
  if (band?.flies) {
    for (const f of band.flies) {
      const b = learningState.band.find((x) => x.id === f.id);
      if (b) b.brain = f.brainSnapshot ? f.brainSnapshot() : b.brain;
    }
  }
  learningState.config = JSON.parse(JSON.stringify(CONFIG));
  learningState.updatedAt = new Date().toISOString();
  return learningState;
}

async function saveNow(reason = 'manual', opts = {}) {
  if (!checkpointManager || !learningState) return;
  if (reason === 'autosave-interval' && Date.now() < suppressAutosaveUntil) return;
  try {
    const state = buildCheckpointState();
    const report = await checkpointManager.save(state, {
      kind: reason,
      score: state.bestScore || 0,
      stage: state.stage,
      episode: state.globalEpisode,
      milestone: opts.milestone || null,
    });
    lastSaveEpisode = state.globalEpisode;
    hud.saveToast(`Saved ✓ ${report.name}${report.best ? ' · best' : ''}${report.milestone ? ' · ' + report.milestone : ''}`);
    console.log(`[flymusic] SAVE ${reason}: ${report.name} (${(report.bytes / 1024).toFixed(1)} KB) backend=${backendInfo.backend}`);
    refreshFiles();
    return report;
  } catch (err) {
    console.error('[flymusic] save failed', err);
    hud.toast(`Save failed: ${err.message}`, 'warn', 5);
  }
}

// --------------------------------------------------------------- songs -----
async function loadPresets() {
  try {
    const base = new URL('../songs/', import.meta.url);
    const index = await (await fetch(new URL('index.json', base), { cache: 'no-store' })).json();
    const list = [];
    for (const entry of index.songs || []) {
      try {
        const song = await (await fetch(new URL(entry.file, base), { cache: 'no-store' })).json();
        list.push(song);
      } catch (err) {
        console.warn('[flymusic] song failed', entry, err);
      }
    }
    presets = list;
  } catch (err) {
    console.warn('[flymusic] preset songs unavailable, using generated fallback', err);
    const s = composeSong({ seed: CONFIG.seed, config: CONFIG, genes: [0.2, 0.1, 0.3, 0.1, 0.1, 0.2, 0.1, 0.4], index: 0, title: 'First Light' });
    presets = [s];
  }
  if (!presets.length) {
    presets = [composeSong({ seed: CONFIG.seed + 1, config: CONFIG, genes: [0, 0, 0, 0, 0, 0, 0, 0], index: 0, title: 'First Light' })];
  }
  console.log(`[flymusic] loaded ${presets.length} preset song(s)`);
}

function normalizeSong(song) {
  if (!song) return null;
  const s = { ...song };
  s.bpm = s.bpm || CONFIG.music.tempo;
  s.key = s.key || CONFIG.music.key;
  s.scale = s.scale || CONFIG.music.scale;
  s.beatsPerBar = s.beatsPerBar || 4;
  s.chords = s.chords || [];
  s.sections = s.sections || [];
  if (!s.tracks) s.tracks = {};
  if (!s.tracks.lead && Array.isArray(s.sheet)) s.tracks.lead = s.sheet;
  if (!s.tracks.lead) s.tracks.lead = [];
  if (!s.tracks.bass) s.tracks.bass = [];
  if (!s.tracks.drums) s.tracks.drums = [];
  if (!s.tracks.hum) s.tracks.hum = [];
  s.totalBeats = s.totalBeats || Math.max(
    ...s.tracks.lead.map((n) => (n.beat || 0) + (n.dur || 1)),
    ...s.chords.map((c) => (c.beat || 0) + (c.dur || 4)),
    16,
  );
  return s;
}

function songToMidi(song) {
  const drumMap = { kick: 36, snare: 38, hat: 42, openhat: 46, clap: 39, crash: 49, tom: 45, lowtom: 43, cowbell: 56, shaker: 70, rim: 37 };
  const tracks = [];
  tracks.push({ name: 'lead ukulele', channel: 0, program: 24, notes: (song.tracks.lead || []).map((n) => ({ beat: n.beat, dur: n.dur || 0.5, midi: n.midi, velocity: Math.round((n.velocity ?? 0.8) * 110) })) });
  tracks.push({ name: 'bass', channel: 1, program: 32, notes: (song.tracks.bass || []).map((n) => ({ beat: n.beat, dur: n.dur || 1, midi: n.midi, velocity: Math.round((n.velocity ?? 0.6) * 110) })) });
  tracks.push({ name: 'hum', channel: 2, program: 52, notes: (song.tracks.hum || []).map((n) => ({ beat: n.beat, dur: n.dur || 2, midi: n.midi, velocity: Math.round((n.velocity ?? 0.3) * 90) })) });
  tracks.push({ name: 'drums', channel: 9, program: 0, notes: (song.tracks.drums || []).map((n) => ({ beat: n.beat, dur: 0.2, midi: drumMap[n.kind] || 36, velocity: Math.round((n.velocity ?? 0.8) * 110) })) });
  return encodeMidi({ bpm: song.bpm, name: song.title || 'Flymusic', tracks });
}

function makeSongSheet(song) {
  return {
    title: song.title,
    seed: song.seed,
    bpm: song.bpm,
    key: song.key,
    scale: song.scale,
    beatsPerBar: song.beatsPerBar,
    sections: song.sections,
    chords: song.chords,
    tracks: song.tracks,
    sheet: song.sheet,
    totalBeats: song.totalBeats,
    plan: song.plan,
    genes: song.genes,
    score: song.score,
    metadata: song.metadata,
  };
}

// ------------------------------------------------------------- curriculum --
function makeCurriculum() {
  curriculum = new Curriculum({
    config: CONFIG,
    state: learningState,
    onAttempt: (result) => onAttempt(result),
    onStagePass: (info) => onStagePass(info),
    onSong: (song, fly) => {
      console.log(`[flymusic] new composition “${song.title}” seed ${song.seed} score ${song.score}`);
      queueSongSave(song);
    },
    onLog: (...a) => console.log('[school]', ...a),
  });
}

function currentFly() {
  return band?.flies.find((f) => f.id === playerId) || band?.flies[0] || null;
}

function currentStateFly() {
  return learningState?.band.find((f) => f.id === playerId) || learningState?.band[0] || null;
}

function stageForUI() {
  const f = currentStateFly();
  return clamp(selectedStage || f?.currentStage || learningState?.stage || 1, 1, 7);
}

function passedStages() {
  const f = currentStateFly();
  if (!f) return [];
  return Object.entries(f.stages || {}).filter(([, d]) => d.passed).map(([k]) => Number(k));
}

function lessonData() {
  const f = currentStateFly();
  const stage = stageForUI();
  const def = STAGES[stage - 1];
  const d = f?.stages?.[stage] || { curve: [], best: 0, attempts: 0 };
  const report = curriculum ? curriculum.report(f, stage) : { lines: [] };
  const stageScore = d.last?.score ?? d.best ?? 0;
  return {
    stage, stageTitle: def.title, lesson: def.lesson,
    examLine: `Exam: ${def.examQuestion} (need ${Math.round((CONFIG.learning.stagePass[stage] || def.threshold) * 100)}%)`,
    reportLines: report.lines, report, curve: d.curve || [], best: d.best || 0,
    targetNote: d.last?.metrics?.target ? noteName(d.last.metrics.target) : lastNote ? noteName(lastNote) : '',
    tempo: CONFIG.music.tempo, key: CONFIG.music.key, scale: CONFIG.music.scale,
    flies: (learningState?.band || []).map((b) => ({ name: b.name, color: b.color, stage: b.currentStage || 1, best: b.bestScore || 0 })),
  };
}

function refreshUI() {
  if (!learningState) return;
  const stage = stageForUI();
  const f = currentStateFly();
  const d = f?.stages?.[stage] || {};
  const data = lessonData();
  hud.setLesson(data);
  hud.setBand(band ? band.flies.map((m) => ({
    ...m,
    currentStage: learningState.band.find((b) => b.id === m.id)?.currentStage || 1,
    muted: m.muted, solo: m.solo, volume: m.volume,
  })) : [], playerId);
  const progress = Math.max(...(learningState.band.map((b) => b.currentStage || 1)), 1);
  hud.setNow({
    stage: progress,
    progress,
    songs: learningState.songsWritten || 0,
    best: learningState.bestScore || 0,
    episodes: learningState.globalEpisode || 0,
    backend: backendInfo.label,
  });
  hud.setStageStrip(STAGES, stage, passedStages(), (id) => selectStage(id));
  hud.setGraph(d.curve || [], stage);
  hud.setHall(savedSongs, (s) => playSongFile(s));
  hud.setActiveNav('studio');
  const mixer = $('mixer');
  if (mixer) hud.mountMixer(mixer);
  const mt = $('mixerTempo');
  if (mt) mt.textContent = `${CONFIG.music.tempo} BPM · ${CONFIG.music.key}`;
  const cs = $('cameraChip');
  if (cs) cs.textContent = selectedCamera;
}

function updateChalkboard() {
  if (!learningState) return;
  const data = lessonData();
  studio.setChalkboard({
    ...data,
    files: savedSongs.length,
    status: `stage ${data.stage} · ${Math.round((data.best || 0) * 100)}%`,
  });
}

function onInstrumentNote(note) {
  if (!note?.midi) return;
  lastNote = note.midi;
  if (note.position) studio.spawnParticles(note.position, '#ffd27a', 4);
}

function onAttempt(result) {
  if (!result) return;
  if (result.simulate) return; // fast graph training should not rebuild the DOM
  lastNote = result.events?.[0]?.midi ?? lastNote;
  if (curriculum) {
    const stage = result.stage;
    if (stage === stageForUI()) {
      const chart = curriculum.data(currentStateFly(), stage)?.curve || [];
      hud.setGraph(chart, stage);
    }
  }
  if (learningState?.globalEpisode % (CONFIG.learning.autosaveEveryEpisodes || 50) === 0 && learningState.globalEpisode !== lastSaveEpisode) {
    saveNow('every-N-episodes');
  }
  refreshUI();
}

function onStagePass({ fly, stage, score, report }) {
  const milestone = `stage_${stage}`;
  selectedStage = Math.min(7, stage + 1);
  saveNow('stage-pass', { milestone });
  hud.celebrate(`Stage ${stage} passed!`, `${fly.name} scored ${Math.round(score * 100)}%. Report card on the chalkboard.`);
  hud.setReport(report);
  refreshUI();
  exportLearningPng(stage);
  console.log(`[flymusic] STAGE ${stage} PASS ${fly.name} ${(score * 100).toFixed(1)}%`);
}

async function exportLearningPng(stage) {
  try {
    const chart = curriculum.data(currentStateFly(), stage)?.curve || [];
    const c = document.createElement('canvas');
    c.width = 760;
    c.height = 240;
    drawLearningGraph(c, chart, { label: `stage ${stage}` });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await files.savePngFromCanvas(`learning_stage_${stage}_${stamp}.png`, c);
  } catch (err) {
    console.warn('[flymusic] learning PNG failed', err);
  }
}

// --------------------------------------------------------------- actions ---
function practiceOnce(audible = true) {
  if (!curriculum || !band) return null;
  const fly = currentStateFly();
  const stage = stageForUI();
  const result = curriculum.practice(fly, { stage, explore: true });
  if (audible) band.performAttempt(result);
  selectedStage = stage;
  refreshUI();
  updateChalkboard();
  return result;
}

function trainMany(n = 10, audible = true) {
  if (!curriculum) return;
  const fly = currentStateFly();
  const stage = stageForUI();
  let last = null;
  for (let i = 0; i < n; i++) last = curriculum.practice(fly, { stage, explore: true, simulate: true });
  if (audible && last) band.performAttempt(last);
  hud.toast(`Trained ${n} episodes · stage ${stage} · best ${Math.round((curriculum.data(fly, stage).best || 0) * 100)}%`, 'good', 3.2);
  refreshUI();
  updateChalkboard();
}

function takeExam() {
  if (!curriculum) return;
  const fly = currentStateFly();
  const stage = stageForUI();
  const result = curriculum.exam(fly, stage);
  if (result.trials?.[0]) band.performAttempt(result.trials[result.trials.length - 1]);
  hud.setReport(result.report);
  hud.toast(result.passed
    ? `Exam passed · ${Math.round(result.score * 100)}% (need ${Math.round(result.threshold * 100)}%)`
    : `Exam not yet · ${Math.round(result.score * 100)}% (need ${Math.round(result.threshold * 100)}%)`,
  result.passed ? 'good' : 'warn', 4.5);
  refreshUI();
  updateChalkboard();
}

function beforeAfter() {
  if (!curriculum || !band) return;
  const fly = currentStateFly();
  const stage = stageForUI();
  const ba = curriculum.beforeAfter(fly, stage);
  if (!ba.first || !ba.last) {
    hud.toast('Practice twice, then compare the first and latest attempt.', 'warn');
    return;
  }
  hud.toast(`Before ${Math.round(ba.first.score * 100)}% → after ${Math.round(ba.last.score * 100)}%`, 'good', 4);
  const tempo = CONFIG.music.tempo;
  band.playEvents(ba.first.events, { flyId: fly.id, tempo, delay: 0.15 });
  const dur = Math.max(2.4, ((ba.first.events?.at(-1)?.beat || 4) + 1) * (60 / tempo));
  setTimeout(() => {
    band.playEvents(ba.last.events, { flyId: fly.id, tempo, delay: 0.15 });
  }, dur * 1000 + 400);
}


function composeNow() {
  if (!curriculum) return;
  const fly = currentStateFly();
  const agent = curriculum.agent(fly, 7);
  const genes = agent?.preview ? agent.preview() : new Array(8).fill(0);
  const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const song = composeSong({
    seed, config: CONFIG, genes,
    index: (learningState.songsWritten || 0) + 1,
  });
  curriculum.registerComposition(song, fly.id);
  hud.toast(`Composing ?${song.title}? ? score ${Math.round(song.score * 100)}%`, 'good', 3.5);
}

function showReport() {
  if (!curriculum) return;
  hud.setReport(curriculum.report(currentStateFly(), stageForUI()));
}

function selectStage(stage) {
  selectedStage = clamp(stage, 1, 7);
  const f = currentStateFly();
  if (curriculum && f) {
    const d = curriculum.data(f, selectedStage);
    hud.setLesson({ ...lessonData(), stage: selectedStage, stageTitle: STAGES[selectedStage - 1].title, curve: d.curve || [], best: d.best || 0 });
  }
  refreshUI();
  updateChalkboard();
}

function selectFly(id) {
  if (!band) return;
  playerId = id;
  band.setPlayer(id);
  for (const f of band.flies) f.selected = f.id === id;
  const sf = currentStateFly();
  if (sf?.bestScore) hud.toast(`${sf.name} · stage ${sf.currentStage || 1} · best ${Math.round(sf.bestScore * 100)}%`, '', 2.4);
  refreshUI();
}

function setCamera(modeName, opts = {}) {
  selectedCamera = modeName;
  cameras.setMode(modeName, opts);
  hud.setCamera(modeName);
}

function cycleCamera() {
  const m = cameras.cycle();
  selectedCamera = m;
  hud.setCamera(m);
}

function setMode(next) {
  if (!started) return;
  mode = next;
  hud.setMode(next);
  if (next === 'tour') {
    setCamera('tour');
    if (presets[0]) playPreset(presets[0], { saveFiles: false });
    clearTimeout(tourTimer);
    tourTimer = setTimeout(() => {
      if (mode === 'tour') {
        mode = 'free';
        hud.setMode('free');
        setCamera('wide');
      }
    }, (CONFIG.cameras.tourSeconds + 1) * 1000);
    hud.toast('Studio tour — sit back, the band is playing.', 'good');
  } else if (next === 'generative') {
    setCamera('wide');
    hud.toast('Generative mode: the flies improvise on the scale.', 'good');
  } else if (next === 'rhythm') {
    startRhythm();
  } else if (next === 'duet') {
    startDuet();
  } else if (next === 'choir') {
    flyChoir();
  } else if (next === 'reference') {
    $('midiInput')?.click();
    hud.toast('Choose a .mid file; the band will try to play it.', '');
  } else if (next === 'concert') {
    startConcert();
  } else if (next === 'free') {
    hud.showRhythm(false);
    rhythm = null;
    setCamera('wide');
    hud.toast('Free play — you control the lead fly.', 'good');
  }
}

async function flyChoir() {
  const chord = [60, 64, 67, 72, 76];
  band.flies.forEach((f, i) => {
    const midi = chord[i % chord.length];
    synth.setHum(f.id, midi, 0.07);
    f.say(['do', 'mi', 'sol', 'do', 'mi'][i % 5], 3);
  });
  hud.toast('Wingbeat choir: C major, five tiny hums.', 'good', 3.5);
  await sleep(3000);
  const pcs = scaleNotes(CONFIG.music.key, CONFIG.music.scale, 48, 72);
  band.flies.forEach((f, i) => synth.setHum(f.id, pcs[(i * 2) % pcs.length] || 60, CONFIG.audio.flyHumVolume));
}

// ---------------------------------------------------------------- rhythm ---
function startRhythm() {
  if (!band) return;
  mode = 'rhythm';
  hud.setMode('rhythm');
  hud.showRhythm(true);
  setCamera('follow');
  rhythm = { active: true, score: 0, combo: 0, notes: [], canvas: document.createElement('canvas'), lastBeat: -1 };
  hud.toast('Rhythm game: press Space when a note reaches the line.', 'good', 3.2);
}

function rhythmSpawn(beat) {
  if (!rhythm || !band) return;
  const player = band.player;
  const contacts = ukulele.contacts.filter((c) => c.fret >= 0 && c.fret <= 7);
  const c = contacts[Math.floor(Math.random() * contacts.length)];
  rhythm.notes.push({ beat: beat + 4, contact: c, hit: false, missed: false });
  if (player) player.goToContact(c);
}

function rhythmHit() {
  if (!rhythm || mode !== 'rhythm') return;
  const b = clock.beatFloat();
  let best = null;
  let bd = 0.22;
  for (const n of rhythm.notes) {
    if (n.hit || n.missed) continue;
    const d = Math.abs(n.beat - b);
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  if (best) {
    best.hit = true;
    rhythm.combo++;
    rhythm.score += 100 + Math.round((0.22 - bd) * 400) + rhythm.combo * 5;
    band.playContact(band.player, best.contact);
    hud.toast(`+${100 + rhythm.combo * 5} · ${best.contact.note}`, 'good', 1.2);
  } else {
    rhythm.combo = 0;
    rhythm.score = Math.max(0, rhythm.score - 25);
    hud.toast('miss', 'warn', 0.9);
  }
  hud.updateRhythm({ score: rhythm.score, combo: rhythm.combo });
}

function drawRhythm() {
  if (!rhythm?.canvas) return;
  const c = rhythm.canvas;
  const g = c.getContext('2d');
  const W = 900;
  const H = 140;
  c.width = W;
  c.height = H;
  g.clearRect(0, 0, W, H);
  const lineX = 155;
  const b = clock.beatFloat();
  g.strokeStyle = 'rgba(255,210,122,.2)';
  for (let i = 0; i < W; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, H);
    g.stroke();
  }
  g.strokeStyle = '#ffd27a';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(lineX, 12);
  g.lineTo(lineX, H - 12);
  g.stroke();
  for (const n of rhythm.notes) {
    if (n.hit || n.missed) continue;
    const dt = n.beat - b;
    if (dt < -0.3 || dt > 4.2) continue;
    const x = lineX + (dt / 4) * (W - lineX - 20);
    const y = H / 2 + Math.sin(n.beat * 1.7) * 24;
    g.fillStyle = n.contact.string !== undefined ? ['#e7d9bd', '#f2ead8', '#dfd0ae', '#f7f0dc'][n.contact.string] : '#ffd27a';
    g.beginPath();
    g.arc(x, y, 13, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffe9b0';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#2f2b24';
    g.font = '10px "DM Mono", monospace';
    g.textAlign = 'center';
    g.fillText(n.contact.note || '•', x, y + 3);
    g.textAlign = 'left';
  }
  // clean up resolved notes
  rhythm.notes = rhythm.notes.filter((n) => n.beat > b - 1.2 && !n.hit);
  hud.updateRhythm({ score: rhythm.score, combo: rhythm.combo, canvas: c });
}

function startDuet() {
  if (!band) return;
  mode = 'duet';
  hud.setMode('duet');
  hud.showRhythm(true);
  setCamera('follow');
  rhythm = { active: true, score: 0, combo: 0, notes: [], canvas: document.createElement('canvas'), duet: true };
  hud.toast('Duet: the AI plays, you answer on the same string. Space on the line.', 'good', 3.4);
  // AI call: four notes on the ukulele
  const notes = [0, 2, 4, 7].map((f, i) => {
    const c = ukulele.getContact(2, f);
    if (c) setTimeout(() => band.playContact(band.flies[1] || band.flies[0], c), 300 + i * 420);
    return c;
  }).filter(Boolean);
  rhythm.aiNotes = notes;
}

// ---------------------------------------------------------------- concert --
function startConcert() {
  if (!band) return;
  const list = savedSongs.length ? savedSongs : presets;
  if (!list.length) {
    hud.toast('No songs yet — reach stage 7 first.', 'warn');
    return;
  }
  mode = 'concert';
  hud.setMode('concert');
  setCamera('wide');
  hud.toast(`Concert mode · ${list.length} song${list.length > 1 ? 's' : ''} on the stage.`, 'good');
  let i = 0;
  const next = () => {
    if (mode !== 'concert') return;
    const song = normalizeSong(list[i % list.length]);
    i++;
    if (!song) return;
    const perf = band.performSong(song);
    const wait = Math.max(2000, (perf.end - synth.now + 1.2) * 1000);
    setTimeout(next, wait);
  };
  next();
}

// ------------------------------------------------------------ performance --
function performanceBaseName(prefix = 'performance') {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${prefix}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function playPreset(song, opts = {}) {
  if (!band) return;
  const s = normalizeSong(song);
  if (!s) return;
  currentSong = s;
  mode = mode === 'tour' ? 'tour' : mode;
  if (opts.saveFiles !== false) await recordPerformance(s, { saveFiles: true });
  else {
    band.performSong(s);
    hud.toast(`Playing “${s.title}” · ${s.bpm} BPM`, 'good', 3);
  }
}

async function playSongFile(song) {
  if (!band) return;
  const s = normalizeSong(song);
  if (!s) return;
  currentSong = s;
  band.performSong(s);
  hud.toast(`Hall of Songs · “${s.title}”`, 'good', 3);
}

async function recordPerformance(song, opts = {}) {
  const rec = new WavRecorder(synth);
  const startedRec = rec.start();
  const perf = band.performSong(song);
  hud.toast(`Playing “${song.title}” · recording · ${song.bpm} BPM`, 'good', 3.2);
  const ms = Math.max(1200, (perf.end - synth.now + 1.0) * 1000);
  await sleep(ms);
  const result = startedRec ? rec.stop() : null;
  const base = performanceBaseName();
  try {
    if (opts.saveFiles && result?.blob) await files.saveWav(`${base}.wav`, result.blob);
    if (opts.saveFiles) {
      await files.saveMidi(`${base}.mid`, songToMidi(song));
      await files.saveNoteLog(`${base}.json`, {
        title: song.title, bpm: song.bpm, key: song.key, scale: song.scale,
        chords: song.chords, sections: song.sections, sheet: song.sheet,
        recordedAt: new Date().toISOString(), durationSeconds: result?.duration,
      });
      await refreshFiles();
      hud.saveToast(`Performance saved ✓ ${base}.wav`);
    }
  } catch (err) {
    console.warn('[flymusic] performance save failed', err);
  }
  return result;
}

function queueSongSave(song) {
  const s = normalizeSong(song);
  if (!s) return;
  songQueue.push(s);
  processSongQueue();
}

async function processSongQueue() {
  if (songSaving || !songQueue.length || !band) return;
  songSaving = true;
  const song = songQueue.shift();
  try {
    console.log(`[flymusic] recording original “${song.title}” seed ${song.seed}`);
    const rec = new WavRecorder(synth);
    const startedRec = rec.start();
    const perf = band.performSong(song);
    const ms = Math.max(1400, (perf.end - synth.now + 1.0) * 1000);
    await sleep(ms);
    const result = startedRec ? rec.stop() : null;
    const midiBlob = songToMidi(song);
    const index = song.index || (learningState.songsWritten || 1);
    const out = await files.saveSong({
      index,
      seed: song.seed,
      audioBlob: result?.blob,
      midiBlob,
      sheet: song.sheet,
      metadata: {
        title: song.title,
        stage: 7,
        seed: song.seed,
        tempo: song.bpm,
        key: song.key,
        scale: song.scale,
        chords: song.chords?.map((c) => c.label || c.shape),
        sections: song.sections,
        notes: song.sheet?.length,
        durationSeconds: result?.duration || (song.totalBeats || 16) * (60 / song.bpm),
        timeTakenSeconds: Math.round((song.totalBeats || 16) * (60 / song.bpm)),
        score: song.score,
        createdAt: song.createdAt,
      },
    });
    console.log(`[flymusic] SAVED ORIGINAL ${out.base} audio=${!!out.wav} midi=${!!out.midi} sheet=${out.json}`);
    hud.toast(`Original saved ✓ ${out.base}`, 'good', 4);
    await saveNow('song-saved', { milestone: `song_${String(index).padStart(4, '0')}_${song.seed}` });
    await refreshFiles();
  } catch (err) {
    console.error('[flymusic] original save failed', err);
    hud.toast(`Song save failed: ${err.message}`, 'warn', 5);
  } finally {
    songSaving = false;
    processSongQueue();
  }
}

// ---------------------------------------------------------------- files ----
async function refreshFiles() {
  if (!files || !checkpointManager) return;
  try {
    const [checkpoints, recordings, songs] = await Promise.all([
      checkpointManager.list(),
      files.list('recordings'),
      files.listSongs(),
    ]);
    savedSongs = songs || [];
    hud.setFilesData({ checkpoints, files: recordings, songs: savedSongs, backend: backendInfo.label });
    hud.setHall(savedSongs, (s) => playSongFile(s));
    studio.setHallSongs(savedSongs);
    lastFileRefresh = performance.now();
  } catch (err) {
    console.warn('[flymusic] file list failed', err);
  }
}

async function loadCheckpoint(name) {
  if (!checkpointManager) return;
  try {
    const env = await checkpointManager.load(name);
    learningState = normalizeState(env.state);
    applyLoadedConfig(learningState);
    selectedStage = clamp(learningState.stage || 1, 1, 7);
    if (curriculum) {
      curriculum.state = learningState;
      curriculum.contextSong = null;
    }
    if (band) {
      band.cancelPerformance();
      for (const f of band.flies) {
        const b = learningState.band.find((x) => x.id === f.id);
        if (b) f.currentStage = b.currentStage;
      }
    }
    hud.toast(`Loaded ${name} · stage ${learningState.stage} · episode ${learningState.globalEpisode} · best ${Math.round((learningState.bestScore || 0) * 100)}%`, 'good', 4.5);
    console.log(`[flymusic] LOADED ${name} stage=${learningState.stage} episode=${learningState.globalEpisode}`);
    refreshUI();
    updateChalkboard();
    refreshFiles();
  } catch (err) {
    hud.toast(`Load failed: ${err.message}`, 'warn', 5);
  }
}

async function replayCheckpoint(name) {
  await loadCheckpoint(name);
  practiceOnce(true);
}

async function deleteCheckpoint(name) {
  if (!checkpointManager) return;
  if (!confirm(`Delete ${name}?`)) return;
  await checkpointManager.remove(name);
  await refreshFiles();
  hud.toast(`Deleted ${name}`, '');
}

async function playFile(name, dir = 'recordings') {
  try {
    const url = await files.audioUrl(name, dir);
    if (!url) return hud.toast('Audio not found.', 'warn');
    const a = new Audio(url);
    a.volume = 0.9;
    a.play().catch((e) => hud.toast(`Playback blocked: ${e.message}`, 'warn'));
    hud.toast(`▶ ${name.split('/').pop()}`, '', 2);
  } catch (err) {
    hud.toast(`Play failed: ${err.message}`, 'warn');
  }
}

async function downloadNamedFile(name, dir = 'recordings') {
  try {
    const adapter = files.adapters[dir] || files.adapters.recordings;
    if (backendInfo.backend === 'server' && adapter.url) {
      window.open(adapter.url(name), '_blank');
      return;
    }
    const data = await adapter.get(name);
    if (!data) return;
    const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/octet-stream' });
    downloadBlob(blob, name.split('/').pop());
  } catch (err) {
    hud.toast(`Download failed: ${err.message}`, 'warn');
  }
}

async function deleteFile(name, dir = 'recordings') {
  if (!confirm(`Delete ${name}?`)) return;
  await files.remove(name, dir);
  await refreshFiles();
  hud.toast(`Deleted ${name.split('/').pop()}`, '');
}

async function deleteSongFile(song) {
  if (!song?.base) return;
  if (!confirm(`Delete song ${song.title || song.base}?`)) return;
  for (const ext of ['json', 'wav', 'mid']) {
    await files.remove(`${song.base}.${ext}`, 'recordings/songs');
  }
  await refreshFiles();
  hud.toast(`Deleted ${song.title || song.base}`, '');
}

async function downloadAll() {
  const list = await files.list('recordings');
  for (const f of list.slice(0, 40)) {
    await downloadNamedFile(f.name, 'recordings');
    await sleep(250);
  }
  hud.toast(`Prepared ${Math.min(40, list.length)} downloads`, 'good');
}

async function toggleSessionRecording() {
  if (sessionRecorder) {
    const r = sessionRecorder.stop();
    sessionRecorder = null;
    if (r?.blob) {
      const name = `${performanceBaseName('session')}.wav`;
      await files.saveWav(name, r.blob);
      hud.saveToast(`Session saved ✓ ${name}`);
      await refreshFiles();
    }
    return;
  }
  sessionRecorder = new WavRecorder(synth);
  if (!sessionRecorder.start()) {
    sessionRecorder = null;
    hud.toast('Recorder unavailable.', 'warn');
    return;
  }
  hud.toast('Recording session… open Files again to stop & save.', 'good', 4);
}

// ---------------------------------------------------------------- reset ----
async function resetToBeginner() {
  if (!confirm('Reset the whole band to beginners? Permanent stage/song milestones stay for replay.')) return;
  learningState = freshState();
  selectedStage = 1;
  if (curriculum) curriculum.state = learningState;
  if (band) {
    band.cancelPerformance();
    for (const f of band.flies) f.currentStage = 1;
  }
  await saveNow('reset-fresh');
  refreshUI();
  updateChalkboard();
  hud.toast('Reset to beginner. The studio is clean.', 'good');
}

// ---------------------------------------------------------------- MIDI -----
async function loadReferenceMidi(file) {
  try {
    const buf = await file.arrayBuffer();
    const decoded = decodeMidi(buf);
    const sheet = midiToSheet(decoded, 128);
    const song = normalizeSong({
      title: `Reference · ${file.name.replace(/\.midi?$/i, '')}`,
      bpm: decoded.bpm, key: CONFIG.music.key, scale: CONFIG.music.scale,
      tracks: { lead: sheet.notes.map((n) => ({ beat: n.beat, dur: n.dur, midi: n.midi, velocity: n.velocity })) },
      sheet: sheet.notes, chords: [], totalBeats: Math.max(...sheet.notes.map((n) => n.beat + n.dur), 16),
    });
    currentSong = song;
    band.performSong(song);
    hud.toast(`Reference loaded · ${decoded.noteCount} notes · ${decoded.bpm} BPM`, 'good', 4);
  } catch (err) {
    hud.toast(`MIDI failed: ${err.message}`, 'warn', 5);
  }
}

// ----------------------------------------------------------------- input ---
function canvasPointerNDC(ev) {
  const r = canvas.getBoundingClientRect();
  pointerNDC.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
}

let downAt = null;
let dragDistance = 0;
canvas.addEventListener('pointerdown', (ev) => {
  if (!started) return;
  downAt = { x: ev.clientX, y: ev.clientY };
  dragDistance = 0;
  canvas.setPointerCapture?.(ev.pointerId);
});
canvas.addEventListener('pointermove', (ev) => {
  if (!downAt) return;
  const dx = ev.clientX - downAt.x;
  const dy = ev.clientY - downAt.y;
  dragDistance += Math.abs(dx) + Math.abs(dy);
  downAt = { x: ev.clientX, y: ev.clientY };
  cameras.orbit(dx * 1.5, dy * 1.5);
});
canvas.addEventListener('pointerup', (ev) => {
  if (!started) return;
  const wasClick = dragDistance < 6;
  downAt = null;
  if (!wasClick) return;
  canvasPointerNDC(ev);
  raycaster.setFromCamera(pointerNDC, camera);
  const hit = studio.raycast(raycaster, ukulele, stations);
  if (hit?.type === 'poster') {
    playSongFile(hit.song);
    return;
  }
  if (hit?.type === 'ukulele' || hit?.type === 'keyboard' || hit?.type === 'xylophone' || hit?.type === 'drums') {
    const contact = hit.contact;
    if (contact && band?.player) {
      band.player.goToContact(contact);
      pendingPlayerContact = contact;
      pendingPlayerTime = synth.now + 4;
      hud.toast(`Fly → ${contact.label || contact.note || 'contact'}`, '', 1.8);
    }
    return;
  }
  // simple ground / wall point
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.0);
  const p = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(plane, p) && band?.player) {
    band.player.goToPoint(p);
    hud.toast('Fly → room point', '', 1.3);
  }
});
canvas.addEventListener('wheel', (ev) => {
  if (!started) return;
  ev.preventDefault();
  cameras.zoom(Math.sign(ev.deltaY) * 0.08);
}, { passive: false });

window.addEventListener('keydown', (ev) => {
  if (ev.target && /input|select|textarea/i.test(ev.target.tagName)) return;
  keys.add(ev.code);
  if (ev.code === 'Space') {
    ev.preventDefault();
    if (mode === 'rhythm' || mode === 'duet') rhythmHit();
    else if (band) {
      const result = band.playerAction();
      if (result) hud.toast(result, '', 1.4);
    }
  }
  if (ev.code === 'KeyF') cycleCamera();
  if (ev.code === 'KeyT') setMode('tour');
  if (ev.code === 'Escape') hud.closePanel();
  if (ev.code === 'KeyS' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    saveNow('ctrl-s');
  }
  const cams = { Digit1: 'wide', Digit2: 'closeup', Digit3: 'top', Digit4: 'follow', Digit5: 'first', Digit6: 'tour' };
  if (cams[ev.code]) setCamera(cams[ev.code]);
});
window.addEventListener('keyup', (ev) => keys.delete(ev.code));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('resize', resize);
window.addEventListener('pagehide', () => {
  if (sessionRecorder) {
    const r = sessionRecorder.stop();
    sessionRecorder = null;
    if (r?.blob && files) files.saveWav(`${performanceBaseName('exit-session')}.wav`, r.blob).catch(() => {});
  }
  if (started) saveNow('pagehide');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && started) saveNow('hidden');
});

function resize() {
  const w = canvas.clientWidth || 800;
  const h = canvas.clientHeight || 600;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();


// ------------------------------------------------------------- brain map ---
let brainTimer = null;
let brainBounds = null;
function brainPosBounds() {
  if (brainBounds) return brainBounds;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < N_N; i++) {
    const x = POS[i * 2], y = POS[i * 2 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  brainBounds = { minX, minY, maxX, maxY };
  return brainBounds;
}

function mountBrainMap(canvas, statsEl) {
  clearInterval(brainTimer);
  const g = canvas.getContext('2d');
  const b = brainPosBounds();
  const palette = ['#7fb8ff', '#e0a0b8', '#d9bd7f', '#9dbb95', '#c58fff', '#e8b27c', '#8fd6c0'];
  const draw = () => {
    if (!canvas.isConnected) { clearInterval(brainTimer); brainTimer = null; return; }
    const W = canvas.width, H = canvas.height;
    g.fillStyle = '#15221b';
    g.fillRect(0, 0, W, H);
    const sx = (x) => 14 + ((x - b.minX) / Math.max(1e-6, b.maxX - b.minX)) * (W - 28);
    const sy = (y) => H - 14 - ((y - b.minY) / Math.max(1e-6, b.maxY - b.minY)) * (H - 28);
    // real sampled synapses
    g.strokeStyle = 'rgba(150,200,170,0.08)';
    g.lineWidth = 0.6;
    for (let e = 0; e < EDGE_SRC.length; e++) {
      const a = EDGE_SRC[e], c = EDGE_DST[e];
      g.beginPath();
      g.moveTo(sx(POS[a * 2]), sy(POS[a * 2 + 1]));
      g.lineTo(sx(POS[c * 2]), sy(POS[c * 2 + 1]));
      g.stroke();
    }
    const fly = currentFly();
    const rate = fly?.brain?.rate;
    for (let i = 0; i < N_N; i++) {
      const x = sx(POS[i * 2]);
      const y = sy(POS[i * 2 + 1]);
      const r = rate ? rate[i] : 0;
      const col = palette[TYPES[i] % palette.length];
      g.globalAlpha = 0.35 + Math.min(0.65, r * 4);
      g.fillStyle = col;
      g.beginPath();
      g.arc(x, y, 0.7 + Math.min(2.2, r * 7), 0, Math.PI * 2);
      g.fill();
      if (r > 0.18) {
        g.globalAlpha = 0.22;
        g.beginPath();
        g.arc(x, y, 3.2 + r * 8, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(210,235,210,0.8)';
    g.font = '9px "DM Mono", monospace';
    g.fillText('MALECNS v1.0 · real neurons', 12, 14);
    if (fly) {
      g.fillStyle = 'rgba(255,210,122,0.9)';
      g.fillText(`${fly.name} · ${fly.role}`, 12, H - 6);
    }
    if (statsEl) {
      statsEl.textContent = fly?.brain
        ? `${N_N} neurons · 19,512 synapses · ${fly.brain.spikeCount} spikes · ${(fly.brainActivity * 100).toFixed(1)}% active · ${fly.brain.steps} steps`
        : `${N_N} neurons · 19,512 synapses · waiting for the band`;
    }
  };
  draw();
  brainTimer = setInterval(draw, 180);
}

// --------------------------------------------------------------- HUD wire --
hud.bind({
  start,
  fresh: () => started ? resetToBeginner() : start(true),
  tour: () => setMode('tour'),
  save: () => saveNow('button'),
  help: () => hud.openPanel('help'),
  openPanel: (p) => hud.openPanel(p),
  closePanel: () => hud.closePanel(),
  focusCanvas: () => hud.setActiveNav('studio'),
  practice: () => practiceOnce(true),
  train: () => trainMany(10, true),
  exam: () => takeExam(),
  report: () => showReport(),
  beforeAfter: () => beforeAfter(),
  selectStage: (s) => selectStage(s),
  selectFly: (id) => selectFly(id),
  camera: (m) => setCamera(m),
  playSong: () => {
    const s = presets[(generativeIndex++) % Math.max(1, presets.length)];
    if (s) playPreset(s, { saveFiles: true });
  },
  stop: () => {
    band?.cancelPerformance();
    mode = 'free';
    rhythm = null;
    hud.showRhythm(false);
    hud.setMode('free');
    hud.toast('Stopped.', '', 1.5);
  },
  setMode: (m) => setMode(m),
  refreshFiles: () => refreshFiles(),
  loadCheckpoint: (n) => loadCheckpoint(n),
  replayCheckpoint: (n) => replayCheckpoint(n),
  deleteCheckpoint: (n) => deleteCheckpoint(n),
  playFile: (n, d) => playFile(n, d),
  downloadFile: (n, d) => downloadNamedFile(n, d),
  deleteFile: (n, d) => deleteFile(n, d),
  playSongFile: (s) => playSongFile(s),
  loadSongFile: (s) => { currentSong = normalizeSong(s); curriculum?.setSongContext(currentSong); hud.toast(`Loaded “${s.title}” for practice.`, 'good'); },
  deleteSongFile: (s) => deleteSongFile(s),
  downloadAll: () => downloadAll(),
  recordSession: () => toggleSessionRecording(),
  setTempo: (v) => { CONFIG.music.tempo = clamp(v || 92, 40, 180); clock.setBpm(CONFIG.music.tempo); refreshUI(); },
  setKey: (k) => { CONFIG.music.key = k; refreshUI(); },
  setScale: (s) => { CONFIG.music.scale = s; refreshUI(); },
  setReverb: (v) => { CONFIG.music.reverb = v; synth.setReverb(v); },
  setFlyVolume: (id, v) => { band?.setVolume(id, v); },
  muteFly: (id, v) => { band?.mute(id, v); refreshUI(); },
  soloFly: (id, v) => { band?.solo(id, v); refreshUI(); },
  clearSolo: () => { band?.clearSolo(); refreshUI(); },
  choir: () => flyChoir(),
  loadMidi: () => $('midiInput')?.click(),
  getTempo: () => CONFIG.music.tempo,
  getKey: () => CONFIG.music.key,
  getScale: () => CONFIG.music.scale,
  getReverb: () => CONFIG.music.reverb,
  getPresets: () => presets,
  playPreset: (s) => playPreset(s, { saveFiles: true }),
  composeNow: () => composeNow(),
  drawGraph: (canvasEl, curve, opts) => drawLearningGraph(canvasEl, curve, opts),
  mountBrain: (canvasEl, statsEl) => mountBrainMap(canvasEl, statsEl),
  mountPianoRoll: (canvasEl, buttons) => {
    pianoEditor = mountPianoRoll(canvasEl, buttons, {
      key: CONFIG.music.key,
      scale: CONFIG.music.scale,
      onPlay: (melody) => { if (band) band.playEvents(melody, { flyId: currentFly()?.id, tempo: CONFIG.music.tempo }); },
      onTeach: (melody) => {
        if (!curriculum || !melody.length) return;
        curriculum.teachMelody(currentFly().id, melody);
        hud.toast(`Taught ${melody.length} notes to ${currentFly()?.name}. Stage 5 will use it.`, 'good', 4);
        refreshUI();
      },
    });
  },
  closeCelebration: () => hud.closeCelebration(),
  noop: () => {},
});

$('midiInput')?.addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0];
  if (f) await loadReferenceMidi(f);
  ev.target.value = '';
});

// -------------------------------------------------------------- start ------
async function start(forceFresh = false) {
  if (started) return;
  started = true;
  hud.hideStart();
  hud.setStartStatus('Starting the studio…');
  try {
    await synth.init();
    audioReady = true;
    console.log('[flymusic] audio ready', synth.ctx.sampleRate);
  } catch (err) {
    console.error('[flymusic] audio init failed', err);
    hud.toast('Audio could not start; visuals still work.', 'warn', 6);
  }
  clock.ctx = synth.ctx;
  clock.setBpm(CONFIG.music.tempo);
  clock.onSchedule = (beat, when, info) => {
    if (CONFIG.music.metronome) synth.metronome(info.downbeat, when);
    if (mode === 'generative') scheduleGenerative(beat, when, info);
  };
  clock.onBeat = (beat, info) => handleBeat(beat, info);
  clock.start(synth.ctx);
  hud.setMode(mode);
  hud.setCamera(selectedCamera);

  await initPersistence();
  await loadPresets();
  if (forceFresh) {
    learningState = freshState();
    console.log('[flymusic] fresh requested: beginner band');
  } else {
    await resumeOrFresh();
  }
  makeCurriculum();
  try {
    band = await Band.create({
      config: CONFIG, scene, synth, studio, stations, ukulele,
      onWarn: (msg) => hud.toast(msg, 'warn', 5),
      onLog: (...a) => console.log('[band]', ...a),
    });
    playerId = band.player?.id || band.flies[0]?.id;
    if (band.flies.length) {
      for (const f of band.flies) {
        f.currentStage = learningState.band.find((b) => b.id === f.id)?.currentStage || 1;
        f.setVolume(0.85);
      }
      band.setPlayer(playerId);
      for (const f of band.flies) {
        const saved = learningState.band.find((b) => b.id === f.id)?.brain;
        if (saved) f.restoreBrain(saved);
      }
      band.flies[0].selected = true;
      for (const f of band.flies) if (f.home) f.goToContact(f.home);
    }
  } catch (err) {
    console.error('[flymusic] band load failed', err);
    hud.toast(`Band failed to load: ${err.message}`, 'warn', 8);
  }
  runId = new Date().toISOString().replace(/[:.]/g, '-');
  try {
    const env = await collectEnvironment();
    await files.saveRunInfo({
      runId,
      config: CONFIG,
      env,
      extra: {
        seed: learningState.seed,
        resumed: !forceFresh,
        storage: backendInfo.backend,
        userAgent: navigator.userAgent,
        stage: learningState.stage,
        songs: learningState.songsWritten,
      },
    });
    console.log(`[flymusic] run info saved to runs/${runId}`);
  } catch (err) {
    console.warn('[flymusic] run info failed', err);
  }
  selectedStage = clamp(learningState.stage || 1, 1, 7);
  refreshUI();
  updateChalkboard();
  await refreshFiles();
  setInterval(() => {
    if (started) saveNow('autosave-interval');
  }, (CONFIG.learning.autosaveSeconds || 45) * 1000);
  hud.setStartStatus('Ready.');
  hud.toast('Studio ready. Click a string, or press Practice.', 'good', 4.5);
  console.log(`[flymusic] READY · backend=${backendInfo.backend} · files=${files ? 'ok' : 'none'} · stage=${learningState.stage}`);
}

// ------------------------------------------------------------ generative ---
function scheduleGenerative(beat, when, info) {
  if (!band) return;
  const lead = band.flies.find((f) => f.role === 'lead');
  const strummer = band.flies.find((f) => f.role === 'strummer');
  const bass = band.flies.find((f) => f.role === 'bass');
  const drummer = band.flies.find((f) => f.role === 'drummer');
  const singer = band.flies.find((f) => f.role === 'singer');
  const chords = ['C', 'Am', 'F', 'G'];
  const chord = chords[(generativeBar + (info?.bar || 0)) % chords.length];
  if (info?.downbeat) {
    if (strummer) band.strumChord(strummer, chord, { when });
    if (bass) {
      const shape = CHORD_SHAPES[shapeForChord(chord)];
      const root = shape ? thisUkuleleMidi(shape) : 48;
      synth.bass(root - 24, { when, flyId: bass.id, velocity: 0.55 });
    }
    if (singer) synth.setHum(singer.id, 72, 0.06);
  }
  if (drummer) {
    const b = info?.beatInBar ?? 0;
    if (b === 0 || b === 2) synth.drum('kick', { when, flyId: drummer.id, velocity: b === 0 ? 0.85 : 0.62 });
    if (b === 1 || b === 3) synth.drum('snare', { when, flyId: drummer.id, velocity: 0.66 });
    synth.drum('hat', { when, flyId: drummer.id, velocity: 0.28 });
  }
  if (lead && (info?.beatInBar === 0 || info?.beatInBar === 2 || Math.random() < 0.4)) {
    const pool = scaleNotes(CONFIG.music.key, CONFIG.music.scale, 60, 79);
    const midi = pool[Math.floor(Math.random() * pool.length)] || 72;
    const c = nearestPlayable(midi);
    ukulele.pluck(c.string, c.fret, { when, flyId: lead.id, velocity: 0.5 + Math.random() * 0.25 });
    band._visual(lead, ukulele.getContact(c.string, c.fret), when, 'play');
  }
  if (info?.downbeat) generativeBar++;
}

function thisUkuleleMidi(shape) {
  const fret = shape.frets[1];
  return thisUkuleleMidi2(fret);
}
function thisUkuleleMidi2(fret) {
  return 60 + fret;
}

// ------------------------------------------------------------------ beat ---
function handleBeat(beat, info) {
  beatPulse = 1;
  if (band) {
    for (const f of band.flies) f.onBeat?.(info, time);
    if (mode === 'rhythm' || mode === 'duet') {
      if (info.beat % 4 === 0) {
        rhythmSpawn(info.beat);
        if (mode === 'duet') rhythmSpawn(info.beat + 2);
      }
      drawRhythm();
    }
  }
}

// ------------------------------------------------------------------ loop ---
function updateHud() {
  if (!learningState) return;
  const f = currentStateFly();
  const stage = stageForUI();
  const d = f?.stages?.[stage];
  const progress = Math.max(...learningState.band.map((b) => b.currentStage || 1), 1);
  hud.setNow({
    stage: progress, progress,
    songs: learningState.songsWritten || 0,
    best: learningState.bestScore || 0,
    episodes: learningState.globalEpisode || 0,
  });
  if (d) hud.setGraph(d.curve || [], stage);
}

function frame(nowMs) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (nowMs - lastFrame) / 1000);
  lastFrame = nowMs;
  time += dt;
  beatPulse = Math.max(0, beatPulse - dt * 2.6);
  const focus = band?.player ? {
    pos: band.player.body.pos,
    yaw: band.player.body.yaw,
    pitch: band.player.body.pitch,
  } : null;
  input.cameraYaw = cameras.yawForInput;
  cameras.setFocusYaw(band?.player?.body.yaw || 0);
  cameras.update(dt, focus, { keys });
  if (started && clock.running) clock.update();
  if (band) {
    band.update(dt, time, {
      colliders: studio.colliders, input,
      playerMode: mode === 'free' ? 'free' : mode,
      beatFloat: clock.beatFloat(),
      bands: synth.ready ? synth.bands() : { low: 0, mid: 0, high: 0 },
      spectrum: synth.ready ? synth.spectrumData() : null,
      beatPulse,
    });
    // auto-pluck after click-landing
    if (pendingPlayerContact && band.player?.mode === 'perch' && band.player.perchContact === pendingPlayerContact) {
      if (synth.now <= pendingPlayerTime) {
        band.playContact(band.player, pendingPlayerContact);
        pendingPlayerContact = null;
      } else pendingPlayerContact = null;
    }
    if (autoTrain) {
      autoTimer -= dt;
      if (autoTimer <= 0) {
        autoTimer = 0.7;
        const speed = clamp(CONFIG.learning.trainSpeed || 1, 1, 8);
        let last = null;
        for (let i = 0; i < speed; i++) last = curriculum.practice(currentStateFly(), { stage: stageForUI(), explore: true, simulate: true });
        if (last && Math.random() < 0.22) band.performAttempt(last);
        refreshUI();
        updateChalkboard();
      }
    }
  }
  const spectrum = synth.ready ? synth.spectrumData() : null;
  const waveform = synth.ready ? synth.waveformData() : null;
  const bands = synth.ready ? synth.bands() : { low: 0, mid: 0, high: 0 };
  studio.update(dt, time, {
    bands, beatPulse,
    spectrum, waveform,
    level: synth.ready ? synth.level() : 0,
    notes: band?.noteHistory || [],
    flies: band?.flies?.map((f) => ({ name: f.name, role: f.role, color: f.color, hue: f.hue, level: f.level, muted: f.muted, solo: f.solo })) || [],
    tempo: CONFIG.music.tempo, key: CONFIG.music.key, scale: CONFIG.music.scale,
    beatFloat: clock.beatFloat(), beatInBar: Math.floor(clock.phase()) % CONFIG.music.beatsPerBar,
    beatsPerBar: CONFIG.music.beatsPerBar,
    stage: stageForUI(), stageScore: currentStateFly()?.stages?.[stageForUI()]?.best || 0,
    curve: currentStateFly()?.stages?.[stageForUI()]?.curve || [],
  });
  if (started) {
    if (nowMs - lastHud > 1000 / (CONFIG.ui.hudHz || 12)) {
      lastHud = nowMs;
      updateHud();
    }
    if (nowMs - lastChalk > 1100) {
      lastChalk = nowMs;
      updateChalkboard();
    }
  }
  renderer.render(scene, camera);
}

// early skeleton render (behind the start overlay)
cameras.setMode('wide');
requestAnimationFrame(frame);

// global error surface
window.addEventListener('error', (e) => {
  console.error('[flymusic] error', e.error || e.message);
  if (hud) hud.setStatus(`error: ${e.message}`);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[flymusic] rejection', e.reason);
});

console.log('[flymusic] booted · click to start audio');

// Debug handle used by the performance pass / console experiments.
window.__flymusic = {
  renderer, scene, studio, cameras, synth, clock, ukulele, stations,
  get band() { return band; },
  get state() { return learningState; },
  getState: () => buildCheckpointState(),
  applyState: (s) => {
    if (!s) return false;
    learningState = normalizeState(s);
    applyLoadedConfig(learningState);
    selectedStage = clamp(learningState.stage || 1, 1, 7);
    if (curriculum) {
      curriculum.state = learningState;
      curriculum.contextSong = null;
    }
    if (band) {
      band.cancelPerformance?.();
      for (const f of band.flies) {
        const b = learningState.band.find((x) => x.id === f.id);
        if (b) f.currentStage = b.currentStage;
      }
    }
    refreshUI();
    updateChalkboard();
    console.info(`[flymusic] flypersist resume: stage ${learningState.stage}, episode ${learningState.globalEpisode}`);
    return true;
  },
  saveNow: (reason = 'flypersist') => saveNow(reason),
  setTraining: (v) => { autoTrain = !!v; },
  metrics: () => {
    const s = learningState || {};
    const history = Array.isArray(s.history) ? s.history : [];
    const bandStage = Math.max(1, ...(s.band || []).map((b) => b.currentStage || 1));
    return {
      score: Number(s.bestScore) || 0,
      best: Number(s.bestScore) || 0,
      stage: s.stage || bandStage,
      step: s.globalEpisode || 0,
      episode: s.globalEpisode || 0,
      season: s.season ?? null,
      generation: s.generation ?? null,
      metric: 'score',
      totalSteps: s.globalEpisode || 0,
      config: s.config || CONFIG,
      curves: {
        score: history.slice(-200).map((h) => ({ step: h.episode, value: h.score })),
      },
    };
  },
};
