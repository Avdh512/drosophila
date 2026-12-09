import { World, FLY_COLORS } from './scene.js';
import { Walker } from './walker.js';
import { FlyBrain } from './brain.js';
import { LEVELS } from './levels.js';
import { UI } from './ui.js';

const NAMES = ['Dart', 'Nib'];
const KEY = 'flycademy.v2';
const DT = 1 / 60;
const EAT_TIME = 1.9;

const canvas = document.getElementById('stage');
const stageWrap = document.getElementById('stageWrap');
const world = new World(canvas);
const ui = new UI(FLY_COLORS);

const fresh = new URLSearchParams(location.search).has('fresh');
const saved = fresh ? null : loadSave();
let board = Array.isArray(saved?.board) ? saved.board.slice(-100) : [];

const flies = NAMES.map((name, i) => ({
  id: i,
  name,
  color: FLY_COLORS[i],
  walker: new Walker(),
  brain: new FlyBrain(),
  level: 0,
  gen: 0,
  status: 'learning',
  ret: 0,
  catchRate: 0,
  examHits: 0,
  untilExam: 90,
  yearsWon: 0,
  series: 0,
  weights: null,
  curve: [],
  eating: 0,
  catchX: 0,
  catchZ: 0,
  spikeHz: 0,
  frame: 0,
}));

flies.forEach((f, i) => {
  f.arena = world.arenas[i];
});

ui.setBoard(board);
ui.setTop(1, 0, 0);
world.setCampus();
world.updateCamera(1);
startAll();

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
let lastSpark = 0;
let genRate = 0;
let matchOver = false;
let matchNo = 1;

function onProgress(m) {
  genRate = m.gensPerSec || 0;
  matchNo = m.match || 1;
  matchOver = !!m.matchOver;
  if (!m.matchOver && !ui.el.winner.hidden) ui.hideWinner();

  let s0 = 0;
  let s1 = 0;
  let nextExam = Infinity;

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
    f.status = src.status;
    f.ret = src.ret;
    f.catchRate = src.catchRate;
    f.examHits = src.examHits;
    f.untilExam = src.untilExam;
    f.yearsWon = src.yearsWon || 0;
    f.series = src.series || 0;
    f.curve = src.curve || [];
    if (src.weights) f.weights = src.weights;
    if (i === 0) s0 = f.series;
    if (i === 1) s1 = f.series;
    if (f.status !== 'winner') nextExam = Math.min(nextExam, f.untilExam ?? Infinity);
  }

  const now = performance.now();
  if (now - lastHud > 110) {
    lastHud = now;
    ui.setTop(matchNo, s0, s1);
    ui.setNextExam(Number.isFinite(nextExam) ? nextExam : null);
    for (let i = 0; i < flies.length; i++) {
      ui.updateFly(i, flies[i], genRate);
      if (ui.focused === i) ui.updateDetail(flies[i], flies[i].brain, flies[i].spikeHz);
    }
  }
  if (now - lastSpark > 500) {
    lastSpark = now;
    // sparks redraw only when the curve actually changed
    for (let i = 0; i < flies.length; i++) ui.drawSpark(i, flies[i].curve, flies[i].color);
  }

  if (!booted) {
    booted = true;
    ui.setBooted();
    startAll();
  }
}

function onEvent(m) {
  if (m.kind === 'graduate') {
    const f = flies[m.id];
    ui.toast(`<b>${esc(f.name)}</b> graduated ${esc(m.levelName)} · caught it in ${m.time.toFixed(1)}s`);
  } else if (m.kind === 'win') {
    onWin(m);
  } else if (m.kind === 'newMatch') {
    ui.hideWinner();
    for (const f of flies) {
      f.level = 0;
      f.yearsWon = 0;
      f.eating = 0;
    }
    startAll();
  }
}

let countdown = null;
function onWin(m) {
  const w = flies[m.id];
  const l = flies[1 - m.id];
  const ly = Math.min(3, l.yearsWon);
  const score = `${w.yearsWon}–${ly}`;
  board.push({
    match: m.match,
    winner: w.name,
    loser: l.name,
    score,
    at: Date.now(),
    color: w.color,
  });
  ui.setBoard(board);
  ui.showWinner(w.name, m.match, w.yearsWon, ly, w.color);
  ui.toast(`<b>${esc(w.name)}</b> took match ${m.match}, ${score}`);

  let n = 10;
  ui.setCountdown(n);
  if (countdown) clearInterval(countdown);
  countdown = setInterval(() => {
    n--;
    ui.setCountdown(Math.max(0, n));
    if (n <= 0) {
      clearInterval(countdown);
      countdown = null;
      worker.postMessage({ type: 'newMatch' });
    }
  }, 1000);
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
  f.catchX = f.walker.prey.x;
  f.catchZ = f.walker.prey.z;
  f.eating = EAT_TIME;
  f.arena.eatT = 0.0001;
  world.setEating(f.id, f.catchX, f.catchZ);
}

// ------------------------------------------------------------------- loop ---
let last = performance.now();
let acc = 0;
let stageVisible = true;

const io = new IntersectionObserver(
  ([e]) => {
    stageVisible = e.isIntersecting;
  },
  { threshold: 0.02 },
);
io.observe(stageWrap);

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  acc += dt;

  let guard = 0;
  while (acc >= DT && guard < 4) {
    simulate(DT);
    acc -= DT;
    guard++;
  }
  if (guard >= 4) acc = 0;

  drawVisuals(now / 1000, dt);
  world.updateCamera(dt);
  if (stageVisible) world.render();
  requestAnimationFrame(frame);
}

function simulate(dt) {
  if (matchOver) return;
  for (const f of flies) {
    if (f.status === 'winner') continue;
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
      world.updateSpider(a, p.x, p.z, now, 1, Math.atan2(tx, tz));
      f.frame++;
      if (f.frame % 3 === 0) world.pushTrail(a, f.walker.x, f.walker.z);
    }

    a.chalkMat.opacity =
      f.status === 'struggling' ? 0.3 : f.status === 'winner' ? 0.2 : 0.46;
  }
}

// ------------------------------------------------------------------ input ---
let dragging = false;
let moved = 0;

function focusShift() {
  return window.innerWidth > 900 ? 0.62 : 0;
}

function openFocus(i) {
  ui.openDetail(flies[i]);
  world.setFocus(i, focusShift());
}

function closeFocus() {
  ui.closeSheets();
  world.setCampus();
}

canvas.addEventListener('pointerdown', (e) => {
  dragging = true;
  moved = 0;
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
  if (moved >= 7) return;
  const i = world.pick(e.clientX, e.clientY);
  if (i >= 0) {
    if (ui.focused === i) closeFocus();
    else openFocus(i);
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

for (const i of [0, 1]) {
  const card = document.getElementById(`card${i}`);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.addEventListener('click', () => {
    if (ui.focused === i) closeFocus();
    else openFocus(i);
  });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (ui.focused === i) closeFocus();
      else openFocus(i);
    }
  });
}

document.getElementById('stageHint').addEventListener('click', () => {
  if (ui.focused >= 0) closeFocus();
  else {
    const leader = flies[0].yearsWon >= flies[1].yearsWon ? 0 : 1;
    openFocus(leader);
  }
});

document.querySelectorAll('.js-board').forEach((b) =>
  b.addEventListener('click', () => ui.toggleBoard(board)),
);
document.getElementById('btnDetailClose').addEventListener('click', closeFocus);
document.getElementById('btnBoth').addEventListener('click', closeFocus);
document.getElementById('btnBoardClose').addEventListener('click', () => ui.closeSheets());
document.getElementById('scrim').addEventListener('click', closeFocus);

let paused = false;
document.getElementById('btnPause').addEventListener('click', (e) => {
  paused = !paused;
  e.currentTarget.textContent = paused ? 'Resume' : 'Pause';
  worker.postMessage({ type: 'pause', value: paused });
});

const SPEEDS = [
  { label: '1×', rps: 2 },
  { label: '2×', rps: 4 },
  { label: '4×', rps: 10 },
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
  if (e.key === 'Escape') closeFocus();
});

const ro = new ResizeObserver(() => {
  world.resize();
  if (ui.focused >= 0) world.setFocus(ui.focused, focusShift());
  else world.setCampus();
});
ro.observe(stageWrap);

// ------------------------------------------------------------------ save ----
function save() {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        v: 2,
        at: Date.now(),
        board,
        flies: flies.map((f) => ({
          name: f.name,
          level: f.level,
          gen: f.gen,
          cohort: matchNo,
          yearsWon: f.yearsWon,
          series: f.series,
          best: f.ret,
          weights: f.weights ? Array.from(f.weights) : null,
        })),
      }),
    );
  } catch (err) {
    /* storage is optional */
  }
}

function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || !Array.isArray(d.flies) || d.flies.length !== 2) return null;
    return d;
  } catch (err) {
    return null;
  }
}

setInterval(save, 9000);
window.addEventListener('pagehide', save);

// ------------------------------------------------------------------ boot ----
requestAnimationFrame(frame);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// console hook for poking at a fly
window.__fc = { open: openFocus, close: closeFocus, flies, world, ui };
