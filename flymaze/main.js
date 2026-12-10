// flymaze/main.js — boot, input, camera, loop, persistence and UI wiring.
// Everything stateful lives in Simulation; everything visual in MazeView/UI.

import { CONFIG, PRESETS, resolveConfig, dailySeed, configSignature } from './config.js';
import { generateMaze, mazeLayoutJSON } from './world/maze.js';
import { MazeView } from './world/render.js';
import { Simulation } from './sim.js';
import { UI } from './ui.js';
import { statsCSVHeader, statsCSVRow } from './evolution.js';
import { buildPathCanvas } from './pathmap.js';
import { randomSeed } from '../flycore/rng.js';
import { CameraRig } from '../flycore/camera.js';
import { clamp } from '../flycore/math.js';
import {
  IdbAdapter,
  MemoryAdapter,
  CheckpointManager,
  OpfsOutputStore,
  downloadBlob,
  downloadText,
  environmentInfo,
  fnv1a,
} from '../flycore/persistence.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const stage = $('stage');
const eyeCanvas = $('eye');

const SPEEDS = CONFIG.loop.speeds;
let cfg = resolveConfig(
  params.get('preset') || CONFIG.preset,
  params.get('difficulty') ? Number(params.get('difficulty')) : null,
);
// query overrides
const requestedFlies = clamp(Number(params.get('flies')) || CONFIG.fly.count, 1, 100);
cfg.fly.count = requestedFlies;
cfg.evolution.population = requestedFlies;
cfg.mode = params.get('mode') === 'rl' ? 'rl' : params.get('mode') === 'evolution' ? 'evolution' : CONFIG.mode;
const daily = dailySeed();
const dailyKey = params.get('daily') || daily.key;
let seed = params.has('seed') ? Number(params.get('seed')) >>> 0 : dailyKey === daily.key && params.has('daily') ? daily.seed : cfg.seed;
if (params.has('daily')) seed = daily.seed;
cfg.seed = seed >>> 0;

const fresh = params.has('fresh');
let maze = null;
let view = null;
let sim = null;
let ui = null;
let rig = null;
let paused = false;
let speedIdx = 1;
let selected = 0;
let level = 0;
let cameraMode = 'top';
let xray = false;
let playerOn = false;
let bestEscapeEver = Infinity;
let genBusy = false;
let selectedLevelPinned = false;
let runId = '';
let csvText = '';
let lastAutoSave = 0;
let lastEpisodeSave = 0;
let lastBestScore = -Infinity;
let storageMode = 'browser';
let ckpt = null;
let outputs = null;
let booted = false;
let frameCount = 0;
let fpsValue = 0;
let fpsClock = performance.now();
let lastSavedAt = 0;

const keys = new Set();
const pointer = { down: false, x: 0, y: 0, moved: 0 };

// --------------------------------------------------------------- storage ----
function newRunId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${(Math.random() * 46656) | 0}`;
}

async function initStorage() {
  runId = newRunId();
  try {
    ckpt = new CheckpointManager(new IdbAdapter('flymaze', 'checkpoints'), {
      prefix: cfg.persistence.checkpointPrefix,
      keepMilestones: cfg.persistence.keepMilestones || 200,
    });
  } catch (err) {
    storageMode = 'memory';
    ckpt = new CheckpointManager(new MemoryAdapter(), {
      prefix: cfg.persistence.checkpointPrefix,
      keepMilestones: 30,
    });
  }
  try {
    outputs = new OpfsOutputStore(cfg.persistence.outputRoot || 'flymaze');
    await outputs.init();
    if (!outputs.opfs) storageMode = 'memory';
  } catch (err) {
    outputs = new OpfsOutputStore(cfg.persistence.outputRoot || 'flymaze');
    storageMode = 'memory';
  }
}

async function writeRunStart() {
  try {
    await outputs.write(`runs/${runId}/config.json`, JSON.stringify(cfg, null, 2));
    await outputs.write(`runs/${runId}/env.json`, JSON.stringify(environmentInfo(), null, 2));
    await outputs.write(`runs/${runId}/maze-${maze.seed}.json`, JSON.stringify(mazeLayoutJSON(maze), null, 2));
    csvText = statsCSVHeader() + '\n';
    await outputs.write(`runs/${runId}/stats.csv`, csvText);
  } catch (err) {
    console.warn('[flymaze] run outputs unavailable', err);
  }
}

function stripKey(key) {
  const p = cfg.persistence.checkpointPrefix || 'ckpt/';
  return key.startsWith(p) ? key.slice(p.length) : key;
}

function payloadFor(state, reason = 'save') {
  return {
    format: 'flymaze.game/1',
    version: 1,
    app: 'flymaze',
    reason,
    savedAt: new Date().toISOString(),
    runId,
    mazeSeed: maze.seed,
    seed: maze.seed,
    preset: cfg.preset,
    difficulty: cfg.difficulty,
    mode: state.mode || sim.mode,
    cfg,
    signature: configSignature(cfg),
    layoutHash: fnv1a(JSON.stringify(mazeLayoutJSON(maze))),
    state,
    stats: sim ? sim.lastGenStats : null,
    best: sim ? sim.best : null,
    bestEscape: sim ? sim.bestEscape : null,
  };
}

let saveChain = Promise.resolve();
function queueSave(fn) {
  saveChain = saveChain
    .then(fn)
    .catch((err) => {
      console.error('[flymaze] save failed', err);
      if (ui) ui.toast(`Save failed: ${String(err).slice(0, 80)}`, 'warn');
    });
  return saveChain;
}

async function saveCheckpoint(kind, state, reason = 'save', opts = {}) {
  if (!ckpt) return;
  const payload = payloadFor(state, reason);
  await ckpt.save(kind, payload, {
    generation: state.generation,
    episode: state.episodeCounter,
    reason,
    mode: state.mode || sim.mode,
    fitness: state.best?.fitness ?? null,
    escapeTime: state.bestEscape?.time ?? null,
  });
  lastSavedAt = Date.now();
  if (kind === 'latest') lastEpisodeSave = state.episodeCounter;
  if (ui && !opts.silent) {
    const label = kind === 'latest' ? 'latest.ckpt' : `${kind}.ckpt`;
    ui.toast(`Saved ✓ ${label} · gen ${state.generation}`, '');
  }
  console.log(`[flymaze] Saved ✓ ${kind}.ckpt (gen ${state.generation}, episode ${state.episodeCounter})`);
}

async function saveLatestNow(reason = 'manual', silent = false) {
  if (!sim) return;
  await saveCheckpoint('latest', sim.snapshot(), reason, { silent });
}

// --------------------------------------------------------------- outputs ---
function canvasBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

async function writeGenerationOutputs(stats, finishedState) {
  try {
    csvText += statsCSVRow(stats) + '\n';
    await outputs.write(`runs/${runId}/stats.csv`, csvText);
    const blob = await canvasBlob($('curve'));
    if (blob) await outputs.write(`runs/${runId}/fitness-gen_${stats.generation}.png`, blob);
    if (sim.best) {
      await outputs.write(`runs/${runId}/best-brain.json`, JSON.stringify(sim.best, null, 2));
    }
    if (finishedState.bestEscape) {
      const be = finishedState.bestEscape;
      const meta = {
        fly: be.fly,
        time: be.time,
        generation: stats.generation,
        seed: maze.seed,
        mode: sim.mode,
        preset: cfg.preset,
        genes: be.genes,
        tag: 'escape',
        at: new Date().toISOString(),
      };
      await writePathFiles(be.frames, meta, 'escape');
      await outputs.write(
        `runs/${runId}/best-escape-gen_${stats.generation}.json`,
        JSON.stringify(
          {
            format: 'flymaze.replay/1',
            seed: maze.seed,
            maze: mazeLayoutJSON(maze),
            start: maze.start.cell,
            starts: (maze.starts || []).map((s) => s.cell),
            exit: maze.exit.cell,
            generation: stats.generation,
            fly: be.fly,
            time: be.time,
            genes: be.genes,
            frames: be.frames,
          },
          null,
          2,
        ),
      );
    }
    saveSharedMemory();
    await saveMemoryOutput();
    if (stats.escaped > 0 && stats.bestTime != null) {
      addLeaderboard({
        name: `gen ${stats.generation}`,
        time: stats.bestTime,
        generation: stats.generation,
        fly: finishedState.bestEscape?.fly ?? 0,
      });
    }
    await refreshFiles();
  } catch (err) {
    console.warn('[flymaze] output write failed', err);
  }
}

// ----------------------------------------------------------- leaderboard -----
const LB_KEY = 'flymaze.leaderboard.v1';
function readLeaderboard() {
  try {
    const raw = localStorage.getItem(LB_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
function writeLeaderboard(arr) {
  try {
    localStorage.setItem(LB_KEY, JSON.stringify(arr.slice(0, 60)));
  } catch {
    /* storage optional */
  }
}
function addLeaderboard(rec) {
  const arr = readLeaderboard();
  const key = `${maze.seed}-${rec.generation}-${rec.time}`;
  if (arr.some((r) => r.key === key)) return;
  arr.push({ ...rec, key, seed: maze.seed, date: dailyKey, mode: sim?.mode || cfg.mode, at: Date.now() });
  arr.sort((a, b) => a.time - b.time);
  writeLeaderboard(arr);
  renderLeaderboard();
}
function renderLeaderboard() {
  const all = readLeaderboard();
  const mine = all.filter((r) => r.seed === maze.seed);
  const list = (mine.length ? mine : all).slice(0, 6);
  ui.setLeaderboard(list);
  ui.setDailyKey(dailyKey);
}

// ------------------------------------------------------------ path maps -----
let lastPathMap = null;

function buildPathMeta(fly, tag = 'escape') {
  return {
    fly: fly?.id ?? selected,
    time: fly?.escapeTime ?? null,
    generation: sim?.generation ?? 0,
    seed: maze?.seed,
    mode: sim?.mode || cfg.mode,
    preset: cfg.preset,
    tag,
    genes: fly?.genes || null,
    at: new Date().toISOString(),
  };
}

async function writePathFiles(frames, meta, tag = 'path') {
  if (!outputs || !frames?.length) return null;
  const canvas = buildPathCanvas(maze, frames, meta);
  const blob = await canvasBlob(canvas);
  const stamp = Date.now();
  const base = `paths/seed-${maze.seed}-gen-${meta.generation ?? 0}-fly-${String((meta.fly ?? 0) + 1).padStart(2, '0')}-${tag}-${stamp}`;
  if (blob) await outputs.write(`${base}.png`, blob);
  await outputs.write(
    `${base}.json`,
    JSON.stringify({ format: 'flymaze.path/1', ...meta, maze: mazeLayoutJSON(maze), frames }, null, 2),
  );
  lastPathMap = { blob, base };
  return { base, blob };
}

async function savePathForFly(fly, tag = 'escape', quiet = false) {
  if (!fly?.trail?.length) return;
  try {
    const meta = buildPathMeta(fly, tag);
    const res = await writePathFiles(fly.trail.slice(), meta, tag);
    await refreshFiles();
    if (!quiet && res && ui) {
      ui.toast(
        `Saved path map &#10003; ${res.base.replace(/^paths\//, '')} <span style="opacity:.65">(PNG + JSON)</span>`,
        'gold',
      );
    }
  } catch (err) {
    console.warn('[flymaze] path save failed', err);
    if (ui) ui.toast('Could not save that path map.', 'warn');
  }
}

async function saveSelectedPath() {
  const f = sim?.flies[selected];
  if (!f) return;
  await savePathForFly(f, `manual-${Date.now()}`);
}

// --------------------------------------------------------------- memory -----
const MEM_KEY = 'flymaze.memory.v1';
function memoryRecord() {
  return {
    seed: maze.seed,
    layout: fnv1a(JSON.stringify(mazeLayoutJSON(maze))),
    length: sim.danger.length,
    danger: Array.from(sim.danger, (v) => +v.toFixed(3)),
    generation: sim.generation,
    updatedAt: new Date().toISOString(),
  };
}

function saveSharedMemory() {
  if (!cfg.memory?.persist || !sim || !maze) return 0;
  try {
    const rec = memoryRecord();
    localStorage.setItem(MEM_KEY, JSON.stringify(rec));
    return rec.danger.filter((v) => v > 0.02).length;
  } catch {
    return 0;
  }
}

function loadSharedMemory() {
  if (!cfg.memory?.persist || !sim) return 0;
  try {
    const raw = localStorage.getItem(MEM_KEY);
    if (!raw) return 0;
    const rec = JSON.parse(raw);
    if (!rec || rec.seed !== maze.seed) return 0;
    if (rec.layout && rec.layout !== fnv1a(JSON.stringify(mazeLayoutJSON(maze)))) return 0;
    if (!Array.isArray(rec.danger) || rec.danger.length !== sim.danger.length) return 0;
    let count = 0;
    for (let i = 0; i < sim.danger.length; i++) {
      const v = rec.danger[i] || 0;
      if (v > sim.danger[i]) sim.danger[i] = v;
      if (v > 0.02) count++;
    }
    sim.markDeadEnds();
    return count;
  } catch {
    return 0;
  }
}

async function saveMemoryOutput() {
  if (!outputs || !sim) return;
  try {
    await outputs.write(`memory/seed-${maze.seed}.json`, JSON.stringify(memoryRecord(), null, 2));
  } catch {
    /* optional */
  }
}

// --------------------------------------------------------------- boot -------
async function loadCheckpointEnvelope() {
  if (!ckpt) return null;
  const requested = sessionStorage.getItem('flymaze.loadKey');
  if (requested) {
    sessionStorage.removeItem('flymaze.loadKey');
    const env = await ckpt.load(stripKey(requested));
    if (env) return { env, requested: true, key: requested };
  }
  if (!fresh && cfg.persistence.autoResume) {
    const env = await ckpt.latest();
    if (env) return { env, requested: false, key: 'latest' };
  }
  return null;
}

async function boot() {
  ui = new UI(cfg, onAction);
  ui.bootNote('finding checkpoints');
  ui.setFlyCount(cfg.fly.count);
  ui.setWind(cfg.experiments.windScale);
  for (const [k, v] of Object.entries(cfg.experiments)) {
    if (typeof v === 'boolean') ui.setExperiment(k, v);
  }
  await initStorage();
  ui.bootNote('reading latest.ckpt');
  const loaded = await loadCheckpointEnvelope();

  let resumeState = null;
  let resumeMeta = null;
  if (loaded) {
    const p = loaded.env.payload;
    if (p && p.state && Array.isArray(p.state.flies) && p.state.flies.length >= 1) {
      cfg = p.cfg || cfg;
      // never trust a checkpoint to break the current hard bounds
      cfg.fly.count = clamp(p.state.flies.length, 1, 100);
      cfg.evolution.population = cfg.fly.count;
      cfg.mode = p.state.mode || p.mode || cfg.mode;
      cfg.seed = p.mazeSeed ?? p.seed ?? cfg.seed;
      cfg.experiments = { ...CONFIG.experiments, ...(cfg.experiments || {}) };
      cfg.persistence = { ...CONFIG.persistence, ...(cfg.persistence || {}) };
      cfg.memory = { ...CONFIG.memory, ...(cfg.memory || {}) };
      seed = cfg.seed >>> 0;
      resumeState = p.state;
      resumeMeta = {
        key: loaded.key,
        generation: p.state.generation,
        savedAt: loaded.env.savedAt,
        mode: cfg.mode,
      };
    } else {
      ui.toast('Checkpoint was unreadable — starting a fresh maze.', 'warn');
    }
  }

  ui.bootNote('building the maze');
  maze = generateMaze(cfg);
  cfg.seed = maze.seed;
  ui.setMaze(maze);
  ui.bootNote('loading the fly mesh');
  view = new MazeView(stage, maze, cfg);
  view.createEyeView(eyeCanvas);
  await view.ready;
  ui.bootNote('waking the colony');

  const mode = resumeState?.mode || cfg.mode;
  sim = new Simulation(maze, cfg, { resume: resumeState, mode });
  if (resumeState && resumeState.generationOver) {
    // a milestone saved at the end of a generation: continue with the next one
    sim.advanceGeneration();
  }
  wireSim(sim);
  selected = 0;
  level = maze.start.level;
  bestEscapeEver = sim.bestEscape?.time ?? Infinity;
  if (sim.best?.fitness > lastBestScore) lastBestScore = sim.best.fitness;
  lastEpisodeSave = sim.episodeCounter;
  cfg.memory = { ...CONFIG.memory, ...(cfg.memory || {}) };
  const memoryCount = loadSharedMemory();
  ui.setMemoryPersist(!!cfg.memory.persist);

  ui.setSim(sim);
  ui.setSelected(selected);
  ui.setLevel(level);
  view.setSelectedFly(selected);
  ui.setSpeed(1);
  ui.setPaused(false);
  ui.setNote(
    storageMode === 'browser'
      ? 'Checkpoints: IndexedDB · path maps: browser file system · autosave every 50 episodes · Ctrl+S saves now.'
      : 'Storage fallback active (memory only in this browser). Downloads still work.',
  );
  if (memoryCount) {
    ui.toast(`Shared pheromone memory loaded: ${memoryCount} marked cells for this tower.`, 'gold');
  }
  renderLeaderboard();

  rig = new CameraRig(view.camera, stage, {
    distance: cfg.camera.followDistance,
    minDist: cfg.camera.followMin,
    maxDist: cfg.camera.followMax,
  });
  rig.collide = null;
  const center = { x: maze.worldSize.w / 2, y: 0, z: maze.worldSize.d / 2 };
  topCenter = center;
  rig.setTop(center, Math.max(maze.worldSize.w, maze.worldSize.d) * 0.95);
  fitTopCamera();
  setCamera('top', true);

  await writeRunStart();
  await refreshFiles();
  ui.setBooted();
  booted = true;

  if (resumeState && resumeMeta) {
    const msg = `Loaded ${resumeMeta.key.replace(/^ckpt\//, '')}.ckpt · gen ${resumeMeta.generation} · ${resumeMeta.mode}`;    console.info(`[flymaze] ${msg} (saved ${resumeMeta.savedAt})`);
    ui.toast(`${msg}. Continuing.`, 'gold');
  } else if (fresh) {
    ui.toast('Fresh colony. Checkpoints and milestones are still available under Files.', '');
  } else {
    ui.toast('New maze. The colony starts clueless — give it a few generations.', '');
  }
  requestAnimationFrame(frame);
}

function wireSim(s) {
  s.onEscape = (fly) => {
    if (!Number.isFinite(fly.escapeTime)) return;
    if (fly.escapeTime < bestEscapeEver) {
      bestEscapeEver = fly.escapeTime;
      queueSave(() => savePathForFly(fly, 'record', true));
      queueSave(() => saveCheckpoint('best', s.snapshot(), 'record', { silent: true }));
      saveSharedMemory();
      ui.toast(
        `New record: fly ${String(fly.id + 1).padStart(2, '0')} escaped in ${fly.escapeTime.toFixed(1)}s (gen ${s.generation}). Path saved.`,
        'gold',
      );
    }
  };
}

// --------------------------------------------------------------- actions ----
function onAction(action, payload) {
  switch (action) {
    case 'togglePause': {
      paused = !paused;
      ui.setPaused(paused);
      break;
    }
    case 'speed':
      speedIdx = clamp(payload, 0, SPEEDS.length - 1);
      ui.setSpeed(speedIdx);
      break;
    case 'camera':
      setCamera(payload);
      break;
    case 'zoom':
      rig.zoom(payload * 0.09);
      break;
    case 'heat':
      ui.setHeat(payload);
      break;
    case 'xray':
      xray = payload;
      ui.setXray(xray);
      view.setView(cameraMode, level, xray);
      break;
    case 'level': {
      level = clamp(payload, 0, maze.levels - 1);
      selectedLevelPinned = true;
      ui.setLevel(level);
      if (cameraMode === 'top') view.setView('top', level, xray);
      break;
    }
    case 'followSelected':
      setCamera('follow');
      break;
    case 'possessSelected':
      togglePlayer();
      break;
    case 'nextGen':
      if (!sim.generationOver) sim.forceEnd('manual');
      handleGenerationEnd(true);
      break;
    case 'replayBest': {
      const be = sim.bestEscape;
      if (!be || !be.frames?.length) {
        ui.toast('No recorded escape yet. The best escape is saved after a fly reaches the window.', 'warn');
        return;
      }
      view.playGhost(be.frames);
      ui.toast(`Replaying the best escape: ${be.time.toFixed(1)}s, generation ${be.generation}.`, 'gold');
      break;
    }
    case 'daily':
      navigate({ preset: cfg.preset, seed: daily.seed, daily: daily.key, mode: cfg.mode, flies: cfg.fly.count, fresh: 1 });
      break;
    case 'newSeed':
      navigate({ preset: cfg.preset, seed: randomSeed(), mode: cfg.mode, flies: cfg.fly.count, fresh: 1 });
      break;
    case 'preset':
      navigate({
        preset: payload,
        seed: PRESETS[payload]?.seed ?? randomSeed(),
        mode: cfg.mode,
        flies: cfg.fly.count,
        fresh: 1,
      });
      break;
    case 'flies':
      navigate({
        preset: cfg.preset,
        seed: maze.seed,
        mode: cfg.mode,
        flies: clamp(payload, 5, 100),
        fresh: 1,
      });
      break;
    case 'mode':
      switchMode(payload);
      break;
    case 'experiment':
      cfg.experiments[payload.name] = payload.value;
      ui.toast(`${payload.name} ${payload.value ? 'on' : 'off'} for the next decision.`, '');
      break;
    case 'wind':
      cfg.experiments.windScale = payload;
      break;
    case 'savePath':
      queueSave(() => saveSelectedPath());
      break;
    case 'memoryPersist':
      cfg.memory.persist = !!payload;
      if (payload) {
        const n = loadSharedMemory();
        saveSharedMemory();
        ui.toast(n ? `Memory on. Loaded ${n} marked cells.` : 'Memory on. New marks will persist with this tower.', 'gold');
      } else {
        ui.toast('Shared memory off. Checkpoints still contain their own danger map.', '');
      }
      break;
    case 'saveNow':
      if (sim) {
        queueSave(async () => {
          await saveLatestNow('manual');
          if (sim.best) await saveCheckpoint('best', sim.snapshot(), 'manual-best', { silent: true });
          saveSharedMemory();
          await saveMemoryOutput();
          await saveSelectedPath();
          ui.toast('Saved ✓ checkpoint, memory and path map', 'gold');
        });
      }
      break;
    case 'refreshFiles':
      refreshFiles();
      break;
    case 'resetBeginner':
      resetBeginner();
      break;
    case 'loadCkpt':
      sessionStorage.setItem('flymaze.loadKey', payload);
      location.reload();
      break;
    case 'downloadCkpt':
      downloadCheckpoint(payload);
      break;
    case 'deleteCkpt':
      deleteCheckpoint(payload);
      break;
    case 'downloadOut':
      downloadOutput(payload);
      break;
    case 'deleteOut':
      deleteOutput(payload);
      break;
    default:
      break;
  }
}

function navigate(opts) {
  const url = new URL(location.href);
  for (const k of ['seed', 'preset', 'difficulty', 'flies', 'mode', 'daily', 'fresh']) url.searchParams.delete(k);
  for (const [k, v] of Object.entries(opts)) {
    if (v !== undefined && v !== null && v !== false) url.searchParams.set(k, String(v));
  }
  location.href = url.toString();
}

async function switchMode(mode) {
  if (mode === sim.mode) return;
  cfg.mode = mode;
  sim = new Simulation(maze, cfg, { mode });
  wireSim(sim);
  selected = 0;
  bestEscapeEver = sim.bestEscape?.time ?? Infinity;
  ui.setSim(sim);
  ui.setSelected(0);
  ui.setMode(mode);
  setCamera('follow', true);
  ui.toast(mode === 'rl' ? 'Switched to a shared REINFORCE policy.' : 'Switched to per-fly evolution.', 'gold');
}

function resetBeginner() {
  const ok = window.confirm(
    'Start over from generation 0? latest.ckpt will be cleared. Milestones and best.ckpt stay in the Files panel.',
  );
  if (!ok) return;
  queueSave(async () => {
    try {
      await ckpt.clearLatest();
    } catch (err) {
      console.warn(err);
    }
    sessionStorage.removeItem('flymaze.loadKey');
    navigate({
      preset: cfg.preset,
      seed: maze.seed,
      mode: cfg.mode,
      flies: cfg.fly.count,
      fresh: 1,
    });
  });
}

// --------------------------------------------------------------- cameras ----
function setCamera(mode, force = false) {
  cameraMode = mode;
  selectedLevelPinned = false;
  view.setView(mode, level, xray);
  rig.setMode(mode);
  view.camera.fov = mode === 'first' ? 96 : cfg.camera.fov;
  view.camera.updateProjectionMatrix();
  document.querySelectorAll('[data-camera]').forEach((b) => {
    b.classList.toggle('active', b.dataset.camera === mode);
  });
  if (mode === 'free') {
    // put the free camera somewhere useful, not at the origin
    const c = maze.exit.pos;
    rig.freePos.set(c.x - 8, c.y + 5, c.z + 8);
    rig.freeYaw = Math.atan2(c.x - rig.freePos.x, c.z - rig.freePos.z);
    rig.freePitch = -0.25;
  }
  if (mode === 'top') {
    fitTopCamera();
    view.setView('top', level, xray);
  }
  if (force) camSnap = true;
}
let camSnap = true;
let topCenter = null;

function fitTopCamera() {
  if (!rig || !maze || !view) return;
  const aspect = Math.max(0.25, view.camera.aspect || 1);
  const fov = (view.camera.fov * Math.PI) / 180;
  const tan = Math.tan(fov / 2);
  const hW = (maze.worldSize.w * 1.14) / (2 * tan * aspect);
  const hD = (maze.worldSize.d * 1.14) / (2 * tan);
  rig.setTop(topCenter || { x: maze.worldSize.w / 2, y: 0, z: maze.worldSize.d / 2 }, Math.max(hW, hD));
}

function togglePlayer() {
  playerOn = !playerOn;
  sim.setPlayer(selected, playerOn);
  ui.setSelected(selected);
  if (playerOn) {
    setCamera('follow');
    ui.toast(
      `You are fly ${String(selected + 1).padStart(2, '0')}. W thrust · S brake · A/D yaw · arrows pitch · Shift boost · drag to steer · P/Esc to leave.`,
      'gold',
    );
  } else {
    ui.toast('Autopilot restored for this fly.');
  }
}

// ------------------------------------------------------------------ loop ----
let last = performance.now();
let accumulator = 0;

function frame(now) {
  if (!booted) return;
  requestAnimationFrame(frame);
  const dtRaw = Math.min(0.06, (now - last) / 1000);
  last = now;
  const dt = dtRaw;
  frameCount++;
  if (now - fpsClock > 1000) {
    fpsValue = Math.round((frameCount * 1000) / (now - fpsClock));
    frameCount = 0;
    fpsClock = now;
  }

  if (!paused && sim && !genBusy) {
    accumulator += dt * SPEEDS[speedIdx];
    const maxSteps = cfg.loop.maxStepsPerFrame || 14;
    let steps = 0;
    const DT = cfg.loop.dt;
    while (accumulator >= DT && steps < maxSteps) {
      sim.step(DT);
      steps++;
      accumulator -= DT;
      if (sim.generationOver) break;
    }
    if (steps >= maxSteps) accumulator = Math.min(accumulator, DT);
    drainEvents();

    if (sim.generationOver) handleGenerationEnd();
  }

  if (sim) {
    const focus = sim.flies[selected];
    if (focus) {
      if (cameraMode !== 'free' && !selectedLevelPinned) {
        const flyLevel = maze.cellAt(focus.body.pos.x, focus.body.pos.y, focus.body.pos.z).l;
        if (flyLevel !== level) {
          level = flyLevel;
          ui.setLevel(level);
        }
      }
      view.setView(cameraMode, level, xray);
      if (camSnap) {
        rig.smoothPos.set(focus.body.pos.x, focus.body.pos.y + 2, focus.body.pos.z + 3);
        rig.smoothTarget.set(focus.body.pos.x, focus.body.pos.y, focus.body.pos.z);
        rig.orbitYaw = 0;
        rig.followYaw = focus.body.yaw;
        camSnap = false;
      }
      rig.update(dt, focus.body, {
        keys,
        boost: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      });
    }
    if (selected !== lastSelectedRendered) {
      lastSelectedRendered = selected;
      view.setSelectedFly(selected);
    }
    view.setFlies(sim.flies);
    view.update(sim, dt);
    if (cameraMode === 'first') {
      for (let i = 0; i < sim.flies.length; i++) view.setHiddenFly(i, i === selected);
    } else {
      for (let i = 0; i < sim.flies.length; i++) view.setHiddenFly(i, false);
    }
    view.render();

    // true compound-eye view, followed fly only, throttled
    if (focus && now - lastEye > 1000 / cfg.camera.eyeHz) {
      lastEye = now;
      view.renderEye(focus.body);
    }

    if (now - lastUi > 90) {
      lastUi = now;
      ui.updateTicker({
        selected,
        level,
        paused,
        speedIdx,
        mode: sim.mode,
      });
      ui.setSelected(selected);
    }
  }
}
let lastUi = 0;
let lastEye = 0;
let lastSelectedRendered = -1;

function drainEvents() {
  const events = sim.drainEvents();
  for (const ev of events) {
    if (ev.type === 'escape') {
      ui.addRecentEscape(ev);
    } else if (ev.type === 'switch') {
      ui.toast(`Switch ${ev.switch + 1} pressed by fly ${String(ev.fly + 1).padStart(2, '0')} - a door opened.`, 'gold');
    } else if (ev.type === 'hub') {
      ui.toast(
        `Fly ${String(ev.fly + 1).padStart(2, '0')} reached the middle! ${ev.count}/4 gathered${ev.count === 1 ? ' - exit odour unlocked' : ''}. Reward +260.`,
        'gold',
      );
    }
  }
}

function handleGenerationEnd(force = false) {
  if (!sim || genBusy) return;
  if (!sim.generationOver) return;
  genBusy = true;
  const stats = sim.lastGenStats;
  const finished = sim.snapshot();
  const finishedBest = sim.best;
  const finishedEscape = sim.bestEscape;
  if (stats) {
    ui.toast(
      `Generation ${stats.generation} done · ${stats.escaped}/${stats.population} escaped · best ${stats.bestTime ? stats.bestTime.toFixed(1) + 's' : '—'}`,
      stats.escaped ? 'gold' : '',
    );
  }
  if (finishedEscape && finishedEscape.time < bestEscapeEver) bestEscapeEver = finishedEscape.time;

  if (cfg.evolution.autoAdvance || force) {
    sim.advanceGeneration();
    accumulator = 0;
  } else {
    paused = true;
    ui.setPaused(true);
    ui.toast('Generation held. Press “Next generation” to breed.', '');
  }

  queueSave(async () => {
    try {
      if (stats) await writeGenerationOutputs(stats, finished);
      if (stats) {
        await saveCheckpoint(`gen_${stats.generation}`, finished, 'milestone', { silent: true });
      }
      if (finishedBest && finishedBest.fitness > lastBestScore) {
        lastBestScore = finishedBest.fitness;
        await saveCheckpoint('best', finished, 'best', { silent: true });
      }
      await saveCheckpoint('latest', sim.snapshot(), 'generation', { silent: true });
      saveSharedMemory();
      await saveMemoryOutput();
      await refreshFiles();
      ui.toast('Saved ✓ checkpoint, memory & path outputs', 'gold');
    } finally {
      genBusy = false;
    }
  });
}

// --------------------------------------------------------------- files ------
async function refreshFiles() {
  if (!ckpt || !outputs || !ui) return;
  try {
    const list = await ckpt.list();
    const out = await outputs.list();
    ui.refreshFiles(
      list.map((c) => ({ key: c.key, name: c.name, savedAt: c.savedAt, meta: c.meta, size: c.size })),
      out
        .filter((p) => p.startsWith('runs/') || p.startsWith('paths/') || p.startsWith('memory/'))
        .map((p) => ({ path: p })),
    );
  } catch (err) {
    console.warn('[flymaze] files refresh failed', err);
  }
}

async function downloadCheckpoint(key) {
  try {
    const env = await ckpt.adapter.get(key);
    if (!env) throw new Error('checkpoint not found');
    downloadText(key.replace(/[\\/]/g, '_') + '.json', JSON.stringify(env, null, 2));
    ui.toast('Checkpoint download started.');
  } catch (err) {
    ui.toast('Could not download that checkpoint.', 'warn');
  }
}

async function deleteCheckpoint(key) {
  try {
    await ckpt.adapter.delete(key);
    await refreshFiles();
    ui.toast(`Deleted ${key}.`, '');
  } catch (err) {
    ui.toast('Could not delete that checkpoint.', 'warn');
  }
}

async function downloadOutput(path) {
  try {
    const blob = await outputs.blob(path);
    if (!blob) throw new Error('not found');
    downloadBlob(path.split('/').pop(), blob);
    ui.toast('Output download started.');
  } catch (err) {
    ui.toast('Could not download that output.', 'warn');
  }
}

async function deleteOutput(path) {
  try {
    await outputs.delete(path);
    await refreshFiles();
    ui.toast('Output deleted.');
  } catch (err) {
    ui.toast('Could not delete that output.', 'warn');
  }
}

// --------------------------------------------------------------- inputs -----
window.addEventListener('keydown', (e) => {
  if (e.repeat) {
    if (playerOn) sim?.setPlayerKey(e.code, true);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (sim) queueSave(async () => { await saveLatestNow('ctrl-s'); ui.toast('Saved ✓ latest', 'gold'); });
    return;
  }
  if (e.code === 'Space' && !playerOn) {
    e.preventDefault();
    onAction('togglePause');
    return;
  }
  if (playerOn) {
    sim?.setPlayerKey(e.code, true);
    if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      togglePlayer();
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') sim.player.boost = true;
    return;
  }
  keys.add(e.code);
  if (e.code === 'KeyC') setCamera(cameraMode === 'follow' ? 'free' : 'follow');
  else if (e.code === 'KeyT') setCamera('top');
  else if (e.code === 'KeyV') setCamera('first');
  else if (e.code === 'KeyF') setCamera('follow');
  else if (e.code === 'KeyP') togglePlayer();
  else if (e.code === 'BracketLeft') selectFly((selected - 1 + sim.flies.length) % sim.flies.length);
  else if (e.code === 'BracketRight') selectFly((selected + 1) % sim.flies.length);
  else if (/^Digit[1-5]$/.test(e.code)) {
    const l = Number(e.code.slice(5)) - 1;
    if (l < maze.levels) onAction('level', l);
  } else if (e.code === 'KeyR') onAction('replayBest');
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  sim?.setPlayerKey(e.code, false);
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') sim.player.boost = false;
});
window.addEventListener('blur', () => {
  keys.clear();
  sim?.player.keys.clear();
});

function selectFly(i) {
  selected = clamp(i, 0, sim.flies.length - 1);
  ui.setSelected(selected);
  view?.setSelectedFly(selected);
  const f = sim.flies[selected];
  if (f) {
    const l = maze.cellAt(f.body.pos.x, f.body.pos.y, f.body.pos.z).l;
    level = l;
    ui.setLevel(level);
  }
  if (sim.player.enabled) sim.setPlayer(selected, true);
}

if (stage) {
  stage.addEventListener('pointerdown', (e) => {
    pointer.down = true;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.moved = 0;
    stage.setPointerCapture?.(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointer.down) return;
    const dx = e.clientX - pointer.x;
    const dy = e.clientY - pointer.y;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.moved += Math.abs(dx) + Math.abs(dy);
    if (playerOn) sim?.steerPlayer(dx, dy);
    else rig?.orbit(dx, dy);
  });
  stage.addEventListener('pointerup', (e) => {
    pointer.down = false;
    if (pointer.moved < 5 && !playerOn) {
      const i = view?.pickFly(e.clientX, e.clientY);
      if (i >= 0) selectFly(i);
    }
  });
  stage.addEventListener('pointercancel', () => {
    pointer.down = false;
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      rig?.zoom(e.deltaY * 0.0012);
    },
    { passive: false },
  );
}

let resizeTimer = 0;
const ro = new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    view?.resize();
    if (cameraMode === 'top') fitTopCamera();
    ui?.drawHexOverlay();
  }, 80);
});
if (stage) ro.observe(stage);

// --------------------------------------------------------------- autosave ---
setInterval(() => {
  if (!sim || genBusy || !cfg.persistence.enabled) return;
  const now = Date.now();
  const dueTime = now - lastAutoSave > (cfg.persistence.autosaveSeconds || 30) * 1000;
  const dueEpisodes = sim.episodeCounter - lastEpisodeSave >= (cfg.persistence.saveEveryEpisodes || 50);
  if (dueTime || dueEpisodes) {
    lastAutoSave = now;
    queueSave(async () => {
      await saveCheckpoint('latest', sim.snapshot(), dueEpisodes ? 'episode-interval' : 'autosave', { silent: false });
      await refreshFiles();
    });
  }
}, 2000);

function saveOnExit() {
  if (!sim || !ckpt) return;
  saveSharedMemory();
  try {
    saveCheckpoint('latest', sim.snapshot(), 'exit', { silent: true });
  } catch (err) {
    console.warn(err);
  }
}
window.addEventListener('pagehide', saveOnExit);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveOnExit();
});

boot().catch((err) => {
  console.error('[flymaze] boot failed', err);
  const note = $('bootNote');
  if (note) note.textContent = `could not start: ${String(err.message || err)}`;
  const bootEl = $('boot');
  if (bootEl) bootEl.querySelector('b').textContent = 'The colony could not wake up.';
});

// Debug/test surface (used by the browser smoke test).
window.__flymaze = {
  get sim() {
    return sim;
  },
  get maze() {
    return maze;
  },
  get view() {
    return view;
  },
  get cfg() {
    return cfg;
  },
  get ui() {
    return ui;
  },
  get paused() {
    return paused;
  },
  setPaused: (v) => onAction('togglePause'),
  saveNow: () => saveLatestNow('debug'),
  get lastSavedAt() {
    return lastSavedAt;
  },
  applyState: (state) => {
    if (!state?.snapshot) return false;
    try {
      sim.restore(state.snapshot);
      paused = false;
      if (ui?.toast) ui.toast(`Resumed checkpoint · generation ${sim.generation}`, '');
      if (typeof refreshFiles === 'function') refreshFiles();
      console.info(`[flymaze] flypersist restore: generation ${sim.generation}, episode ${sim.episodeCounter}`);
      return true;
    } catch (err) {
      console.warn('[flymaze] restore failed', err);
      return false;
    }
  },
  setPausedFlag: (v) => {
    paused = !!v;
    if (ui?.toast) ui.toast(paused ? 'Training paused' : 'Training resumed', '');
  },
  metrics: () => {
    const h = sim.history || [];
    const best = sim.best?.fitness ?? (h.length ? Math.max(...h.map((x) => x.bestFitness || 0)) : 0);
    return {
      score: Number(best) || 0,
      best: Number(best) || 0,
      stage: sim.generation,
      step: sim.episodeCounter,
      episode: sim.generation,
      generation: sim.generation,
      metric: 'fitness',
      totalSteps: sim.episodeCounter,
      config: { preset: cfg.preset, mode: sim.mode, seed: maze.seed, flies: cfg.flies?.count ?? 4 },
      curves: {
        fitness: h.slice(-120).map((x) => ({ step: x.generation, value: x.bestFitness })),
        success: h.slice(-120).map((x) => ({ step: x.generation, value: x.successRate })),
      },
    };
  },
  step: (n = 1) => {
    for (let i = 0; i < n; i++) sim.step(cfg.loop.dt);
    drainEvents();
  },
  advance: () => handleGenerationEnd(true),
  inspect: () => ({ generation: sim.generation, files: ui.files, fps: fpsValue, storageMode }),
};
