// FLY LEARN TO FLY — boot, loop, modes, input and wiring.

import * as THREE from 'three';
import {
  FLY,
  VISION,
  ROOM,
  SCORE,
  TRAIN,
  PREY,
} from '../config.js';
import { World } from './world.js';
import { FlyModel, buildFallbackFly } from './fly.js';
import { Vision } from './vision.js';
import { Flight, Player, AutoPilot } from './flight.js';
import { Bug, OdourField } from './prey.js';
import { UI } from './ui.js';
import { FlyBrain, N_N } from './brain.js';
import { clamp } from './rng.js';

const DT = 1 / 60;
const TRAIN_KEY = 'flyhunt.training.v1';
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ boot ----

const canvas = $('stage');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  alpha: false,
});
renderer.setPixelRatio(1);
// Shadows are replaced by cheap contact blobs; the lag budget goes to the
// eyes and the room instead of a second full-scene shadow pass.
renderer.shadowMap.enabled = false;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.08, 140);
camera.layers.enable(1);
const cinemaCam = new THREE.PerspectiveCamera(48, 1, 0.08, 140);
cinemaCam.layers.enable(1);
const topCam = new THREE.PerspectiveCamera(58, 1, 0.08, 140);
topCam.layers.enable(1);

const world = new World(scene);
const vision = new Vision(renderer, scene);
const flight = new Flight();
const player = new Player();
// The three variants are created explicitly so each has its own model/config.
const bugs = PREY.variants.map((cfg, i) => new Bug(scene, cfg, world, i));
const odour = new OdourField(scene);
const pilot = new AutoPilot(world, vision);
const ui = new UI(vision);
const brain = new FlyBrain();
vision.setSize(window.innerWidth, window.innerHeight);

// restore the saved learning curve + best policy before the worker starts
let savedTraining = null;
try {
  savedTraining = JSON.parse(localStorage.getItem(TRAIN_KEY) || 'null');
  if (savedTraining?.training) ui.setTraining(savedTraining.training);
  if (Array.isArray(savedTraining?.params)) {
    pilot.setPolicy(new Float32Array(savedTraining.params), 0.45);
  }
} catch (err) {
  savedTraining = null;
}
let lastTrainSave = 0;

let flyModel = null;
let modelReady = false;
let started = false;
let paused = false;
let mode = 'auto';
let cameraMode = 'chase';
let pip = VISION.pip;
let flow = VISION.flow;
let clock = 0;
let simT = 0;
let frames = 0;
let fps = 60;
let last = performance.now();
let acc = 0;
let spikeHz = 0;
let hits = 0;
let score = 0;
let catches = 0;
let escapes = 0;
let combo = 1;
let comboT = 0;
let activeBug = bugs[0];
let events = [];
let recording = false;
let mediaRecorder = null;
let recordedChunks = [];
let experiment = {
  blindL: false,
  blindR: false,
  wing: false,
  wind: true,
  smell: true,
  // clip recording uses captureStream + MediaRecorder and causes a visible
  // stutter on weaker GPUs; it is opt-in now.
  clips: false,
};
let eyeTick = 0;
let lastEyeRender = 0;
let stuckTimer = 0;
let stuckAnchor = flight.pos.clone();
let trail = [];
let trailLine = null;
let trailArr = null;
let trailCol = null;

// ------------------------------------------------------------------ look ----

function buildTrail() {
  const n = FLY.trailPoints;
  trailArr = new Float32Array(n * 3);
  trailCol = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) trailArr[i * 3 + 1] = -100;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(trailArr, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  trailLine = new THREE.Line(
    geo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  trailLine.frustumCulled = false;
  scene.add(trailLine);
}
buildTrail();

// cheap contact shadow for the fly
function makeBlob() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(20,14,8,0.55)');
  grd.addColorStop(0.6, 'rgba(20,14,8,0.25)');
  grd.addColorStop(1, 'rgba(20,14,8,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(1, 28),
    new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.025;
  scene.add(m);
  return m;
}
const flyShadow = makeBlob();

function pushTrail(p) {
  trail.push({ x: p.x, z: p.z });
  if (trail.length > 220) trail.shift();
  const n = FLY.trailPoints;
  const start = Math.max(0, trail.length - n);
  const count = trail.length - start;
  trailArr.fill(-100);
  for (let i = 0; i < count; i++) {
    const src = trail[start + i];
    const t = i / Math.max(1, count - 1);
    trailArr[i * 3] = src.x;
    trailArr[i * 3 + 1] = flight.pos.y - 0.45 + Math.sin(i * 0.5) * 0.03;
    trailArr[i * 3 + 2] = src.z;
    trailCol[i * 3] = 0.91 * t;
    trailCol[i * 3 + 1] = 0.70 * t;
    trailCol[i * 3 + 2] = 0.36 * t;
  }
  trailLine.geometry.attributes.position.needsUpdate = true;
  trailLine.geometry.attributes.color.needsUpdate = true;
  trailLine.geometry.setDrawRange(0, count);
}

function glowSprite(color, scale) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: t,
      color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  s.scale.set(scale, scale, 1);
  return s;
}

// --------------------------------------------------------------- bursts -----

class Bursts {
  constructor(scene) {
    this.max = 320;
    this.n = 0;
    this.pos = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.vel = new Float32Array(this.max * 3);
    this.size = new Float32Array(this.max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader: /* glsl */ `
        attribute float aLife;
        attribute vec3 aColor;
        attribute float aSize;
        varying float vLife;
        varying vec3 vColor;
        void main(){
          vLife = aLife;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (30.0 / max(0.2, -mv.z)) * (0.25 + aLife * 0.75);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying float vLife;
        varying vec3 vColor;
        void main(){
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = length(p);
          float a = smoothstep(1.0, 0.0, r) * vLife;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.Points(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.geo = geo;
  }

  spawn(p, color = 0xffc070, count = 34, speed = 4.5) {
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const k = this.n;
      this.n = (this.n + 1) % this.max;
      this.pos[k * 3] = p.x;
      this.pos[k * 3 + 1] = p.y;
      this.pos[k * 3 + 2] = p.z;
      const th = Math.random() * Math.PI * 2;
      const el = (Math.random() - 0.5) * Math.PI;
      const s = speed * (0.25 + Math.random() * 0.9);
      this.vel[k * 3] = Math.cos(th) * Math.cos(el) * s;
      this.vel[k * 3 + 1] = Math.sin(el) * s + 1.5;
      this.vel[k * 3 + 2] = Math.sin(th) * Math.cos(el) * s;
      this.col[k * 3] = c.r;
      this.col[k * 3 + 1] = c.g;
      this.col[k * 3 + 2] = c.b;
      this.life[k] = 1;
      this.size[k] = 0.6 + Math.random() * 1.2;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt * 1.5;
      if (this.life[i] < 0) this.life[i] = 0;
      this.vel[i * 3] *= 1 - dt * 1.6;
      this.vel[i * 3 + 1] -= dt * 2.2;
      this.vel[i * 3 + 2] *= 1 - dt * 1.6;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
  }
}
const bursts = new Bursts(scene);

// ------------------------------------------------------------------ model ---

async function loadFly() {
  try {
    flyModel = await FlyModel.load(scene);
    modelReady = true;
    $('bootLoader').querySelector('span').textContent = 'the fly is ready';
    ui.bootDone();
    $('btnStart').disabled = false;
  } catch (err) {
    console.error('GLB load failed, using fallback', err);
    const root = buildFallbackFly();
    scene.add(root);
    flyModel = {
      root,
      eyeAnchors: null,
      panic: 0,
      landed: false,
      setTransform(pos, yaw, pitch, roll) {
        root.position.copy(pos);
        root.rotation.order = 'YXZ';
        root.rotation.set(-pitch, yaw, roll);
      },
      eyeWorld: null,
    };
    modelReady = true;
    $('bootLoader').querySelector('span').textContent = 'fallback fly ready';
    ui.bootDone();
    $('btnStart').disabled = false;
    ui.toast('Could not load the GLB — using the primitive fallback.', 'bad');
  }
}

function makeEyeWorld() {
  if (!flyModel?.eyeAnchors) return null;
  const p = new THREE.Vector3();
  flyModel.root.updateMatrixWorld(true);
  return {
    left: flyModel.eyeAnchors.left.getWorldPosition(p.clone()),
    right: flyModel.eyeAnchors.right.getWorldPosition(p.clone()),
  };
}

// --------------------------------------------------------------- helpers ----

function currentTarget() {
  // The nearest visible bug is what the retina and the 720-neuron brain see.
  let best = null;
  let bd = Infinity;
  for (const b of bugs) {
    if (b.caught) continue;
    const d = b.pos.distanceTo(flight.pos);
    if (d < bd && d < 16) {
      bd = d;
      best = b;
    }
  }
  if (best && bd < 9.5) {
    activeBug = best;
    return { id: `bug${best.id}`, pos: best.pos, radius: 0.45 };
  }
  if (best) activeBug = best;
  return null;
}

function addScore(base, label, kind = 'good') {
  const gain = Math.round(base * combo);
  score += gain;
  ui.toast(`${label} <b>+${gain}</b>`, kind);
  ui.log(`${label} · +${gain}`);
}

function bumpCombo() {
  combo = Math.min(9, combo + 1);
  comboT = SCORE.comboWindow;
}

function onCatch(bug, points) {
  bumpCombo();
  catches++;
  addScore(points || 0, `${bug.cfg.name} caught`, points ? 'good' : '');
  bursts.spawn(bug.pos, bug.cfg.color, 44, 3.8);
  ui.log(`caught <b>${bug.cfg.name}</b>`);
  bug.grab(flight.pos);
  if (experiment.clips) recordClip(`${bug.cfg.name} · +${Math.round((points || 0) * combo)}`);
}

function onHazard(effect) {
  hits++;
  flight.hit(effect);
  score = Math.max(0, score - SCORE.hazard);
  ui.toast(`${effect.toast} <b>−${SCORE.hazard}</b>`, 'bad');
  ui.log(`hit · ${effect.kind}`);
  if (effect.kind === 'hand' || effect.kind === 'frog' || effect.kind === 'visitor') {
    bursts.spawn(flight.pos, 0xe0705a, 22, 4);
  }
}

function collideBugs() {
  for (const b of bugs) {
    if (b.caught) continue;
    const d = b.pos.distanceTo(flight.pos);
    const minD = 0.72 * (0.85 + b.cfg.scale * 0.15);
    if (d >= minD || d < 1e-4) continue;
    const n = b.pos.clone().sub(flight.pos).normalize();
    const rel = b.vel.clone().sub(flight.vel).length();
    if (rel < 5.2 && d < b.cfg.grab) {
      onCatch(b, b.cfg.points);
      continue;
    }
    const push = minD - d;
    flight.pos.addScaledVector(n, -push * 0.55);
    b.pos.addScaledVector(n, push * 0.75);
    if (b.collideCd > 0) continue;
    b.collideCd = 0.45;
    b.state = 'SPOOKED';
    b.stateTime = 0;
    b.alert = 0.16;
    b.vel.copy(n).multiplyScalar(5.4);
    b.vel.y += 2.1;
    b.spook = Math.min(1, b.spook + 0.65);
    flight.vel.addScaledVector(n, -4.6);
    flight.vel.y += 0.7;
    flight.stamina = Math.max(0, flight.stamina - 2.5);
    flight.stun = Math.max(flight.stun, 0.07);
    bursts.spawn(b.pos, b.cfg.color, 16, 2.4);
    ui.toast(`bumped the ${b.cfg.name} — it bolted`, 'bad');
    ui.log(`contact · <b>${b.cfg.name}</b>`);
  }
}

function checkEscapes() {
  for (const b of bugs) {
    if (!b.escapedFlag) continue;
    b.escapedFlag = false;
    escapes++;
    score = Math.max(0, score - 2);
    ui.toast(`the ${b.cfg.name} escaped`, 'bad');
    ui.log(`escape · <b>${b.cfg.name}</b>`);
  }
}

function rescueFly(reason = 'manual') {
  const safe = world.perches.filter((p) => p.label !== 'web corner');
  const p = safe[(Math.random() * safe.length) | 0] || world.perches[0];
  const target = p.pos.clone().addScaledVector(p.normal, 1.6);
  target.y = clamp(target.y + 0.8, 3.0, ROOM.h - 2.2);
  flight.pos.copy(target);
  flight.prev.copy(target);
  flight.vel.set(0, 0, 0);
  flight.speed = 0;
  flight.yaw = Math.random() * Math.PI * 2;
  flight.pitch = 0;
  flight.roll = 0;
  flight.yawRate = 0;
  flight.pitchRate = 0;
  flight.stamina = Math.max(flight.stamina, 55);
  flight.stun = 0;
  flight.hitFlash = 0;
  flight.landed = false;
  flight.landOn = null;
  pilot.reset();
  stuckTimer = 0;
  stuckAnchor.copy(flight.pos);
  trail = [];
  trailArr.fill(-100);
  trailLine.geometry.attributes.position.needsUpdate = true;
  trailLine.geometry.setDrawRange(0, 0);
  ui.toast(`fly unstuck · moved to the <b>${p.label}</b>`, 'good');
  ui.log(`rescue (${reason}) · ${p.label}`);
}

function checkStuck(dt) {
  if (!started || paused || flight.landed) {
    stuckTimer = 0;
    stuckAnchor.copy(flight.pos);
    return;
  }
  if (!Number.isFinite(flight.pos.x) || !Number.isFinite(flight.pos.y) || !Number.isFinite(flight.pos.z)) {
    rescueFly('lost');
    return;
  }
  const moved = flight.pos.distanceTo(stuckAnchor);
  if (moved < 0.14 && flight.speed < 0.55) {
    stuckTimer += dt;
  } else {
    stuckTimer = Math.max(0, stuckTimer - dt * 2.5);
    if (moved > 0.5) stuckAnchor.copy(flight.pos);
  }
  if (stuckTimer > 4) rescueFly('auto');
}

function resetRun() {
  flight.reset();
  world.reset();
  pilot.reset();
  brain.reset();
  score = 0;
  catches = 0;
  escapes = 0;
  combo = 1;
  comboT = 0;
  hits = 0;
  trail = [];
  trailArr.fill(-100);
  trailLine.geometry.attributes.position.needsUpdate = true;
  trailLine.geometry.setDrawRange(0, 0);
  for (const b of bugs) b.reset(flight.pos);
  odour.clear();
  ui.toast('run reset', '');
}

function recordClip(label) {
  if (recording) return;
  const c = renderer.domElement;
  if (!c.captureStream || typeof MediaRecorder === 'undefined') {
    try {
      ui.addClip(c.toDataURL('image/jpeg', 0.7), label);
    } catch (e) {
      /* ignore */
    }
    return;
  }
  try {
    const stream = c.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : '';
    mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2500000 } : undefined);
    recordedChunks = [];
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      ui.addClipVideo(url, label);
      recording = false;
    };
    mediaRecorder.start();
    recording = true;
    setTimeout(() => {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    }, 2600);
  } catch (err) {
    recording = false;
  }
}

// ------------------------------------------------------------------ input ---

player.attach(canvas);

function toggleMode(next = null) {
  mode = next || (mode === 'auto' ? 'player' : 'auto');
  player.enabled = mode === 'player';
  ui.setMode(mode);
  $('btnPlayer').classList.toggle('active', mode === 'player');
  $('btnAuto').classList.toggle('active', mode === 'auto');
  if (mode === 'player') ui.toast('player control · <b>WASD</b> + drag to look');
}

const CAMS = ['chase', 'cinema', 'top', 'eyeL', 'eyeR', 'split'];
function cycleCam() {
  cameraMode = CAMS[(CAMS.indexOf(cameraMode) + 1) % CAMS.length];
  const label = { chase: 'chase', cinema: 'cinema', top: 'map', eyeL: 'fly-eye L', eyeR: 'fly-eye R', split: 'human | fly' }[cameraMode];
  ui.toast(`camera · <b>${label}</b>`);
  $('btnCam').textContent = label.toUpperCase().slice(0, 6);
}

function togglePip() {
  pip = !pip;
  $('btnPip').classList.toggle('active', pip);
  ui.toast(`eye-insets ${pip ? 'on' : 'off'}`);
}

function toggleFlow() {
  flow = !flow;
  ui.setFlow(flow);
}

function togglePause() {
  paused = !paused;
  ui.setPaused(paused);
  $('btnPause').textContent = paused ? '▶' : '❚❚';
  trainer?.postMessage({ type: 'pause', value: paused });
}

function openModal(open = true) {
  $('modal').hidden = !open;
}

function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const key = e.key.toLowerCase();
  if (key === 'tab') {
    e.preventDefault();
    toggleMode();
  } else if (key === 'c') cycleCam();
  else if (key === 'v') togglePip();
  else if (key === 'o') toggleFlow();
  else if (key === 'p') togglePause();
  else if (key === 'h') openModal($('modal').hidden);
  else if (key === 'escape') openModal(false);
  else if (key === 'f') toggleFull();
  else if (key === 'r') resetRun();
  else if (key === 'u') rescueFly('manual');
  else if (key === 'n') {
    world.dayT += 45;
    ui.toast('time of day shifted');
  }
});

// buttons
$('btnMode').addEventListener('click', () => toggleMode());
$('btnPlayer').addEventListener('click', () => toggleMode('player'));
$('btnAuto').addEventListener('click', () => toggleMode('auto'));
$('btnCam').addEventListener('click', cycleCam);
$('btnPip').addEventListener('click', togglePip);
$('btnFlow').addEventListener('click', toggleFlow);
$('btnPause').addEventListener('click', togglePause);
$('btnUnstuck').addEventListener('click', () => rescueFly('manual'));
$('btnHelp').addEventListener('click', () => openModal(true));
$('btnFull').addEventListener('click', toggleFull);
$('btnModalClose').addEventListener('click', () => openModal(false));
$('btnResume').addEventListener('click', togglePause);
$('btnReset').addEventListener('click', () => {
  resetRun();
  openModal(false);
});
function saveGraph() {
  ui.saveGraph();
  ui.toast('learning curve saved as PNG');
}
$('btnSaveGraph').addEventListener('click', saveGraph);
$('btnSaveGraph2').addEventListener('click', saveGraph);
$('timePill').addEventListener('click', () => {
  world.dayT += 45;
  ui.toast('time of day shifted');
});

for (const [id, key] of [
  ['expBlindL', 'blindL'],
  ['expBlindR', 'blindR'],
  ['expWing', 'wing'],
  ['expWind', 'wind'],
  ['expSmell', 'smell'],
  ['expClips', 'clips'],
]) {
  const el = $(id);
  if (!el) continue;
  el.checked = experiment[key];
  el.addEventListener('change', () => {
    experiment[key] = el.checked;
    if (key === 'blindL' || key === 'blindR') {
      vision.blind = { left: experiment.blindL, right: experiment.blindR };
      ui.el.eyeL.classList.toggle('blind', experiment.blindL);
      ui.el.eyeR.classList.toggle('blind', experiment.blindR);
    }
    if (key === 'wing') flight.wingDamage = experiment.wing ? 0.65 : 1;
    if (key === 'wind') world.windEnabled = experiment.wind;
    if (key === 'smell') odour.mesh.visible = experiment.smell;
  });
}
flight.wingDamage = 1;
world.windEnabled = true;
vision.blind = { left: false, right: false };

$('btnStart').addEventListener('click', () => {
  started = true;
  $('boot').classList.add('gone');
  cameraMode = 'chase';
  ui.toast('the hunt is live — <b>Tab</b> to take the controls');
  ui.log('run started');
});
$('btnWatch').addEventListener('click', () => {
  started = true;
  mode = 'auto';
  player.enabled = false;
  ui.setMode('auto');
  $('btnAuto').classList.add('active');
  $('btnPlayer').classList.remove('active');
  $('boot').classList.add('gone');
  cameraMode = 'chase';
});

// ------------------------------------------------------------------ camera --

let camPos = new THREE.Vector3(0, 7, 18);
let camLook = new THREE.Vector3(0, 4, 0);

function updateCamera(dt) {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.aspect = aspect;
  cinemaCam.aspect = aspect;
  topCam.aspect = aspect;
  const fwd = flight.forward;
  const up = new THREE.Vector3(0, 1, 0);
  if (cameraMode === 'chase') {
    const dist = 4.3 + Math.min(2.0, flight.speed * 0.15);
    const height = 1.7 + Math.min(0.6, flight.speed * 0.035);
    const side = flight.right;
    const desired = flight.pos
      .clone()
      .addScaledVector(fwd, -dist)
      .addScaledVector(side, 0.85)
      .addScaledVector(up, height);
    desired.y = Math.max(desired.y, flight.pos.y + 1.75);
    const safe = world.cameraSafe(desired, flight.pos);
    // if a wall/prop forced the camera too close, rise instead of filling the
    // screen with the fly
    const cd = safe.distanceTo(flight.pos);
    if (cd < 2.6) safe.y += (2.6 - cd) * 1.15 + 0.5;
    const k = 1 - Math.exp(-dt * 4.2);
    camPos.lerp(safe, k);
    camPos.copy(world.cameraSafe(camPos, flight.pos));
    const look = flight.pos.clone().addScaledVector(fwd, 1.4).addScaledVector(up, 0.25);
    camLook.lerp(look, 1 - Math.exp(-dt * 7));
    camera.position.copy(camPos);
    camera.up.copy(up);
    camera.lookAt(camLook);
  } else if (cameraMode === 'cinema') {
    const t = clock * 0.075;
    const desired = new THREE.Vector3(Math.cos(t) * 15.5, 7.5 + Math.sin(t * 0.7) * 1.6, Math.sin(t) * 15.5);
    const look = flight.pos.clone().lerp(new THREE.Vector3(0, 4.2, 0), 0.55);
    camPos.lerp(desired, 1 - Math.exp(-dt * 1.6));
    camLook.lerp(look, 1 - Math.exp(-dt * 3));
    cinemaCam.position.copy(camPos);
    cinemaCam.up.copy(up);
    cinemaCam.lookAt(camLook);
  } else if (cameraMode === 'top') {
    topCam.position.set(0, 23, 0.001);
    topCam.up.set(0, 0, -1);
    topCam.lookAt(0, 0, 0);
  }
  camera.updateMatrixWorld(true);
  cinemaCam.updateMatrixWorld(true);
  topCam.updateMatrixWorld(true);
}

// ---------------------------------------------------------------- simulate --

function simulate(dt) {
  simT += dt;
  clock += dt;
  if (paused) return;

  // day/night + wind + hazards + visitor
  world.update(dt, clock, flight.pos);
  if (world.visitor?.event) {
    ui.toast(world.visitor.event);
    ui.log(world.visitor.event);
    world.visitor.event = null;
  }
  if (world.visitor?.swatEvent) {
    onHazard(world.visitor.swatEvent);
    world.visitor.swatEvent = null;
  }

  // active target for retina/brain
  const target = currentTarget();
  vision.quat.copy(flight.quaternion);
  vision.updateRetina(flight.pos, target, dt);

  // fly control
  let control;
  if (mode === 'player') control = player.update(dt);
  else {
    control = pilot.update(dt, flight, bugs, odour, clock);
  }
  flight.step(dt, control, world, clock);
  if (flight.landed && flight.speed < 0.1) {
    if (!flight._landedAt) flight._landedAt = clock;
  } else if (!flight.landed) {
    flight._landedAt = 0;
  }

  // bugs
  for (const b of bugs) b.update(dt, clock, flight.pos, flight.vel, odour);
  odour.update(dt);

  // physical fly ↔ bug contact, then catch check
  collideBugs();
  checkEscapes();
  for (const b of bugs) {
    if (b.catchable(flight.pos, flight.vel)) onCatch(b, b.cfg.points);
  }

  // hazards
  const contacts = world.hazards.contacts(flight.pos);
  for (const c of contacts) onHazard(c);

  // never leave the fly wedged in fruit / a crate
  checkStuck(dt);

  // combo timer
  if (comboT > 0) {
    comboT -= dt;
    if (comboT <= 0) combo = 1;
  }

  // brain: 16 retina cells drive the real 720-neuron subgraph
  brain.think(vision.retinaSmooth, dt);
  spikeHz += ((brain.spikeCount / N_N) * 60 - spikeHz) * Math.min(1, dt * 4);

  // trail
  if (frames % 3 === 0) pushTrail(flight.pos);
}

// ---------------------------------------------------------------- render ----

function render() {
  if (!modelReady) {
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.setScissorTest(false);
    renderer.clear(true, true, true);
    camera.position.set(0, 6, 18);
    camera.lookAt(0, 3.5, 0);
    renderer.render(scene, camera);
    return;
  }

  // fly pose
  flyModel.setTransform(flight.pos, flight.yaw, flight.pitch, flight.roll, flight.speed, 0, clock);
  flyModel.panic = clamp(Math.max(bugPanic(), pilot.fear * 1.2), 0, 1);
  flyModel.landed = flight.landed;

  flyShadow.position.set(flight.pos.x, 0.025, flight.pos.z);
  const alt = Math.max(0, flight.pos.y - 0.8);
  const ss = 0.95 + alt * 0.07;
  flyShadow.scale.setScalar(ss);
  flyShadow.material.opacity = Math.max(0.06, 0.5 - alt * 0.04);

  // eye cameras follow the fly's real eye anchors
  let eye = makeEyeWorld();
  const fq = flyModel.root.getWorldQuaternion(new THREE.Quaternion());
  if (!eye) {
    // fallback fly: put the cameras where a fly's eyes would be
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(fq);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(fq);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(fq);
    eye = {
      left: flight.pos.clone().addScaledVector(fwd, 0.4).addScaledVector(right, -0.13).addScaledVector(up, 0.04),
      right: flight.pos.clone().addScaledVector(fwd, 0.4).addScaledVector(right, 0.13).addScaledVector(up, 0.04),
    };
  }
  vision.updateCameras(eye, fq);
  // Eye budget: 10 Hz alternating for the PiP, 30 Hz for the single eye that
  // is currently on screen. This is the single biggest lag saver.
  const eyeMode = cameraMode === 'eyeL' ? 'left' : cameraMode === 'eyeR' ? 'right' : null;
  const eyeInterval = eyeMode || cameraMode === 'split' ? 1 / 30 : 0.14;
  if (clock - lastEyeRender > eyeInterval) {
    lastEyeRender = clock;
    if (eyeMode) vision.renderEyes([eyeMode]);
    else if (cameraMode === 'split') vision.renderEyes(['left']);
    else vision.renderEyes(eyeTick++ % 2 ? ['left'] : ['right']);
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setRenderTarget(null);
  renderer.autoClear = false;

  if (cameraMode === 'eyeL' || cameraMode === 'eyeR') {
    const side = cameraMode === 'eyeL' ? 'left' : 'right';
    const blind = side === 'left' ? experiment.blindL : experiment.blindR;
    renderer.setScissorTest(false);
    renderer.clear(true, true, true);
    if (blind) vision.drawFullDark(clock);
    else vision.drawFull(side, clock);
  } else if (cameraMode === 'split') {
    renderer.setViewport(0, 0, w, h);
    renderer.setScissorTest(false);
    renderer.clear(true, true, true);
    const half = Math.floor(w * 0.5);
    camera.aspect = half / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, half, h);
    renderer.setScissor(0, 0, half, h);
    renderer.setScissorTest(true);
    renderer.render(scene, camera);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setScissorTest(false);
    vision.drawSplit('left', half, 0, w - half, h, clock);
  } else {
    const cam = cameraMode === 'cinema' ? cinemaCam : cameraMode === 'top' ? topCam : camera;
    camera.aspect = w / h;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    renderer.setViewport(0, 0, w, h);
    renderer.setScissorTest(false);
    renderer.clear(true, true, true);
    renderer.render(scene, cam);
    if (cameraMode === 'top') {
      // a small "you are here" ring under the fly in map view
    }
  }

  // PiP eye insets
  if (pip && cameraMode !== 'eyeL' && cameraMode !== 'eyeR' && cameraMode !== 'split') {
    const rects = ui.eyeRects();
    if (rects.left.w > 4 && rects.left.h > 4) {
      if (experiment.blindL) vision.drawInsetDark('left', rects.left, clock);
      else vision.drawInset('left', rects.left, clock);
      if (experiment.blindR) vision.drawInsetDark('right', rects.right, clock);
      else vision.drawInset('right', rects.right, clock);
    }
  }
  renderer.setScissorTest(false);



  bursts.update(1 / 60);
}

function bugPanic() {
  let p = 0;
  for (const b of bugs) if (!b.caught) p = Math.max(p, b.spook);
  return p;
}

// ------------------------------------------------------------------- loop ---

function frame(now) {
  const rawDt = Math.min(0.06, (now - last) / 1000);
  last = now;
  frames++;
  fps += (1 / Math.max(0.001, rawDt) - fps) * 0.05;
  if (started) acc += rawDt;
  else acc += rawDt; // keep the room alive behind the boot screen
  let guard = 0;
  while (acc >= DT && guard < 5) {
    simulate(DT);
    acc -= DT;
    guard++;
  }
  if (guard >= 5) acc = 0;

  updateCamera(rawDt);
  if (modelReady) render();

  activeBug = pickActiveBug();
  ui.update(rawDt, {
    flight,
    world,
    bug: activeBug,
    pilot,
    vision,
    score,
    combo,
    catches,
    escapes,
    brain,
    spikeHz,
    hits,
    fear: Math.max(
      pilot.fear,
      world.visitor?.active
        ? clamp(1 - Math.hypot(flight.pos.x - world.visitor.pos.x, flight.pos.z - world.visitor.pos.z) / 7, 0, 1)
        : 0,
    ),
    mode,
    smell: odour.gradientAt(flight.pos, 6).length(),
    trail,
    time: clock,
  });

  requestAnimationFrame(frame);
}

function pickActiveBug() {
  if (pilot.targetBug && !pilot.targetBug.caught) return pilot.targetBug;
  let best = bugs[0];
  let bd = Infinity;
  for (const b of bugs) {
    const d = b.pos.distanceTo(flight.pos);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

// --------------------------------------------------------------- resize -----

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  cinemaCam.aspect = w / h;
  cinemaCam.updateProjectionMatrix();
  topCam.aspect = w / h;
  topCam.updateProjectionMatrix();
  vision.setSize(w, h);
}
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(document.body);
resize();

// --------------------------------------------------------------- trainer ----

let trainer = null;
try {
  trainer = new Worker(new URL('./trainer.js', import.meta.url), { type: 'module' });
  trainer.onmessage = (e) => {
    const m = e.data;
    if (!m || m.type !== 'progress') return;
    ui.setTraining(m);
    if (m.params) {
      pilot.setPolicy(new Float32Array(m.params), clamp(0.22 + m.catchRate * 0.5, 0.22, 0.62));
    }
    if (performance.now() - lastTrainSave > 3000) {
      lastTrainSave = performance.now();
      savedTraining = {
        training: { gen: m.gen, best: m.best, catchRate: m.catchRate, curve: m.curve, state: m.state },
        params: m.params,
      };
      try {
        localStorage.setItem(TRAIN_KEY, JSON.stringify(savedTraining));
      } catch (err) {
        /* storage is optional */
      }
    }
  };
  trainer.postMessage({ type: 'init', seed: TRAIN.seed, saved: savedTraining });
} catch (err) {
  console.warn('trainer failed', err);
  ui.setTraining({ state: 'trainer unavailable' });
}

// ------------------------------------------------------------------ boot ----

$('btnStart').disabled = true;
loadFly().then(() => {
  // warm the HUD after the model is present
  ui.setMode('auto');
  ui.setFlow(flow);
  $('btnPip').classList.toggle('active', pip);
  $('btnAuto').classList.add('active');
  document.documentElement.style.setProperty('--ready', '1');
});

// expose for debugging / clips
window.__flyhunt = {
  scene,
  renderer,
  camera,
  world,
  flight,
  bugs,
  vision,
  pilot,
  ui,
  get score() {
    return score;
  },
  get catches() {
    return catches;
  },
  get escapes() {
    return escapes;
  },
  get mode() {
    return mode;
  },
  resetRun,
  rescueFly,
  toggleMode,
  cameraMode: () => cameraMode,
  get pip() {
    return pip;
  },
  cycleCam,
  getTraining: () => savedTraining,
  applyTraining: (s) => {
    if (!s) return false;
    savedTraining = s;
    if (s.training) ui.setTraining(s.training);
    if (Array.isArray(s.params)) pilot.setPolicy(new Float32Array(s.params), 0.45);
    trainer?.postMessage({ type: 'init', seed: TRAIN.seed, saved: s });
    return true;
  },
  setPaused: (v) => {
    paused = !!v;
    trainer?.postMessage({ type: 'pause', value: !!v });
  },
  metrics: () => {
    const t = savedTraining?.training || {};
    const curve = Array.isArray(t.curve) ? t.curve : [];
    return {
      score: Number(t.catchRate) || 0,
      best: Number(t.best) || 0,
      stage: Number(t.gen) || 0,
      step: Number(t.gen) || 0,
      episode: catches,
      generation: Number(t.gen) || 0,
      metric: 'catchRate',
      totalSteps: Number(t.gen) || 0,
      config: { seed: TRAIN.seed, params: 63, population: 36 },
      curves: { catchRate: curve.map((value, i) => ({ step: i, value })) },
    };
  },
};

requestAnimationFrame(frame);
