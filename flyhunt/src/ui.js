// FLYHUNT — HUD, minimap, retina, brain graph, learning curve, flow overlay.

import { N_N, POS, TYPES, SIGN, EDGE_SRC, EDGE_DST } from './brain.js';
import { ROOM } from '../config.js';
import { clamp } from './rng.js';

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const PAL = ['#6f9fe0', '#9dbb95', '#d9bd7f', '#e0705a', '#b79bff', '#7fd6c8', '#e0a35a', '#8fa3b8', '#cf7f9a', '#93b06a'];

export class UI {
  constructor(vision) {
    this.vision = vision;
    this.el = {
      score: $('statScore'),
      combo: $('statCombo'),
      level: $('statLevel'),
      lap: $('statLap'),
      nextNo: $('nextNo'),
      nextName: $('nextName'),
      nextSub: $('nextSub'),
      routeChips: $('routeChips'),
      routeFill: $('routeFill'),
      lapNo: $('lapNo'),
      gateNo: $('gateNo'),
      routeState: $('routeState'),
      bugVariant: $('bugVariant'),
      bugState: $('bugState'),
      bugPerch: $('bugPerch'),
      bugDist: $('bugDist'),
      spookFill: $('spookFill'),
      loomFill: $('loomFill'),
      bugHint: $('bugHint'),
      bugDot: $('bugDot'),
      flightState: $('flightState'),
      staminaNo: $('staminaNo'),
      staminaFill: $('staminaFill'),
      vSpeed: $('vSpeed'),
      vAlt: $('vAlt'),
      vWing: $('vWing'),
      vTurn: $('vTurn'),
      windFill: $('windFill'),
      windNo: $('windNo'),
      lensNo: $('lensNo'),
      retina: $('retina'),
      retinaNote: $('retinaNote'),
      brain: $('brain'),
      brainHz: $('brainHz'),
      curve: $('curve'),
      trainGen: $('trainGen'),
      trainCatch: $('trainCatch'),
      trainBest: $('trainBest'),
      trainState: $('trainState'),
      map: $('map'),
      mapZone: $('mapZone'),
      dSpeed: $('dSpeed'),
      dMax: $('dMax'),
      dDist: $('dDist'),
      dHits: $('dHits'),
      autoTag: $('autoTag'),
      decisionMain: $('decisionMain'),
      decisionSub: $('decisionSub'),
      log: $('log'),
      toasts: $('toasts'),
      mode: $('btnMode'),
      time: $('timePill'),
      flow: $('btnFlow'),
      eyeL: $('eyeL'),
      eyeR: $('eyeR'),
      flowL: $('flowL'),
      flowR: $('flowR'),
      boot: $('boot'),
      bootLoader: $('bootLoader'),
      modal: $('modal'),
      pause: $('pauseCard'),
      clips: $('clips'),
      statLap: $('statLap'),
    };
    this.logs = [];
    this.curve = [];
    this.hudTimer = 0;
    this.mapTimer = 0;
    this.brainTimer = 0;
    this.flowTimer = 0;
    this.memory = null;
    this.brainEdges = this.buildEdgeLayer();
    this.brainSig = 0;
    this.training = { gen: 0, best: 0, catchRate: 0, state: 'warming up', curve: [] };
    this.lastEyeRect = null;
    this.modeLabel = 'AUTO';
    this.flowOn = true;
    this.raceTime = 0;
    this.bestLap = Number(localStorage.getItem('flyhunt.bestLap') || 0) || 0;
  }

  toast(html, kind = '') {
    const d = document.createElement('div');
    d.className = `toast ${kind}`;
    d.innerHTML = html;
    this.el.toasts.appendChild(d);
    setTimeout(() => {
      d.style.transition = 'opacity .35s, transform .35s';
      d.style.opacity = '0';
      d.style.transform = 'translateY(-5px)';
      setTimeout(() => d.remove(), 400);
    }, 2600);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
  }

  log(text, color = '') {
    const time = new Date();
    const hh = String(time.getMinutes()).padStart(2, '0');
    const ss = String(time.getSeconds()).padStart(2, '0');
    this.logs.unshift(`<div><b>${hh}:${ss}</b> ${text}</div>`);
    if (this.logs.length > 6) this.logs.pop();
    this.el.log.innerHTML = this.logs.join('');
  }

  setMode(mode) {
    this.modeLabel = mode.toUpperCase();
    this.el.mode.querySelector('span').textContent = this.modeLabel;
    this.el.mode.classList.toggle('player', mode === 'player');
    this.el.autoTag.textContent = mode;
  }

  setPaused(p) {
    this.el.mode.classList.toggle('paused', p);
    this.el.pause.hidden = !p;
  }

  setFlow(on) {
    this.flowOn = on;
    this.el.flow.textContent = on ? 'flow on' : 'flow off';
    this.el.flow.classList.toggle('active', on);
  }

  eyeRects() {
    const stage = $('stage').getBoundingClientRect();
    const a = this.el.eyeL.getBoundingClientRect();
    const b = this.el.eyeR.getBoundingClientRect();
    const pad = 1;
    const mk = (r) => ({
      left: Math.round(r.left - stage.left) + pad,
      top: Math.round(r.top - stage.top) + pad,
      w: Math.max(2, Math.round(r.width) - pad * 2),
      h: Math.max(2, Math.round(r.height) - pad * 2),
    });
    return { left: mk(a), right: mk(b) };
  }

  update(dt, s) {
    this.hudTimer -= dt;
    this.mapTimer -= dt;
    this.brainTimer -= dt;
    this.flowTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      this.updateHud(s);
    }
    if (this.mapTimer <= 0) {
      this.mapTimer = 1 / 14;
      this.drawMap(s);
    }
    if (this.brainTimer <= 0) {
      this.brainTimer = 1 / 7;
      this.drawBrain(s.brain);
    }
    if (this.flowTimer <= 0) {
      this.flowTimer = 1 / 12;
      this.drawFlow(s);
    }
  }

  updateHud(s) {
    const { flight, world, bug, pilot } = s;
    this.el.score.textContent = String(s.score);
    this.el.combo.textContent = `×${Math.max(1, s.combo)}`;
    this.el.level.textContent = String(s.catches).padStart(2, '0');
    this.el.lap.textContent = String(s.escapes).padStart(2, '0');
    this.el.statLap.textContent = String(s.escapes).padStart(2, '0');

    const d = bug.pos.distanceTo(flight.pos);
    this.el.nextNo.textContent = String(s.escapes).padStart(2, '0');
    this.el.nextName.textContent = s.escapes ? 'bug escapes' : 'no escapes yet';
    this.el.nextSub.textContent = `${bug.stateLabel} · ${d.toFixed(1)} u from the fly`;
    this.el.lapNo.textContent = String(s.catches);
    this.el.gateNo.textContent = String(s.escapes);
    this.el.routeState.textContent = (s.fear || 0) > 0.4 ? 'visitor! fly scared' : 'hunt live';
    this.el.mapZone.textContent = bug.targetPerch.label;
    if (this.el.time) {
      this.el.time.textContent =
        world.night > 0.3 ? '🌙 night' : world.night > 0.12 ? '🌇 dusk' : '☀ day';
    }

    this.el.bugVariant.textContent = bug.cfg.name;
    this.el.bugVariant.style.color = `#${bug.cfg.color.toString(16).padStart(6, '0')}`;
    this.el.bugState.textContent = bug.stateLabel;
    this.el.bugPerch.textContent = bug.state === 'LAND_AND_SIT' ? `on the ${bug.targetPerch.label}` : `heading for ${bug.targetPerch.label}`;
    this.el.bugDist.textContent = `${bug.pos.distanceTo(flight.pos).toFixed(2)} u`;
    this.el.spookFill.style.width = `${clamp(bug.spook, 0, 1) * 100}%`;
    this.el.loomFill.style.width = `${clamp(bug.loom, 0, 1) * 100}%`;
    this.el.bugDot.style.background = `#${bug.cfg.color.toString(16).padStart(6, '0')}`;
    this.el.bugDot.style.boxShadow = `0 0 14px #${bug.cfg.color.toString(16).padStart(6, '0')}`;
    this.el.bugHint.textContent =
      bug.spook > 0.6
        ? 'it is about to bolt — cut your closing speed.'
        : bug.state === 'LAND_AND_SIT'
          ? 'slow, low approach gets inside the spook radius.'
          : 'it is moving; the retina will keep the bearing.';

    this.el.flightState.textContent = flight.landed
      ? `feeding · ${flight.landedName || 'fruit'}`
      : (s.fear || 0) > 0.4
        ? 'scared of visitor'
        : flight.stun > 0
          ? 'stunned'
          : flight.boost
            ? 'boost'
            : flight.stamina < 24
              ? 'tired'
              : 'cruise';
    this.el.staminaNo.textContent = String(Math.round(flight.stamina));
    this.el.staminaFill.style.width = `${flight.stamina}%`;
    this.el.staminaFill.style.background = flight.stamina < 24 ? 'linear-gradient(90deg,#e0705a,#e8b25c)' : '';
    this.el.vSpeed.textContent = flight.speed.toFixed(1);
    this.el.vAlt.textContent = flight.pos.y.toFixed(1);
    this.el.vWing.textContent = String(Math.round(176 + flight.speed * 7 + (flight.boost ? 38 : 0)));
    this.el.vTurn.textContent = flight.turnRate.toFixed(1);
    const wind = world.wind.strength + world.wind.gust;
    this.el.windFill.style.width = `${clamp(wind / 8, 0, 1) * 100}%`;
    this.el.windNo.textContent = wind.toFixed(1);

    this.el.lensNo.textContent = '700';
    const vis = s.vision;
    const centroid = vis.retinaCentroid();
    this.el.retinaNote.textContent = vis.visible
      ? `target ${Math.round((vis.bearing?.az || 0) * 57.3)}° · dist ${(vis.bearing?.dist || 0).toFixed(1)}`
      : centroid
        ? 'faint motion'
        : 'no target in view';
    this.drawRetina(vis);

    this.el.brainHz.textContent = `${Math.round(s.spikeHz)} Hz`;
    this.el.dSpeed.textContent = flight.speed.toFixed(1);
    this.el.dMax.textContent = flight.maxSpeed.toFixed(1);
    this.el.dDist.textContent = Math.round(flight.distance);
    this.el.dHits.textContent = String(s.hits);
    this.el.autoTag.textContent = s.mode;
    this.el.decisionMain.textContent = `${s.mode} · ${pilot.decision}`;
    const smell = s.smell || 0;
    this.el.decisionSub.textContent = `retina ${vis.visible ? 'locked' : 'searching'} · smell ${smell.toFixed(2)} · stamina ${Math.round(flight.stamina)}`;

    this.el.trainGen.textContent = `gen ${this.training.gen}`;
    this.el.trainCatch.textContent = `${Math.round(this.training.catchRate * 100)}%`;
    this.el.trainBest.textContent = String(Math.round(this.training.best));
    this.el.trainState.textContent = this.training.state;
    this.drawCurve();
  }

  fmtTime(t) {
    const m = Math.floor(t / 60);
    const s = t % 60;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  }

  drawRetina(vis) {
    const c = this.el.retina;
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    const pad = 10;
    const cw = (W - pad * 2) / 4;
    const ch = (H - pad * 2) / 4;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = clamp(vis.retinaSmooth[y * 4 + x], 0, 1);
        const px = pad + x * cw;
        const py = pad + (3 - y) * ch;
        g.beginPath();
        g.roundRect(px + 1.5, py + 1.5, cw - 3, ch - 3, 5);
        g.fillStyle = `rgba(95,127,90,${0.06 + v * 0.82})`;
        g.fill();
        g.strokeStyle = `rgba(95,127,90,${0.16 + v * 0.55})`;
        g.lineWidth = 1;
        g.stroke();
        if (v > 0.15) {
          g.fillStyle = `rgba(236,232,216,${0.5 + v * 0.5})`;
          g.beginPath();
          g.arc(px + cw / 2, py + ch / 2, 2 + v * 3, 0, TAU);
          g.fill();
        }
      }
    }
    // little forward arrow
    g.fillStyle = 'rgba(201,154,82,0.9)';
    g.beginPath();
    g.moveTo(W / 2, 2);
    g.lineTo(W / 2 - 5, 9);
    g.lineTo(W / 2 + 5, 9);
    g.fill();
  }

  drawFlow(s) {
    if (!this.flowOn) {
      for (const c of [this.el.flowL, this.el.flowR]) c.getContext('2d').clearRect(0, 0, c.width, c.height);
      return;
    }
    const { flight, bug, vision } = s;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const flow = vision.flowField(flight.speed, flight.yawRate, flight.pitchRate, flight.roll, bug.loom);
    for (const side of ['L', 'R']) {
      const canvas = side === 'L' ? this.el.flowL : this.el.flowR;
      const r = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, w, h);
      g.save();
      g.scale(dpr, dpr);
      const cw = r.width;
      const ch = r.height;
      // optical flow arrows
      g.strokeStyle = 'rgba(220,255,240,0.42)';
      g.lineWidth = 1;
      for (const p of flow) {
        const x = p.x * cw;
        const y = p.y * ch;
        const len = 7;
        const dx = p.dx * cw * 2.2;
        const dy = p.dy * ch * 2.2;
        const m = Math.hypot(dx, dy) || 1;
        const ux = (dx / m) * len;
        const uy = (dy / m) * len;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + ux, y + uy);
        g.stroke();
        g.beginPath();
        g.arc(x + ux, y + uy, 1.1, 0, TAU);
        g.fillStyle = 'rgba(220,255,240,0.5)';
        g.fill();
      }
      // projected bug marker
      const proj = vision.project(side === 'L' ? 'left' : 'right', bug.pos);
      if (proj) {
        const x = proj.x * cw;
        const y = proj.y * ch;
        const rad = 5 + bug.loom * 13;
        g.strokeStyle = bug.spook > 0.55 ? 'rgba(224,112,90,0.95)' : 'rgba(232,178,92,0.75)';
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(x, y, rad, 0, TAU);
        g.stroke();
        g.beginPath();
        g.arc(x, y, 1.6, 0, TAU);
        g.fillStyle = 'rgba(255,230,180,0.9)';
        g.fill();
        if (bug.loom > 0.1) {
          g.strokeStyle = `rgba(224,112,90,${0.2 + bug.loom * 0.55})`;
          g.beginPath();
          g.arc(x, y, rad + 5 + Math.sin(s.time * 12) * 2, 0, TAU);
          g.stroke();
        }
      }
      // centre reticle
      g.strokeStyle = 'rgba(236,232,216,0.14)';
      g.beginPath();
      g.moveTo(cw / 2 - 7, ch / 2);
      g.lineTo(cw / 2 + 7, ch / 2);
      g.moveTo(cw / 2, ch / 2 - 7);
      g.lineTo(cw / 2, ch / 2 + 7);
      g.stroke();
      // edge label tint
      g.restore();
    }
  }

  drawMap(s) {
    const c = this.el.map;
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    const pad = 16;
    g.clearRect(0, 0, W, H);
    const X = (x) => pad + ((x + ROOM.halfW) / ROOM.w) * (W - pad * 2);
    const Y = (z) => pad + ((z + ROOM.halfD) / ROOM.d) * (H - pad * 2);

    // warm paper
    g.fillStyle = 'rgba(247,240,226,0.72)';
    g.beginPath();
    g.roundRect(4, 4, W - 8, H - 8, 12);
    g.fill();

    // floor grid
    g.strokeStyle = 'rgba(90,70,50,0.08)';
    g.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      g.beginPath();
      g.moveTo(X(-ROOM.halfW + (i * ROOM.w) / 8), Y(-ROOM.halfD));
      g.lineTo(X(-ROOM.halfW + (i * ROOM.w) / 8), Y(ROOM.halfD));
      g.stroke();
      g.beginPath();
      g.moveTo(X(-ROOM.halfW), Y(-ROOM.halfD + (i * ROOM.d) / 8));
      g.lineTo(X(ROOM.halfW), Y(-ROOM.halfD + (i * ROOM.d) / 8));
      g.stroke();
    }
    g.strokeStyle = 'rgba(90,70,50,0.28)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.roundRect(X(-ROOM.halfW), Y(-ROOM.halfD), W - pad * 2, H - pad * 2, 10);
    g.stroke();

    // counter edge
    g.fillStyle = 'rgba(140,110,70,0.10)';
    g.fillRect(X(-ROOM.halfW), Y(-ROOM.halfD), W - pad * 2, 14);

    // perches
    for (const p of s.world.perches) {
      g.beginPath();
      g.arc(X(p.pos.x), Y(p.pos.z), 2.4, 0, TAU);
      g.fillStyle = 'rgba(95,127,90,0.28)';
      g.fill();
      g.strokeStyle = 'rgba(95,127,90,0.4)';
      g.lineWidth = 0.8;
      g.stroke();
    }
    // bug's current hiding spot
    const bp = s.bug.targetPerch;
    if (bp) {
      g.beginPath();
      g.arc(X(bp.pos.x), Y(bp.pos.z), 6, 0, TAU);
      g.strokeStyle = 'rgba(95,127,90,0.7)';
      g.lineWidth = 1.2;
      g.stroke();
      g.font = '600 8px "DM Sans", sans-serif';
      g.fillStyle = 'rgba(70,55,38,0.6)';
      g.textAlign = 'center';
      g.fillText(bp.label, X(bp.pos.x), Y(bp.pos.z) + 14);
    }

    // fruit
    for (const f of s.world.foods) {
      g.beginPath();
      g.arc(X(f.pos.x), Y(f.pos.z), 2.6, 0, TAU);
      g.fillStyle = 'rgba(217,139,122,0.6)';
      g.fill();
    }
    // fan / web danger
    const fan = s.world.hazards.fan.center;
    g.beginPath();
    g.arc(X(fan.x), Y(fan.z), (s.world.hazards.fan.cfg.radius / ROOM.w) * (W - pad * 2), 0, TAU);
    g.fillStyle = 'rgba(217,139,122,0.08)';
    g.fill();
    g.strokeStyle = 'rgba(217,139,122,0.28)';
    g.setLineDash([3, 3]);
    g.stroke();
    g.setLineDash([]);
    const web = s.world.hazards.web.center;
    g.beginPath();
    g.arc(X(web.x), Y(web.z), (s.world.hazards.web.cfg.radius / ROOM.w) * (W - pad * 2), 0, TAU);
    g.fillStyle = 'rgba(120,150,140,0.07)';
    g.fill();

    // memory
    if (s.pilot.memoryTarget) {
      const m = s.pilot.memoryTarget;
      g.beginPath();
      g.arc(X(m.x), Y(m.z), 3.2, 0, TAU);
      g.strokeStyle = 'rgba(165,139,154,0.7)';
      g.stroke();
    }

    // fly trail
    const trail = s.trail || [];
    if (trail.length > 1) {
      g.beginPath();
      for (let i = 0; i < trail.length; i++) {
        const x = X(trail[i].x);
        const y = Y(trail[i].z);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = 'rgba(190,140,80,0.35)';
      g.lineWidth = 1.2;
      g.stroke();
    }

    // visitor
    if (s.world.visitor?.active) {
      const v = s.world.visitor.pos;
      g.beginPath();
      g.arc(X(v.x), Y(v.z), 5.5, 0, TAU);
      g.fillStyle = 'rgba(28,24,16,0.8)';
      g.fill();
      g.strokeStyle = 'rgba(255,253,242,0.85)';
      g.lineWidth = 1.2;
      g.stroke();
      g.font = '600 8px "DM Sans", sans-serif';
      g.fillStyle = 'rgba(90,72,55,0.7)';
      g.textAlign = 'center';
      g.fillText('visitor', X(v.x), Y(v.z) - 9);
    }

    // bug
    const bx = X(s.bug.pos.x);
    const by = Y(s.bug.pos.z);
    g.beginPath();
    g.arc(bx, by, s.bug.state === 'LAND_AND_SIT' ? 4.4 : 3.2, 0, TAU);
    g.fillStyle = `#${s.bug.cfg.color.toString(16).padStart(6, '0')}`;
    g.fill();
    g.strokeStyle = 'rgba(60,47,34,0.55)';
    g.lineWidth = 1;
    g.stroke();

    // fly
    const fx = X(s.flight.pos.x);
    const fy = Y(s.flight.pos.z);
    g.save();
    g.translate(fx, fy);
    g.rotate(-s.flight.yaw + Math.PI);
    g.beginPath();
    g.moveTo(0, -7);
    g.lineTo(5, 5);
    g.lineTo(0, 2.5);
    g.lineTo(-5, 5);
    g.closePath();
    g.fillStyle = '#5f7f5a';
    g.shadowColor = 'rgba(95,127,90,0.5)';
    g.shadowBlur = 7;
    g.fill();
    g.restore();

    // compass
    g.fillStyle = 'rgba(90,70,50,0.4)';
    g.font = '600 8px "DM Sans", sans-serif';
    g.textAlign = 'left';
    g.fillText('N', 8, 14);
    g.fillText('kitchen', 8, H - 8);
  }

  buildEdgeLayer() {
    const W = 720;
    const H = 400;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const pos = this.nodePositions(W, H);
    g.strokeStyle = 'rgba(120,95,70,0.13)';
    g.lineWidth = 0.6;
    for (let e = 0; e < EDGE_SRC.length; e++) {
      const a = pos[EDGE_SRC[e]];
      const b = pos[EDGE_DST[e]];
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    return c;
  }

  nodePositions(W, H) {
    const pos = new Array(N_N);
    for (let i = 0; i < N_N; i++) {
      pos[i] = { x: W / 2 + POS[i * 2] * W * 0.44, y: H / 2 + POS[i * 2 + 1] * H * 0.42 };
    }
    return pos;
  }

  drawBrain(brain) {
    const c = this.el.brain;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    g.drawImage(this.brainEdges, 0, 0, W, H);
    if (!brain) return;
    const pos = this.nodePositions(W, H);
    for (let i = 0; i < N_N; i++) {
      const p = pos[i];
      const rate = Math.min(1, brain.rate[i] * 1.5);
      const spike = brain.spike[i];
      let base = PAL[TYPES[i] % PAL.length];
      if (SIGN[i] < 0) base = '#e0705a';
      if (spike) {
        g.beginPath();
        g.arc(p.x, p.y, 5, 0, TAU);
        g.fillStyle = hexA(base, 0.25);
        g.fill();
      }
      g.beginPath();
      g.arc(p.x, p.y, spike ? 2.1 : 1.2, 0, TAU);
      g.fillStyle = hexA(base, 0.18 + rate * 0.82);
      g.fill();
      if (spike) {
        g.strokeStyle = 'rgba(255,255,255,0.8)';
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    g.font = `${Math.max(7, Math.round(H * 0.045))}px "DM Mono", monospace`;
    g.fillStyle = 'rgba(90,72,55,0.55)';
    g.textAlign = 'left';
    g.fillText('MaleCNS wiring', 7, 12);
    g.textAlign = 'right';
    g.fillText(`${N_N} neurons`, W - 6, 12);
  }

  setTraining(t) {
    this.training = { ...this.training, ...t };
  }

  drawCurve() {
    const c = this.el.curve;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    const curve = this.training.curve || [];
    g.strokeStyle = 'rgba(214,232,218,0.06)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(0, (H * i) / 4);
      g.lineTo(W, (H * i) / 4);
      g.stroke();
    }
    if (curve.length < 2) {
      g.fillStyle = 'rgba(90,72,55,0.4)';
      g.font = '9px "Nunito", sans-serif';
      g.textAlign = 'center';
      g.fillText('training the autopilot…', W / 2, H / 2);
      return;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of curve) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (hi - lo < 1) hi = lo + 1;
    const xAt = (i) => 3 + (i / (curve.length - 1)) * (W - 6);
    const yAt = (v) => H - 5 - ((v - lo) / (hi - lo)) * (H - 11);
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, 'rgba(95,127,90,0.22)');
    grd.addColorStop(1, 'rgba(95,127,90,0)');
    g.beginPath();
    g.moveTo(xAt(0), H);
    for (let i = 0; i < curve.length; i++) g.lineTo(xAt(i), yAt(curve[i]));
    g.lineTo(xAt(curve.length - 1), H);
    g.closePath();
    g.fillStyle = grd;
    g.fill();
    g.beginPath();
    for (let i = 0; i < curve.length; i++) g.lineTo(xAt(i), yAt(curve[i]));
    g.strokeStyle = '#5f7f5a';
    g.lineWidth = 1.6;
    g.stroke();
    g.beginPath();
    g.arc(xAt(curve.length - 1), yAt(curve[curve.length - 1]), 2.2, 0, TAU);
    g.fillStyle = '#5f7f5a';
    g.fill();
  }

  saveGraph() {
    const c = this.el.curve;
    if (!c) return;
    const a = document.createElement('a');
    a.download = 'flyhunt-learning-curve.png';
    a.href = c.toDataURL('image/png');
    a.click();
  }

  addClip(dataUrl, label) {
    if (!dataUrl) return;
    const d = document.createElement('div');
    d.className = 'clip';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = label;
    const s = document.createElement('span');
    s.textContent = label;
    d.append(img, s);
    this.el.clips.prepend(d);
    while (this.el.clips.children.length > 4) this.el.clips.lastChild.remove();
  }

  addClipVideo(url, label) {
    if (!url) return;
    const d = document.createElement('div');
    d.className = 'clip';
    const v = document.createElement('video');
    v.src = url;
    v.muted = true;
    v.loop = true;
    v.autoplay = true;
    v.playsInline = true;
    const s = document.createElement('span');
    s.textContent = label;
    d.append(v, s);
    this.el.clips.prepend(d);
    while (this.el.clips.children.length > 4) this.el.clips.lastChild.remove();
  }

  bootDone() {
    this.el.bootLoader.classList.add('ok');
    setTimeout(() => {
      this.el.bootLoader.style.display = 'none';
    }, 500);
  }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
