import { World, FLY_COLORS } from './scene.js';
import { Walker } from './walker.js';
import { FlyBrain } from './brain.js';
import { LEVELS } from './levels.js';
import { UI } from './ui.js';

const NAMES = ['Dart', 'Nib', 'Vex', 'Mote', 'Pip', 'Zuzu'];
const KEY = 'flycademy.v1';
const DT = 1 / 60;
const EAT_TIME = 1.9;

const canvas = document.getElementById('stage');
const world = new World(canvas);
const ui = new UI(world);
ui.buildLabels(6);

const fresh = new URLSearchParams(location.search).has('fresh');
const saved = fresh ? null : loadSave();
const board = Array.isArray(saved?.board) ? saved.board.slice(-200) : [];

const flies = NAMES.map((name, i) => {
  const f = {
    id: i,
    name,
    color: FLY_COLORS[i],
    walker: new Walker(),
    brain: new FlyBrain(),
    level: 0,
    gen: 0,
    cohort: 0,
    status: 'learning',
    ret: 0,
    catchRate: 0,
    examHits: 0,
    grads: 0,
    weights: null,
    curve: [],
    eating: 0,
    catchX: 0,
    catchZ: 0,
    spikeHz: 0,
    catches: 0,
    face: 0,
  };
  return f;
});

flies.forEach((f, i) => {
  f.arena = world.arenas[i];
  f.arena.labelEl = ui.labels[i];
});

// walk immediately with a random brain; real weights arrive with the first
// worker message a few milliseconds later
startAll();

world.updateCamera(1);
ui.setBoard(board);

// ---------------------------------------------------------------- worker ----
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

worker.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.type === 'progress') onProgress(m);
  else if (m.type === 'event') onEvent(m);
};

worker.postMessage({
  type: 'init',
  seed: (Date.now() % 100000) | 0,
  saved: saved ? { flies: saved.flies } : null,
});

let booted = false;
let lastHud = 0;

function onProgress(m) {
  let learning = 0;
  let alumni = 0;
  genRate = m.gensPerSec || 0;
  for (let i = 0; i < flies.length; i++) {
    const src = m.flies[i];
    if (!src) continue;
    const f = flies[i];
    if (f.level !== src.level) {
      f.level = src.level;
      if (f.eating <= 0) startEpisode(f);
    }
    f.name = src.name;
    f.gen = src.gen;
    f.cohort = src.cohort;
    f.status = src.status;
    f.ret = src.ret;
    f.catchRate = src.catchRate;
    f.examHits = src.examHits;
    f.grads = src.grads;
    f.curve = src.curve || [];
    if (src.weights) f.weights = src.weights;
    if (f.status === 'alumni') alumni++;
    else learning++;
    ui.label(i, f);
  }
  const now = performance.now();
  if (now - lastHud > 120) {
    lastHud = now;
    ui.setTop(learning, board.length, genRate);
    if (ui.focused >= 0) {
      const f = flies[ui.focused];
      ui.updateDetail(f, f.brain, f.spikeHz);
    }
  }
  if (!booted) {
    booted = true;
    ui.setBooted();
    startAll();
  }
}

function onEvent(m) {
  if (m.kind === 'graduate') {
    const color = FLY_COLORS[m.id];
    board.push({
      name: m.name,
      level: m.level,
      levelName: m.levelName,
      gen: m.gen,
      time: m.time,
      at: Date.now(),
      color,
    });
    ui.setBoard(board);
    ui.toast(`<b>${escapeHtml(m.name)}</b> graduated ${escapeHtml(m.levelName)} · caught the spider in ${m.time.toFixed(1)}s`);
  } else if (m.kind === 'enroll') {
    const f = flies[m.id];
    f.level = 0;
    f.gen = 0;
    startEpisode(f);
    ui.toast(`a new freshman sits down at <b>${escapeHtml(f.name)}</b>'s desk`);
  }
}

// ---------------------------------------------------------------- episodes --
function startEpisode(f) {
  const lv = LEVELS[f.level] || LEVELS[0];
  const phase = Math.random() * Math.PI * 2;
  const psi = (Math.random() * 2 - 1) * Math.PI;
  f.epT = 0;
  f.walker.reset(psi, phase, lv);
  f.brain.reset();
  if (f.weights) f.brain.load(f.weights);
  f.eating = 0;
  f.arena.eatT = -1;
  f.arena.spider.visible = true;
  f.arena.spiderRing.visible = true;
  world.clearTrail(f.arena);
}

function startAll() {
  for (const f of flies) startEpisode(f);
}

function catchPrey(f) {
  f.catches++;
  f.catchX = f.walker.prey.x;
  f.catchZ = f.walker.prey.z;
  f.eating = EAT_TIME;
  f.arena.eatT = 0.0001;
  world.setEating(f.id, f.catchX, f.catchZ);
  ui.toast(`<b>${escapeHtml(f.name)}</b> caught and ate a spider`);
}

// ------------------------------------------------------------------- loop ---
let last = performance.now();
let acc = 0;
let t = 0;
let resScale = Math.min(window.devicePixelRatio || 1, 1.5);
const maxScale = Math.min(window.devicePixelRatio || 1, 1.5);
let fpsFrames = 0;
let fpsT = last;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  t += dt;
  acc += dt;

  // adaptive resolution: keep the sim smooth on weak GPUs
  fpsFrames++;
  if (now - fpsT > 1600) {
    const fps = (fpsFrames * 1000) / (now - fpsT);
    fpsFrames = 0;
    fpsT = now;
    if (fps < 42 && resScale > 0.8) {
      resScale = Math.max(0.8, resScale - 0.2);
      world.renderer.setPixelRatio(resScale);
    } else if (fps > 57 && resScale < maxScale) {
      resScale = Math.min(maxScale, resScale + 0.1);
      world.renderer.setPixelRatio(resScale);
    }
  }

  let guard = 0;
  while (acc >= DT && guard < 4) {
    simulate(DT);
    acc -= DT;
    guard++;
  }
  if (guard >= 4) acc = 0;

  drawVisuals(now / 1000, dt);

  if (ui.focused < 0) ui.positionLabels(-1);
  else {
    const f = flies[ui.focused];
    world.trackFocus(f.arena.x + f.walker.x, f.arena.z + f.walker.z, focusShift());
    ui.positionLabels(ui.focused);
  }

  ui.setTop(
    flies.filter((f) => f.status !== 'alumni').length,
    board.length,
    currentGenRate(),
  );

  world.updateCamera(dt);
  world.render();
  requestAnimationFrame(frame);
}

let genRate = 0;
function currentGenRate() {
  return genRate;
}

function simulate(dt) {
  for (const f of flies) {
    if (f.status === 'alumni') continue;
    if (f.eating > 0) {
      f.eating -= dt;
      if (f.eating <= 0) startEpisode(f);
      continue;
    }
    const lv = LEVELS[f.level];
    f.walker.step(f.brain, lv, dt);
    f.epT += dt;
    f.spikeHz += ((f.brain.spikeCount / 48) * 60 - f.spikeHz) * 0.05;
    if (f.walker.hit) {
      catchPrey(f);
      continue;
    }
    if (f.epT >= lv.duration) startEpisode(f);
  }
}

function drawVisuals(now, dt) {
  for (const f of flies) {
    const a = f.arena;
    world.updateFly(a, f.walker, now, dt);

    if (f.eating > 0) {
      const p = 1 - f.eating / EAT_TIME;
      const e = Math.min(1, p * 1.35);
      const k = e * e * (3 - 2 * e);
      const face = Math.atan2(a.fly.position.x - f.catchX, a.fly.position.z - f.catchZ);
      world.updateSpider(
        a,
        f.catchX + (a.fly.position.x - f.catchX) * k,
        f.catchZ + (a.fly.position.z - f.catchZ) * k,
        now,
        Math.max(0, 1 - k * 1.1),
        face,
      );
      a.eatT += dt;
    } else {
      const p = f.walker.prey;
      const tx = -Math.sin(p.th) * p.dir;
      const tz = Math.cos(p.th) * p.dir;
      f.face = Math.atan2(tx, tz);
      world.updateSpider(a, p.x, p.z, now, 1, f.face);
      f.frame = (f.frame || 0) + 1;
      if (f.frame % 3 === 0) world.pushTrail(a, f.walker.x, f.walker.z);
    }

    a.chalkMat.opacity = f.status === 'struggling' ? 0.32 : f.status === 'alumni' ? 0.28 : 0.5;
  }
}

// ------------------------------------------------------------------ input ---
let dragging = false;
let downX = 0;
let downY = 0;
let moved = 0;
let focus = -1;

function focusShift() {
  return window.innerWidth > 900 ? 0.55 : 0;
}

function openFocus(i) {
  focus = i;
  ui.open(flies[i]);
  world.setFocus(i, focusShift());
  ui.positionLabels(i);
}

function closeFocus() {
  focus = -1;
  ui.close();
  world.setCampus();
}

canvas.addEventListener('pointerdown', (e) => {
  dragging = true;
  moved = 0;
  downX = e.clientX;
  downY = e.clientY;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (err) {
    /* synthetic pointers have no capture */
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  moved += Math.abs(e.movementX) + Math.abs(e.movementY);
  world.orbit(e.movementX, e.movementY);
});

canvas.addEventListener('pointerup', (e) => {
  dragging = false;
  if (moved < 7) {
    const i = world.pick(e.clientX, e.clientY);
    if (i >= 0) {
      if (focus === i) closeFocus();
      else openFocus(i);
    } else if (focus >= 0) {
      closeFocus();
    }
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    world.zoom(e.deltaY);
  },
  { passive: false },
);

document.getElementById('btnBack').addEventListener('click', closeFocus);
document.getElementById('btnBoard').addEventListener('click', () => ui.toggleBoard());
document.getElementById('btnBoardClose').addEventListener('click', () => ui.toggleBoard(false));

let paused = false;
document.getElementById('btnPause').addEventListener('click', (e) => {
  paused = !paused;
  e.currentTarget.textContent = paused ? 'Resume' : 'Pause';
  worker.postMessage({ type: 'pause', value: paused });
});

const SPEEDS = [
  { label: '1×', rps: 3 },
  { label: '2×', rps: 6 },
  { label: '4×', rps: 14 },
  { label: 'max', rps: 0 },
];
let speedIdx = 1;
const btnSpeed = document.getElementById('btnSpeed');
btnSpeed.textContent = SPEEDS[speedIdx].label;
btnSpeed.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  btnSpeed.textContent = SPEEDS[speedIdx].label;
  worker.postMessage({ type: 'speed', value: SPEEDS[speedIdx].rps });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.getElementById('board').classList.contains('open')) ui.toggleBoard(false);
    else closeFocus();
  }
  if (e.code === 'Space' && e.target === document.body) {
    e.preventDefault();
    document.getElementById('btnPause').click();
  }
});

window.addEventListener('resize', () => {
  world.resize();
  if (focus >= 0) world.setFocus(focus, focusShift());
});

// ------------------------------------------------------------------ save ----
function save() {
  try {
    const data = {
      v: 1,
      at: Date.now(),
      board,
      flies: flies.map((f) => ({
        name: f.name,
        level: f.level,
        gen: f.gen,
        cohort: f.cohort,
        grads: f.grads,
        best: f.ret,
        weights: f.weights ? Array.from(f.weights) : null,
      })),
    };
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (err) {
    /* storage is optional */
  }
}

function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || !Array.isArray(d.flies)) return null;
    return d;
  } catch (err) {
    return null;
  }
}

setInterval(save, 9000);
window.addEventListener('pagehide', save);

// ------------------------------------------------------------------ boot ----
requestAnimationFrame(frame);

// small console hook, handy for poking at a fly without the mouse
window.__fc = { open: openFocus, close: closeFocus, flies, world, ui };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
