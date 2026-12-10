// flyfootball/src/viewer/main.js — boot, live matches, replays, camera, files,
// tournament, highlight recording and in-browser MAPPO nudges.

import * as THREE from '../../../flycore/vendor/three.module.min.js';
import { CameraRig } from '../../../flycore/camera.js';
import { mulberry32 } from '../../../flycore/rng.js';
import { CONFIG, withOverrides } from '../../config.js';
import { FlyFootballEnv } from '../env/flyfootball_env.js';
import { PolicyRuntime } from '../agents/policy.js';
import { MAPPO } from '../agents/ppo.js';
import { observationSize } from '../core/observation.js';
import { Stadium } from './stadium.js';
import { ReplayPlayer, mixSnapshots } from './replay.js';
import { Heatmap } from './heatmap.js';
import { UI } from './ui.js';
import { Commentator } from './commentary.js';
import { StadiumAudio } from './audio.js';
import { ConnectomePanel } from './connectome.js';
import { scriptedTeamActions } from '../env/scripted_bot.js';
import { analyzeTactics } from '../training/tactics.js';
import {
  LocalStore, apiAvailable, fetchJSON, saveToServer, makeCheckpointEnvelope,
} from './storage.js';
import { wrapPi } from '../core/vec.js';

const canvas = document.getElementById('stage');
const app = {
  cfg: withOverrides(CONFIG, {}),
  mode: 'live',
  stage: 3,
  teamSize: 3,
  selectedFly: 0,
  cameraMode: CONFIG.viewer.camera,
  speed: 1,
  paused: false,
  human: false,
  showCommentary: true,
  showHeatmap: true,
  selectedHome: '',
  selectedAway: '',
  api: false,
  keys: new Set(),
  obs: null,
  state: null,
  eventIndex: 0,
  savedThisMatch: false,
  restartAt: 0,
  autosaveSeconds: CONFIG.persistence.autosaveSeconds,
  tournament: null,
  audio: new StadiumAudio(),
  callbacks: {},
  rng: mulberry32((Date.now() & 0xffffffff) >>> 0),
};
window.__flyfootball = app;

const ui = new UI(app);
app.ui = ui;

// ------------------------------------------------------------------ camera --
app.rig = new CameraRig(null, canvas, {
  mode: 'follow', distance: 12, minDist: 4, maxDist: 32, topHeight: 105,
});
app.rig.orbitPitch = 0.52;

// ------------------------------------------------------------------- boot ---
boot().catch((err) => {
  console.error(err);
  ui.toast(`Boot failed: ${err.message}`, true);
  ui.setLoading(true, 'failed — see console');
});

async function boot() {
  ui.setLoading(false, 'checking storage…');
  app.api = await apiAvailable();
  app.store = new LocalStore();
  await app.store.init();

  // checkpoint index
  const serverIdx = app.api
    ? await fetchJSON('/api/checkpoints', { checkpoints: [] })
    : await fetchJSON(new URL('../../checkpoints/index.json', import.meta.url), { checkpoints: [] });
  const localCk = await app.store.listCheckpoints();
  app.checkpoints = mergeByName(serverIdx?.checkpoints || [], localCk);

  const homeName = app.checkpoints.find((c) => c.name === 'sample-12v12')?.name
    || pickCheckpoint(app.checkpoints, 'latest');
  let homeCk = null;
  if (homeName) homeCk = await loadCheckpoint(homeName);
  if (!homeCk) {
    for (const c of app.checkpoints) {
      const ck = await loadCheckpoint(c.name);
      if (ck) { homeCk = ck; app.selectedHome = c.name; break; }
    }
  }
  if (homeCk) {
    app.homeCk = homeCk;
    app.cfg = viewerConfig(homeCk);
    app.homePolicy = safePolicy(homeCk);
    if (!app.selectedHome) app.selectedHome = homeCk.name || homeName;
    app.stage = Math.max(3, homeCk.meta?.stage ?? 3);
    app.cfg.meta.seed = homeCk.payload?.seed ?? app.cfg.meta.seed;
  }

  // stadium uses the final config
  app.stadium = new Stadium(canvas, app.cfg);
  app.stadium.camera = app.stadium.camera;
  app.rig.camera = app.stadium.camera;
  ui.setLoading(false, 'loading the fly mesh…');
  await app.stadium.initFlies(40);
  app.stadium.configureFlies(12, 12);

  app.heatmap = new Heatmap(document.getElementById('heatmap'), app.cfg);
  app.connectome = new ConnectomePanel(document.getElementById('connectome-canvas'));
  ui.init(app.heatmap);
  app.commentator = new Commentator(['HOME', 'AWAY']);
  app.rig.setTop(new THREE.Vector3(0, 0, 0), 105);
  app.rig.collide = null;
  bindCallbacks();
  bindKeys();
  bindResize();

  await refreshFiles();
  if (!app.homeCk && app.checkpoints.length) {
    const alt = await loadCheckpoint(app.checkpoints[0].name);
    if (alt) { app.homeCk = alt; app.homePolicy = safePolicy(alt); app.selectedHome = alt.name; }
  }
  // away: best or a different checkpoint; otherwise scripted bot
  const awayName = pickCheckpoint(app.checkpoints.filter((c) => c.name !== app.selectedHome), 'best')
    || pickCheckpoint(app.checkpoints.filter((c) => c.name !== app.selectedHome), 'latest');
  if (awayName) {
    const awayCk = await loadCheckpoint(awayName);
    if (awayCk && (!app.obsDim || sameDims(awayCk))) {
      app.awayCk = awayCk;
      app.awayPolicy = safePolicy(awayCk);
      app.selectedAway = awayName;
    }
  }

  if (app.homeCk) {
    app.teamSize = Math.min(app.cfg.obs.maxTeamSize, Math.max(1, app.cfg.match.teamSize || 3));
  }
  startLive();
  ui.setStatus({ stage: app.stage, elo: app.homeCk?.meta?.elo, seed: app.cfg.meta.seed });
  ui.setLoading(true);
  requestAnimationFrame(frame);

  // autosave
  setInterval(() => {
    if (app.mode === 'live' && app.env && app.env.match.time > 15 && app.env.frames.length > 30 && !app.savedThisMatch) {
      const now = Date.now();
      if (!app.lastAutosave || now - app.lastAutosave > app.autosaveSeconds * 1000) {
        app.lastAutosave = now;
        saveCurrentReplay(`autosave-${stamp()}`, true).catch(() => {});
      }
    }
  }, 5000);
}

function viewerConfig(ck) {
  const pc = ck?.payload?.config;
  // The Hive League viewer is 12v12. A 3v3/1v1 checkpoint is a valid sample
  // but its actor width is different; safePolicy() rejects it and the viewer
  // falls back to the skill/scripted baseline.
  const maxTeam = 12;
  const cfg = withOverrides(CONFIG, {
    obs: { maxTeamSize: maxTeam },
    match: { maxTeamSize: maxTeam, teamSize: maxTeam },
    meta: { seed: pc?.meta?.seed ?? CONFIG.meta.seed },
  });
  cfg.viewer = { ...CONFIG.viewer };
  cfg.rewards = { ...CONFIG.rewards, ...(pc?.rewards || {}) };
  cfg.domainRandomization = { ...CONFIG.domainRandomization };
  return cfg;
}

function safePolicy(ck) {
  try {
    const p = new PolicyRuntime(ck, app.cfg);
    const want = observationSize(app.cfg);
    if (p.actor.obsDim !== want) {
      console.warn(`checkpoint obs ${p.actor.obsDim} != viewer obs ${want}`);
      return null;
    }
    return p;
  } catch (e) {
    console.warn('policy load failed', e);
    return null;
  }
}

function sameDims(ck) {
  const pc = ck?.payload?.config;
  const m = pc?.obs?.maxTeamSize || pc?.match?.maxTeamSize || 3;
  return m === app.cfg.obs.maxTeamSize;
}

function mergeByName(a, b) {
  const map = new Map();
  for (const x of a) map.set(x.name, { ...x });
  for (const x of b) map.set(x.name, { ...x, local: true });
  return Array.from(map.values()).sort((x, y) => (y.iteration ?? 0) - (x.iteration ?? 0));
}

function pickCheckpoint(list, preferred) {
  if (!list || !list.length) return '';
  const exact = list.find((c) => c.name === preferred);
  if (exact) return exact.name;
  return list[0].name;
}

// ------------------------------------------------------------------- env ----
function startLive() {
  app.mode = 'live';
  app.paused = false;
  app.savedThisMatch = false;
  app.restartAt = 0;
  app.eventIndex = 0;
  app.simAcc = 0;
  app.selectedFly = Math.min(app.selectedFly, app.teamSize - 1);
  const teamSize = Math.min(app.cfg.obs.maxTeamSize, app.teamSize);
  app.env = new FlyFootballEnv(app.cfg, {
    stage: app.stage,
    teamSize,
    opponents: teamSize,
    halfSeconds: 60,
    maxDecisions: 200000,
    seed: (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0,
    botDifficulty: 0.55,
    record: true,
    recordEvery: 1,
  });
  app.env.opponentPolicy = app.awayPolicy || null;
  const out = app.env.reset({ seed: app.env.seed });
  app.obs = out.obs;
  app.state = out.state;
  const snap = snapshotFromMatch(app.env.match);
  app.prevSnap = snap;
  app.curSnap = snap;
  app.lastState = app.state;
  app.heatmap?.reset();
  app.stadium.configureFlies(teamSize, teamSize);
  app.teamNames = [app.homeCk?.name || 'HOME', app.awayCk?.name || 'SCRIPTED BOT'];
  app.commentator?.setTeams(app.teamNames[0], app.teamNames[1]);
  ui.setTeams(app.teamNames[0], app.teamNames[1]);
  ui.setCamera(app.cameraMode);
  ui.setPaused(false);
  ui.setHuman(app.human);
  ui.setSpeedLabel(app.speed);
  ui.setTimeline(0, app.env.match.totalSeconds, 'live');
  ui.setTactics([]);
  app.eventIndex = app.env.match.events.length;
}

function stepLive() {
  const env = app.env;
  const m = env.match;
  if (m.done) { finalizeLive(); return; }
  app.prevSnap = app.curSnap || snapshotFromMatch(m);
  const train = env.trainIndices;
  const acts = [];
  const scripted = app.homePolicy ? null : scriptedTeamActions(m, 0, 0.5, app.rng);
  const humanFly = app.human ? app.selectedFly : -1;
  for (let k = 0; k < train.length; k++) {
    const i = train[k];
    const f = m.flies[i];
    if (app.human && f.index === humanFly) acts.push(humanAction());
    else if (app.homePolicy) acts.push(app.homePolicy.act(app.obs[i]));
    else acts.push(scripted?.[f.index] || ZERO9);
  }
  const out = env.step(acts);
  app.obs = out.obs;
  app.state = out.state;
  app.curSnap = snapshotFromMatch(m);
  app.lastState = app.state;
  consumeEvents();
  if (m.done) finalizeLive();
}

function humanAction() {
  const k = app.keys;
  const a = new Float32Array(9);
  a[0] = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
  a[1] = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
  a[2] = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
  a[3] = k.has('ShiftLeft') || k.has('ShiftRight') ? 1 : 0;
  a[4] = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
  a[6] = (k.has('KeyR') ? 1 : 0) - (k.has('KeyF') ? 1 : 0);
  a[7] = k.has('KeyK') ? 1 : 0;
  a[8] = (k.has('Space') ? 1 : 0) - (k.has('KeyX') ? 1 : 0);
  return a;
}

function snapshotFromMatch(m) {
  return {
    t: m.time,
    flies: m.flies.map((f) => ({
      team: f.team, index: f.index, role: f.role,
      p: [f.pos.x, f.pos.y, f.pos.z],
      yaw: f.yaw, pitch: f.pitchAngle, roll: f.roll,
      mode: f.mode, energy: f.energy, wing: f.wing, gait: f.gait,
      vel: [f.vel.x, f.vel.y, f.vel.z],
    })),
    ball: { p: [m.ball.pos.x, m.ball.pos.y, m.ball.pos.z], v: [m.ball.vel.x, m.ball.vel.y, m.ball.vel.z] },
    score: m.score.slice(),
    state: m.state,
    freeze: m.freeze > 0,
  };
}

// ---------------------------------------------------------------- replay -----
async function loadReplay(name) {
  if (!name) { ui.toast('Choose a replay first', true); return; }
  let replay = await app.store.get(`replay:${name}`);
  if (!replay) {
    replay = await fetchJSON(new URL(`../../replays/${name}.json`, import.meta.url), null);
  }
  if (!replay) { ui.toast('Replay not found', true); return; }
  playReplay(replay, false, name);
}

function playReplay(replay, returnLive = false, name = '') {
  app.mode = 'replay';
  app.replay = replay;
  app.player = new ReplayPlayer(replay);
  app.replayTime = 0;
  app.replayPrevT = 0;
  app.paused = false;
  app.returnLive = returnLive;
  app.cameraMode = 'broadcast';
  ui.setCamera('broadcast');
  app.selectedFly = Math.min(app.selectedFly, (replay.frames?.[0]?.flies?.length || 1) - 1);
  app.teamNames = [replay.home || replay.config?.home || 'HOME', replay.away || replay.opponent || 'AWAY'];
  app.commentator?.setTeams(app.teamNames[0], app.teamNames[1]);
  ui.setTeams(app.teamNames[0], app.teamNames[1]);
  ui.setPaused(false);
  ui.setSpeedLabel(1);
  app.heatmap?.reset();
  ui.setTactics(replay.tactics?.tags || []);
  consumeReplayEvents(0);
  ui.toast(`Replay: ${name || replay.note || 'saved match'}`);
}

async function saveCurrentReplay(name, silent = false) {
  if (!app.env || !app.env.frames.length) return null;
  const replay = app.env.replayMeta({
    note: `viewer ${new Date().toISOString()}`,
    home: app.teamNames?.[0],
    away: app.teamNames?.[1],
    elo: app.homeCk?.meta?.elo ?? null,
  });
  replay.tactics = analyzeTactics(replay);
  app.lastReplay = replay;
  try {
    if (app.api) await saveToServer('replay', name, replay);
    else await app.store.put(`replay:${name}`, replay);
    await refreshFiles();
    if (!silent) ui.toast('Saved ✓ replay');
    else await pruneAutosaves(3);
    return replay;
  } catch (e) {
    if (!silent) ui.toast(`Replay save failed: ${e.message}`, true);
    return null;
  }
}

async function pruneAutosaves(keep = 3) {
  const autos = (app.replays || []).filter((r) => r.name.startsWith('autosave-'))
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  for (const r of autos.slice(keep)) {
    try {
      if (app.api) await fetch(`/api/replays/${encodeURIComponent(r.name)}`, { method: 'DELETE' });
      await app.store.delete(`replay:${r.name}`);
    } catch { /* ignore */ }
  }
  if (autos.length > keep) await refreshFiles();
}

// ------------------------------------------------------------- match end -----
function finalizeLive() {
  if (app.savedThisMatch) return;
  app.savedThisMatch = true;
  const m = app.env.match;
  const name = `live-${stamp()}`;
  saveCurrentReplay(name);
  if (app.lastReplay?.tactics) ui.setTactics(app.lastReplay.tactics.tags);
  if (app.tournament) {
    const t = app.tournament;
    const h = m.score[0] > m.score[1] ? 1 : m.score[0] < m.score[1] ? 0 : 0.5;
    t.points[0] += h;
    t.points[1] += 1 - h;
    t.games++;
    ui.toast(`Tournament game ${t.games}: ${m.score[0]} – ${m.score[1]}`);
    if (t.games >= t.bestOf) {
      const winner = t.points[0] === t.points[1] ? 'DRAW' : t.points[0] > t.points[1] ? t.home : t.away;
      ui.toast(`🏆 ${winner} wins the series ${t.points[0]} – ${t.points[1]}`);
      app.tournament = null;
      app.restartAt = performance.now() + 5000;
    } else {
      app.restartAt = performance.now() + 2200;
    }
  } else {
    app.restartAt = performance.now() + 6500;
  }
}

// -------------------------------------------------------------- events ------
function consumeEvents() {
  const events = app.env.match.events;
  for (let i = app.eventIndex; i < events.length; i++) handleEvent(events[i]);
  app.eventIndex = events.length;
}

function consumeReplayEvents(t) {
  if (!app.player) return;
  const evs = app.player.eventsSince(app.replayPrevT, t + 0.001);
  for (const e of evs) handleEvent(e, true);
  app.replayPrevT = t;
}

function handleEvent(e, replay = false) {
  const agent = typeof e.agent === 'number'
    ? (e.scorer || `${(app.env?.match.flies[e.agent]?.team === 0) ? 'home' : 'away'}_${app.env?.match.flies[e.agent]?.index ?? 0}`)
    : e.agent;
  const norm = { ...e, agent: agent ?? (e.fly ? { team: e.fly.team, index: e.fly.index } : undefined) };
  const item = app.commentator?.feed(norm);
  if (item) ui.commentary(item);
  if (e.type === 'kick') app.audio.kick(Math.min(1.5, (e.speed || 5) / 8));
  if (e.type === 'goal') {
    ui.goal(e.team ?? 0, e.score || app.env?.match.score || [0, 0]);
    app.audio.goal();
    if (app.highlightRec?.auto) app.highlightRec.keep = true;
    else if (!replay) startHighlight(7, true, true);
  }
  if (e.type === 'shot') {
    if (!replay) startHighlight(8, false, true);
  }
  if (e.type === 'kickoff' || e.type === 'halftime' || e.type === 'fulltime') app.audio.whistle();
}

// -------------------------------------------------------------- highlight ---
function startHighlight(seconds = 6, keep = true, auto = false) {
  if (!window.MediaRecorder || !canvas.captureStream) {
    ui.toast('MediaRecorder not supported', true);
    return;
  }
  if (app.highlightRec) return;
  try {
    const stream = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    const chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      if (rec.keep && blob.size > 2000) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `flyfootball-highlight-${stamp()}.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        ui.toast('Highlight saved (WebM)');
      }
      app.highlightRec = null;
    };
    rec.keep = keep;
    rec.auto = auto;
    app.highlightRec = rec;
    rec.start();
    setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, seconds * 1000);
    if (!auto) ui.toast('Recording highlight…');
  } catch (e) {
    ui.toast(`Highlight failed: ${e.message}`, true);
    app.highlightRec = null;
  }
}

// ----------------------------------------------------------------- files ----
async function refreshFiles() {
  const serverCk = app.api
    ? await fetchJSON('/api/checkpoints', { checkpoints: [] })
    : await fetchJSON(new URL('../../checkpoints/index.json', import.meta.url), { checkpoints: [] });
  const localCk = await app.store.listCheckpoints();
  app.checkpoints = mergeByName(serverCk?.checkpoints || [], localCk);
  const serverRp = app.api
    ? await fetchJSON('/api/replays', { replays: [] })
    : await fetchJSON(new URL('../../replays/index.json', import.meta.url), { replays: [] });
  const localRp = await app.store.listReplays();
  app.replays = mergeByName(serverRp?.replays || [], localRp).map((r) => ({ ...r, frames: r.frames ?? 0 }));
  ui.setCheckpoints(app.checkpoints);
  ui.setReplays(app.replays);
  const league = app.api
    ? await fetchJSON('/api/league', { seasons: [], hall: [] })
    : await fetchJSON(new URL('../../league/index.json', import.meta.url), { seasons: [], hall: [] });
  ui.setLeague(league || { seasons: [], hall: [] });
  ui.setSelection(app.selectedHome, app.selectedAway);
}

async function loadCheckpoint(name) {
  if (!name) return null;
  const local = await app.store.get(`ckpt:${name}`);
  if (local) return local;
  return fetchJSON(new URL(`../../checkpoints/${name}.json`, import.meta.url), null);
}

async function deleteSelected(target) {
  const t = target || { kind: 'replay', name: document.getElementById('replay-select')?.value };
  if (!t?.name) { ui.toast('Pick a file in the list first', true); return; }
  try {
    if (app.api) {
      const url = t.kind === 'ckpt' ? `/api/checkpoints/${encodeURIComponent(t.name)}` : `/api/replays/${encodeURIComponent(t.name)}`;
      await fetch(url, { method: 'DELETE' });
    }
    await app.store.delete(`${t.kind}:${t.name}`);
    ui.toast(`Deleted ${t.name}`);
    await refreshFiles();
  } catch (e) {
    ui.toast(`Delete failed: ${e.message}`, true);
  }
}

async function clearLocal() {
  for (const k of await app.store.list('ckpt:')) await app.store.delete(k);
  for (const k of await app.store.list('replay:')) await app.store.delete(k);
  ui.toast('Local browser saves cleared');
  await refreshFiles();
}

async function saveNow() {
  if (app.mode === 'live' && app.env) await saveCurrentReplay(`manual-${stamp()}`);
  else if (app.replay) {
    await app.store.put(`replay:copy-${stamp()}`, app.replay);
    ui.toast('Replay copied ✓');
  }
  if (app.homeCk) await snapshotCheckpoint(false);
  await refreshFiles();
}

async function snapshotCheckpoint(show = true) {
  if (!app.homeCk) { ui.toast('No checkpoint loaded', true); return; }
  const payload = { ...app.homeCk.payload };
  if (app.mappo) payload.agent = app.mappo.state();
  payload.counter = { ...(payload.counter || {}), iteration: (payload.counter?.iteration || 0), stage: app.stage };
  const name = `viewer-${stamp()}`;
  const env = makeCheckpointEnvelope(name, payload, {
    elo: app.homeCk.meta?.elo ?? 1200, note: 'viewer snapshot', stage: app.stage,
    iteration: payload.counter.iteration, local: !app.api,
  });
  try {
    if (app.api) await saveToServer('checkpoint', name, env);
    else await app.store.put(`ckpt:${name}`, env);
    ui.toast('Saved ✓ checkpoint');
    await refreshFiles();
  } catch (e) {
    ui.toast(`Save failed: ${e.message}`, true);
  }
}

// -------------------------------------------------------------- quick train --
function quickTrain() {
  if (!app.homeCk?.payload?.agent?.critic) {
    ui.toast('Load a full latest/best checkpoint to train here', true);
    return;
  }
  ui.toast('Training 2 episodes…');
  setTimeout(() => {
    try {
      const teamSize = Math.min(app.cfg.obs.maxTeamSize, app.teamSize);
      const mappo = new MAPPO(app.cfg, app.env.obsDim, app.env.stateDim, mulberry32((Date.now() & 0xffffffff) >>> 0));
      mappo.load(app.homeCk.payload.agent);
      mappo.rng = app.rng;
      const env = new FlyFootballEnv(app.cfg, {
        stage: app.stage, teamSize, opponents: teamSize, halfSeconds: 24,
        maxDecisions: 360, seed: (Math.random() * 0xffffffff) >>> 0,
        botDifficulty: 0.45, record: false,
      });
      const trajs = [];
      let ret = 0;
      for (let i = 0; i < 2; i++) {
        const tr = mappo.collectEpisode(env, { seed: (Math.random() * 0xffffffff) >>> 0 });
        trajs.push(tr);
        ret += tr.rewards.reduce((a, b) => a + b, 0);
      }
      const stats = mappo.update(trajs);
      app.mappo = mappo;
      app.homePolicy = new PolicyRuntime({ name: 'quick-trained', payload: { agent: mappo.state() }, meta: {} }, app.cfg);
      app.homeCk = { ...app.homeCk, payload: { ...app.homeCk.payload, agent: mappo.state() } };
      ui.toast(`Trained ✓ return ${ret.toFixed(1)} · KL ${(stats.kl ?? 0).toFixed(3)}`);
      startLive();
    } catch (e) {
      console.error(e);
      ui.toast(`Training failed: ${e.message}`, true);
    }
  }, 60);
}

// ------------------------------------------------------------- tournament ----
function startTournament() {
  if (!app.selectedHome || !app.selectedAway) { ui.toast('Pick two checkpoints first', true); return; }
  app.tournament = {
    home: app.selectedHome, away: app.selectedAway,
    points: [0, 0], games: 0, bestOf: 3,
  };
  ui.toast(`Best of 3: ${app.selectedHome} vs ${app.selectedAway}`);
  startLive();
}

// ------------------------------------------------------------- callbacks -----
function bindCallbacks() {
  Object.assign(app.callbacks, {
    setCamera: (mode) => { app.cameraMode = mode; ui.setCamera(mode); if (mode === 'top') app.rig.setTop(new THREE.Vector3(0, 0, 0), 105); },
    togglePause: () => { app.paused = !app.paused; ui.setPaused(app.paused); },
    cycleSpeed: () => {
      const speeds = app.cfg.viewer.speeds || [0.25, 0.5, 1, 2, 4];
      const i = speeds.indexOf(app.speed);
      app.speed = speeds[(i + 1) % speeds.length];
      ui.setSpeedLabel(app.speed);
    },
    instantReplay: () => instantReplay(),
    toggleHuman: () => {
      app.human = !app.human;
      if (app.human && app.selectedFly >= app.teamSize) app.selectedFly = 0;
      ui.setHuman(app.human);
      ui.toast(app.human ? 'Human control: WASD + Shift + K' : 'AI control');
    },
    resetCamera: () => { app.cameraMode = 'broadcast'; ui.setCamera('broadcast'); },
    saveNow: () => saveNow(),
    nextGoal: () => {
      if (app.mode === 'replay' && app.player) {
        const t = app.player.nextGoal(app.replayTime);
        if (t != null) { app.replayTime = Math.max(0, t - 1.2); app.paused = false; }
      } else ui.toast('Goal jump works in replay mode');
    },
    toggleMute: () => { app.audio.setMuted(!app.audio.muted); ui.setMuted(app.audio.muted); },
    scrub: (frac) => {
      if (app.mode === 'replay' && app.player) {
        app.replayTime = frac * app.player.duration;
        app.paused = true;
        ui.setPaused(true);
        const snap = app.player.setTime(app.replayTime);
        app.replayPrevT = app.replayTime;
        ui.updateReplay(snap, app.player, app.replay);
      }
    },
    playLive: () => startLive(),
    tournament: () => startTournament(),
    loadReplay: (name) => loadReplay(name),
    deleteSelected: (t) => deleteSelected(t),
    clearLocal: () => clearLocal(),
    selectHome: async (name) => {
      const ck = await loadCheckpoint(name);
      if (!ck) { ui.toast('Checkpoint not found', true); return; }
      if (!sameDims(ck)) { ui.toast('Checkpoint has a different team size', true); return; }
      app.homeCk = ck;
      app.homePolicy = safePolicy(ck);
      app.homeCk.name = name;
      app.selectedHome = name;
      startLive();
      ui.toast(`Home: ${name}`);
    },
    selectAway: async (name) => {
      if (!name) { app.awayCk = null; app.awayPolicy = null; app.selectedAway = ''; startLive(); return; }
      const ck = await loadCheckpoint(name);
      if (!ck) { ui.toast('Checkpoint not found', true); return; }
      if (!sameDims(ck)) { ui.toast('Checkpoint has a different team size', true); return; }
      app.awayCk = ck;
      app.awayPolicy = safePolicy(ck);
      app.awayCk.name = name;
      app.selectedAway = name;
      startLive();
      ui.toast(`Away: ${name}`);
    },
    autosave: (s) => { app.autosaveSeconds = Math.max(5, s || 30); ui.toast(`Autosave every ${app.autosaveSeconds}s`); },
    trainOne: () => quickTrain(),
    resetRewards: () => { ui.resetRewards(); ui.toast('Rewards reset'); },
    highlight: () => startHighlight(6, true, false),
    snapshot: () => snapshotCheckpoint(true),
    setStage: (n) => {
      app.stage = n;
      ui.setStatus({ stage: n });
      app.awayPolicy = null;
      app.selectedAway = '';
      startLive();
      ui.toast(`Curriculum stage ${n}`);
    },
    domainRandomization: (on) => { app.cfg.domainRandomization.enabled = on; ui.toast(`Domain randomisation ${on ? 'on' : 'off'}`); startLive(); },
    rain: (on) => { app.cfg.physics.rain = on; if (app.env) app.env.match.world.rain = on; ui.toast(`Rain ${on ? 'on' : 'off'}`); },
    flybodyHero: (on) => { app.cfg.viewer.flybodyHero = on; ui.toast(on ? 'Flybody detailed mesh on (follow camera)' : 'Flybody detailed mesh off'); },
    rewardChanged: () => {},
  });
  ui.cb = app.callbacks;
}

async function instantReplay() {
  if (app.mode === 'replay') { startLive(); return; }
  if (!app.env || app.env.frames.length < 10) { ui.toast('Not enough replay yet', true); return; }
  const all = app.env.replayMeta({ note: 'instant replay', home: app.teamNames?.[0], away: app.teamNames?.[1] });
  const n = Math.min(320, all.frames.length);
  const frames = all.frames.slice(-n);
  const t0 = frames[0].t;
  playReplay({
    ...all,
    frames,
    events: all.events.filter((e) => e.t >= t0),
    note: 'instant replay',
  }, true);
}

// ------------------------------------------------------------------ keys -----
function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    app.keys.add(e.code);
    app.audio.start();
    if (e.code === 'Space' && !app.human) { e.preventDefault(); app.callbacks.togglePause(); }
    if (e.code === 'KeyB') app.callbacks.setCamera('broadcast');
    if (e.code === 'KeyL') app.callbacks.setCamera('ball');
    if (e.code === 'KeyF') app.callbacks.setCamera('fly');
    if (e.code === 'KeyT') app.callbacks.setCamera('top');
    if (e.code === 'KeyE') app.callbacks.setCamera('first');
    if (e.code === 'KeyR') app.callbacks.instantReplay();
    if (e.code === 'KeyH') app.callbacks.toggleHuman();
    if (e.code === 'KeyM') app.callbacks.toggleMute();
    if (e.code === 'KeyG') app.callbacks.nextGoal();
    if (e.code === 'BracketLeft') selectFly(-1);
    if (e.code === 'BracketRight') selectFly(1);
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); app.callbacks.saveNow(); }
    if (e.code === 'Digit1') setSpeed(0.25);
    if (e.code === 'Digit2') setSpeed(0.5);
    if (e.code === 'Digit3') setSpeed(1);
    if (e.code === 'Digit4') setSpeed(2);
    if (e.code === 'Digit5') setSpeed(4);
  }, { passive: false });
  window.addEventListener('keyup', (e) => app.keys.delete(e.code));
  window.addEventListener('blur', () => app.keys.clear());
  window.addEventListener('pointerdown', () => app.audio.start(), { once: true });
}

function setSpeed(s) {
  if (app.mode === 'replay') { app.speed = s; ui.setSpeedLabel(s); }
}

function selectFly(dir) {
  const count = app.mode === 'replay'
    ? (app.player?.snapshot().flies.length || app.teamSize * 2)
    : app.env?.match.flies.length || app.teamSize * 2;
  app.selectedFly = (app.selectedFly + dir + count) % count;
  if (app.human) {
    app.selectedFly = app.selectedFly % app.teamSize;
  }
  ui.toast(`Selected ${app.teamNames?.[app.selectedFly < app.teamSize ? 0 : 1] || ''} ${app.selectedFly % app.teamSize}`);
}

function bindResize() {
  window.addEventListener('resize', () => app.stadium.resize());
}

// ------------------------------------------------------------------ loop -----
let lastFrame = performance.now();
let lastUI = 0;
let lastBrain = 0;

function frame(now) {
  const dt = Math.min(0.06, (now - lastFrame) / 1000);
  lastFrame = now;
  const decisionDt = 1 / app.cfg.physics.decisionHz;
  let snap = null;

  if (app.mode === 'live' && app.env) {
    if (!app.paused && !app.env.match.done) {
      app.simAcc += dt * app.speed;
      let guard = 0;
      while (app.simAcc >= decisionDt && guard++ < 4 && !app.env.match.done) {
        stepLive();
        app.simAcc -= decisionDt;
      }
    }
    if (app.env.match.done) {
      snap = app.curSnap;
      if (app.restartAt && now > app.restartAt) startLive();
    } else {
      const u = Math.min(1, Math.max(0, app.simAcc / decisionDt));
      snap = mixSnapshots(app.prevSnap, app.curSnap, u);
      if (app.env.match.freeze > 0) snap = app.curSnap || snap;
    }
  } else if (app.mode === 'replay' && app.player) {
    if (!app.paused) {
      app.replayTime += dt * app.speed;
      if (app.replayTime >= app.player.duration) {
        app.replayTime = app.player.duration;
        app.paused = true;
        ui.setPaused(true);
        if (app.returnLive) setTimeout(() => { if (app.mode === 'replay') startLive(); }, 1800);
      }
      consumeReplayEvents(app.replayTime);
    }
    snap = app.player.setTime(app.replayTime);
  }

  if (snap) {
    const heroIndex = app.cameraMode === 'fly' && app.cfg.viewer.flybodyHero ? app.selectedFly : -1;
    app.stadium.setFlies(snap.flies, app.selectedFly, now / 1000, heroIndex);
    app.stadium.setBall(snap.ball.p, snap.ball.v, dt);
    const focus = snap.flies[app.selectedFly] || snap.flies[0];
    app.stadium.setCamera(app.cameraMode, focus, snap.ball.p, dt, app.rig);
    app.stadium.render();
  }

  if (now - lastUI > 160) {
    lastUI = now;
    if (app.mode === 'live' && app.env) {
      ui.updateMatch(app.env.match, snap);
      ui.setTimeline(app.env.match.time, app.env.match.totalSeconds, 'live');
      ui.setStatus({ stage: app.stage, elo: app.homeCk?.meta?.elo, seed: app.cfg.meta.seed });
      if (app.showHeatmap) app.heatmap?.decay(0.996);
    } else if (app.mode === 'replay' && app.player) {
      ui.updateReplay(snap, app.player, app.replay || {});
      ui.setTimeline(app.replayTime, app.player.duration, 'replay');
    }
    if (now - lastBrain > 280) {
      lastBrain = now;
      updateBrain();
      if (app.connectome && app.mode === 'live' && app.obs?.[app.selectedFly]) {
        app.connectome.update(app.obs[app.selectedFly], 0.025);
        const st = app.connectome.stats();
        const el = document.getElementById('connectome-stats');
        if (el) {
          el.textContent = `FULL ${st.neurons.toLocaleString()} neurons · ${st.somas.toLocaleString()} somas · ${st.synapses.toLocaleString()} edges · live subgraph ${st.liveNeurons} / ${st.liveSynapses.toLocaleString()} synapses · ${st.active} spiking`;
        }
      }
    }
  }
  requestAnimationFrame(frame);
}

function updateBrain() {
  if (app.mode !== 'live' || !app.obs) return;
  const fly = app.env?.match.flies[app.selectedFly];
  if (!fly) return;
  const policy = fly.team === 0 ? app.homePolicy : app.awayPolicy;
  if (!policy) {
    document.getElementById('brain-name').textContent = `${app.teamNames?.[fly.team] || 'FLY'} ${fly.index} · scripted bot (no actor)`;
    return;
  }
  const obs = app.obs[app.selectedFly];
  if (!obs) return;
  try {
    const dist = policy.distribution(obs);
    ui.updateBrain(dist, {
      team: fly.team, index: fly.index, mode: fly.mode, energy: fly.energy,
    });
  } catch (e) { /* ignore */ }
}

// fallback scripted home without an actor
const ZERO9 = new Float32Array(9);

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}
