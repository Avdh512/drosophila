import { World, FLY_COLORS } from './scene.js';
import { Walker } from './walker.js';
import { FlyBrain, N_N } from './brain.js';
import { LEVELS } from './levels.js';
import { UI } from './ui.js';

const FLIES = [
  { name: 'Ada', algo: 'es', label: 'Evolution Strategies' },
  { name: 'Rex', algo: 'pg', label: 'REINFORCE' },
  { name: 'Nova', algo: 'cem', label: 'Cross-Entropy Method' },
  { name: 'Ash', algo: 'ars', label: 'Augmented Random Search' },
];
const KEY = 'flycademy.v4';
const DT = 1 / 60;
const WIN_POINTS = 3;
const EAT_TIME = 1.6;

const canvas = document.getElementById('stage');
const stageWrap = document.getElementById('stageWrap');
const world = new World(canvas);
const ui = new UI(FLY_COLORS);

const fresh = new URLSearchParams(location.search).has('fresh');
const saved = fresh ? null : loadSave();
let board = Array.isArray(saved?.board) ? saved.board.slice(-100) : [];

const flies = FLIES.map((cfg, i) => ({
  id: i,
  name: cfg.name,
  algo: cfg.algo,
  algoLabel: cfg.label,
  color: FLY_COLORS[i],
  arena: world.arenas[i],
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
  bestWeights: null,
  bestScore: -Infinity,
  curve: [],
  points: 0,
  escapes: 0,
  wins: 0,
  eating: 0,
  catchX: 0,
  catchZ: 0,
  spikeHz: 0,
  frame: 0,
  lastLoad: 0,
}));

let matchNo = 1;
let matchOver = false;
let countdown = null;
let lastHud = 0;
let lastSpark = 0;
let genRate = 0;
let booted = false;
let paused = false;
let lastSavedBest = [-Infinity, -Infinity, -Infinity, -Infinity];

ui.setBoard(board);
for (const f of flies) {
  const head = document.querySelector(`#card${f.id} .cardHead`);
  if (head) {
    const b = document.createElement('span');
    b.className = 'rankBadge';
    b.id = `card${f.id}rank`;
    b.textContent = '\u2014';
    head.prepend(b);
  }
}
if (saved) {
  matchNo = saved.matchNo || 1;
  for (let i = 0; i < flies.length; i++) flies[i].wins = (saved.wins && saved.wins[i]) || 0;
}
ui.setTop(matchNo, 0);
world.setCampus();
resetAll();
world.createEyeView(document.getElementById('eye'));
world.povWalkers = flies.map((f) => f.walker);

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const bootSeed = (Date.now() % 100000) | 0;
worker.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.type === 'progress') onProgress(m);
  else if (m.type === 'event') onEvent(m);
};
worker.postMessage({
  type: 'init',
  seed: bootSeed,
  saved: saved ? { flies: saved.flies } : null,
});

function levelNow() {
  let lv = 0;
  for (const f of flies) lv = Math.max(lv, f.level);
  return LEVELS[Math.min(3, lv)];
}

function spawnPrey(f) {
  const lv = levelNow();
  const phase = Math.random() * Math.PI * 2;
  f.walker.prey.reset(phase, lv);
  f.arena.spider.visible = true;
  f.arena.spiderRing.visible = true;
}

function resetAll() {
  const lv = levelNow();
  for (const f of flies) {
    f.eating = 0;
    f.arena.eatT = -1;
    const psi = Math.random() * Math.PI * 2;
    f.walker.reset(psi, Math.random() * Math.PI * 2, lv);
    f.brain.reset();
    if (f.weights) f.brain.load(f.weights);
    world.clearTrail(f.arena);
    spawnPrey(f);
  }
}

function rankFlies() {
  return flies.slice().sort(
    (a, b) =>
      b.points - a.points ||
      b.catchRate - a.catchRate ||
      b.wins - a.wins ||
      a.id - b.id,
  );
}

// ---------------------------------------------------------------- progress --
function onProgress(m) {
  genRate = m.gensPerSec || 0;
  let nextExam = Infinity;
  let totalEsc = 0;

  for (let i = 0; i < flies.length; i++) {
    const src = m.flies[i];
    if (!src) continue;
    const f = flies[i];
    if (f.level !== src.level) f.level = src.level;
    f.name = src.name;
    f.algo = src.algo;
    f.algoLabel = src.algoLabel;
    f.gen = src.gen;
    f.cohort = src.cohort || 0;
    f.status = src.status;
    f.ret = src.ret;
    f.catchRate = src.catchRate;
    f.examHits = src.examHits;
    f.untilExam = src.untilExam;
    f.curve = src.curve || [];
    if (src.weights) f.weights = src.weights;
    if (src.bestWeights) f.bestWeights = src.bestWeights;
    if (Number.isFinite(src.bestScore)) f.bestScore = src.bestScore;
    if (f.status !== 'alumni') nextExam = Math.min(nextExam, f.untilExam ?? Infinity);
    totalEsc += f.escapes;

    const now = performance.now();
    if (f.weights && now - f.lastLoad > 3200) {
      f.lastLoad = now;
      f.brain.load(f.weights);
    }
  }

  if (performance.now() - lastHud > 110) {
    lastHud = performance.now();
    ui.setTop(matchNo, totalEsc);
    ui.setRanks(rankFlies());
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
  if (m.kind === 'graduate') ui.toast(`<b>${esc(m.name)}</b> finished ${esc(m.levelName)}`);
  else if (m.kind === 'alumni') ui.toast(`<b>${esc(m.name)}</b> graduated — still training at the hardest level`);
}

// ------------------------------------------------------------------ match ---
function onCatch(f) {
  f.points++;
  f.eating = EAT_TIME;
  f.catchX = f.walker.prey.x;
  f.catchZ = f.walker.prey.z;
  f.arena.eatT = 0.0001;
  world.setEating(f.id, f.catchX, f.catchZ);
  ui.toast(`<b>${esc(f.name)}</b> caught its spider · ${f.points}/${WIN_POINTS}`);
  if (f.points >= WIN_POINTS) endMatch(f);
}

function endMatch(w) {
  matchOver = true;
  w.wins++;
  const second = Math.max(...flies.filter((f) => f !== w).map((f) => f.points));
  const score = `${w.points}–${second}`;
  const escapes = flies.reduce((a, f) => a + f.escapes, 0);
  board.push({ match: matchNo, winner: w.name, score, escapes, at: Date.now(), color: w.color });
  ui.setBoard(board);
  ui.setRanks(rankFlies());
  ui.showWinner(w.name, matchNo, w.points, second, w.color, escapes);
  ui.toast(`<b>${esc(w.name)}</b> takes match ${matchNo} · ${score}`);

  saveBest(true);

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
  for (const f of flies) {
    f.points = 0;
    f.escapes = 0;
  }
  ui.hideWinner();
  resetAll();
  ui.setTop(matchNo, 0);
  saveBest(true);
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
  if (ui.focused >= 0) world.renderEye(ui.focused, flies[ui.focused].walker);
  if (stageVisible) world.renderStage();
  requestAnimationFrame(frame);
}

function simulate(dt) {
  if (matchOver) return;
  const lv = levelNow();

  for (const f of flies) {
    if (f.eating > 0) {
      f.eating -= dt;
      if (f.eating <= 0) {
        f.eating = 0;
        f.arena.eatT = -1;
        spawnPrey(f);
      }
      continue;
    }
    f.walker.step(f.brain, lv, dt);
    f.spikeHz += ((f.brain.spikeCount / N_N) * 60 - f.spikeHz) * 0.05;
    f.frame++;

    if (f.walker.prey.escaped) {
      f.escapes++;
      ui.toast(`<b>${esc(f.name)}</b>'s spider escaped the tray`);
      spawnPrey(f);
      continue;
    }
    if (f.walker.dist < lv.reach) onCatch(f);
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
      const fly = a.fly.position;
      const face = Math.atan2(fly.x - f.catchX, fly.z - f.catchZ);
      world.updateSpider(
        a,
        f.catchX + (fly.x - f.catchX) * k,
        f.catchZ + (fly.z - f.catchZ) * k,
        now,
        Math.max(0, 1 - k * 1.12),
        face,
      );
      a.eatT += dt;
    } else {
      const p = f.walker.prey;
      const tx = -Math.sin(p.th) * p.dir;
      const tz = Math.cos(p.th) * p.dir;
      world.updateSpider(a, p.x, p.z, now, p.escaped ? 0 : 1, Math.atan2(tx, tz));
      if (f.frame % 3 === 0) world.pushTrail(a, f.walker.x, f.walker.z);
      a.marker.material.opacity =
        f.status === 'struggling' ? 0.35 : f.status === 'alumni' ? 0.5 : 0.9;
    }
  }
}

// ------------------------------------------------------------------ input ---
function openFocus(i) {
  ui.openDetail(flies[i]);
  setTimeout(() => world.resizeEye(), 380);
}

function closeFocus() {
  ui.closeSheets();
}

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  world.setZoom(world.zoom * (1 - e.deltaY * 0.0012));
}, { passive: false });

document.getElementById('btnZoomIn').addEventListener('click', () => world.setZoom(world.zoom * 1.15));
document.getElementById('btnZoomOut').addEventListener('click', () => world.setZoom(world.zoom / 1.15));
function toggleFull() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
    return;
  }
  if (stageWrap.classList.contains('fs')) {
    stageWrap.classList.remove('fs');
    document.body.classList.remove('fs-lock');
    world.resize();
    return;
  }
  const p = stageWrap.requestFullscreen?.();
  const fallback = () => {
    stageWrap.classList.add('fs');
    document.body.classList.add('fs-lock');
    setTimeout(() => world.resize(), 60);
  };
  if (p && p.catch) p.catch(fallback);
  else fallback();
}

document.getElementById('btnFull').addEventListener('click', toggleFull);
document.addEventListener('fullscreenchange', () => setTimeout(() => world.resize(), 130));

canvas.addEventListener('pointerup', (e) => {
  if (document.fullscreenElement) return;
  const i = world.pickFly(e.clientX, e.clientY);
  if (i >= 0) {
    if (ui.focused === i) closeFocus();
    else openFocus(i);
  }
});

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
  if (e.key === 'Escape') {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (stageWrap.classList.contains('fs')) {
      stageWrap.classList.remove('fs');
      document.body.classList.remove('fs-lock');
      world.resize();
    } else closeFocus();
  }
  if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey) toggleFull();
});

const ro = new ResizeObserver(() => {
  world.resize();
});
ro.observe(stageWrap);

// ------------------------------------------------------------------ save ----
// only ever write a fly's brain when its best score has improved
function saveBest(force = false) {
  // best brains only when they improve; scores when forced (match ends, unload)
  let improved = !!force;
  for (let i = 0; i < flies.length; i++) {
    if (flies[i].bestScore > lastSavedBest[i] + 1e-6) improved = true;
  }
  if (!improved) return;
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        v: 4,
        at: Date.now(),
        board,
        matchNo,
        wins: flies.map((f) => f.wins),
        points: flies.map((f) => f.points),
        escapes: flies.map((f) => f.escapes),
        flies: flies.map((f) => ({
          name: f.name,
          level: f.level,
          gen: f.gen,
          alumni: f.status === 'alumni',
          best: Number.isFinite(f.bestScore) ? f.bestScore : null,
          weights: f.bestWeights
            ? Array.from(f.bestWeights)
            : f.weights
              ? Array.from(f.weights)
              : null,
        })),
      }),
    );
    lastSavedBest = flies.map((f) => f.bestScore);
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

setInterval(saveBest, 4000);
window.addEventListener('pagehide', () => saveBest(true));

requestAnimationFrame(frame);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

window.__fc = {
  open: openFocus,
  close: closeFocus,
  flies,
  world,
  ui,
  points: () => flies.map((f) => f.points),
  saveState: () => ({
    v: 5,
    at: Date.now(),
    savedAt: new Date().toISOString(),
    seedBase: bootSeed,
    board,
    matchNo,
    wins: flies.map((f) => f.wins),
    points: flies.map((f) => f.points),
    escapes: flies.map((f) => f.escapes),
    flies: flies.map((f) => ({
      name: f.name,
      level: f.level,
      gen: f.gen,
      cohort: f.cohort || 0,
      alumni: f.status === 'alumni',
      best: Number.isFinite(f.bestScore) ? f.bestScore : null,
      weights: f.weights ? Array.from(f.weights) : null,
      bestWeights: f.bestWeights ? Array.from(f.bestWeights) : null,
      curve: (f.curve || []).slice(-220),
      status: f.status,
    })),
  }),
  applyState: (state) => {
    if (!state || !Array.isArray(state.flies)) return false;
    board = Array.isArray(state.board) ? state.board.slice(-100) : board;
    matchNo = state.matchNo || matchNo;
    for (let i = 0; i < flies.length; i++) {
      const s = state.flies[i];
      if (!s) continue;
      flies[i].wins = state.wins?.[i] || 0;
      flies[i].points = state.points?.[i] || 0;
      flies[i].escapes = state.escapes?.[i] || 0;
      flies[i].level = s.level | 0;
      flies[i].gen = s.gen | 0;
      flies[i].cohort = s.cohort | 0;
      flies[i].status = s.alumni ? 'alumni' : (s.status || 'learning');
      flies[i].bestScore = Number.isFinite(s.best) ? s.best : -Infinity;
      flies[i].curve = Array.isArray(s.curve) ? s.curve.slice() : [];
    }
    paused = false;
    worker.postMessage({ type: 'init', seed: state.seedBase || bootSeed, saved: { flies: state.flies } });
    ui.setBoard(board);
    ui.setTop(matchNo, flies.reduce((a, f) => a + f.escapes, 0));
    console.info(`[flycademy] restored worker state (match ${matchNo})`);
    return true;
  },
  setPaused: (v) => {
    paused = !!v;
    worker.postMessage({ type: 'pause', value: paused });
    const b = document.getElementById('btnPause');
    if (b) b.textContent = paused ? 'Resume' : 'Pause';
  },
  setSpeed: (v) => {
    const rps = v <= 1 ? 2 : v <= 2 ? 4 : v <= 4 ? 10 : v <= 8 ? 20 : 0;
    worker.postMessage({ type: 'speed', value: rps });
  },
  metrics: () => {
    const avgCatch = flies.reduce((a, f) => a + (f.catchRate || 0), 0) / flies.length;
    const totalGen = flies.reduce((a, f) => a + (f.gen || 0), 0);
    const best = Math.max(...flies.map((f) => (Number.isFinite(f.bestScore) ? f.bestScore : -1)));
    const curve = flies[0]?.curve || [];
    return {
      score: avgCatch,
      best,
      stage: Math.max(...flies.map((f) => f.level + 1)),
      step: totalGen,
      episode: matchNo,
      generation: Math.max(...flies.map((f) => f.gen || 0)),
      metric: 'catchRate',
      totalSteps: totalGen,
      config: { algorithms: ['es', 'pg', 'cem', 'ars'], seedBase: bootSeed, winPoints: WIN_POINTS },
      curves: {
        catchRate: curve.map((value, i) => ({ step: Math.max(0, totalGen - curve.length + i), value })),
      },
    };
  },
};
