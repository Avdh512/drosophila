// flycolony/main.js — boots the viewer, wires the UI, runs the sim at 1–100×,
// trains the shared policy live in the tab, saves checkpoints and lets you take
// control of a hero fly with flycore's continuous flight model.

import { resolveConfig, stageByKey } from './config.js';
import { Simulation } from './sim/sim.js';
import { createStore, verifyEnvelope } from './sim/persist.js';
import { ColonyViewer } from './viewer/scene.js';
import { FlatViewer } from './viewer/flat.js';
import { HUD } from './ui/hud.js';
import { randomSeed } from '../flycore/rng.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const MODE_LABEL = { god: 'god view', zone: 'zone view', follow: 'follow', eye: 'fly eye', ant: 'ant farm', flat: '2D map' };

let cfg;
let sim;
let viewer;
let flatViewer = null;
let mapMode = false;
let autoFlatDone = false;
let hud;
let store;
let storeMode = 'memory';
let paused = false;
let speed = Number(params.get('speed') || 1);
let selectedId = null;
let activeTool = null;
let manualActive = false;
let lastUI = 0;
let lastSave = 0;
let lastSavedAt = null;
let lastLod = 0;
let perfClock = 0;
let perfFrames = 0;
let perfAccum = 0;
let slowChecks = 0;
let lastMilestoneSave = 0;
let lastStatsSnap = 0;
let lastRoleScan = 0;
let simAcc = 0;
let eventSeen = 0;
let booted = false;
let keys = new Set();
let bestScore = -Infinity;
let saving = false;

boot().catch((err) => {
  console.error(err);
  const txt = $('loadingText');
  if (txt) txt.textContent = `could not start: ${err.message}`;
  const load = $('loading');
  if (load) load.classList.add('gone');
});

async function boot() {
  const stage = Number(params.get('stage') || 5);
  const seedParam = params.get('seed');
  cfg = resolveConfig(params.get('preset') || 'colony', stage, seedParam ? { seed: Number(seedParam) } : {});
  cfg.rl.liveTraining = true;
  sim = new Simulation(cfg, { training: false, record: true });
  sim.useBasePolicy = true;
  sim.deterministic = false;

  setLoading('opening the checkpoint drawer…');
  const created = await createStore();
  store = created.store;
  storeMode = created.mode;

  const fresh = params.get('fresh') === '1';
  if (!fresh && cfg.persistence.autoResume) {
    let env = params.get('checkpoint') ? await store.load(params.get('checkpoint')) : await store.latest();
    if (env && (env.meta?.population ?? 1) <= 0) env = null;
    // Version gate: a checkpoint from an older sim can encode a collapsed
    // policy and a famine-struck colony. Loading it is how the live page ended
    // up with every fly huddled at the nest. Start clean instead.
    if (env && env.payload?.version !== cfg.version) {
      console.info(`[flycolony] ignoring ${env.name || 'checkpoint'} from version ${env.payload?.version || 'unknown'} (want ${cfg.version})`);
      env = null;
    }
    if (env && checkpointLooksDead(env)) {
      console.info(`[flycolony] ignoring ${env.name || 'checkpoint'}: the colony is down to a handful of flies with no brood`);
      env = null;
    }
    if (!env && storeMode !== 'server') {
      // static hosting (GitHub Pages): no server API, so bootstrap from the
      // committed sample checkpoint over HTTP, then save to IndexedDB.
      try {
        const res = await fetch('./checkpoints/sample-colony.json', { cache: 'no-store' });
        if (res.ok) {
          const candidate = await res.json();
          if (verifyEnvelope(candidate).ok) env = candidate;
        }
      } catch { /* offline or missing sample */ }
    }
    if (!env) env = await store.load('sample-colony');
    if (env) {
      const ok = sim.loadJSON(env.payload);
      if (ok) {
        if (env.payload.config) {
          Object.assign(sim.cfg.rewards, env.payload.config.rewards || {});
          if (env.payload.config.viewer?.pheromoneOpacity != null) {
            sim.cfg.viewer.pheromoneOpacity = env.payload.config.viewer.pheromoneOpacity;
          }
        }
        cfg = sim.cfg;
        bestScore = env.meta?.score ?? -Infinity;
        sim.episodeDone = false;
        sim.extinct = false;
        console.info(`[flycolony] resumed ${env.name} (${env.savedAt})`);
      }
    }
  }
  sim.episodeSeconds = Infinity;
  sim.training = false;
  sim.autoStats = false;  // UI drives these on a real-time clock, not sim time
  sim.autoRoles = false;

  setLoading('assembling the cutaway…');
  viewer = new ColonyViewer($('stage'), sim, cfg);
  await viewer.init();

  hud = new HUD(sim, viewer, callbacks());
  setLoading('lighting the orchard…');
  // Software WebGL (SwiftShader / llvmpipe) cannot hold 60 fps at 3D quality;
  // switch to the Canvas2D cutaway automatically. Real GPUs stay in 3D.
  try {
    const gl = viewer.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    if (!params.get('force3d') && /swiftshader|llvmpipe|software/i.test(gpu)) {
      setTimeout(() => {
        hud.toast('Software WebGL detected — using the 2D map', 'info');
        switchCamera('flat');
      }, 800);
    }
  } catch { /* ignore */ }

  // pick a first fly to follow
  const first = sim.agents.find((a) => a.alive);
  if (first) selectFly(first.id, true);

  sim.onGeneration = ({ generation }) => {
    // At 100× a generation can pass every few real seconds: never write a
    // 1.4 MB checkpoint that often.
    if (performance.now() - lastMilestoneSave > 20000) {
      lastMilestoneSave = performance.now();
      saveNow(`gen_${String(generation).padStart(4, '0')}`, { silent: true, milestone: true });
      hud.toast(`Generation ${generation} crowned — champion saved`, 'info');
    }
  };
  sim.onExtinction = () => {
    saveNow('extinct', { silent: true });
    hud.toast('The last fly is gone. A new colony is seeded in 4 s.', 'warn');
    // Never leave the viewer frozen on an empty world: at 100× a colony can
    // age out in under a minute. The chronicle keeps the old run.
    window.setTimeout(() => {
      if (!sim.extinct || sim.episodeDone === false) return;
      newWorld();
      hud.toast('A new founder colony wakes up', 'ok');
    }, 4000);
  };

  // sync UI from config/checkpoint
  $('colonyName').textContent = sim.colonies.A.name;
  $('stageSelect').value = String(sim.cfg.stage.id);
  for (const input of document.querySelectorAll('[data-reward]')) {
    const k = input.dataset.reward;
    if (sim.cfg.rewards[k] != null) {
      input.value = sim.cfg.rewards[k];
      const out = input.parentElement?.querySelector('output');
      if (out) out.textContent = Number(sim.cfg.rewards[k]).toFixed(3);
    }
  }
  if (storeMode === 'server') hud.setSaveState(`server files · ${storeMode}`);
  else hud.setSaveState(`${storeMode} storage`, storeMode !== 'memory');

  bindMain();
  hud.setSpeed(speed);
  hud.setCamera('god');
  hud.setStage(sim.cfg.stage);
  hud.setFiles([], []);
  await refreshFiles();

  setLoading('ready');
  $('loading').classList.add('gone');
  booted = true;
  lastSave = performance.now();
  lastLod = performance.now();
  eventSeen = sim.events.items.length;

  viewer.keys = keys;
  window.flycolony = {
    sim, viewer, hud, cfg, saveNow, selectFly, switchCamera, setSpeed, snap,
    bootMs: Math.round(performance.now()),
    fps: 0,
    setPaused: (v) => {
      paused = !!v;
      hud.setSpeed(paused ? 0 : speed);
      const el = $('speedLabel');
      if (el) el.textContent = paused ? 'paused' : `${speed}×`;
    },
    get paused() { return paused; },
    get lastSavedAt() { return lastSavedAt; },
  };
  const camParam = params.get('camera');
  if (camParam) switchCamera(camParam);
  const zoneParam = params.get('zone');
  if (zoneParam) {
    viewer.setZone(zoneParam);
    if ($('zoneSelect')) $('zoneSelect').value = zoneParam;
    if (camParam === 'zone') switchCamera('zone');
  }
  const flyParam = Number(params.get('fly'));
  if (flyParam && sim.agents.some((a) => a.id === flyParam)) selectFly(flyParam, true);
  requestAnimationFrame(frame);
}

function setLoading(text) {
  const el = $('loadingText');
  if (el) el.textContent = text;
}

function callbacks() {
  return {
    onSpeed: (v) => setSpeed(v),
    onPause: () => togglePause(),
    onCamera: (m) => switchCamera(m),
    onOverlay: (k, on) => {
      viewer.setOverlay(k, on);
      flatViewer?.setOverlay(k, on);
      if (k === 'pheromone') hud.toast(on ? 'Pheromone overlay on' : 'Pheromone overlay off', 'info');
    },
    onSave: () => saveNow('latest'),
    onFiles: () => openFiles(true),
    onFilesClose: () => openFiles(false),
    onLoad: (name) => loadCheckpoint(name),
    onDelete: (name) => deleteCheckpoint(name),
    onReward: (k, v) => hud.toast(`reward ${k} = ${v}`, 'info'),
    onGodTool: (tool) => setTool(tool),
    onManual: () => toggleManual(),
    onChampion: (i) => {
      sim.applyChampion(i);
      hud.toast('Champion genome takes the field', 'ok');
    },
    onFresh: () => newWorld(),
    onStageMenu: () => { $('stageSelect').focus(); },
  };
}

function bindMain() {
  $('zoneSelect')?.addEventListener('change', (e) => {
    viewer.setZone(e.target.value);
    if (viewer.mode !== 'zone') switchCamera('zone');
  });
  $('stageSelect')?.addEventListener('change', (e) => changeStage(Number(e.target.value)));
  $('btnSnap')?.addEventListener('click', () => snap());
  $('btnQuality')?.addEventListener('click', () => {
    const next = (viewer.quality + 2) % 3; // 2 -> 1 -> 0 -> 2
    viewer.setQuality(next);
    $('btnQuality').textContent = `Quality ${next}`;
    hud.toast(next === 2 ? 'Full quality' : next === 1 ? 'Performance: 1× pixels' : 'Performance: 0.75× pixels, overlays off', 'info');
  });
  $('btnLearn')?.addEventListener('click', (e) => {
    cfg.rl.liveTraining = !cfg.rl.liveTraining;
    e.currentTarget.classList.toggle('on', cfg.rl.liveTraining);
    sim.record = cfg.rl.liveTraining;
    sim.useBasePolicy = cfg.rl.liveTraining;
    if (!cfg.rl.liveTraining) sim.rollout = [];
    hud.toast(cfg.rl.liveTraining ? 'Live learning on' : 'Live learning off — evolved colony policy used', 'info');
  });
  $('btnFresh')?.addEventListener('click', () => newWorld());

  const canvases = [$('stage'), $('map2d')];
  let down = null;
  for (const canvas of canvases) {
    canvas.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, t: performance.now(), moved: 0 };
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!down) return;
      const dx = e.clientX - down.lastX;
      const dy = e.clientY - down.lastY;
      down.lastX = e.clientX;
      down.lastY = e.clientY;
      down.moved += Math.abs(dx) + Math.abs(dy);
      if (Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 4) {
        if (!mapMode) viewer.orbit(dx, dy);
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y);
      down = null;
      if (moved > 6) return;
      if (activeTool) {
        applyTool(e.clientX, e.clientY);
        return;
      }
      const id = (mapMode ? flatViewer : viewer).pick(e.clientX, e.clientY);
      if (id != null) selectFly(id);
    });
    canvas.addEventListener('pointerleave', () => { down = null; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!mapMode) viewer.zoom(Math.sign(e.deltaY) * 0.08);
    }, { passive: false });
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('resize', () => { viewer.resize(); flatViewer?.resize(); });
  new ResizeObserver(() => { viewer.resize(); flatViewer?.resize(); }).observe($('stage'));
}

function onKeyDown(e) {
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  keys.add(e.code);
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault();
    saveNow('latest');
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  switch (e.code) {
    case 'Space': e.preventDefault(); togglePause(); break;
    case 'Digit1': setSpeed(1); break;
    case 'Digit2': setSpeed(5); break;
    case 'Digit3': setSpeed(20); break;
    case 'Digit4': setSpeed(100); break;
    case 'Digit0': setSpeed(0); break;
    case 'KeyC': cycleCamera(); break;
    case 'KeyF': followBusiest(); break;
    case 'KeyE': switchCamera('eye'); break;
    case 'KeyA': switchCamera('ant'); break;
    case 'KeyG': setTool(activeTool === 'fruit' ? null : 'fruit'); break;
    case 'KeyM': toggleManual(); break;
    case 'KeyP': toggleOverlay('pheromone'); break;
    case 'KeyR': toggleOverlay('roles'); break;
    case 'KeyH': toggleOverlay('heat'); break;
    case 'KeyO': openFiles(!$('filesDrawer').classList.contains('open')); break;
    case 'Escape': $('helpModal')?.classList.remove('open'); openFiles(false); setTool(null); break;
    case 'Slash': $('helpModal')?.classList.toggle('open'); break;
    case 'Period': if (paused) { sim.step(0.05); viewer.update(0.016, selectedAgent()); } break;
  }
}

function setSpeed(v) {
  speed = Number(v);
  paused = speed === 0;
  hud.setSpeed(speed);
  $('speedLabel').textContent = speed === 0 ? 'paused' : `${speed}×`;
}
function togglePause() {
  paused = !paused;
  if (!paused && speed === 0) speed = 1;
  hud.setSpeed(paused ? 0 : speed);
  $('speedLabel').textContent = paused ? 'paused' : `${speed}×`;
}
function cycleCamera() {
  const order = ['god', 'zone', 'follow', 'eye', 'ant', 'flat'];
  switchCamera(order[(order.indexOf(viewer.mode) + 1) % order.length]);
}
function switchCamera(m) {
  if (m === 'flat') {
    enableMap(true);
    $('modeLabel').textContent = MODE_LABEL.flat;
    hud.setCamera('flat');
    return;
  }
  if (mapMode) enableMap(false);
  viewer.setCameraMode(m);
  if ((m === 'follow' || m === 'eye') && selectedAgent()) viewer.snapFollow(selectedAgent());
  $('modeLabel').textContent = MODE_LABEL[m] || m;
  hud.setCamera(m);
}

function enableMap(on) {
  const stage = $('stage');
  const map = $('map2d');
  if (on) {
    if (!flatViewer) flatViewer = new FlatViewer(map, sim, cfg);
    map.classList.remove('hidden');
    stage.style.visibility = 'hidden';
    mapMode = true;
    flatViewer.resize();
    const hint = $('stageHint');
    if (hint) hint.textContent = 'click a fly · 2D cutaway';
  } else {
    map.classList.add('hidden');
    stage.style.visibility = '';
    mapMode = false;
    viewer.resize();
    const hint = $('stageHint');
    if (hint) hint.textContent = 'click a fly · drag to orbit · scroll to zoom';
  }
}
function toggleOverlay(k) {
  const btn = document.querySelector(`[data-overlay="${k}"]`);
  const on = !viewer.overlays[k];
  viewer.setOverlay(k, on);
  btn?.classList.toggle('on', on);
}

function selectFly(id, quiet = false) {
  if (manualActive) stopManual();
  selectedId = id;
  viewer.selectedId = id;
  const a = sim.agents.find((x) => x.id === id && x.alive);
  if (!a) { selectedId = null; viewer.selectedId = null; return; }
  sim.heroIds = sim.heroIds || new Set();
  if (sim.heroIds.size >= (sim.cfg.viewer.maxDetailedFlies || 2)) {
    const first = sim.heroIds.values().next().value;
    sim.heroIds.delete(first);
  }
  sim.heroIds.add(id);
  if (!quiet) hud.toast(`Fly #${id} selected`, 'info');
  if (viewer.mode === 'follow' || viewer.mode === 'eye') {
    viewer.setCameraMode(viewer.mode);
    viewer.snapFollow(a);
  }
  hud.updateSelected();
}

function selectedAgent() {
  return selectedId ? sim.agents.find((a) => a.id === selectedId && a.alive) : null;
}

function followBusiest() {
  const list = sim.agents.filter((a) => a.alive).sort((a, b) => (b.stats.food + b.stats.fed) - (a.stats.food + a.stats.fed));
  const a = list[0];
  if (a) { selectFly(a.id); switchCamera('follow'); }
}

// ------------------------------------------------------------------ save/load --

/**
 * A save with almost no adults and no brood is not a colony worth resuming: it
 * is the tail of a starvation crash. Loading it was another way the page froze
 * on the same few flies. Treat it as dead and start from the healthy sample.
 */
function checkpointLooksDead(env) {
  const c = env?.payload?.colonies?.A;
  if (!c) return false;
  const brood = (c.eggs || 0) + (c.larvae || 0) + (c.pupae || 0)
    + (Array.isArray(c.broods) ? c.broods.filter((b) => b?.alive !== false).length : 0);
  const pop = env.meta?.population ?? c.pop ?? 0;
  return pop <= 10 && brood === 0;
}

async function saveNow(name = 'latest', opts = {}) {
  if (!store || saving) return;
  saving = true;
  try {
    const s = sim.summary();
    const payload = { ...sim.toJSON({ includePolicy: true }), config: sim.cfg };
    const meta = {
      score: Math.round((s.score || 0) * 10) / 10,
      population: s.pop,
      generation: sim.generation,
      stage: sim.cfg.stageKey,
      day: s.day,
      seed: sim.seed,
      manual: [...sim.heroIds],
    };
    await store.save(name, payload, meta);
    lastSavedAt = new Date().toISOString();
    if (name !== 'best' && s.score > bestScore) {
      bestScore = s.score;
      await store.save('best', payload, { ...meta, reason: 'colony score' });
    }
    hud.setSaveState(`saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    if (!opts.silent) hud.toast('Saved ✓');
    refreshFiles();
  } catch (err) {
    console.error('[flycolony] save failed', err);
    hud.setSaveState('save failed', false);
    hud.toast(`Save failed: ${err.message}`, 'warn');
  } finally {
    saving = false;
  }
}

async function refreshFiles() {
  if (!store) return;
  const items = await store.list().catch(() => []);
  let outputs = [];
  if (storeMode === 'server') {
    try {
      const r = await fetch('/api/outputs');
      if (r.ok) outputs = (await r.json()).items || [];
    } catch { /* offline */ }
  }
  hud.setFiles(items, outputs);
}

async function openFiles(open) {
  hud.openFiles(open);
  if (open) await refreshFiles();
}

async function loadCheckpoint(name) {
  const env = await store.load(name);
  if (!env) { hud.toast('Checkpoint could not be read', 'warn'); return; }
  if (env.payload?.version !== cfg.version) {
    hud.toast(`Checkpoint is from an older sim (${env.payload?.version || '?'}); ignored`, 'warn');
    return;
  }
  if (checkpointLooksDead(env)) {
    hud.toast('That save has no brood and almost no flies; not resuming it', 'warn');
    return;
  }
  if (!sim.loadJSON(env.payload)) { hud.toast('Checkpoint rejected (checksum or format)', 'warn'); return; }
  if (env.payload.config) Object.assign(sim.cfg.rewards, env.payload.config.rewards || {});
  cfg = sim.cfg;
  sim.episodeSeconds = Infinity;
  sim.training = false;
  sim.autoStats = false;  // UI drives these on a real-time clock, not sim time
  sim.autoRoles = false;
  sim.episodeDone = false;
  sim.extinct = false;
  sim.useBasePolicy = cfg.rl.liveTraining;
  sim.record = cfg.rl.liveTraining;
  sim.heroIds = new Set();
  manualActive = false;
  selectedId = null;
  viewer.selectedId = null;
  $('stageSelect').value = String(sim.cfg.stage.id);
  $('colonyName').textContent = sim.colonies.A.name;
  hud.setStage(sim.cfg.stage);
  hud.toast(`Loaded ${name} — gen ${sim.generation}`, 'ok');
  openFiles(false);
  followBusiest();
}

async function deleteCheckpoint(name) {
  await store.delete(name);
  hud.toast(`Deleted ${name}`, 'info');
  refreshFiles();
}

function newWorld() {
  const seed = randomSeed();
  sim.cfg.seed = seed;
  sim.reset({ seed, stage: sim.cfg.stage.id });
  sim.episodeSeconds = Infinity;
  sim.heroIds = new Set();
  selectedId = null;
  viewer.selectedId = null;
  manualActive = false;
  $('stageSelect').value = String(sim.cfg.stage.id);
  hud.toast(`New world · seed ${seed} · same brains`, 'info');
  const first = sim.agents.find((a) => a.alive);
  if (first) selectFly(first.id, true);
  saveNow('latest', { silent: true });
}

function changeStage(id) {
  const stage = stageByKey(id);
  saveNow(`stage_${sim.cfg.stage.id}_handoff`, { silent: true });
  sim.reset({ stage, keepEvents: false });
  sim.episodeSeconds = Infinity;
  sim.heroIds = new Set();
  selectedId = null;
  viewer.selectedId = null;
  manualActive = false;
  hud.setStage(stage);
  hud.toast(`Stage ${stage.id} — ${stage.label}`, 'info');
  const first = sim.agents.find((a) => a.alive);
  if (first) selectFly(first.id, true);
  saveNow(`stage_${stage.id}_start`, { silent: true });
}

// -------------------------------------------------------------------- tools ---

function setTool(tool) {
  activeTool = tool;
  for (const b of document.querySelectorAll('[data-god]')) b.classList.toggle('active', b.dataset.god === tool);
  const hint = $('godHint');
  if (hint) {
    hint.textContent = tool
      ? `Click the world to ${tool === 'fruit' ? 'drop a fruit' : tool === 'wall' ? 'place a wall' : 'summon a wasp'}.`
      : 'Pick a tool, then click the world. Interventions are logged in the chronicle.';
  }
  if (tool === 'rain') { applyTool(null, null, 'rain'); setTool(null); }
  if (tool === 'drought') { applyTool(null, null, 'drought'); setTool(null); }
}

function applyTool(cx, cy, direct = null) {
  const tool = direct || activeTool;
  if (!tool) return;
  let point = null;
  if (cx != null) point = (mapMode ? flatViewer : viewer).groundPoint(cx, cy);
  if (direct === 'rain') {
    sim.world.humidity = 0.95;
    for (const f of sim.world.fruit) f.mold = Math.min(1, f.mold + 0.2);
    sim.events.push('disaster', 'A hand tips a watering can over the orchard. Rain.', { t: sim.time, day: sim.day, colony: 'A' });
    hud.toast('Rain', 'info');
    return;
  }
  if (direct === 'drought') {
    const n = Math.floor(sim.world.fruit.length * 0.3);
    sim.world.fruit.splice(0, n);
    sim.events.push('disaster', `A dry wind takes ${n} fruit. Drought.`, { t: sim.time, day: sim.day, colony: 'A' });
    hud.toast('Drought', 'warn');
    return;
  }
  if (!point) return;
  if (tool === 'fruit') {
    sim.world.spawnFruitAt(point.x, point.z, { mass: 2.8, rot: 0.12, yeast: 0.5 });
    sim.events.push('milestone', 'A hand drops a ripe fruit into the cutaway.', { t: sim.time, day: sim.day, colony: 'A' });
    hud.toast('Fruit dropped', 'ok');
  } else if (tool === 'wall') {
    const c = sim.colonies.A;
    c.structures.push({ type: 'wall', x: point.x, z: point.z, y: sim.world.surfaceHeight(point.x, point.z), built: sim.time, by: 'player', colony: c.key });
    c.structureCount.wall++;
    sim.events.push('milestone', 'A wall appears — the player interferes.', { t: sim.time, day: sim.day, colony: 'A' });
    hud.toast('Wall placed', 'ok');
  } else if (tool === 'wasp') {
    sim._spawnWasp(point.x, point.z);
    sim.events.push('predator', 'A parasitoid wasp is summoned into the nursery air.', { t: sim.time, day: sim.day, colony: 'A' });
    hud.toast('Wasp summoned', 'warn');
  }
  setTool(null);
}

// ------------------------------------------------------------------- manual ---

function toggleManual() {
  if (manualActive) { stopManual(); return; }
  const a = selectedAgent() || sim.agents.find((x) => x.alive);
  if (!a) { hud.toast('No fly to control', 'warn'); return; }
  selectFly(a.id, true);
  a.manual = true;
  a.pending = null;
  a.reward = 0;
  a.decClock = 0;
  a.mode = 'fly';
  manualActive = true;
  setSpeed(1);
  paused = false;
  switchCamera('follow');
  $('btnManual').textContent = 'release fly';
  $('btnManual').classList.add('on');
  hud.toast('You are the fly: W/S thrust, A/D yaw, arrow keys pitch', 'info');
}

function stopManual() {
  for (const a of sim.agents) {
    if (a.manual) {
      a.manual = false;
      a.pending = null;
      a.reward = 0;
      a.decClock = 0;
    }
  }
  manualActive = false;
  $('btnManual').textContent = 'take control';
  $('btnManual').classList.remove('on');
}

function stepManual(dt) {
  const a = selectedAgent();
  if (!manualActive || !a || !a.alive) { stopManual(); return; }
  const control = {
    thrust: keys.has('KeyW') ? 1 : keys.has('KeyS') ? 0 : 0.24,
    yaw: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
    pitch: (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0),
  };
  sim.mover.manualStep(a, dt, control, sim.world);
  const surf = sim.world.surfaceForFlight(a.x, a.z);
  if (a.y <= surf + 0.12) {
    a.y = surf;
    a.mode = 'walk';
    a.pitch = 0;
  }
}

// ------------------------------------------------------------------ actions ---

async function snap() {
  try {
    if (mapMode) {
      flatViewer.update(0.016, selectedAgent());
    } else {
      viewer.update(0.016, selectedAgent());
    }
    const url = (mapMode ? $('map2d') : viewer.renderer.domElement).toDataURL('image/png');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    if (storeMode === 'server') {
      const r = await fetch('/api/output', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ run: 'screenshots', file: `flycolony-${stamp}.png`, encoding: 'base64', data: url }),
      });
      if (!r.ok) throw new Error(await r.text());
      hud.toast('Snapshot saved to runs/screenshots', 'ok');
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = `flycolony-${stamp}.png`;
      link.click();
      hud.toast('Snapshot downloaded', 'ok');
    }
  } catch (err) {
    hud.toast(`Snapshot failed: ${err.message}`, 'warn');
  }
}

// --------------------------------------------------------------------- loop ---

function frame(now) {
  if (!booted) return;
  const real = Math.min(0.12, (now - (frame.last || now)) / 1000);
  frame.last = now;

  if (!paused) {
    if (manualActive) stepManual(real);
    // Large time steps at high speed halve the per-frame step count while the
    // 4 Hz decision clock keeps behaviour identical.
    const step = speed >= 50 ? 0.2 : speed >= 20 ? 0.1 : 0.05;
    simAcc += real * speed;
    const maxSteps = speed >= 20 ? 60 : 30;
    const budgetMs = speed >= 50 ? 6 : speed >= 20 ? 8 : 6;
    const sliceStart = performance.now();
    let n = 0;
    while (simAcc >= step && n < maxSteps && (n === 0 || performance.now() - sliceStart < budgetMs)) {
      sim.step(step);
      simAcc -= step;
      n++;
    }
    if (simAcc > step * maxSteps) simAcc = 0;
  } else if (manualActive) {
    stepManual(real);
  }

  if (mapMode) flatViewer.update(real, selectedAgent());
  else viewer.update(real, selectedAgent());

  // UI/role clocks are wall-clock, not sim-time: a 100× colony must not run
  // k-means or push a stats sample 100× more often.
  if (now - lastStatsSnap > 1000) {
    lastStatsSnap = now;
    sim._snapshot();
  }
  if (now - lastRoleScan > 5000) {
    lastRoleScan = now;
    sim.detectRoles();
  }

  if (sim.cfg.rl.liveTraining && !paused && sim.rollout.length >= sim.cfg.rl.updateEveryDecisions) {
    const info = sim.trainUpdate();
    if (info.policy) {
      hud.setSaveState(`learning · KL ${info.policy.approxKL.toFixed(3)} · H ${info.policy.entropy.toFixed(2)}`);
      if (Math.random() < 0.5) hud.toast('Policy updated from live colony experience', 'info');
    }
  }

  if (now - lastUI > 200) {
    lastUI = now;
    hud.update(sim);
    $('speedLabel').textContent = paused ? 'paused' : `${speed}×`;
    // toast important new events
    const items = sim.events.items;
    if (items.length > eventSeen) {
      const fresh = items.slice(eventSeen);
      eventSeen = items.length;
      const hot = fresh.filter((e) => ['milestone', 'disaster', 'war', 'famine', 'tech'].includes(e.type)).pop();
      if (hot) hud.toast(hot.text, hot.type === 'disaster' || hot.type === 'famine' || hot.type === 'war' ? 'warn' : 'info');
    }
  }

  if (now - lastLod > 900) {
    lastLod = now;
    let i = 0;
    for (const a of sim.agents) {
      const hero = (sim.heroIds && sim.heroIds.has(a.id)) || a.id === selectedId;
      a.lite = !hero && i++ > (speed >= 20 ? 24 : 80);
    }
  }

  // adaptive quality: if the GPU cannot hold ~32 fps, drop resolution/overlays
  perfAccum += real;
  perfFrames++;
  if (now - perfClock > 2500) {
    const fps = perfAccum > 0.2 ? perfFrames / perfAccum : 0;
    const shown = Math.max(0, Math.min(144, Math.round(fps)));
    if (window.flycolony) window.flycolony.fps = shown;
    const el = $('fpsLabel');
    if (el && shown > 0) el.textContent = `${shown} fps`;
    perfClock = now;
    perfFrames = 0;
    perfAccum = 0;
    if (!mapMode) {
      if (fps < 32) slowChecks++; else slowChecks = 0;
      if (slowChecks >= 2 && viewer.quality > 0) {
        viewer.setQuality(viewer.quality - 1);
        slowChecks = 0;
        const b = $('btnQuality');
        if (b) b.textContent = `Quality ${viewer.quality}`;
        hud.toast(`Performance mode ${viewer.quality}/2 for this GPU`, 'info');
      } else if (slowChecks >= 2 && viewer.quality === 0 && !autoFlatDone) {
        autoFlatDone = true;
        switchCamera('flat');
        hud.toast('Switched to the 2D map to keep 60 fps', 'info');
      }
    }
  }

  if (now - lastSave > cfg.persistence.autosaveSeconds * 1000 && !paused) {
    lastSave = now;
    saveNow('latest', { silent: true });
  }

  requestAnimationFrame(frame);
}
