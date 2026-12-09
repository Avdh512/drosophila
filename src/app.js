import { World, FLY_COLORS } from './scene.js';
import { Walker, Prey } from './walker.js';
import { FlyBrain } from './brain.js';
import { LEVELS } from './levels.js';
import { UI } from './ui.js';

const FLIES = [
  { name: 'Ada', algo: 'es', label: 'Evolution Strategies' },
  { name: 'Rex', algo: 'pg', label: 'REINFORCE' },
  { name: 'Nova', algo: 'cem', label: 'Cross-Entropy Method' },
  { name: 'Ash', algo: 'ars', label: 'Augmented Random Search' },
];
const KEY = 'flycademy.v3';
const DT = 1 / 60;
const WIN_POINTS = 3;
const EAT_TIME = 1.6;
const START_R = 1.55;

const canvas = document.getElementById('stage');
const stageWrap = document.getElementById('stageWrap');
const world = new World(canvas);
const ui = new UI(FLY_COLORS);
const arena = world.arenas[0];
const prey = new Prey();

const fresh = new URLSearchParams(location.search).has('fresh');
const saved = fresh ? null : loadSave();
let board = Array.isArray(saved?.board) ? saved.board.slice(-100) : [];

const flies = FLIES.map((cfg, i) => ({
  id: i,
  name: cfg.name,
  algo: cfg.algo,
  algoLabel: cfg.label,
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
  weights: null,
  curve: [],
  points: 0,
  wins: 0,
  eating: 0,
  catchX: 0,
  catchZ: 0,
  spikeHz: 0,
  frame: 0,
  lastLoad: 0,
}));

const points = [0, 0, 0, 0];
let escapes = 0;
let matchNo = 1;
let matchOver = false;
let countdown = null;
let lastHud = 0;
let lastSpark = 0;
let genRate = 0;
let booted = false;
let paused = false;

ui.setBoard(board);
ui.setTop(1, 0, 0, 0, 0, 0);
world.setCampus();
world.updateCamera(1);
resetArena();
world.createEyeView(document.getElementById('eye'));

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

function levelNow() {
  let lv = 0;
  for (const f of flies) lv = Math.max(lv, f.level);
  return LEVELS[Math.min(3, lv)];
}

function spawnPositions() {
  for (let i = 0; i < flies.length; i++) {
    const a = (i / flies.length) * Math.PI * 2 + Math.PI / 4;
    flies[i].sx = Math.cos(a) * START_R;
    flies[i].sz = Math.sin(a) * START_R;
    flies[i].si = a + Math.PI; // face the middle
  }
}

function resetArena() {
  const lv = levelNow();
  spawnPositions();
  for (const f of flies) {
    f.eating = 0;
    f.arena = arena;
    f.walker.reset(f.si, 0, lv, prey, f.sx, f.sz);
    f.brain.reset();
    if (f.weights) f.brain.load(f.weights);
    arena.eatT[f.id] = -1;
    world.clearTrail(arena, f.id);
  }
  respawnPrey(true);
}

function respawnPrey(initial = false) {
  const lv = levelNow();
  let bestPhase = Math.random() * Math.PI * 2;
  let bestMin = -Infinity;
  for (let k = 0; k < 16; k++) {
    const ph = (k / 16) * Math.PI * 2;
    const x = Math.cos(ph) * lv.orbit[0];
    const z = Math.sin(ph) * lv.orbit[0] * 0.96;
    let minD = Infinity;
    for (const f of flies) minD = Math.min(minD, Math.hypot(f.walker.x - x, f.walker.z - z));
    if (minD > bestMin) {
      bestMin = minD;
      bestPhase = ph;
    }
  }
  prey.reset(bestPhase, lv);
  arena.spider.visible = true;
  arena.spiderRing.visible = true;
  if (!initial) ui.toast('a fresh spider drops onto the tray');
}

// ---------------------------------------------------------------- progress --
function onProgress(m) {
  genRate = m.gensPerSec || 0;
  let nextExam = Infinity;

  for (let i = 0; i < flies.length; i++) {
    const src = m.flies[i];
    if (!src) continue;
    const f = flies[i];
    if (f.level !== src.level) f.level = src.level;
    f.name = src.name;
    f.algo = src.algo;
    f.algoLabel = src.algoLabel;
    f.gen = src.gen;
    f.status = src.status;
    f.ret = src.ret;
    f.catchRate = src.catchRate;
    f.examHits = src.examHits;
    f.untilExam = src.untilExam;
    f.curve = src.curve || [];
    if (src.weights) f.weights = src.weights;
    if (!f.status || f.status !== 'alumni') nextExam = Math.min(nextExam, f.untilExam ?? Infinity);

    const now = performance.now();
    if (f.weights && now - f.lastLoad > 3200) {
      f.lastLoad = now;
      f.brain.load(f.weights);
    }
  }

  if (performance.now() - lastHud > 110) {
    lastHud = performance.now();
    ui.setTop(matchNo, escapes, ...[0, 1, 2, 3].map((i) => flies[i].wins));
    ui.setNextExam(Number.isFinite(nextExam) ? nextExam : null);
    for (let i = 0; i < flies.length; i++) ui.updateFly(i, flies[i], genRate);
    if (ui.focused >= 0) ui.updateDetail(flies[ui.focused], flies[ui.focused].brain, flies[ui.focused].spikeHz);
  }
  if (performance.now() - lastSpark > 500) {
    lastSpark = performance.now();
    for (let i = 0; i < flies.length; i++) ui.drawSpark(i, flies[i].curve, flies[i].color);
  }
  if (!booted) {
    booted = true;
    ui.setBooted();
  }
}

function onEvent(m) {
  if (m.kind === 'graduate') {
    ui.toast(`<b>${esc(m.name)}</b> finished ${esc(m.levelName)}`);
  } else if (m.kind === 'alumni') {
    ui.toast(`<b>${esc(m.name)}</b> has graduated — still training at the hardest level`);
  }
}

// ------------------------------------------------------------------ match ---
function onCatch(i) {
  const f = flies[i];
  points[i]++;
  f.points = points[i];
  f.eating = EAT_TIME;
  f.catchX = prey.x;
  f.catchZ = prey.z;
  arena.eatT[i] = 0.0001;
  world.setEating(i, prey.x, prey.z);
  ui.toast(`<b>${esc(f.name)}</b> caught the spider · ${points[i]}/${WIN_POINTS}`);

  if (points[i] >= WIN_POINTS) {
    endMatch(i);
  }
}

function endMatch(i) {
  matchOver = true;
  const w = flies[i];
  w.wins++;
  const others = points.filter((_, j) => j !== i);
  const second = Math.max(...others);
  const score = `${points[i]}–${second}`;
  board.push({
    match: matchNo,
    winner: w.name,
    score,
    escapes,
    at: Date.now(),
    color: w.color,
  });
  ui.setBoard(board);
  ui.showWinner(w.name, matchNo, points[i], second, w.color, escapes);
  ui.toast(`<b>${esc(w.name)}</b> takes match ${matchNo} · ${score}`);

  let n = 10;
  ui.setCountdown(n);
  if (countdown) clearInterval(countdown);
  countdown = setInterval(() => {
    n--;
    ui.setCountdown(Math.max(0, n));
    if (n <= 0) {
      clearInterval(countdown);
      countdown = null;
      newMatch();
    }
  }, 1000);
}

function newMatch() {
  matchNo++;
  matchOver = false;
  points.fill(0);
  for (const f of flies) f.points = 0;
  escapes = 0;
  ui.hideWinner();
  resetArena();
  ui.setTop(matchNo, 0, ...flies.map((f) => f.wins));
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
  if (ui.focused >= 0) world.renderEye(ui.focused, flies[ui.focused].walker);
  if (stageVisible) world.render();
  requestAnimationFrame(frame);
}

function simulate(dt) {
  if (matchOver) return;
  const lv = levelNow();
  let finished = false;

  for (const f of flies) {
    if (f.eating > 0) {
      f.eating -= dt;
      if (f.eating <= 0) {
        f.eating = 0;
        arena.eatT[f.id] = -1;
        finished = true;
      }
      continue;
    }
    f.walker.step(f.brain, lv, dt);
    f.spikeHz += ((f.brain.spikeCount / 48) * 60 - f.spikeHz) * 0.05;
    f.frame++;
  }

  if (finished) respawnPrey();

  // the spider is frozen while someone is eating it
  let eating = false;
  for (const f of flies) if (f.eating > 0) eating = true;

  if (!eating && !prey.escaped) {
    const nearest = nearestFly();
    prey.step(dt, nearest.walker.x, nearest.walker.z);
  }

  if (prey.escaped) {
    escapes++;
    ui.toast('the spider escaped the tray');
    respawnPrey();
    return;
  }
  if (eating) return;

  let catcher = -1;
  let best = lv.reach;
  for (const f of flies) {
    const d = Math.hypot(f.walker.x - prey.x, f.walker.z - prey.z);
    if (d < best) {
      best = d;
      catcher = f.id;
    }
  }
  if (catcher >= 0) onCatch(catcher);
}

function nearestFly() {
  let best = flies[0];
  let bd = Infinity;
  for (const f of flies) {
    const d = Math.hypot(f.walker.x - prey.x, f.walker.z - prey.z);
    if (d < bd) {
      bd = d;
      best = f;
    }
  }
  return best;
}

function drawVisuals(now, dt) {
  let eater = -1;
  for (const f of flies) {
    world.updateFly(arena, f.id, f.walker, now, dt);
    if (f.eating > 0) eater = f.id;
    else if (!matchOver && f.frame % 3 === 0) world.pushTrail(arena, f.id, f.walker.x, f.walker.z);
    arena.markers[f.id].material.opacity =
      f.status === 'struggling' ? 0.35 : f.status === 'alumni' ? 0.5 : 0.9;
  }

  if (eater >= 0) {
    const f = flies[eater];
    const p = 1 - f.eating / EAT_TIME;
    const e = Math.min(1, p * 1.35);
    const k = e * e * (3 - 2 * e);
    const fly = arena.fly[eater].position;
    const face = Math.atan2(fly.x - f.catchX, fly.z - f.catchZ);
    world.updateSpider(
      arena,
      f.catchX + (fly.x - f.catchX) * k,
      f.catchZ + (fly.z - f.catchZ) * k,
      now,
      Math.max(0, 1 - k * 1.12),
      face,
    );
    arena.eatT[eater] += dt;
  } else if (!matchOver) {
    const tx = -Math.sin(prey.th) * prey.dir;
    const tz = Math.cos(prey.th) * prey.dir;
    world.updateSpider(arena, prey.x, prey.z, now, prey.escaped ? 0 : 1, Math.atan2(tx, tz));
  }
}
// ------------------------------------------------------------------ input ---
let dragging = false;
let moved = 0;

function focusShift() {
  return window.innerWidth > 900 ? 0.5 : 0;
}

function openFocus(i) {
  ui.openDetail(flies[i]);
  world.setFocus(i, focusShift());
  setTimeout(() => world.resizeEye(), 380);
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
  const i = world.pickFly(e.clientX, e.clientY);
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

for (let i = 0; i < flies.length; i++) {
  const card = document.getElementById(`card${i}`);
  if (!card) continue;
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
});

document.querySelectorAll('.js-board').forEach((b) =>
  b.addEventListener('click', () => ui.toggleBoard(board)),
);
document.getElementById('btnDetailClose').addEventListener('click', closeFocus);
document.getElementById('btnBoth').addEventListener('click', closeFocus);
document.getElementById('btnBoardClose').addEventListener('click', () => ui.closeSheets());
document.getElementById('scrim').addEventListener('click', closeFocus);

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
  if (ui.focused >= 0) {
    world.setFocus(ui.focused, focusShift());
    world.resizeEye();
  } else world.setCampus();
});
ro.observe(stageWrap);

// ------------------------------------------------------------------ save ----
function save() {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        v: 3,
        at: Date.now(),
        board,
        flies: flies.map((f) => ({
          name: f.name,
          level: f.level,
          gen: f.gen,
          cohort: matchNo,
          alumni: f.status === 'alumni',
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
    if (!d || !Array.isArray(d.flies) || d.flies.length !== 4) return null;
    return d;
  } catch (err) {
    return null;
  }
}

setInterval(save, 9000);
window.addEventListener('pagehide', save);

requestAnimationFrame(frame);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

window.__fc = { open: openFocus, close: closeFocus, flies, world, ui, prey, points };
