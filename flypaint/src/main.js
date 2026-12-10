// Fly Bob Ross — application orchestrator.
// Boots the classroom, restores the fly's skills, runs the AI attempts, keeps
// the real canvas in sync with the 3D easel, and saves everything.

import { CONFIG, cloneConfig } from '../config.js';
import { Classroom } from './classroom.js';
import { PaintEngine } from './paint/engine.js';
import { UI, esc } from './ui.js';
import { AudioEngine } from './audio.js';
import { Persist } from './persist.js';
import { Policy } from './ai/policy.js';
import { PaintBrain, BrainPolicy } from './ai/flybrain.js';
import {
  makeSpec,
  targetPlan,
  makePlan,
  renderPlanToCanvas,
  scorePainted,
  scorePlan,
  stageThreshold,
} from './curriculum/targets.js';
import { MASTER_STYLE, landscapePlan } from './curriculum/planner.js';
import { promptScenePlan, promptSceneName } from './curriculum/prompt-scenes.js';
import { makeRunStamp, checkpointPayload } from './persist-core.js';
import { clamp, mulberry32 } from '../../flycore/rng.js';
import { mixHexes } from './paint/color.js';

const $ = (id) => document.getElementById(id);
const W = CONFIG.canvas.width;
const H = CONFIG.canvas.height;

const ui = new UI();
const audio = new AudioEngine(CONFIG.audio.volume);
const persist = new Persist();
const engine = new PaintEngine(W, H, CONFIG.staging.masterSeed);

let classroom = null;
let policies = {};
let state = null;
let target = null;
let anim = null;
let paintBrain = null;
let worker = null;
let training = false;
let trainingResolve = null;
let trainLoops = 0;
let lastVersion = -1;
let studioOpen = false;
let ghostOn = true;
let timelapse = null;
let env = null;
let booted = false;
let busyFinishing = false;
let busySince = 0;
let celebrateTimer = null;
let audioStarted = false;

const params = new URLSearchParams(location.search);
const freshRequested = params.has('fresh') || params.get('fresh') === '1';

// -----------------------------------------------------------------------------
// State
// -----------------------------------------------------------------------------
function freshState(seed = (CONFIG.staging.masterSeed + (Date.now() % 90000)) >>> 0) {
  return {
    stage: 1,
    episode: 0,
    attempt: 0,
    seed,
    brainSeed: seed,
    rng: { global: (seed ^ 0x9e3779b9) >>> 0, episode: (seed ^ 0x85ebca6b) >>> 0 },
    weights: {},
    optimizer: {},
    rewards: {},
    scores: {},
    passed: [],
    best: null,
    galleryCounter: 0,
    gallery: [],
    promptMemory: [],
    lastPrompt: '',
    stats: {},
    autoPrompt: null,
    config: cloneConfig(),
    env: null,
    mode: 'idle',
    style: 'oil',
    tts: false,
    untilPass: false,
    lastScore: null,
    lastMetrics: null,
    lastExamStage: null,
    lastDuration: 0,
    signed: false,
    beforeURL: null,
    afterURL: null,
    galleryItems: [],
    styleBlend: null,
    referenceCanvas: null,
    referenceStyle: null,
    promptStyle: null,
  };
}

function stateFromCheckpoint(d) {
  const s = freshState(d.seed ?? 1);
  Object.assign(s, {
    stage: d.stage ?? 1,
    episode: d.episode ?? 0,
    attempt: d.attempt ?? 0,
    seed: d.seed ?? s.seed,
    brainSeed: d.brainSeed ?? d.seed ?? s.seed,
    rng: d.rng || s.rng,
    weights: d.weights || {},
    optimizer: d.optimizer || {},
    rewards: d.rewards || {},
    scores: d.scores || {},
    passed: Array.isArray(d.passed) ? d.passed.slice() : [],
    best: d.best || null,
    galleryCounter: d.galleryCounter ?? 0,
    gallery: Array.isArray(d.gallery) ? d.gallery : [],
    promptMemory: Array.isArray(d.promptMemory) ? d.promptMemory : [],
    lastPrompt: d.lastPrompt || '',
    stats: d.stats || {},
    config: d.config || cloneConfig(),
    env: d.env || null,
    style: d.style || 'oil',
  });
  return s;
}

function ensureBrain(seed = state?.brainSeed ?? state?.seed ?? 1) {
  const s = seed >>> 0;
  if (!paintBrain || paintBrain.seed !== s) paintBrain = new PaintBrain(s);
  return paintBrain;
}

function ensurePolicies() {
  let lastWeights = null;
  for (let stage = 1; stage <= 6; stage++) {
    if (!policies[stage]) {
      let w = state.weights?.[stage];
      if (!w && lastWeights) w = lastWeights;
      policies[stage] = new Policy(w || null);
      if (!state.weights[stage]) state.weights[stage] = Array.from(policies[stage].weights);
    }
    lastWeights = state.weights[stage] || Array.from(policies[stage].weights);
  }
}

function optimizer(stage) {
  if (!state.optimizer[stage]) {
    state.optimizer[stage] = {
      type: 'es',
      sigma: CONFIG.training.sigma,
      mean: Array.from(policies[stage].weights),
      generation: 0,
      elite: CONFIG.training.elite,
      curve: [],
      bestScore: state.scores[stage] ?? null,
      attempts: state.rewards[stage]?.length || 0,
    };
  }
  return state.optimizer[stage];
}

function currentStage() {
  return state.stage;
}

function threshold(stage = state.stage) {
  return stageThreshold(stage);
}

function curveFor(stage) {
  const exam = state.rewards[stage] || [];
  const train = state.optimizer[stage]?.curve || [];
  if (!train.length) return exam.slice(-160);
  return [...train.slice(-120), ...exam.slice(-40)];
}

function bestFor(stage) {
  const a = state.optimizer[stage]?.bestScore;
  const b = state.rewards[stage]?.length ? Math.max(...state.rewards[stage]) : null;
  const c = state.scores[stage];
  return Math.max(...[a, b, c].filter((v) => Number.isFinite(v)), 0);
}

function attemptsFor(stage) {
  return (state.rewards[stage]?.length || 0) + (state.optimizer[stage]?.attempts || 0);
}

// -----------------------------------------------------------------------------
// Prompt memory + the fly's inner voice
// -----------------------------------------------------------------------------
const PROMPT_KEY = 'flypaint.promptMemory.v1';

function hashPrompt(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < String(s).length; i++) {
    h ^= String(s).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function loadPromptMemoryLocal() {
  try {
    const raw = localStorage.getItem(PROMPT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function savePromptMemoryLocal(list = state?.promptMemory || []) {
  try {
    localStorage.setItem(PROMPT_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {}
}

function mergePromptMemory(a = [], b = []) {
  const by = new Map();
  for (const it of [...a, ...b]) {
    if (!it || !it.prompt) continue;
    const prev = by.get(it.prompt);
    if (!prev || (it.bestScore || 0) > (prev.bestScore || 0)) by.set(it.prompt, { ...prev, ...it });
    else by.set(it.prompt, { ...it, ...prev, bestScore: Math.max(prev.bestScore || 0, it.bestScore || 0) });
  }
  return Array.from(by.values()).sort((p, q) => (q.updatedAt || '').localeCompare(p.updatedAt || '')).slice(0, 30);
}

function recordPromptMemory(ap, bestGalleryId = null) {
  if (!ap?.prompt) return;
  const list = state.promptMemory || [];
  const prev = list.find((p) => p.prompt === ap.prompt);
  const entry = {
    prompt: ap.prompt,
    targetStyle: ap.targetStyle,
    bestStyle: ap.best?.style || ap.style,
    bestScore: ap.best?.score >= 0 ? ap.best.score : 0,
    attempts: ap.attempt || 0,
    bestGalleryId: bestGalleryId || prev?.bestGalleryId || null,
    updatedAt: new Date().toISOString(),
    seed: ap.seed,
  };
  const next = [entry, ...list.filter((p) => p.prompt !== ap.prompt)].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 30);
  state.promptMemory = next;
  savePromptMemoryLocal(next);
  updatePromptHistory();
}

function updatePromptHistory() {
  ui.setPromptHistory(state?.promptMemory || [], {
    onUse: (it) => {
      state.lastPrompt = it.prompt;
      syncPromptInputs();
      ui.toast(`Prompt loaded: <b>${esc(it.prompt)}</b>. Press Auto-paint.`, 'good');
    },
    onOpen: (it) => {
      const item = (state.galleryItems || []).find((g) => g.id === it.bestGalleryId || g.id === it.bestGalleryId?.replace(/\.png$/, ''));
      if (item) openViewer(item);
      else ui.toast('That painting is not in the current gallery list.', 'warn');
    },
  });
}

function syncPromptInputs() {
  const p = state?.lastPrompt || '';
  const a = $('promptInline');
  const b = $('promptInput');
  if (a) a.value = p;
  if (b) b.value = p;
}

function stageThought(stage = state.stage) {
  return {
    1: 'I am holding the brush. Gentle grip, gentle pressure. Just one clean little mark.',
    2: 'Straight line, curve, dot, zigzag. Slow is smooth. Smooth is happy.',
    3: 'Colour is friendship. Yellow and blue make green. Maybe a little more blue.',
    4: 'A circle becomes a sun. A triangle becomes a roof. Shapes are kind.',
    5: 'Sky first. Far things high and pale. Near things low and warm.',
    6: 'Sky first, then mountains, then water, then one happy little cabin. No mistakes.',
  }[stage] || 'I am looking at the canvas. One brave little mark first.';
}

function updateThoughtForStage(stage = state.stage, extra = {}) {
  const conf = extra.confidence ?? bestFor(stage) ?? 0.28;
  const prompt = extra.prompt !== undefined ? extra.prompt : state.lastPrompt;
  const meta = extra.meta || `stage ${stage} · ${state.tool || 'round'} · ${Math.round((state.brushSize || 22))}px · seed ${target?.seed ?? '—'}`;
  ui.setThought(extra.text || stageThought(stage), { stage, meta, confidence: conf, prompt });
}

// -----------------------------------------------------------------------------
// Prompt auto-paint loop
//
// This loop is deliberately designed to keep going until the artist presses
// Stop: it never auto-stops on an attempt cap, and the prompt, best style and
// attempt count are mirrored to localStorage so reopening the page picks the
// brush back up where it left off.
// -----------------------------------------------------------------------------
const DEFAULT_PROMPT = 'snowy mountain with a cabin, warm window';
const AUTO_PROMPT_KEY = 'flypaint.autoPrompt.v1';

function saveAutoPromptLocal(active = true) {
  try {
    const ap = state?.autoPrompt;
    if (!ap) {
      const prev = loadAutoPromptLocal();
      if (prev) localStorage.setItem(AUTO_PROMPT_KEY, JSON.stringify({ ...prev, active: false }));
      return;
    }
    localStorage.setItem(AUTO_PROMPT_KEY, JSON.stringify({
      active: !!active,
      prompt: ap.prompt,
      targetStyle: ap.targetStyle,
      style: ap.style,
      best: ap.best,
      seed: ap.seed,
      attempt: ap.attempt,
      initialScore: ap.initialScore ?? null,
      noImprove: ap.noImprove || 0,
      sigma: ap.sigma || 0.16,
      startedAt: ap.startedAt,
      bestGalleryId: ap.bestGalleryId || null,
    }));
  } catch {}
}

function loadAutoPromptLocal() {
  try {
    const raw = localStorage.getItem(AUTO_PROMPT_KEY);
    if (!raw) return null;
    const it = JSON.parse(raw);
    return it && it.prompt ? it : null;
  } catch {
    return null;
  }
}

function buildPromptTarget(prompt, targetStyle, seed) {
  const spec = makeSpec(6, seed >>> 0);
  const tplan = promptScenePlan(prompt, targetStyle, spec, seed >>> 0, { stage: 6, master: true });
  return {
    spec,
    tplan,
    canvas: renderPlanToCanvas(tplan, W, H, { background: false }),
  };
}

// A fresh composition for every attempt. The base seed is kept for resuming,
// but each try gets its own layout (sun, peaks, trees, cabin, waves…) so the
// fly does not repaint the same picture forever.
function promptAttemptSeed(base, attempt) {
  let x = (base >>> 0) ^ Math.imul((attempt + 1) >>> 0, 0x9e3779b1);
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

function startPromptLoop(promptRaw) {
  startAudio();
  const typed = String(promptRaw || '').trim();
  const prompt = typed || DEFAULT_PROMPT;
  if (!typed) {
    if ($('promptInline')) $('promptInline').value = prompt;
    if ($('promptInput')) $('promptInput').value = prompt;
  }
  if (state.autoPrompt?.active) stopAuto('restarting with a new prompt');
  // A new prompt should take the brush immediately, not wait for the previous
  // attempt to finish painting a different scene.
  if (anim?.active) {
    anim = null;
    state.mode = 'idle';
  }
  if (training) {
    worker?.postMessage({ type: 'cancel' });
    training = false;
    ui.setTrainState('ready');
  }
  const targetStyle = promptStyle(prompt);
  const seed = (hashPrompt(prompt) ^ (Date.now() & 0xffffff)) >>> 0;
  const { spec, tplan, canvas } = buildPromptTarget(prompt, targetStyle, seed);
  const startStyle = MASTER_STYLE.map((v, i) =>
    clamp(v * 0.55 + (targetStyle[i] ?? v) * 0.25 + (Math.random() - 0.5) * 0.3, 0, 1),
  );
  state.autoPrompt = {
    active: true,
    prompt,
    targetStyle,
    style: startStyle,
    best: { score: -1, style: startStyle.slice() },
    spec,
    seed,
    targetCanvas: canvas,
    targetMeta: tplan.meta,
    attempt: 0,
    initialScore: null,
    noImprove: 0,
    sigma: 0.16,
    startedAt: new Date().toISOString(),
    bestGalleryId: null,
  };
  state.lastPrompt = prompt;
  state.promptMemory = mergePromptMemory(state.promptMemory, [{ prompt, bestScore: 0, attempts: 0, updatedAt: new Date().toISOString() }]);
  savePromptMemoryLocal(state.promptMemory);
  saveAutoPromptLocal(true);
  updatePromptHistory();
  syncPromptInputs();
  $('btnStopAuto').hidden = false;
  const sceneName = promptSceneName(prompt);
  ui.setAutoStatus('auto · planning', true);
  ui.setThought(`The prompt says “${prompt}”. I am planning a ${sceneName} — sky first, then the land, then one happy detail.`, {
    stage: 6,
    meta: `prompt mode · ${sceneName} · seed ${seed}`,
    confidence: 0.3,
    prompt,
  });
  ui.teacher(`“${prompt}” — a lovely idea. I will keep painting this ${sceneName} until you tell me to stop.`);
  ui.setTab('classroom');
  ui.closeModals();
  setCamera('follow');
  lastAutoTick = performance.now();
  setTimeout(() => runPromptAttempt(), 350);
}

let lastAutoTick = 0;

function runPromptAttempt() {
  const ap = state.autoPrompt;
  if (!ap?.active) return;
  if (busyFinishing || anim?.active || training) {
    setTimeout(runPromptAttempt, 650);
    return;
  }
  lastAutoTick = performance.now();
  ap.attempt++;
  const seed = promptAttemptSeed(ap.seed, ap.attempt);
  const built = buildPromptTarget(ap.prompt, ap.targetStyle, seed);
  ap.currentSeed = seed;
  ap.spec = built.spec;
  ap.targetCanvas = built.canvas;
  ap.targetMeta = built.tplan.meta;
  const best = ap.best?.score >= 0 ? Math.round(ap.best.score * 100) : '—';
  ui.setAutoStatus(`auto · attempt ${ap.attempt} · best ${best}`, true);
  const sceneName = promptSceneName(ap.prompt);
  ui.setThought(`Attempt ${ap.attempt}. Painting a ${sceneName} — sky, land, light, one happy little detail.`, {
    stage: 6,
    meta: `prompt mode · attempt ${ap.attempt} · layout ${seed.toString(16).slice(-6)} · sigma ${ap.sigma.toFixed(3)}`,
    confidence: ap.best?.score >= 0 ? ap.best.score : 0.28,
    prompt: ap.prompt,
  });
  watchAttempt({
    free: true,
    stageOverride: 6,
    styleOverride: ap.style.slice(),
    targetOverride: {
      seed,
      spec: built.spec,
      canvas: built.canvas,
      meta: built.tplan.meta,
    },
    autoPrompt: true,
    auto: true,
  });
}

function handlePromptAttemptResult(ctx, result) {
  const ap = state.autoPrompt;
  if (!ap?.active) return;
  lastAutoTick = performance.now();
  if (ap.initialScore == null) ap.initialScore = result.score;
  const improved = ap.best.score < 0 || result.score > ap.best.score + 1e-4;
  if (improved) {
    ap.best = { score: result.score, style: ap.style.slice() };
    ap.noImprove = 0;
    ap.sigma = Math.max(0.035, ap.sigma * 0.82);
    // The saved painting is the newest one; remember its gallery id.
    ap.bestGalleryId = state.lastSavedBase || ap.bestGalleryId;
    recordPromptMemory(ap, ap.bestGalleryId);
    state.lastPrompt = ap.prompt;
  } else {
    ap.noImprove++;
    ap.sigma = Math.min(0.3, ap.sigma * 1.12);
  }
  const gain = ap.best.score - (ap.initialScore ?? ap.best.score);
  ui.setAutoStatus(`auto · attempt ${ap.attempt} · best ${Math.round(ap.best.score * 100)} · +${Math.max(0, Math.round(gain * 100))}`, true);
  ui.setThought(
    improved
      ? `That one felt better. I can see the ${ap.prompt.includes('snow') ? 'snow catching the light' : 'world settling into place'}. I will keep this brush and try one more.`
      : `Not quite. A happy accident. I will step back toward the best attempt and try a different mix.`,
    {
      stage: 6,
      meta: `prompt mode · best ${Math.round(ap.best.score * 100)}/100 · ${ap.attempt} attempts`,
      confidence: ap.best.score,
      prompt: ap.prompt,
    },
  );
  saveAutoPromptLocal(true);
  // Never stop on a cap: the artist presses Stop. After a long plateau, kick
  // the search harder so it keeps producing visibly different attempts.
  if (ap.noImprove > 0 && ap.noImprove % 8 === 0) {
    ap.sigma = 0.26;
    ap.style = ap.best.style.map((v) => clamp(v + (Math.random() - 0.5) * 0.4, 0, 1));
  } else {
    // Hill-climb toward the best style, with a gentle pull toward the prompt.
    ap.style = ap.best.style.map((v, i) =>
      clamp(v * 0.86 + (ap.targetStyle[i] ?? v) * 0.14 + (Math.random() - 0.5) * ap.sigma, 0, 1),
    );
  }
  saveAutoPromptLocal(true);
  lastAutoTick = performance.now();
  setTimeout(() => runPromptAttempt(), 700);
}

// If a scoring error or a lost callback ever ends an attempt without reaching
// handlePromptAttemptResult, nudge the loop back to life instead of silently
// letting the canvas go quiet.
function autoPromptWatchdog(now) {
  const ap = state.autoPrompt;
  if (busyFinishing && now - busySince > 20000) {
    // A save/scoring promise never settled; unstick the loop rather than
    // letting the canvas go quiet forever.
    busyFinishing = false;
  }
  if (!ap?.active) return;
  if (anim?.active || busyFinishing || training) {
    lastAutoTick = now;
    return;
  }
  if (!lastAutoTick) lastAutoTick = now;
  if (now - lastAutoTick > 7000) {
    lastAutoTick = now;
    runPromptAttempt();
  }
}

function resumeAutoPrompt() {
  if (freshRequested) return false;
  const saved = loadAutoPromptLocal();
  if (!saved?.active || !saved.prompt) return false;
  const prompt = saved.prompt;
  const targetStyle = Array.isArray(saved.targetStyle) && saved.targetStyle.length ? saved.targetStyle : promptStyle(prompt);
  const seed = Number(saved.seed) >>> 0;
  const { spec, tplan, canvas } = buildPromptTarget(prompt, targetStyle, seed);
  const best = saved.best && Number.isFinite(saved.best.score) ? saved.best : { score: -1, style: targetStyle.slice() };
  state.autoPrompt = {
    active: true,
    prompt,
    targetStyle,
    style: Array.isArray(saved.style) && saved.style.length ? saved.style : targetStyle.slice(),
    best,
    spec,
    seed,
    targetCanvas: canvas,
    targetMeta: tplan.meta,
    attempt: saved.attempt || 0,
    initialScore: Number.isFinite(saved.initialScore) ? saved.initialScore : null,
    noImprove: saved.noImprove || 0,
    sigma: saved.sigma || 0.16,
    startedAt: saved.startedAt || new Date().toISOString(),
    bestGalleryId: saved.bestGalleryId || null,
  };
  state.lastPrompt = prompt;
  syncPromptInputs();
  $('btnStopAuto').hidden = false;
  const bestText = best.score >= 0 ? `${Math.round(best.score * 100)}/100` : 'warming up';
  ui.setAutoStatus(`resumed · best ${bestText}`, true);
  ui.teacher('Picking the brush back up where we left it. I will keep painting until you press Stop.');
  ui.globalToast(`<b>Auto-painting resumed</b> — ${esc(prompt)} · best ${bestText}. It keeps going until you press <b>Stop</b>.`, 'good');
  setCamera('follow');
  lastAutoTick = performance.now();
  setTimeout(() => runPromptAttempt(), 1500);
  return true;
}

function stopAuto(reason = 'Paused by the artist.') {
  let stopped = false;
  if (state.autoPrompt?.active) {
    const ap = state.autoPrompt;
    recordPromptMemory(ap, ap.bestGalleryId);
    state.lastPrompt = ap.prompt;
    saveAutoPromptLocal(true);
    state.autoPrompt = null;
    saveAutoPromptLocal(false);
    $('btnStopAuto').hidden = true;
    ui.setAutoStatus(`stopped · ${reason}`, false);
    ui.teacher(reason);
    ui.toast(`Auto-paint stopped. Best prompt score <b>${Math.round((ap.best?.score || 0) * 100)}/100</b>.`, 'good');
    stopped = true;
  }
  if (state.untilPass) {
    state.untilPass = false;
    training = false;
    worker?.postMessage({ type: 'cancel' });
    $('btnStopAuto').hidden = true;
    ui.setAutoStatus('stopped', false);
    ui.toast('Auto improve stopped.', 'warn');
    stopped = true;
  }
  if (!stopped) $('btnStopAuto').hidden = true;
  saveNow({ silent: true }).catch(() => {});
}

function nextSeed() {
  state.rng.episode = (state.rng.episode + 1) >>> 0;
  return (state.rng.episode ^ (state.stage * 0x9e3779b1) ^ ((state.attempt + 1) * 0x85ebca6b)) >>> 0;
}

// -----------------------------------------------------------------------------
// Boot
// -----------------------------------------------------------------------------
async function boot() {
  try {
    if (freshRequested) {
      try { localStorage.removeItem(AUTO_PROMPT_KEY); } catch {}
    }
    ui.setBoot(6, 'opening the paint box');
    await persist.init();
    ui.setSaveMode(persist.isServer ? 'disk' : 'browser storage');
    persist.onSave = (info) => {
      // Persist already logs; keep the console line explicit and short.
      if (info.kind === 'checkpoints') console.info(`[save] ${info.name}`);
    };

    ui.setBoot(22, 'setting up the easel');
    classroom = new Classroom($('scene'));
    classroom.setCanvasCanvas(engine.buffer);
    classroom.resize();
    ui.setBoot(30, 'loading the Drosophila model');
    await classroom.flyReady;
    ui.setBoot(36, 'the fly has its brush');

    ui.setBoot(40, 'looking for a saved brush');
    let loaded = null;
    if (!freshRequested) loaded = await persist.loadLatest();
    state = loaded ? stateFromCheckpoint(loaded.data) : freshState();
    paintBrain = new PaintBrain(state.brainSeed ?? state.seed);
    const localPrompts = loadPromptMemoryLocal();
    state.promptMemory = mergePromptMemory(state.promptMemory || [], localPrompts);
    state.lastPrompt = state.lastPrompt || state.promptMemory[0]?.prompt || '';
    if (loaded) {
      const opt = state.optimizer[state.stage] || {};
      console.info(
        `[resume] loaded latest.ckpt — stage ${state.stage}, episode ${state.episode}, attempt ${state.attempt}, best ${(bestFor(state.stage) * 100).toFixed(0)}/100, checkpoint ${loaded.data.savedAt}`,
      );
    } else if (freshRequested) {
      console.info('[resume] ?fresh=1 — starting a clean fly');
    } else {
      console.info('[resume] no checkpoint found — a fresh fly');
    }

    ensurePolicies();
    engine.seed = state.seed;
    engine.reset(state.seed);
    classroom.setCanvasCanvas(engine.buffer);
    lastVersion = engine.version;

    env = {
      browser: navigator.userAgent,
      language: navigator.language,
      platform: navigator.platform,
      screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '—',
      dpr: window.devicePixelRatio || 1,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      server: persist.health || null,
      packages: [],
      seed: state.seed,
      startedAt: new Date().toISOString(),
      appVersion: CONFIG.version,
    };
    state.env = env;
    state.config = cloneConfig();

    await persist.startRun(state.config, env);
    bindEvents();
    ui.setTTS(false);
    classroom.attachEyeView($('flyEye'));
    if (!state.lastPrompt) state.lastPrompt = DEFAULT_PROMPT;
    syncPromptInputs();
    updatePromptHistory();
    ui.setBoot(62, 'hanging the gallery frames');
    prepareStage(state.stage, { clear: true, quiet: true });
    await refreshGallery();
    ui.setBoot(88, 'sweeping the floor');
    await sleep(180);
    ui.hideBoot();
    booted = true;

    if (loaded) {
      ui.teacher(
        `Welcome back. We found your brush at Stage ${state.stage} — ${state.episode} episodes of happy practice. Everything is exactly where you left it.`,
      );
      ui.toast(
        `Resumed <b>latest.ckpt</b> · Stage ${state.stage} · episode ${state.episode}`,
        'good',
      );
      ui.globalToast(
        `Loaded <b>latest.ckpt</b> — Stage ${state.stage}, episode ${state.episode}, best ${Math.round(bestFor(state.stage) * 100)}/100. <span class="fine">${esc(loaded.data.savedAt || '')}</span>`,
        'good',
      );
      setCamera('easel');
    } else {
      ui.teacher(CONFIG.teacher.lines.welcome);
      setCamera('wide');
    }
    setCamera('wide');
    updateThoughtForStage(state.stage);
    startLoop();
    // If auto-paint was running when the tab closed, pick the brush back up.
    if (!resumeAutoPrompt()) {
      // otherwise leave the classroom calm and ready
    }
  } catch (err) {
    console.error(err);
    ui.setBoot(100, 'the easel wobbled — check the console');
    ui.globalToast(`<b>Startup error:</b> ${esc(err.message || err)}`, 'warn');
    document.getElementById('bootLine').textContent = String(err.message || err);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// -----------------------------------------------------------------------------
// Stage / target
// -----------------------------------------------------------------------------
function prepareStage(stage, opts = {}) {
  const { clear = true, quiet = false } = opts;
  state.stage = stage;
  state.mode = 'idle';
  state.signed = false;
  ensurePolicies();
  const policy = policies[stage];
  state.weights[stage] = Array.from(policy.weights);
  optimizer(stage);

  const seed = (state.rng.episode + stage * 7919 + state.attempt * 104729) >>> 0;
  target = buildTarget(stage, seed);
  if (clear) {
    engine.reset(seed);
    engine.setColor(state.paint || CONFIG.palette[7].hex);
    engine.dip();
    classroom.setCanvasCanvas(engine.buffer);
    lastVersion = engine.version;
    state.beforeURL = engine.toDataURL();
    state.afterURL = null;
    state.lastScore = null;
    state.lastMetrics = null;
  }
  classroom.setTargetCanvas(target.canvas, stage === 1 ? 0.2 : 0.13);
  classroom.setTargetVisible(true);
  classroom.setChalkboard(stage, state.passed, state.scores);
  if (!quiet) ui.teacherTip(stage);

  ui.setStagePill(stage, state.scores, state.passed);
  ui.buildLadder(state, selectStage);
  ui.setScore(state.scores[stage] ?? null, state.lastExamStage === stage ? state.lastMetrics : {}, { stage });
  ui.drawCurve(curveFor(stage), threshold(stage), bestFor(stage) || null);
  ui.setChartFoot(bestFor(stage) || null, attemptsFor(stage));
  ui.setMood(stage, state.scores[stage], state.passed.includes(stage));
  ui.setNextVisible(state.passed.includes(stage) && stage < 6);
  state.lastTarget = target;
  ui.setTrainState(training ? 'training' : state.optimizer[stage]?.curve?.length ? 'trained' : 'ready');
  ui.setTrainNote(
    state.optimizer[stage]?.curve?.length
      ? `Gen ${state.optimizer[stage].generation} · best ${Math.round((state.optimizer[stage].bestScore || 0) * 100)}/100. Watch an attempt, or keep practising.`
      : 'The fly starts with no skill. Evolution Strategies searches a tiny policy in the background.',
  );
  ui.setPaintingsCount(state.galleryItems.length || state.gallery.length || 0);
  ui.showBeforeAfter(state.beforeURL, null);
  clearCanvasEl($('afterCanvas'));
  updateThoughtForStage(stage, {
    confidence: state.scores[stage] ?? bestFor(stage) ?? 0.28,
    prompt: state.lastPrompt,
  });
}

function buildTarget(stage, seed, opts = {}) {
  if (opts.reference) {
    const spec = makeSpec(stage, seed);
    return { stage, seed, spec, plan: { strokes: [], meta: {} }, meta: { reference: true }, canvas: opts.reference };
  }
  const spec = makeSpec(stage, seed);
  const tplan = targetPlan(stage, spec);
  const canvas = renderPlanToCanvas(tplan, W, H, { background: false });
  return { stage, seed, spec, plan: tplan, meta: tplan.meta, canvas };
}

function selectStage(stage) {
  if (state.autoPrompt?.active) stopAuto('Paused when changing lessons.');
  if (training) {
    ui.toast('Let the little fly finish practising first.', 'warn');
    return;
  }
  const maxOpen = Math.min(6, (state.passed.length ? Math.max(...state.passed) : 0) + 1);
  if (stage > maxOpen && !state.passed.includes(stage)) {
    ui.toast('Pass the previous lesson to unlock this one.', 'warn');
    return;
  }
  ui.closeModals();
  ui.openStudio(false);
  studioOpen = false;
  prepareStage(stage, { clear: true });
  setCamera(stage >= 5 ? 'easel' : 'wide');
  ui.setTab('classroom');
}

// -----------------------------------------------------------------------------
// AI attempt
// -----------------------------------------------------------------------------
function watchAttempt(opts = {}) {
  startAudio();
  if (state.autoPrompt?.active && !opts.autoPrompt) stopAuto('Paused for a manual attempt.');
  if (training) {
    ui.toast('Practice is running — give it a moment.', 'warn');
    return;
  }
  if (anim?.active) {
    anim.skip = true;
    ui.toast('Skipping to the last happy stroke…');
    return;
  }
  if (busyFinishing) return;
  const stage = opts.stageOverride || state.stage;
  const seed = opts.targetOverride?.seed ?? nextSeed();
  const free = !!opts.free;
  const reference = opts.reference || null;
  const styleOverride = opts.styleOverride || null;

  state.beforeURL = engine.toDataURL();
  state.signed = false;
  state.lastDuration = 0;

  const built = opts.targetOverride
    ? {
        stage,
        seed,
        spec: opts.targetOverride.spec,
        plan: opts.targetOverride.plan || { strokes: [], meta: opts.targetOverride.meta || {} },
        meta: opts.targetOverride.meta || {},
        canvas: opts.targetOverride.canvas,
      }
    : buildTarget(stage, seed, { reference });
  target = built;
  classroom.setTargetCanvas(target.canvas, stage === 1 ? 0.2 : 0.13);
  classroom.setTargetVisible(true);

  const brain = ensureBrain(seed);
  const attemptNo = state.autoPrompt?.attempt || state.attempt || 0;
  brain.beginAttempt(seed, attemptNo);
  const policy = policies[stage];
  const brainPolicy = new BrainPolicy(policy, brain, { stage, seed });
  // Prompt mode bypasses the policy with an explicit style vector; let the
  // connectome colour that vector too, so attempts never share one mood.
  const brainStyle = styleOverride
    ? brain.modulate(styleOverride, { stage, seed, style: styleOverride, attempt: attemptNo })
    : null;
  const plan = makePlan(stage, brainPolicy, built.spec, seed, {
    styleOverride: brainStyle,
    styleBlend: state.styleBlend,
    prompt: opts.prompt || (opts.autoPrompt ? state.autoPrompt?.prompt : null),
  });
  plan.meta.brain = brain.metrics();
  ui.setBrain?.(brain.metrics());

  state.attemptContext = { stage, spec: built.spec, target: built, plan, free, reference: !!reference, seed, autoPrompt: !!opts.autoPrompt, autoPromptPrompt: opts.autoPrompt ? (state.autoPrompt?.prompt || null) : null };
  state.mode = free ? 'free' : 'watching';
  state.lastExamStage = stage;
  ui.closeModals();
  ui.openStudio(false);
  studioOpen = false;
  ui.setModeChip(free ? 'free painting' : 'watching the fly');
  ui.setTrainState('painting');
  ui.setTrainNote(`Stage ${stage} · ${plan.strokes.length} planned strokes · seed ${seed} · connectome ${(brain.metrics().activity * 100).toFixed(1)}% active`);
  if (!free) {
    ui.drawCurve(curveFor(stage), threshold(stage), bestFor(stage) || null);
  }
  if (opts.auto !== true) ui.teacher(free ? 'A free little painting. Let us see where the brush wants to go.' : 'Watch the little brush. Slow is smooth, and smooth is happy.');
  audio.buzz();
  startAnimation(plan, built);
}

function startAnimation(plan, built) {
  engine.fastMode = true;
  engine.reset(built.seed);
  engine.setColor(state.paint || CONFIG.palette[7].hex);
  engine.dip();
  classroom.setCanvasCanvas(engine.buffer);
  lastVersion = engine.version;
  anim = {
    plan,
    strokes: (plan.strokes || []).filter(
      (s) => s.tool === 'gradient' || s.tool === 'glow' || (s.points && s.points.length),
    ),
    si: 0,
    pi: 0,
    current: null,
    active: true,
    speed: state.autoPrompt?.active ? 9 : state.untilPass ? 5 : 3.2,
    elapsed: 0,
    ctx: state.attemptContext,
  };
  if (!anim.strokes.length) finishAnimation();
}

function placeFly(u, v, stroke, meta) {
  if (!classroom) return;
  classroom.placeFlyAtCanvas(u, v, {
    grip: meta?.grip ?? 0.78,
    painting: true,
    color: stroke?.color,
    tool: stroke?.tool,
    expression: meta?.drop ? 'nervous' : 'idle',
  });
}

function stepAnimation(dt) {
  if (!anim?.active) return;
  anim.elapsed += dt;
  if (anim.skip) {
    let guard = 0;
    while (anim?.active && anim.si < anim.strokes.length && guard++ < 3000) drawNextStroke();
    if (anim?.active) finishAnimation();
    return;
  }
  const delay = state.autoPrompt?.active ? 0.012 : state.untilPass ? 0.02 : 0.034;
  anim.strokeClock = (anim.strokeClock || 0) + dt;
  let guard = 0;
  while (anim?.active && anim.strokeClock >= delay && guard < 32) {
    anim.strokeClock -= delay;
    guard++;
    if (!drawNextStroke()) break;
  }
}

function drawNextStroke() {
  if (!anim?.active) return false;
  if (anim.si >= anim.strokes.length) {
    finishAnimation();
    return false;
  }
  const s = anim.strokes[anim.si++];
  if (s.tool === 'gradient' || s.tool === 'glow') {
    engine.paintEffect(s, true);
    const u = s.x ?? 0.5;
    const v = s.y ?? ((s.y0 ?? 0.2) + (s.y1 ?? 0.8)) / 2;
    placeFly(u, v, s, anim.plan.meta);
    const label = s.tool === 'gradient' ? 'a soft wash of colour' : 'a warm little glow';
    ui.setThought(
      state.autoPrompt?.active
        ? `“${state.autoPrompt.prompt}” — ${label}. The sky is settling in.`
        : `${label}. Gentle, even pressure.`,
      {
        stage: anim.ctx?.stage || state.stage,
        meta: `stroke ${anim.si}/${anim.strokes.length} · ${s.tool}`,
        confidence: anim.plan.meta?.grip ?? (state.lastScore ?? 0.55),
        prompt: state.autoPrompt?.prompt ?? state.lastPrompt,
      },
    );
    if (anim.si >= anim.strokes.length) finishAnimation();
    return true;
  }
  if (!s.points || !s.points.length) return true;
  engine.setTool(s.tool || 'round');
  engine.size = Math.max(1, s.size || 22);
  engine.opacity = s.opacity ?? 0.85;
  engine.color = s.color || '#4a3528';
  if (engine.load < 0.25) engine.dip();
  const p0 = s.points[0];
  engine.beginStroke(p0[0] * W, p0[1] * H, p0[2] ?? 0.6, {
    size: s.size,
    opacity: s.opacity,
    wetMix: s.mix,
    color: s.color,
    tool: s.tool,
    seed: s.seed,
  });
  for (let i = 1; i < s.points.length; i++) {
    const p = s.points[i];
    engine.moveTo(p[0] * W, p[1] * H, p[2] ?? 0.6);
  }
  engine.endStroke();
  const last = s.points[s.points.length - 1];
  placeFly(last[0], last[1], s, anim.plan.meta);
  const toolName = CONFIG.brush.tools[s.tool]?.name || s.tool || 'brush';
  const promptLine = state.autoPrompt?.active
    ? `“${state.autoPrompt.prompt}” — stroke ${anim.si} of ${anim.strokes.length}. ${toolName.toLowerCase()}, gentle pressure.`
    : `Stroke ${anim.si} of ${anim.strokes.length}. ${toolName} brush. ${anim.plan.meta?.drop ? 'My grip is wobbling — easy now.' : 'Gentle pressure, happy little mark.'}`;
  ui.setThought(promptLine, {
    stage: anim.ctx?.stage || state.stage,
    meta: `stroke ${anim.si}/${anim.strokes.length} · ${toolName.toLowerCase()} · ${Math.round(s.size || 22)}px`,
    confidence: anim.plan.meta?.grip ?? (state.lastScore != null ? state.lastScore : 0.55),
    prompt: state.autoPrompt?.prompt ?? state.lastPrompt,
  });
  if (anim.si % 3 === 0) audio.brush();
  if (anim.si >= anim.strokes.length) finishAnimation();
  return true;
}

function finishAnimation() {
  if (!anim) return;
  anim.active = false;
  state.lastDuration = anim.elapsed;
  const ctx = anim.ctx;
  anim = null;
  state.mode = 'idle';
  if (!ctx) return;
  const result = scorePainted(engine.buffer, ctx.target.canvas, ctx.stage, ctx.plan.meta, ctx.spec, ctx.target.meta);
  finalizeAttempt(ctx, result).catch((err) => {
    console.error(err);
    busyFinishing = false;
    ui.toast(`Scoring wobbled: ${esc(err.message || err)}`, 'warn');
  });
}

// -----------------------------------------------------------------------------
// Manual painting
// -----------------------------------------------------------------------------
function enterManual() {
  if (state.autoPrompt?.active) stopAuto('Paused so you can paint.');
  if (training) {
    ui.toast('Practice is running — give it a moment.', 'warn');
    return;
  }
  if (anim?.active) {
    ui.toast('Let the little fly finish first.', 'warn');
    return;
  }
  state.mode = 'manual';
  state.beforeURL = engine.toDataURL();
  state.signed = false;
  state.manualStarted = false;
  state.lastScore = null;
  state.lastMetrics = null;
  ui.setModeChip('your turn');
  ui.setTrainState('your turn');
  ui.setTrainNote('Paint on the 3D easel or in the studio view. Re-dip when the paint runs low.');
  ui.teacher('You paint, I will hold the brush. Slow is smooth. No mistakes — only happy accidents.');
  ui.openStudio(true);
  studioOpen = true;
  ui.setTab('studio');
  setCamera('easel');
  audio.buzz();
}

function paintPointerDown(clientX, clientY, pressure, source) {
  if (!booted) return false;
  if (training || anim?.active) {
    ui.toast('The fly has the brush right now — watch the happy little strokes.', 'warn');
    return false;
  }
  let u;
  let v;
  if (source === 'studio') {
    const c = $('studioCanvas');
    const rect = c.getBoundingClientRect();
    u = (clientX - rect.left) / rect.width;
    v = (clientY - rect.top) / rect.height;
    if (u < 0 || v < 0 || u > 1 || v > 1) return false;
  } else {
    const hit = classroom.screenToCanvas(clientX, clientY);
    if (!hit.hit) return false;
    u = hit.u;
    v = hit.v;
  }
  if (state.mode !== 'manual') {
    state.mode = 'manual';
    state.manualStarted = false;
    ui.setModeChip('your turn');
    ui.setTab('studio');
    ui.teacher('A brave little mark. Keep going, friend.');
  }
  if (!state.manualStarted || !state.beforeURL) {
    state.beforeURL = engine.toDataURL();
    state.manualStarted = true;
    state.signed = false;
  }
  const p = pressure || state.pressure || CONFIG.brush.defaultPressure;
  engine.fastMode = false;
  engine.setTool(state.tool || 'round');
  engine.size = state.brushSize || CONFIG.brush.defaultSize;
  engine.opacity = CONFIG.brush.opacity;
  engine.setColor(state.paint || CONFIG.palette[7].hex);
  engine.beginStroke(u * W, v * H, p, { tool: state.tool, color: state.paint, size: engine.size });
  state.drag = { source, u, v, pressure: p };
  state.pointer = { u, v };
  classroom.placeFlyAtCanvas(u, v, { grip: 0.72, painting: true, color: engine.color, tool: engine.tool });
  audio.brush();
  return true;
}

function paintPointerMove(clientX, clientY, pressure, source) {
  if (!state.drag || state.drag.source !== source) return;
  let u;
  let v;
  if (source === 'studio') {
    const c = $('studioCanvas');
    const rect = c.getBoundingClientRect();
    u = (clientX - rect.left) / rect.width;
    v = (clientY - rect.top) / rect.height;
    if (u < -0.1 || v < -0.1 || u > 1.1 || v > 1.1) return;
  } else {
    const hit = classroom.screenToCanvas(clientX, clientY);
    if (!hit.hit) return;
    u = hit.u;
    v = hit.v;
  }
  const p = pressure || state.drag.pressure;
  engine.moveTo(u * W, v * H, p);
  state.drag.u = u;
  state.drag.v = v;
  state.pointer = { u, v };
  classroom.placeFlyAtCanvas(u, v, { grip: 0.72, painting: true, color: engine.color, tool: engine.tool });
  ui.setCoords(u * W, v * H);
}

function paintPointerUp(source) {
  if (!state.drag || state.drag.source !== source) return;
  engine.endStroke();
  state.drag = null;
  ui.setLoad(engine.load);
  if (engine.load < 0.2) ui.toast('Paint is running low — re-dip in the palette (D).', 'warn');
}

function finishManual() {
  if (anim?.active) {
    anim.skip = true;
    return;
  }
  if (training) {
    ui.toast('Practice is running — give it a moment.', 'warn');
    return;
  }
  if (!engine.strokes.length) {
    ui.toast('The canvas is still blank. Make one brave little mark!', 'warn');
    return;
  }
  if (busyFinishing) return;
  const stage = state.stage;
  if (!target) target = buildTarget(stage, nextSeed());
  const meta = manualMeta();
  const result = scorePainted(engine.buffer, target.canvas, stage, meta, target.spec, target.meta);
  finalizeAttempt({ stage, spec: target.spec, target, plan: { meta }, free: false, reference: false, seed: target.seed }, result).catch((err) => {
    console.error(err);
    busyFinishing = false;
    ui.toast(`Scoring wobbled: ${esc(err.message || err)}`, 'warn');
  });
}

function manualMeta() {
  const stage = state.stage;
  const strokes = engine.strokes;
  const avgP = strokes.length ? strokes.reduce((a, s) => a + (s.pressure || 0.6), 0) / strokes.length : 0.6;
  const targetP = target?.spec?.pressure ?? 0.62;
  return {
    manual: true,
    grip: 0.82,
    pressureScore: clamp(1 - Math.abs(avgP - targetP) * 2.2, 0, 1),
    contact: 0.8,
    steadiness: 0.78,
    colorScore: 0.62,
    color: 0.65,
  };
}

// -----------------------------------------------------------------------------
// Finalize / save painting
// -----------------------------------------------------------------------------
async function finalizeAttempt(ctx, result) {
  if (busyFinishing) return;
  busyFinishing = true;
  busySince = performance.now();
  const stage = ctx.stage;
  const free = !!ctx.free;
  const th = stageThreshold(stage);
  const pass = !free && result.score >= th;

  state.lastScore = result.score;
  state.lastMetrics = { ...result, ...ctx.plan.meta };
  state.lastExamStage = stage;
  state.lastPlan = ctx.plan;
  state.lastSpec = ctx.spec;
  state.lastTarget = ctx.target;
  if (!state.signed) {
    engine.addSignature();
    state.signed = true;
  }
  const rawURL = engine.toDataURL();
  const styledURL = engine.toDataURL({ stylize: state.style });
  state.afterURL = rawURL;
  state.lastDuration = state.lastDuration || 0;

  if (!free) {
    state.attempt++;
    state.episode++;
    state.scores[stage] = result.score;
    state.rewards[stage] = [...(state.rewards[stage] || []), result.score].slice(-200);
    if (pass && !state.passed.includes(stage)) {
      state.passed.push(stage);
      state.passed.sort((a, b) => a - b);
    }
    if (!state.best || result.score > (state.best.score || 0)) {
      state.best = {
        stage,
        score: result.score,
        seed: ctx.seed,
        at: new Date().toISOString(),
        weights: Array.from(policies[stage].weights),
        optimizer: JSON.parse(JSON.stringify(state.optimizer[stage] || {})),
      };
    }
  }

  // Continuous auto-paint would otherwise flood the gallery with a PNG +
  // stroke file for every single attempt. Keep every improving attempt (and
  // the first couple) so the best work is always on disk and in memory.
  const apNow = state.autoPrompt;
  const autoRun = !!ctx.autoPrompt && !!apNow?.active;
  const previousBest = autoRun ? (apNow.best?.score ?? -1) : -1;
  const improving = !autoRun || previousBest < 0 || result.score > previousBest + 1e-4;
  const keepSaved = !autoRun || improving || (apNow?.attempt || 0) <= 2;
  const saved = keepSaved
    ? await savePainting({
        score: result.score,
        pass,
        context: ctx,
        beforeURL: state.beforeURL,
        afterURL: rawURL,
        styledURL,
        signed: true,
        free,
      })
    : null;
  if (autoRun && improving && saved?.base) apNow.bestGalleryId = saved.base;
  if (autoRun) saveAutoPromptLocal(true);

  ui.showBeforeAfter(state.beforeURL, rawURL);
  ui.setScore(result.score, result, { stage });
  ui.setMetricsDetailed(result);
  ui.setStagePill(state.stage, state.scores, state.passed);
  ui.buildLadder(state, selectStage);
  ui.setMood(state.stage, state.scores[state.stage], state.passed.includes(state.stage));
  ui.drawCurve(curveFor(stage), th, bestFor(stage) || result.score);
  ui.setChartFoot(bestFor(stage) || result.score, attemptsFor(stage));
  ui.setNextVisible(state.passed.includes(stage) && stage < 6);
  classroom.setChalkboard(state.stage, state.passed, state.scores);
  ui.setPaintingsCount(state.galleryItems.length || state.gallery.length || 0);

  if (pass) {
    ui.setTrainState('passed');
    ui.setTrainNote(`Stage ${stage} passed with ${Math.round(result.score * 100)}/100. A new lesson is unlocked.`);
    ui.teacherPass();
    audio.pass();
    celebrate();
    state.mode = 'proud';
    if (stage < 6) {
      ui.toast(`Stage ${stage} passed — <b>${esc(CONFIG.stages[stage].name)}</b> unlocked.`, 'good');
    } else {
      ui.toast('A masterpiece. The whole gallery is clapping.', 'good');
      ui.teacher('A whole happy little world. Sign it proudly — tiny footprint and all.');
    }
    ui.globalToast(`Passed Stage ${stage} · ${Math.round(result.score * 100)}/100 — milestone saved.`, 'good');
    setTimeout(() => {
      if (state.mode === 'proud') state.mode = 'idle';
    }, 6500);
    saveReportCard().catch(() => {});
    buildGrowthTimeline({ silent: true }).catch(() => {});
  } else if (!free) {
    ui.setTrainState('ready');
    ui.setTrainNote(`Scored ${Math.round(result.score * 100)}/100 — the pass mark is ${Math.round(th * 100)}. A happy accident, not a mistake.`);
    ui.teacherFail();
    audio.fail();
    classroom.fly.setExpression('nervous');
    setTimeout(() => {
      if (state.mode !== 'proud') classroom.fly.setExpression('idle');
    }, 3800);
  } else {
    ui.setTrainState('free');
    ui.setTrainNote(`Free painting scored ${Math.round(result.score * 100)}/100 against the reference.`);
    ui.teacher('A happy free painting. The gallery is always happy to make room.');
  }

  const every = CONFIG.training.checkpointEveryEpisodes;
  const shouldSave = !free && (pass || state.episode % every === 0 || state.untilPass);
  if (shouldSave) {
    await saveNow({ milestone: pass, best: pass, silent: false });
  } else {
    // Keep the freshly learned policy safe even on a free painting.
    await saveNow({ silent: true });
  }
  await persist.appendTrainingRow([
    stage,
    state.episode,
    0,
    state.attempt,
    result.score.toFixed(4),
    '',
    (state.lastDuration || 0).toFixed(2),
    pass ? 'pass' : free ? 'free' : 'attempt',
  ]).catch(() => {});

  if (!free) {
    updateThoughtForStage(stage, {
      text: pass
        ? 'I did it. A happy little painting. I can see the brushstrokes from here, and every one is allowed.'
        : 'That wobble was a happy accident. I know one thing to try differently next time.',
      confidence: result.score,
      meta: `stage ${stage} · score ${Math.round(result.score * 100)}/100 · ${ctx.plan.strokes?.length || 0} strokes`,
    });
  }
  await refreshGallery();
  state.mode = pass ? 'proud' : 'idle';
  ui.setModeChip(pass ? 'proud' : 'ready');
  busyFinishing = false;

  if (ctx.autoPrompt && state.autoPrompt?.active) {
    const samePrompt = !ctx.autoPromptPrompt || ctx.autoPromptPrompt === state.autoPrompt.prompt;
    if (samePrompt) handlePromptAttemptResult(ctx, result);
  }

  if (state.untilPass) {
    if (pass) {
      state.untilPass = false;
      $('btnStopAuto').hidden = true;
      ui.setAutoStatus('auto improve · passed', false);
    } else if (!free) {
      ui.setAutoStatus('auto improve · another practice round', true);
      setTimeout(() => {
        if (state.untilPass && !training) trainBatch(true);
      }, 900);
    }
  }
  return saved;
}

async function savePainting({ score, pass, context, beforeURL, afterURL, styledURL, signed, free }) {
  const stage = context?.stage || state.stage;
  const counter = ++state.galleryCounter;
  const strokeList = engine.strokes.slice();
  const colors = [];
  const tools = [];
  for (const s of strokeList) {
    if (s.color && !colors.includes(s.color)) colors.push(s.color);
    if (s.tool && !tools.includes(s.tool)) tools.push(s.tool);
  }
  const beforeAfterURL = await composeBeforeAfter(beforeURL, afterURL, { stage, score, pass });
  const targetURL = pass || free ? context?.target?.canvas?.toDataURL('image/png') : null;
  const entry = {
    stage,
    stageName: CONFIG.stages[stage - 1]?.name,
    title: context?.autoPromptPrompt || undefined,
    seed: context?.seed ?? state.seed,
    counter,
    dataURL: styledURL,
    score,
    pass,
    strokes: strokeList.length,
    colors: colors.slice(0, 12),
    tools,
    seconds: state.lastDuration || 0,
    seedConfig: context?.spec || null,
    beforeAfterURL,
    targetURL,
    strokeData: strokeList,
    width: W,
    height: H,
    style: state.style,
    report: {
      metrics: state.lastMetrics || {},
      pass,
      free,
      at: new Date().toISOString(),
    },
  };
  let saved;
  try {
    saved = await persist.saveGallery(entry);
    ui.toast(`Saved ✓ <b>${esc(saved.png)}</b>`, 'good');
    audio.save();
    state.lastSavedBase = saved.base;
    state.gallery = [saved.base, ...state.gallery].slice(0, 200);
    state.stats.paintings = (state.stats.paintings || 0) + 1;
  } catch (err) {
    console.error(err);
    ui.toast(`Painting save failed: ${esc(err.message || err)}`, 'warn');
  }
  return saved;
}

async function composeBeforeAfter(beforeURL, afterURL, { stage, score, pass }) {
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 560;
  const g = c.getContext('2d');
  g.fillStyle = '#f6f1e3';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#4b3b2a';
  g.font = '600 26px "Bricolage Grotesque", "DM Sans", sans-serif';
  g.fillText(`Stage ${stage} · before / after`, 34, 44);
  g.font = '400 15px "DM Mono", monospace';
  g.fillStyle = '#8e7d67';
  g.fillText(`score ${Math.round(score * 100)}/100 · ${pass ? 'passed' : 'happy accident in progress'}`, 34, 70);
  const imgA = beforeURL ? await loadImage(beforeURL) : null;
  const imgB = afterURL ? await loadImage(afterURL) : null;
  const draw = (img, x, label) => {
    g.fillStyle = '#fffdf8';
    g.fillRect(x, 92, 550, 414);
    g.strokeStyle = '#ded2bc';
    g.lineWidth = 2;
    g.strokeRect(x, 92, 550, 414);
    if (img) g.drawImage(img, x + 5, 97, 540, 405);
    g.fillStyle = '#6b5843';
    g.font = '500 13px "DM Mono", monospace';
    g.fillText(label, x + 10, 528);
  };
  draw(imgA, 30, 'before');
  draw(imgB, 620, 'after');
  return c.toDataURL('image/png');
}

// -----------------------------------------------------------------------------
// Training
// -----------------------------------------------------------------------------
function spawnWorker() {
  if (worker) return;
  worker = new Worker(new URL('./ai/trainer.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = onWorkerMessage;
  worker.onerror = (e) => {
    console.error('trainer worker error', e);
    training = false;
    trainingResolve?.(null);
    trainingResolve = null;
    ui.setTrainState('error');
    ui.toast(`Trainer error: ${esc(e.message || 'worker failed')}`, 'warn');
  };
}

function trainBatch(untilPass = false) {
  if (training) return Promise.resolve(null);
  spawnWorker();
  const stage = state.stage;
  ensurePolicies();
  const policy = policies[stage];
  const opt = optimizer(stage);
  state.weights[stage] = Array.from(policy.weights);
  training = true;
  state.untilPass = !!untilPass;
  trainLoops = untilPass ? trainLoops : 0;
  ui.setTrainState(untilPass ? 'until pass' : 'training');
  ui.setTrainNote('Practising in the background at 64×48 — the classroom stays at full resolution.');
  ui.setModeChip('practising');
  const seeds = [
    (state.seed ^ (stage * 104729) ^ 0x1234567) >>> 0,
    (state.seed ^ (stage * 104729) ^ 0x7654321) >>> 0,
  ];
  worker.postMessage({
    type: 'start',
    stage,
    initialWeights: Array.from(policy.weights),
    mean: opt.mean || Array.from(policy.weights),
    sigma: opt.sigma ?? CONFIG.training.sigma,
    generation: opt.generation || 0,
    generations: untilPass ? 12 : CONFIG.training.generationsPerBatch,
    seeds,
    threshold: stageThreshold(stage),
    curve: opt.curve || [],
    elite: CONFIG.training.elite,
    population: CONFIG.training.population,
    seed: state.seed,
    attempts: opt.attempts || 0,
  });
  return new Promise((resolve) => {
    trainingResolve = resolve;
  });
}

function onWorkerMessage(e) {
  const m = e.data || {};
  if (m.type === 'started' || m.type === 'progress') {
    const stage = m.stage || state.stage;
    const opt = optimizer(stage);
    opt.type = 'es';
    opt.generation = m.generation;
    opt.sigma = m.sigma;
    opt.curve = m.curve || opt.curve;
    opt.bestScore = m.bestScore;
    opt.attempts = m.attempts || opt.attempts;
    if (Array.isArray(m.mean)) opt.mean = m.mean;
    if (Array.isArray(m.weights)) {
      state.weights[stage] = m.weights;
      policies[stage] = new Policy(m.weights);
      if (stage === state.stage) {
        ui.drawCurve(m.curve || curveFor(stage), threshold(stage), m.bestScore);
        ui.setChartFoot(m.bestScore, m.attempts || attemptsFor(stage));
        ui.setTrainNote(`Generation ${m.generation} · best ${Math.round((m.bestScore || 0) * 100)}/100 · sigma ${(m.sigma || 0).toFixed(3)}`);
        ui.setThought(
          `I am rehearsing in my head. Generation ${m.generation}, best ${Math.round((m.bestScore || 0) * 100)}/100. The brush is getting lighter.`,
          {
            stage,
            meta: `practice · gen ${m.generation} · sigma ${(m.sigma || 0).toFixed(3)}`,
            confidence: m.bestScore || 0.2,
            prompt: state.autoPrompt?.prompt ?? state.lastPrompt,
          },
        );
        if (state.untilPass) ui.setAutoStatus(`auto improve · gen ${m.generation} · best ${Math.round((m.bestScore || 0) * 100)}`, true);
        updateTrainingPreview(stage);
      }
    }
    if (m.type === 'progress') {
      ui.setTrainState('training');
    }
    return;
  }
  if (m.type === 'done') {
    const stage = m.stage || state.stage;
    const opt = optimizer(stage);
    opt.generation = m.generation;
    opt.sigma = m.sigma;
    opt.curve = m.curve || opt.curve;
    opt.bestScore = m.bestScore;
    opt.attempts = m.attempts || opt.attempts;
    if (Array.isArray(m.mean)) opt.mean = m.mean;
    if (Array.isArray(m.weights)) {
      state.weights[stage] = m.weights;
      policies[stage] = new Policy(m.weights);
    }
    training = false;
    ui.setTrainState('trained');
    ui.setTrainNote(`Practised ${m.generation} generations · best ${Math.round((m.bestScore || 0) * 100)}/100. The policy is saved.`);
    ui.setModeChip('ready');
    if (state.untilPass) ui.setAutoStatus(`auto improve · best ${Math.round((m.bestScore || 0) * 100)} · drawing next`, true);
    ui.drawCurve(curveFor(stage), threshold(stage), m.bestScore);
    ui.setChartFoot(m.bestScore, m.attempts || attemptsFor(stage));
    saveNow({ silent: false }).catch(() => {});
    trainingResolve?.(m);
    trainingResolve = null;
    if (state.untilPass) {
      const targetScore = stageThreshold(stage) + 0.02;
      if ((m.bestScore || 0) >= targetScore) {
        ui.toast('The fly feels ready. Let us watch a real attempt.', 'good');
        setTimeout(() => {
          if (state.untilPass && !training) watchAttempt({ auto: true });
        }, 450);
      } else if (trainLoops < 4) {
        trainLoops++;
        ui.toast(`A little more practice (round ${trainLoops + 1})…`);
        setTimeout(() => {
          if (state.untilPass && !training) trainBatch(true);
        }, 450);
      } else {
        ui.toast('Time for a brave attempt — happy accidents welcome.', 'good');
        setTimeout(() => {
          if (state.untilPass && !training) watchAttempt({ auto: true });
        }, 450);
      }
    }
    return;
  }
  if (m.type === 'error') {
    console.error(m.message);
    training = false;
    trainingResolve?.(null);
    trainingResolve = null;
    ui.setTrainState('error');
    ui.toast(`Trainer error: ${esc(m.message || 'unknown')}`, 'warn');
  }
}

function updateTrainingPreview(stage) {
  if (!state.lastTarget) return;
  const spec = makeSpec(stage, (state.seed ^ 0x3333) >>> 0);
  const p = policies[stage];
  const plan = makePlan(stage, p, spec, spec.seed, { styleBlend: state.styleBlend });
  const c = renderPlanToCanvas(plan, 300, 225, { background: true });
  const after = $('afterCanvas');
  const g = after.getContext('2d');
  g.clearRect(0, 0, after.width, after.height);
  g.drawImage(c, 0, 0, after.width, after.height);
  // Before = the clean target on paper.
  const tplan = targetPlan(stage, makeSpec(stage, spec.seed));
  const tc = renderPlanToCanvas(tplan, 300, 225, { background: true });
  const before = $('beforeCanvas');
  const bg = before.getContext('2d');
  bg.clearRect(0, 0, before.width, before.height);
  bg.drawImage(tc, 0, 0, before.width, before.height);
}

// -----------------------------------------------------------------------------
// Save / checkpoint
// -----------------------------------------------------------------------------
async function saveNow({ milestone = false, best = false, silent = false } = {}) {
  if (!state) return [];
  ensurePolicies();
  for (let stage = 1; stage <= 6; stage++) {
    if (policies[stage]) state.weights[stage] = Array.from(policies[stage].weights);
    const opt = state.optimizer[stage];
    if (opt && policies[stage] && !opt.mean) opt.mean = Array.from(policies[stage].weights);
  }
  state.config = cloneConfig();
  state.env = env;
  state.stats.lastSave = new Date().toISOString();
  state.stats.totalAttempts = Object.values(state.rewards).reduce((a, b) => a + b.length, 0);
  state.stats.passed = state.passed.length;
  const bestFlag = best || (state.best && state.lastScore != null && state.lastScore >= (state.best.score || 0));
  const files = await persist.saveCheckpoint(state, { milestone, best: bestFlag });
  if (!silent) {
    ui.toast(`Saved ✓ <b>${files.join(' · ')}</b>`, 'good');
    ui.globalToast(`Saved ✓ <b>${files[0]}</b>${files.length > 1 ? ` + ${files.length - 1} more` : ''}`, 'good');
    audio.save();
  }
  return files;
}

function applyCheckpoint(data, name = 'checkpoint') {
  training = false;
  state = stateFromCheckpoint(data);
  paintBrain = new PaintBrain(state.brainSeed ?? state.seed);
  policies = {};
  ensurePolicies();
  engine.seed = state.seed;
  prepareStage(state.stage, { clear: true, quiet: true });
  ui.buildLadder(state, selectStage);
  ui.setStagePill(state.stage, state.scores, state.passed);
  ui.setScore(state.scores[state.stage] ?? null, {}, { stage: state.stage });
  ui.drawCurve(curveFor(state.stage), threshold(state.stage), bestFor(state.stage) || null);
  ui.setChartFoot(bestFor(state.stage) || null, attemptsFor(state.stage));
  ui.setMood(state.stage, state.scores[state.stage], state.passed.includes(state.stage));
  ui.setNextVisible(state.passed.includes(state.stage) && state.stage < 6);
  classroom.setChalkboard(state.stage, state.passed, state.scores);
  state.promptMemory = mergePromptMemory(state.promptMemory || [], data.promptMemory || []);
  state.lastPrompt = data.lastPrompt || state.lastPrompt || '';
  savePromptMemoryLocal(state.promptMemory);
  syncPromptInputs();
  updatePromptHistory();
  ui.teacher(`Loaded ${name}. Stage ${state.stage}, ${state.episode} episodes of practice. The brush remembers.`);
  ui.globalToast(`Loaded <b>${esc(name)}</b> — Stage ${state.stage}, episode ${state.episode}.`, 'good');
  ui.closeModals();
  ui.setTab('classroom');
  setCamera('easel');
  console.info(`[load] ${name} — stage ${state.stage}, episode ${state.episode}`);
}

async function loadCheckpoint(name) {
  try {
    const data = await persist.loadCheckpoint(name);
    applyCheckpoint(data, name);
    await refreshGallery();
  } catch (err) {
    console.error(err);
    ui.toast(`Checkpoint load failed: ${esc(err.message || err)}`, 'warn');
  }
}

async function resetAll() {
  if (!confirm('Start over with a beginner fly? Existing checkpoints and saved paintings stay on disk and can still be loaded.')) return;
  if (state.autoPrompt?.active) stopAuto('Reset to beginner.');
  const counter = state?.galleryCounter || 0;
  const items = state?.galleryItems || [];
  state = freshState();
  state.galleryCounter = counter;
  state.galleryItems = items;
  paintBrain = new PaintBrain(state.brainSeed ?? state.seed);
  policies = {};
  ensurePolicies();
  engine.seed = state.seed;
  training = false;
  state.untilPass = false;
  prepareStage(1, { clear: true, quiet: true });
  setCamera('wide');
  ui.teacher('A fresh fly, a fresh canvas, and absolutely no mistakes. Welcome to the very beginning.');
  ui.toast('Reset to beginner — old files are safe. <b>Save now</b> to overwrite latest.ckpt.', 'good');
  ui.globalToast('Reset to beginner. Old checkpoints and gallery files are still on disk.', 'warn');
  ui.setNextVisible(false);
  await saveNow({ silent: false });
  await refreshGallery();
}

// -----------------------------------------------------------------------------
// Gallery
// -----------------------------------------------------------------------------
async function refreshGallery() {
  try {
    const items = await persist.listGallery();
    state.galleryItems = items;
    state.gallery = items.map((i) => i.id).slice(0, 200);
    ui.setGallery(items, openViewer);
    ui.setPaintingsCount(items.length);
    if (classroom) classroom.setGallery(items.slice(0, 8));
    // Find the latest growth timeline without building a new one.
    const files = await persist.list('gallery');
    const growth = files
      .filter((f) => /(^|\/)growth_timeline_.*\.png$/.test(f.name))
      .sort((a, b) => b.mtime - a.mtime)[0];
    if (growth) {
      const url = await persist.getURL('gallery', growth.name);
      ui.setGrowthTimeline(url);
    }
    return items;
  } catch (err) {
    console.warn('gallery refresh failed', err);
    return [];
  }
}

async function openGallery() {
  ui.setTab('gallery');
  await refreshGallery();
  ui.openModal('modalGallery');
  const tab = document.querySelector('[data-gtab="paintings"]');
  tab?.click();
}

async function openViewer(item) {
  if (!item) return;
  ui.showViewer(item, {
    onTimelapse: (it) => openTimelapseForItem(it),
    onLoad: (it) => loadMilestoneForGallery(it),
    onDelete: (it) => deleteGalleryItem(it),
    onDownload: (it) => {
      if (it.url) downloadURL(it.url, `${it.id || 'flypaint'}.png`);
    },
  });
}

async function loadMilestoneForGallery(item) {
  try {
    const files = await persist.list('checkpoints');
    const stageName = `stage_${item.stage}.ckpt`;
    const found = files.find((f) => f.name === stageName);
    if (!found) {
      ui.toast(`No ${esc(stageName)} milestone yet — load a checkpoint from Files.`, 'warn');
      return;
    }
    await loadCheckpoint(found.name);
    ui.toast(`Loaded milestone <b>${esc(found.name)}</b>`, 'good');
  } catch (err) {
    ui.toast(`Could not load milestone: ${esc(err.message || err)}`, 'warn');
  }
}

async function deleteGalleryItem(item) {
  if (!item) return;
  if (!confirm(`Delete “${item.title}” and its metadata? This cannot be undone.`)) return;
  const names = new Set();
  if (item.files) for (const v of Object.values(item.files)) if (v) names.add(v);
  names.add(`${item.id}.png`);
  names.add(`${item.id}.json`);
  names.add(`${item.id}_strokes.json`);
  for (const n of names) {
    try {
      await persist.delete('gallery', n);
    } catch {}
  }
  ui.closeModals();
  await refreshGallery();
  ui.toast('Painting deleted.', 'warn');
}

async function openFiles() {
  ui.setTab('files');
  ui.openModal('modalFiles');
  await refreshFiles();
}

async function refreshFiles() {
  try {
    const [ckpts, galleryFiles] = await Promise.all([persist.list('checkpoints'), persist.list('gallery')]);
    const outputs = galleryFiles.filter((f) => {
      const n = f.name;
      if (!n.endsWith('.png')) return false;
      if (n.includes('_beforeafter') || n.includes('_target')) return false;
      return true;
    });
    ui.showFiles(ckpts, outputs, {
      onLoadCkpt: (name) => loadCheckpoint(name),
      onReplayCkpt: (name) => replayCheckpoint(name),
      onDeleteCkpt: async (name) => {
        if (!confirm(`Delete checkpoint ${name}?`)) return;
        try {
          await persist.delete('checkpoints', name);
          await refreshFiles();
        } catch (err) {
          ui.toast(`Delete failed: ${esc(err.message || err)}`, 'warn');
        }
      },
      onOpenOutput: (name) => openOutputFile(name),
      onReplayOutput: (name) => replayOutputFile(name),
      onDeleteOutput: async (name) => {
        if (!confirm(`Delete ${name}?`)) return;
        const base = name.replace(/\.png$/, '');
        for (const n of [`${base}.png`, `${base}.json`, `${base}_strokes.json`, `${base}_beforeafter.png`, `${base}_target.png`]) {
          try {
            await persist.delete('gallery', n);
          } catch {}
        }
        await refreshFiles();
        await refreshGallery();
      },
    });
  } catch (err) {
    ui.toast(`Files list failed: ${esc(err.message || err)}`, 'warn');
  }
}

async function openOutputFile(name) {
  const items = state.galleryItems?.length ? state.galleryItems : await refreshGallery();
  const base = name.replace(/\.png$/, '');
  const item = items.find((i) => i.id === base || i.files?.png === name);
  if (item) return openViewer(item);
  const url = await persist.getURL('gallery', name);
  if (!url) return ui.toast('Could not open that file.', 'warn');
  ui.showViewer({ title: name, stage: '—', url, id: base, files: { png: name } }, {
    onTimelapse: () => ui.toast('No stroke list found for this output.', 'warn'),
    onDownload: (it) => {
      if (it.url) downloadURL(it.url, name);
    },
    onLoad: () => {},
    onDelete: () => {},
  });
}

async function replayOutputFile(name) {
  const base = name.replace(/\.png$/, '');
  const items = state.galleryItems?.length ? state.galleryItems : await refreshGallery();
  const item = items.find((i) => i.id === base || i.files?.png === name);
  if (item) return openTimelapseForItem(item);
  ui.toast('No stroke list found for this file.', 'warn');
}

async function replayCheckpoint(name) {
  try {
    const data = await persist.loadCheckpoint(name);
    const items = state.galleryItems?.length ? state.galleryItems : await refreshGallery();
    const item = items.find((i) => i.stage === data.stage);
    if (item) return openTimelapseForItem(item);
    ui.toast(`No saved painting for Stage ${data.stage} yet.`, 'warn');
  } catch (err) {
    ui.toast(`Replay failed: ${esc(err.message || err)}`, 'warn');
  }
}

// -----------------------------------------------------------------------------
// Timelapse
// -----------------------------------------------------------------------------
async function openTimelapseForItem(item) {
  if (!item) return;
  try {
    const strokesName = item.files?.strokes || `${item.id}_strokes.json`;
    const data = await persist.loadJSON('gallery', strokesName);
    const strokes = data.strokes || [];
    if (!strokes.length) {
      ui.toast('This painting has no stroke list to replay.', 'warn');
      return;
    }
    timelapse = new TimelapsePlayer($('timelapseCanvas'), strokes, item.seed || state.seed);
    timelapse.render();
    ui.openTimelapse({ strokes: strokes.length, title: item.title });
    $('timelapseScrub').value = '0';
    $('btnPlayTimelapse').textContent = 'Play';
    ui.closeModals();
    ui.openModal('modalTimelapse');
    ui.toast(`Replaying ${strokes.length} strokes from “${esc(item.title || 'painting')}”.`);
  } catch (err) {
    console.error(err);
    ui.toast(`Timelapse failed: ${esc(err.message || err)}`, 'warn');
  }
}

class TimelapsePlayer {
  constructor(canvas, strokes, seed = 1) {
    this.canvas = canvas;
    this.strokes = strokes;
    this.seed = seed;
    this.engine = new PaintEngine(W, H, seed);
    this.total = strokes.reduce((a, s) => a + (s.tool === 'gradient' || s.tool === 'glow' ? 1 : s.points?.length || 0), 0);
    this.playing = false;
    this.onDone = null;
    this.reset();
  }
  reset() {
    this.engine.fastMode = true;
    this.engine.reset(this.seed);
    this.si = 0;
    this.pi = 0;
    this.pos = 0;
    this.current = null;
    this.playing = false;
    this.render();
  }
  startStroke() {
    const s = this.strokes[this.si];
    if (s && (s.tool === 'gradient' || s.tool === 'glow')) {
      this.engine.paintEffect(s, false);
      this.si++;
      this.pos++;
      return false;
    }
    if (!s || !s.points?.length) {
      this.si++;
      return false;
    }
    this.engine.setTool(s.tool || 'round');
    this.engine.size = Math.max(1, s.size || 22);
    this.engine.opacity = s.opacity ?? 0.85;
    this.engine.setColor(s.color || '#4a3528');
    const p = s.points[0];
    this.engine.beginStroke(p[0] * W, p[1] * H, p[2] ?? 0.6, { size: s.size, opacity: s.opacity, color: s.color, tool: s.tool });
    this.pi = 1;
    this.current = s;
    this.pos++;
    return true;
  }
  step(n = 1) {
    let left = n;
    while (left > 0) {
      if (!this.current) {
        if (this.si >= this.strokes.length) break;
        if (!this.startStroke()) continue;
      }
      const s = this.current;
      while (this.pi < s.points.length && left > 0) {
        const p = s.points[this.pi];
        this.engine.moveTo(p[0] * W, p[1] * H, p[2] ?? 0.6);
        this.pi++;
        this.pos++;
        left--;
      }
      if (this.pi >= s.points.length) {
        this.engine.endStroke();
        this.si++;
        this.current = null;
      }
    }
    this.render();
    if (this.pos >= this.total) {
      this.playing = false;
      this.onDone?.();
    }
  }
  seek(fraction) {
    const f = clamp(fraction, 0, 1);
    const targetPos = Math.round(this.total * f);
    if (targetPos < this.pos) this.reset();
    this.step(targetPos - this.pos);
    this.render();
  }
  play() {
    if (this.pos >= this.total) this.reset();
    this.playing = true;
  }
  tick(dt) {
    if (!this.playing) return;
    this.step(Math.max(1, Math.round(dt * 300)));
    const scrub = $('timelapseScrub');
    if (scrub) scrub.value = String(Math.round((this.pos / Math.max(1, this.total)) * 100));
    if (!this.playing) $('btnPlayTimelapse').textContent = 'Play';
  }
  render() {
    if (!this.canvas) return;
    const g = this.canvas.getContext('2d');
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.engine.buffer, 0, 0, this.canvas.width, this.canvas.height);
  }
}

async function exportTimelapseWebM() {
  if (!timelapse) return;
  const canvas = $('timelapseCanvas');
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
    ui.toast('This browser cannot record WebM here. The stroke replay still works.', 'warn');
    return;
  }
  const mime = MediaRecorder.isTypeSupported?.('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
  let rec;
  try {
    rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime });
  } catch (err) {
    ui.toast(`Recording unavailable: ${esc(err.message || err)}`, 'warn');
    return;
  }
  const chunks = [];
  rec.ondataavailable = (e) => {
    if (e.data?.size) chunks.push(e.data);
  };
  const done = new Promise((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
  });
  timelapse.reset();
  timelapse.play();
  timelapse.onDone = () => {
    setTimeout(() => rec.stop(), 250);
  };
  rec.start();
  ui.toast('Recording the timelapse…');
  const blob = await done;
  const dataURL = await blobToDataURL(blob);
  const name = `timelapse_${makeRunStamp()}.webm`;
  try {
    await persist.saveDataURL('gallery', name, dataURL);
  } catch (err) {
    console.warn(err);
  }
  downloadURL(dataURL, name);
  ui.toast(`Saved ✓ <b>${esc(name)}</b>`, 'good');
}

// -----------------------------------------------------------------------------
// Report / critic / poster
// -----------------------------------------------------------------------------
function buildReport(stage = state.lastExamStage || state.stage) {
  const score = state.lastExamStage === stage ? state.lastScore : state.scores[stage];
  const metrics = state.lastExamStage === stage ? state.lastMetrics || {} : {};
  const th = stageThreshold(stage);
  const critic = [
    ['composition', metrics.composition ?? score ?? 0],
    ['colour harmony', metrics.color ?? metrics.colorScore ?? score ?? 0],
    ['balance', metrics.balance ?? metrics.composition ?? score ?? 0],
    ['boldness', metrics.coverage ?? score ?? 0],
    ['structure', metrics.ssim ?? score ?? 0],
  ].map(([k, v]) => [k, clamp(Number(v) || 0, 0, 1)]);
  return {
    stage,
    score: score ?? null,
    pass: score != null && score >= th,
    metrics,
    critic,
    teacher: score == null ? 'Every mark is a brave little mark.' : score >= th ? pick(CONFIG.teacher.lines.pass) : pick(CONFIG.teacher.lines.fail),
    seed: state.lastSpec?.seed ?? state.seed,
    at: new Date().toISOString(),
    before: state.beforeURL,
    after: state.afterURL,
  };
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function openReport() {
  const report = buildReport();
  if (report.score == null) {
    ui.toast('Finish an attempt first — then we can write the report card.', 'warn');
    return;
  }
  ui.setTab('classroom');
  ui.showReport(report, state.beforeURL, state.afterURL);
}

async function saveReportCard() {
  const report = buildReport();
  try {
    await persist.saveReportCard(report.stage, report);
    ui.toast('Saved ✓ report card', 'good');
  } catch (err) {
    ui.toast(`Report save failed: ${esc(err.message || err)}`, 'warn');
  }
}

async function makePoster(item) {
  const it = item || state.galleryItems?.[0];
  if (!it) {
    ui.toast('No painting to print yet.', 'warn');
    return;
  }
  const img = await loadImage(it.url);
  if (!img) return;
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 1500;
  const g = c.getContext('2d');
  g.fillStyle = '#f6f1e3';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#ded2bc';
  g.lineWidth = 4;
  g.strokeRect(26, 26, c.width - 52, c.height - 52);
  g.strokeStyle = '#b9c8a9';
  g.lineWidth = 2;
  g.strokeRect(38, 38, c.width - 76, c.height - 76);
  g.fillStyle = '#4b3b2a';
  g.font = '700 58px "Bricolage Grotesque", "DM Sans", sans-serif';
  g.textAlign = 'center';
  g.fillText(it.title || 'A Happy Little Painting', c.width / 2, 120);
  g.font = '500 18px "DM Mono", monospace';
  g.fillStyle = '#8e7d67';
  g.fillText(`STAGE ${it.stage} · ${it.score != null ? Math.round(it.score * 100) : '—'}/100 · ${new Date(it.createdAt).toLocaleDateString()}`, c.width / 2, 154);
  g.drawImage(img, 100, 195, 1000, 750);
  g.strokeStyle = '#ded2bc';
  g.lineWidth = 3;
  g.strokeRect(100, 195, 1000, 750);
  g.fillStyle = '#4b3b2a';
  g.font = 'italic 30px "Bricolage Grotesque", "DM Sans", sans-serif';
  g.fillText('“We do not make mistakes. We make happy accidents.”', c.width / 2, 1030);
  g.font = '400 17px "DM Sans", sans-serif';
  g.fillStyle = '#6b5843';
  g.fillText('Fly Bob Ross · Happy Little Flies · a tiny footprint signature', c.width / 2, 1070);
  g.font = '400 15px "DM Mono", monospace';
  g.fillStyle = '#8e7d67';
  g.fillText(`seed ${it.seed} · ${it.strokes} strokes · ${it.colors?.length || 0} colours`, c.width / 2, 1110);
  const dataURL = c.toDataURL('image/png');
  const name = `poster_${it.id}_${makeRunStamp()}.png`;
  try {
    await persist.saveDataURL('gallery', name, dataURL);
  } catch (err) {
    console.warn(err);
  }
  downloadURL(dataURL, name);
  ui.toast(`Saved ✓ <b>${esc(name)}</b>`, 'good');
}

async function makeYearCollage() {
  const items = (state.galleryItems || []).slice(0, 12);
  if (!items.length) {
    ui.toast('No paintings for a collage yet.', 'warn');
    return;
  }
  const c = document.createElement('canvas');
  c.width = 1400;
  c.height = 1000;
  const g = c.getContext('2d');
  g.fillStyle = '#f6f1e3';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#4b3b2a';
  g.font = '700 44px "Bricolage Grotesque", "DM Sans", sans-serif';
  g.fillText('A year in happy little art', 48, 62);
  g.font = '400 15px "DM Mono", monospace';
  g.fillStyle = '#8e7d67';
  g.fillText(`${items.length} paintings · Fly Bob Ross · Happy Little Flies`, 48, 88);
  const cols = 4;
  const rows = 3;
  const cw = 300;
  const ch = 225;
  const gap = 20;
  for (let i = 0; i < Math.min(12, items.length); i++) {
    const it = items[i];
    const x = 48 + (i % cols) * (cw + gap);
    const y = 120 + Math.floor(i / cols) * (ch + gap + 24);
    const img = await loadImage(it.url);
    g.fillStyle = '#fffdf8';
    g.fillRect(x, y, cw, ch);
    if (img) g.drawImage(img, x, y, cw, ch);
    g.strokeStyle = '#ded2bc';
    g.lineWidth = 2;
    g.strokeRect(x, y, cw, ch);
    g.fillStyle = '#4b3b2a';
    g.font = '500 12px "DM Sans", sans-serif';
    g.fillText(`${it.title || 'Untitled'}`, x, y + ch + 17);
    g.fillStyle = '#8e7d67';
    g.font = '400 10px "DM Mono", monospace';
    g.fillText(`stage ${it.stage} · ${Math.round((it.score ?? 0) * 100)}/100`, x, y + ch + 33);
  }
  const dataURL = c.toDataURL('image/png');
  const name = `year_in_art_${makeRunStamp()}.png`;
  try {
    await persist.saveDataURL('gallery', name, dataURL);
  } catch (err) {
    console.warn(err);
  }
  downloadURL(dataURL, name);
  ui.toast(`Saved ✓ <b>${esc(name)}</b>`, 'good');
}

// -----------------------------------------------------------------------------
// Growth timeline
// -----------------------------------------------------------------------------
async function buildGrowthTimeline({ silent = false } = {}) {
  try {
    const items = (await persist.listGallery()).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    if (!items.length) {
      if (!silent) ui.toast('No paintings yet — the timeline needs a first wobble.', 'warn');
      return;
    }
    const take = items.slice(-12);
    const c = document.createElement('canvas');
    c.width = 1400;
    c.height = 940;
    const g = c.getContext('2d');
    g.fillStyle = '#f6f1e3';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#4b3b2a';
    g.font = '700 44px "Bricolage Grotesque", "DM Sans", sans-serif';
    g.fillText('The growth timeline', 48, 60);
    g.font = '400 15px "DM Mono", monospace';
    g.fillStyle = '#8e7d67';
    g.fillText('from the very first scribble to the latest little world', 48, 86);
    const cols = 4;
    const cw = 300;
    const ch = 225;
    const gap = 20;
    for (let i = 0; i < take.length; i++) {
      const it = take[i];
      const x = 48 + (i % cols) * (cw + gap);
      const y = 118 + Math.floor(i / cols) * (ch + gap + 26);
      const img = await loadImage(it.url);
      g.fillStyle = '#fffdf8';
      g.fillRect(x, y, cw, ch);
      if (img) g.drawImage(img, x, y, cw, ch);
      g.strokeStyle = '#ded2bc';
      g.lineWidth = 2;
      g.strokeRect(x, y, cw, ch);
      g.fillStyle = '#4b3b2a';
      g.font = '500 12px "DM Sans", sans-serif';
      g.fillText(`${it.title || 'Untitled'}`, x, y + ch + 17);
      g.fillStyle = '#8e7d67';
      g.font = '400 10px "DM Mono", monospace';
      g.fillText(`stage ${it.stage} · ${Math.round((it.score ?? 0) * 100)}/100 · ${new Date(it.createdAt).toLocaleDateString()}`, x, y + ch + 33);
      if (i < take.length - 1) {
        g.strokeStyle = '#c9b18c';
        g.setLineDash([3, 5]);
        g.beginPath();
        g.moveTo(x + cw + 4, y + ch / 2);
        g.lineTo(x + cw + gap - 4, y + ch / 2);
        g.stroke();
        g.setLineDash([]);
      }
    }
    const dataURL = c.toDataURL('image/png');
    const name = await persist.saveGrowthTimeline(dataURL);
    ui.setGrowthTimeline(dataURL);
    if (!silent) ui.toast(`Saved ✓ <b>${esc(name)}</b>`, 'good');
    return dataURL;
  } catch (err) {
    console.warn('growth timeline failed', err);
    if (!silent) ui.toast(`Timeline failed: ${esc(err.message || err)}`, 'warn');
  }
}

// -----------------------------------------------------------------------------
// Class mode / prompt / reference
// -----------------------------------------------------------------------------
async function openClassCritique() {
  ui.setTab('gallery');
  const seed = (state.seed ^ 0xabcd1234) >>> 0;
  const spec = makeSpec(6, seed);
  const tplan = targetPlan(6, spec);
  const targetCanvas = renderPlanToCanvas(tplan, W, H, { background: false });
  const styles = [
    { name: 'Ada', label: 'classic', style: MASTER_STYLE.slice() },
    { name: 'Rex', label: 'warm', style: MASTER_STYLE.map((v, i) => (i === 0 ? 0.9 : i === 8 ? 0.82 : i === 3 ? 0.7 : v)) },
    { name: 'Nova', label: 'cool', style: MASTER_STYLE.map((v, i) => (i === 0 ? 0.16 : i === 5 ? 0.92 : i === 6 ? 0.82 : v)) },
  ];
  const items = [];
  for (let i = 0; i < styles.length; i++) {
    const st = styles[i];
    const plan = landscapePlan(st.style, spec, (seed + i * 7919) >>> 0, { stage: 6 });
    const s = scorePlan(plan, targetCanvas, 6, plan.meta, spec, tplan.meta);
    const c = renderPlanToCanvas(plan, 560, 420, { background: true });
    const url = c.toDataURL('image/png');
    items.push({
      title: ['Happy Little World', 'Warm Evening Lake', 'Cool Morning Pines'][i],
      author: st.name,
      label: st.label,
      score: s.score,
      url,
      style: st.style,
    });
    classroom?.setClassmateImage(i === 2 ? 1 : i, url);
  }
  ui.setCritique(items, (best) => {
    if (!best) return;
    state.styleBlend = { style: best.style, t: 0.38 };
    ui.toast(`Copied <b>${esc(best.author)}</b>'s style — the fly will blend it into the next painting.`, 'good');
    ui.teacher(`A little classmate magic. ${best.author}'s warmth is now part of your brush.`);
  });
  await refreshGallery();
  ui.openModal('modalGallery');
  document.querySelector('[data-gtab="critique"]')?.click();
}

function promptStyle(text) {
  const t = String(text || '').toLowerCase();
  const st = MASTER_STYLE.slice();
  if (/snow|winter|frost/.test(t)) { st[4] = 0.96; st[2] = Math.max(st[2], 0.74); }
  if (/sunset|warm|golden|autumn/.test(t)) { st[0] = 0.9; st[1] = 0.58; }
  if (/cool|blue|mist|morning/.test(t)) { st[0] = 0.16; }
  if (/lake|water|river|pond|reflection/.test(t)) { st[5] = 0.96; }
  if (/tree|forest|wood|pine/.test(t)) { st[6] = 0.94; st[7] = 0.78; }
  if (/cloud|sky/.test(t)) { st[8] = 0.9; }
  if (/cabin|house|hut|cottage/.test(t)) { st[9] = 0.96; }
  if (/mountain|peak|alps|ridge/.test(t)) { st[2] = 0.95; st[3] = 0.82; }
  if (/night|moon|dark/.test(t)) { st[0] = 0.1; st[8] = 0.28; }
  return st;
}

async function handleReferenceFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  if (!img) return;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = CONFIG.canvas.paper;
  g.fillRect(0, 0, W, H);
  const scale = Math.max(W / img.width, H / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  state.referenceCanvas = c;
  state.referenceStyle = sampleReferenceStyle(g, W, H);
  ui.setRefName(file.name);
  ui.toast(`Reference ready: <b>${esc(file.name)}</b>`, 'good');
  ui.teacher('A reference to paint beside. The fly will borrow its colours and mood.');
  URL.revokeObjectURL(url);
}

function sampleReferenceStyle(g, w, h) {
  const d = g.getImageData(0, 0, w, h).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4 * 97) {
    r += d[i];
    gg += d[i + 1];
    b += d[i + 2];
    n++;
  }
  r /= n * 255;
  gg /= n * 255;
  b /= n * 255;
  const warm = clamp((r - b + 0.5), 0, 1);
  const bright = clamp((r + gg + b) / 3, 0, 1);
  const st = MASTER_STYLE.slice();
  st[0] = warm;
  st[1] = clamp(bright * 0.7 + 0.2, 0, 1);
  st[2] = clamp(0.4 + bright * 0.5, 0, 1);
  st[3] = clamp(0.3 + Math.abs(r - b) * 1.4, 0, 1);
  st[4] = clamp(bright * 0.9, 0, 1);
  st[5] = 0.7;
  st[6] = clamp(0.4 + gg * 0.6, 0, 1);
  st[7] = clamp(0.5 + bright * 0.4, 0, 1);
  st[8] = clamp(0.25 + (1 - bright) * 0.6, 0, 1);
  st[9] = warm > 0.55 ? 0.8 : 0.4;
  return st;
}

// -----------------------------------------------------------------------------
// Events / controls
// -----------------------------------------------------------------------------
function bindEvents() {
  // top tabs
  document.querySelectorAll('.tab').forEach((t) => {
    t.addEventListener('click', () => {
      const name = t.dataset.tab;
      if (name === 'classroom') {
        ui.closeModals();
        ui.openStudio(false);
        studioOpen = false;
        ui.setTab('classroom');
      } else if (name === 'studio') {
        enterManual();
        ui.setTab('studio');
      } else if (name === 'gallery') {
        openGallery();
      } else if (name === 'files') {
        openFiles();
      } else if (name === 'more') {
        ui.setTab('more');
        ui.openModal('modalMore');
      }
    });
  });

  $('brandHome')?.addEventListener('click', (e) => {
    e.preventDefault();
    ui.closeModals();
    ui.openStudio(false);
    studioOpen = false;
    setCamera('wide');
  });

  $('btnAttempt')?.addEventListener('click', () => watchAttempt());
  $('btnManual')?.addEventListener('click', () => enterManual());
  const startTrain = (untilPass) => {
    if (state.autoPrompt?.active) stopAuto('switching to lesson practice');
    trainLoops = 0;
    if (untilPass) {
      $('btnStopAuto').hidden = false;
      ui.setAutoStatus('auto improve · practising', true);
      ui.setThought('I am going to keep practising and drawing on my own until this lesson feels better.', {
        stage: state.stage,
        meta: 'auto improve · training + attempts',
        confidence: bestFor(state.stage) || 0.25,
        prompt: state.lastPrompt,
      });
    }
    trainBatch(untilPass);
  };
  $('btnTrain')?.addEventListener('click', () => startTrain(false));
  $('btnTrainBar')?.addEventListener('click', () => startTrain(false));
  $('btnUntilPass')?.addEventListener('click', () => startTrain(true));
  $('btnUntilPassBar')?.addEventListener('click', () => startTrain(true));
  $('btnReportTop')?.addEventListener('click', openReport);
  $('btnFinish')?.addEventListener('click', () => {
    if (anim?.active) {
      anim.skip = true;
      ui.toast('Finishing the happy little strokes…');
      return;
    }
    if (state.mode === 'manual') finishManual();
    else if (state.lastScore != null) openReport();
    else watchAttempt();
  });
  $('btnNext')?.addEventListener('click', () => selectStage(Math.min(6, state.stage + 1)));
  $('btnSave')?.addEventListener('click', () => saveNow({}));
  $('btnSaveNow')?.addEventListener('click', () => saveNow({}));
  $('btnSaveCheckpoint')?.addEventListener('click', () => saveNow({ milestone: true }));
  $('btnReset')?.addEventListener('click', () => resetAll());
  $('btnProud')?.addEventListener('click', () => {
    state.mode = 'proud';
    classroom?.flyProud(performance.now() / 1000);
    ui.toast('A proud little painter.');
  });
  $('btnSound')?.addEventListener('click', () => {
    audio.start();
    audio.setEnabled(!audio.enabled);
    $('btnSound').style.opacity = audio.enabled ? '1' : '.45';
    ui.toast(audio.enabled ? 'Ambient music on.' : 'Ambient music off.');
  });
  $('volumeRange')?.addEventListener('input', (e) => {
    const v = Number(e.target.value) / 100;
    audio.setVolume(v);
    CONFIG.audio.volume = v;
  });
  $('btnTTS')?.addEventListener('click', () => {
    state.tts = !state.tts;
    ui.setTTS(state.tts);
    $('btnTTS').textContent = `voice: ${state.tts ? 'on' : 'off'}`;
    if (state.tts) ui.speak('Voice on. No mistakes, just happy accidents.');
  });

  document.querySelectorAll('.camChip').forEach((b) =>
    b.addEventListener('click', () => setCamera(b.dataset.cam)),
  );
  $('cameraSelect')?.addEventListener('change', (e) => setCamera(e.target.value));
  $('flyCam')?.addEventListener('click', () => setCamera('eye'));
  $('btnReport')?.addEventListener('click', openReport);
  $('btnSaveReport')?.addEventListener('click', saveReportCard);
  $('btnReportPoster')?.addEventListener('click', () => makePoster());
  $('btnReportTimelapse')?.addEventListener('click', () => {
    const item = state.galleryItems?.find((i) => i.stage === (state.lastExamStage || state.stage));
    if (item) openTimelapseForItem(item);
    else ui.toast('No saved painting for this stage yet.', 'warn');
  });
  $('btnSavePainting')?.addEventListener('click', async () => {
    if (!engine.strokes.length) return ui.toast('The canvas is blank — paint something first.', 'warn');
    const stage = state.stage;
    const result = scorePainted(engine.buffer, target?.canvas || engine.buffer, stage, manualMeta(), target?.spec, target?.meta);
    await finalizeAttempt({ stage, spec: target?.spec, target, plan: { meta: manualMeta() }, free: true, seed: target?.seed || state.seed }, result);
  });

  // Tools / palette
  ui.onPaintPick = (p) => {
    state.paint = p.hex;
    engine.setColor(p.hex);
    classroom?.fly.setBrushColor(p.hex);
    if (state.mode === 'manual') engine.dip();
  };
  ui.onToolPick = (tool) => {
    state.tool = tool;
    engine.setTool(tool);
    state.brushSize = engine.size;
    classroom?.fly.setTool(tool);
    ui.setBrush(engine.size, state.pressure || CONFIG.brush.defaultPressure, engine.load);
  };
  $('sizeRange')?.addEventListener('input', (e) => {
    state.brushSize = Number(e.target.value);
    engine.size = state.brushSize;
    ui.setBrush(engine.size, state.pressure || 0.62, engine.load);
  });
  $('pressureRange')?.addEventListener('input', (e) => {
    state.pressure = Number(e.target.value) / 100;
    ui.setBrush(engine.size, state.pressure, engine.load);
  });
  $('btnDip')?.addEventListener('click', () => {
    engine.dip();
    ui.setLoad(engine.load);
    ui.toast('Re-dipped the brush. A fresh happy little load of paint.');
    audio.click();
  });
  $('btnUndo')?.addEventListener('click', () => {
    if (engine.undo()) {
      state.signed = false;
      ui.toast('Undone.');
    }
  });
  $('btnRedo')?.addEventListener('click', () => {
    if (engine.redo()) {
      state.signed = false;
      ui.toast('Redone.');
    }
  });
  $('btnClear')?.addEventListener('click', () => {
    if (!engine.strokes.length) return;
    if (!confirm('Clear the canvas? The saved paintings stay in the gallery.')) return;
    state.beforeURL = engine.toDataURL();
    engine.clear(true);
    state.signed = false;
    state.lastScore = null;
    ui.showBeforeAfter(state.beforeURL, null);
    clearCanvasEl($('afterCanvas'));
    ui.toast('A fresh canvas.');
  });
  $('btnMix')?.addEventListener('click', () => {
    const swatches = target?.spec?.swatches || [];
    ui.openMixer(swatches.map((s) => ({ name: s.name, color: s.target })), (hex) => {
      state.paint = hex;
      engine.setColor(hex);
      classroom?.fly.setBrushColor(hex);
      ui.selectPaint(null);
      ui.toast(`Paint mixed: <b>${esc(hex)}</b>`, 'good');
    });
  });

  // Studio
  $('btnCloseStudio')?.addEventListener('click', () => {
    ui.openStudio(false);
    studioOpen = false;
    ui.setTab('classroom');
    setCamera('easel');
  });
  $('btnGhostTarget')?.addEventListener('click', () => {
    ghostOn = !ghostOn;
    classroom?.setTargetVisible(ghostOn);
    $('btnGhostTarget').classList.toggle('active', ghostOn);
    ui.toast(ghostOn ? 'Target ghost on.' : 'Target ghost off.');
  });
  $('btnStudioTimelapse')?.addEventListener('click', () => {
    const item = state.galleryItems?.[0];
    if (item) openTimelapseForItem(item);
    else ui.toast('No saved painting to replay yet.', 'warn');
  });

  // Gallery / files / more
  $('btnBuildTimeline')?.addEventListener('click', () => buildGrowthTimeline({ silent: false }));
  $('btnCopyBest')?.addEventListener('click', () => {});
  $('btnClassMode')?.addEventListener('click', () => {
    ui.closeModals();
    openClassCritique();
  });
  $('btnYearCollage')?.addEventListener('click', () => makeYearCollage());
  $('btnHelp')?.addEventListener('click', () => {
    ui.closeModals();
    ui.openModal('modalHelp');
  });
  $('btnPromptPaint')?.addEventListener('click', () => {
    const text = $('promptInput').value.trim() || $('promptInline').value.trim();
    ui.closeModals();
    startPromptLoop(text);
  });
  $('btnPromptAuto')?.addEventListener('click', () => {
    const text = $('promptInline').value.trim() || $('promptInput').value.trim();
    startPromptLoop(text);
  });
  $('btnStopAuto')?.addEventListener('click', () => stopAuto('Paused by the artist. The best painting is still saved.'));
  document.querySelectorAll('.ideaChip').forEach((b) => {
    b.addEventListener('click', () => {
      const p = b.dataset.prompt || '';
      if (!p) return;
      state.lastPrompt = p;
      if ($('promptInline')) $('promptInline').value = p;
      if ($('promptInput')) $('promptInput').value = p;
      ui.toast(`Prompt ready: <b>${esc(p)}</b>. Press <b>Auto-paint</b>.`, 'good');
    });
  });
  const syncPromptFields = (e) => {
    state.lastPrompt = e.target.value;
    const other = e.target.id === 'promptInline' ? $('promptInput') : $('promptInline');
    if (other) other.value = e.target.value;
  };
  $('promptInline')?.addEventListener('input', syncPromptFields);
  $('promptInput')?.addEventListener('input', syncPromptFields);
  $('refInput')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) handleReferenceFile(f);
  });
  $('btnPaintReference')?.addEventListener('click', () => {
    if (!state.referenceCanvas) return ui.toast('Choose a reference image first.', 'warn');
    ui.closeModals();
    watchAttempt({ free: true, stageOverride: 6, styleOverride: state.referenceStyle, reference: state.referenceCanvas });
  });
  $('styleSelect')?.addEventListener('change', (e) => {
    state.style = e.target.value;
    ui.toast(`Finish style: <b>${esc(e.target.value)}</b>`);
  });

  // Timelapse controls
  $('btnPlayTimelapse')?.addEventListener('click', () => {
    if (!timelapse) return;
    if (timelapse.playing) {
      timelapse.playing = false;
      $('btnPlayTimelapse').textContent = 'Play';
    } else {
      timelapse.play();
      $('btnPlayTimelapse').textContent = 'Pause';
    }
  });
  $('btnRestartTimelapse')?.addEventListener('click', () => {
    if (!timelapse) return;
    timelapse.reset();
    $('btnPlayTimelapse').textContent = 'Play';
    $('timelapseScrub').value = '0';
  });
  $('timelapseScrub')?.addEventListener('input', (e) => {
    if (!timelapse) return;
    timelapse.playing = false;
    $('btnPlayTimelapse').textContent = 'Play';
    timelapse.seek(Number(e.target.value) / 100);
  });
  $('btnExportTimelapse')?.addEventListener('click', () => exportTimelapseWebM());

  // 3D pointer painting / frame picking
  const scene = $('scene');
  let paintingPointer = null;
  scene.addEventListener('pointerdown', (e) => {
    if (studioOpen) return;
    startAudio();
    const hit = classroom.screenToCanvas(e.clientX, e.clientY);
    if (!hit.hit) {
      const p = classroom.pick(e.clientX, e.clientY);
      if (p?.type === 'frame') {
        const item = state.galleryItems[p.index];
        if (item) openViewer(item);
        else ui.toast('That frame is waiting for its first painting.', 'warn');
      }
      return;
    }
    const p = e.pointerType === 'pen' ? e.pressure : state.pressure || 0.62;
    if (paintPointerDown(e.clientX, e.clientY, p, 'scene')) {
      paintingPointer = e.pointerId;
      scene.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    }
  });
  scene.addEventListener('pointermove', (e) => {
    if (paintingPointer !== e.pointerId) return;
    const p = e.pointerType === 'pen' ? e.pressure : state.pressure || 0.62;
    paintPointerMove(e.clientX, e.clientY, p, 'scene');
    e.preventDefault();
  });
  const endScene = (e) => {
    if (paintingPointer !== e.pointerId) return;
    paintingPointer = null;
    paintPointerUp('scene');
    scene.releasePointerCapture?.(e.pointerId);
  };
  scene.addEventListener('pointerup', endScene);
  scene.addEventListener('pointercancel', endScene);

  const studio = $('studioCanvas');
  let studioPointer = null;
  studio.addEventListener('pointerdown', (e) => {
    startAudio();
    const p = e.pointerType === 'pen' ? e.pressure : state.pressure || 0.62;
    if (paintPointerDown(e.clientX, e.clientY, p, 'studio')) {
      studioPointer = e.pointerId;
      studio.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    }
  });
  studio.addEventListener('pointermove', (e) => {
    if (studioPointer !== e.pointerId) return;
    const p = e.pointerType === 'pen' ? e.pressure : state.pressure || 0.62;
    paintPointerMove(e.clientX, e.clientY, p, 'studio');
    e.preventDefault();
  });
  const endStudio = (e) => {
    if (studioPointer !== e.pointerId) return;
    studioPointer = null;
    paintPointerUp('studio');
    studio.releasePointerCapture?.(e.pointerId);
  };
  studio.addEventListener('pointerup', endStudio);
  studio.addEventListener('pointercancel', endStudio);

  // keyboard
  window.addEventListener('keydown', (e) => {
    startAudio();
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) {
      const modes = ['wide', 'easel', 'canvas', 'top', 'follow', 'eye', 'gallery', 'teacher', 'window'];
      const i = modes.indexOf(classroom?.mode || 'wide');
      setCamera(modes[(i + 1) % modes.length]);
    } else if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey) {
      engine.dip();
      ui.setLoad(engine.load);
      ui.toast('Re-dipped.');
    } else if (e.key === 'Tab' && !e.ctrlKey) {
      e.preventDefault();
      if (studioOpen) {
        studioOpen = false;
        ui.openStudio(false);
        ui.setTab('classroom');
      } else {
        enterManual();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveNow({});
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) engine.redo();
      else engine.undo();
    }
  });

  window.addEventListener('resize', () => classroom?.resize());
  window.addEventListener('pagehide', () => {
    if (state?.autoPrompt?.active) saveAutoPromptLocal(true);
    saveNow({ silent: true }).catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (state?.autoPrompt?.active) saveAutoPromptLocal(true);
      saveNow({ silent: true }).catch(() => {});
    }
  });
  setInterval(() => {
    if (booted) saveNow({ silent: true }).catch(() => {});
  }, CONFIG.autosaveSeconds * 1000);

  window.addEventListener('error', (e) => {
    console.error(e.error || e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error('unhandled', e.reason);
  });

  // engine callbacks
  engine.onPaintOut = () => {
    if (anim?.active) {
      // The fly is mid-attempt: quietly load the brush instead of interrupting
      // the painting with a warning toast.
      engine.dip();
      ui.setLoad(engine.load);
      return;
    }
    ui.toast('Paint ran out — a dry brush! Re-dip in the palette (D).', 'warn');
    ui.setLoad(engine.load);
  };
  ui.setBrush(CONFIG.brush.defaultSize, CONFIG.brush.defaultPressure, 1);
  state.paint = CONFIG.palette[7].hex;
  state.tool = 'round';
  state.brushSize = CONFIG.brush.defaultSize;
  state.pressure = CONFIG.brush.defaultPressure;
  engine.setColor(state.paint);
  engine.setTool('round');
  classroom?.fly.setBrushColor(state.paint);
  ui.selectPaint(CONFIG.palette[7].id);
  ui.selectTool('round');
  ui.setSaveMode(persist.isServer ? 'disk' : 'browser storage');
}

function startAudio() {
  if (audioStarted) return;
  audioStarted = true;
  audio.start();
}

function setCamera(mode) {
  classroom?.setMode(mode);
  ui.setCameraButtons(mode);
  const sel = $('cameraSelect');
  if (sel && sel.value !== mode) sel.value = mode;
  const labels = {
    wide: 'wide classroom',
    easel: 'easel close-up',
    canvas: 'canvas',
    top: 'canvas top-down',
    follow: 'follow-cam',
    eye: 'fly POV',
    gallery: 'gallery wall',
    teacher: 'teacher desk',
    window: 'window light',
  };
  ui.setCameraChip(labels[mode] || mode);
}

function celebrate() {
  const stage = $('stageCard');
  if (!stage) return;
  const layer = document.createElement('div');
  layer.className = 'sparkleLayer';
  for (let i = 0; i < 28; i++) {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.textContent = ['✦', '✧', '★', '•'][i % 4];
    s.style.left = `${8 + Math.random() * 84}%`;
    s.style.top = `${10 + Math.random() * 70}%`;
    s.style.animationDelay = `${Math.random() * 0.4}s`;
    s.style.fontSize = `${8 + Math.random() * 18}px`;
    s.style.color = ['#e8c77a', '#e9b8b1', '#fff8e8', '#a9b98f'][i % 4];
    layer.appendChild(s);
  }
  stage.appendChild(layer);
  setTimeout(() => layer.remove(), 2200);
}

function setCameraPlaceholder() {}

function clearCanvasEl(canvas) {
  if (!canvas) return;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
}

function loadImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

function downloadURL(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// -----------------------------------------------------------------------------
// Render loop
// -----------------------------------------------------------------------------
let last = performance.now();
function startLoop() {
  last = performance.now();
  requestAnimationFrame(frame);
}

function frame(now) {
  // Background tabs get their requestAnimationFrame throttled (~1 fps). In
  // auto-paint mode let a frame make up more lost time, otherwise a long
  // attempt looks like it has stopped drawing.
  const cap = state?.autoPrompt?.active ? 0.3 : 0.05;
  const dt = Math.min(cap, (now - last) / 1000);
  last = now;
  const t = now / 1000;
  try {
    engine.tick(dt);
    if (anim?.active) stepAnimation(dt);
    else if (state.mode === 'proud') classroom.flyProud(t);
    else if (state.mode === 'manual' && state.pointer && state.drag) {
      // fly follows the brush tip, handled in paintPointerMove
    } else if (state.mode !== 'watching') {
      classroom.flyIdle(t);
    }
    classroom.update(t, dt);
    if (engine.version !== lastVersion) {
      if (classroom.paintTexture) classroom.paintTexture.needsUpdate = true;
      lastVersion = engine.version;
    }
    if (studioOpen) drawStudio();
    if (timelapse?.playing) timelapse.tick(dt);
    updateLoadUi();
    autoPromptWatchdog(now);
  } catch (err) {
    console.error(err);
  }
  requestAnimationFrame(frame);
}

function drawStudio() {
  const c = $('studioCanvas');
  if (!c) return;
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(engine.buffer, 0, 0, c.width, c.height);
  if (ghostOn && target?.canvas) {
    g.globalAlpha = 0.15;
    g.drawImage(target.canvas, 0, 0, c.width, c.height);
    g.globalAlpha = 1;
  }
  $('studioTargetHint').textContent = ghostOn ? 'target ghost is on' : 'target ghost is off';
}

let lastLoadUi = 0;
function updateLoadUi() {
  const now = performance.now();
  if (now - lastLoadUi < 120) return;
  lastLoadUi = now;
  ui.setLoad(engine.load);
}

// -----------------------------------------------------------------------------
// Go
// -----------------------------------------------------------------------------
boot();

// A small debug surface for manual testing and for the sample-gallery seed.
let persistTrainingLoop = false;
async function startContinuousTraining(untilPass = false) {
  if (persistTrainingLoop) return;
  persistTrainingLoop = true;
  try {
    while (persistTrainingLoop) {
      await trainBatch(untilPass);
      await new Promise((r) => setTimeout(r, 160));
    }
  } finally {
    persistTrainingLoop = false;
    training = false;
  }
}
function stopContinuousTraining() {
  persistTrainingLoop = false;
  training = false;
  trainingResolve?.(null);
  trainingResolve = null;
}

window.__flypaint = {
  get state() { return state; },
  get target() { return target; },
  get engine() { return engine; },
  get classroom() { return classroom; },
  policies,
  ui,
  persist,
  watchAttempt,
  trainBatch,
  saveNow,
  refreshGallery,
  buildGrowthTimeline,
  openClassCritique,
  selectStage,
  prepareStage,
  makeSpec,
  targetPlan,
  renderPlanToCanvas,
  makePlan,
  snapshot: () => {
    ensurePolicies();
    for (let stage = 1; stage <= 6; stage++) {
      if (policies[stage]) state.weights[stage] = Array.from(policies[stage].weights);
      const opt = state.optimizer[stage];
      if (opt && policies[stage] && !opt.mean) opt.mean = Array.from(policies[stage].weights);
    }
    state.config = cloneConfig();
    state.env = env;
    state.stats.lastSave = new Date().toISOString();
    state.stats.totalAttempts = Object.values(state.rewards).reduce((a, b) => a + b.length, 0);
    state.stats.passed = state.passed.length;
    return checkpointPayload(state);
  },
  applyState: (data) => {
    if (!data) return false;
    applyCheckpoint(data, 'flypersist');
    return true;
  },
  setTraining: (v) => {
    if (v) startContinuousTraining(true);
    else stopContinuousTraining();
  },
  trainOnce: () => trainBatch(false),
  metrics: () => {
    const stage = state?.stage || 1;
    const rewards = state?.rewards || {};
    const total = Object.values(rewards).reduce((a, b) => a + (b?.length || 0), 0);
    const all = Object.values(rewards).flat();
    return {
      score: Number(bestFor(stage)) || 0,
      best: all.length ? Math.max(...all) : 0,
      stage,
      step: total,
      episode: state?.episode || 0,
      generation: state?.optimizer?.[stage]?.generation || 0,
      metric: 'score',
      totalSteps: total,
      config: state?.config || null,
      curves: {
        score: (rewards[stage] || []).slice(-120).map((value, i) => ({ step: Math.max(0, total - (rewards[stage].length - i)), value })),
      },
    };
  },
};
