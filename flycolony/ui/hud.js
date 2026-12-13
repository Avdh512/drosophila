// flycolony/ui/hud.js — dashboard, charts, timeline, tech tree, roles, the
// selected-fly brain view and the Files drawer. Plain DOM + 2D canvas.

import { ROLE_NAMES } from '../sim/roles.js';
import { ACTION_NAMES } from '../config.js';

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 0) => (Number.isFinite(v) ? Number(v).toFixed(d) : '—');
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const TECH_ORDER = ['farming', 'masonry', 'scouting', 'broodcare', 'fermentation', 'diplomacy'];
const TECH_LABEL = {
  farming: 'Yeast farming', masonry: 'Pulp masonry', scouting: 'Wing scouting',
  broodcare: 'Brood care', fermentation: 'Fermentation', diplomacy: 'Scent diplomacy',
};

export class HUD {
  constructor(sim, viewers, callbacks = {}) {
    this.sim = sim;
    this.viewer = viewers;
    this.cb = callbacks;
    this.lastEventCount = -1;
    this.lastFileSig = '';
    this.lastStatsLen = -1;
    this.toastTimer = null;
    this.lastLists = 0;
    this.lastSel = 0;
    this.bindStatic();
    this.drawPopulation();
    this.drawRoles();
    this.drawPriorities();
    this.drawTech();
    this.drawHall();
    this.refreshTimeline(true);
  }

  bindStatic() {
    // speed buttons
    for (const b of document.querySelectorAll('[data-speed]')) {
      b.addEventListener('click', () => this.cb.onSpeed?.(Number(b.dataset.speed)));
    }
    // camera buttons
    for (const b of document.querySelectorAll('[data-camera]')) {
      b.addEventListener('click', () => {
        this.cb.onCamera?.(b.dataset.camera);
        this.markActive('[data-camera]', b);
      });
    }
    // overlays
    for (const b of document.querySelectorAll('[data-overlay]')) {
      b.addEventListener('click', () => {
        const key = b.dataset.overlay;
        const on = !b.classList.contains('on');
        b.classList.toggle('on', on);
        this.cb.onOverlay?.(key, on);
      });
    }
    // reward lab
    for (const input of document.querySelectorAll('[data-reward]')) {
      input.addEventListener('input', () => {
        const k = input.dataset.reward;
        this.sim.cfg.rewards[k] = Number(input.value);
        if (input.parentElement?.querySelector('output')) input.parentElement.querySelector('output').textContent = Number(input.value).toFixed(3);
        this.cb.onReward?.(k, Number(input.value));
      });
    }
    // god tools
    for (const b of document.querySelectorAll('[data-god]')) {
      b.addEventListener('click', () => {
        this.cb.onGodTool?.(b.dataset.god);
        this.markActive('[data-god]', b, 'active');
      });
    }
    // files
    $('btnFiles')?.addEventListener('click', () => this.cb.onFiles?.());
    $('btnFilesClose')?.addEventListener('click', () => this.cb.onFilesClose?.());
    $('btnSave')?.addEventListener('click', () => this.cb.onSave?.());
    $('btnHelp')?.addEventListener('click', () => $('helpModal')?.classList.toggle('open'));
    $('btnHelpClose')?.addEventListener('click', () => $('helpModal')?.classList.remove('open'));
    $('btnPause')?.addEventListener('click', () => this.cb.onPause?.());
    $('btnManual')?.addEventListener('click', () => this.cb.onManual?.());
    $('btnStage')?.addEventListener('click', () => this.cb.onStageMenu?.());
    $('btnFresh')?.addEventListener('click', () => this.cb.onFresh?.());
  }

  markActive(sel, el, cls = 'active') {
    for (const b of document.querySelectorAll(sel)) b.classList.remove(cls);
    el?.classList.add(cls);
  }

  toast(msg, kind = 'ok') {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = `toast show ${kind}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
  }

  setSaveState(text, ok = true) {
    const el = $('saveState');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', !ok);
  }

  setSpeed(speed) {
    const btns = document.querySelectorAll('[data-speed]');
    for (const b of btns) b.classList.toggle('active', Number(b.dataset.speed) === Number(speed));
    const lab = $('speedLabel');
    if (lab) lab.textContent = Number(speed) === 0 ? 'paused' : `${speed}×`;
  }

  setCamera(mode) {
    for (const b of document.querySelectorAll('[data-camera]')) b.classList.toggle('active', b.dataset.camera === mode);
  }

  setStage(stage) {
    const el = $('stageChip');
    if (el) el.textContent = `stage ${stage.id} · ${stage.label}`;
  }

  update(sim) {
    this.sim = sim;
    const w = sim.world;
    const c = sim.colonies.A;
    const b = sim.colonies.B;
    const s = sim.stats[sim.stats.length - 1] || sim.summary();
    const hour = w.dayFloat - Math.floor(w.dayFloat);
    const hh = Math.floor(hour * 24);
    const mm = Math.floor((hour * 24 - hh) * 60);
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('chipDay', `day ${Math.floor(w.dayFloat) + 1}`);
    set('chipSeason', w.seasonName || '—');
    set('chipClock', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    set('chipTemp', `${w.temp.toFixed(0)}°C`);
    set('chipHumidity', `${(w.humidity * 100).toFixed(0)}%`);

    set('statPop', fmt(c.pop));
    set('statAdults', fmt(c.adults));
    set('statBrood', fmt(c.eggs + c.larvae + c.pupae));
    set('statFood', fmt(c.stock.fruit, 1));
    set('statMaterial', fmt(c.stock.material, 1));
    set('statRp', fmt(c.rp, 1));
    set('statScore', fmt(c.score, 1));
    set('statTech', `${Object.keys(c.tech).length}/6`);
    set('statStructures', String(c.structures.length));
    set('statEnergy', `${fmt(sim.summary().avgEnergy, 0)}`);
    const threat = c.threat > 0.5 ? 'high' : c.threat > 0.15 ? 'watch' : 'calm';
    set('statThreat', threat);
    const threatEl = $('statThreat');
    if (threatEl) threatEl.dataset.level = threat;

    set('chipGen', `gen ${sim.generation}`);
    set('chipColony', c.name);

    if (b) {
      $('rivalBlock')?.classList.remove('hidden');
      set('rivalPop', fmt(b.pop));
      set('rivalFood', fmt(b.stock.fruit, 1));
      set('rivalScore', fmt(b.score, 0));
      set('relationVal', c.relation.toFixed(2));
      const rel = $('relationVal');
      if (rel) rel.dataset.tone = c.relation > 0.2 ? 'good' : c.relation < -0.1 ? 'bad' : 'mid';
    } else {
      $('rivalBlock')?.classList.add('hidden');
    }

    // stage + population graph
    this.setStage(sim.cfg.stage);
    const now = performance.now();
    if (sim.stats.length !== this.lastStatsLen) {
      this.lastStatsLen = sim.stats.length;
      this.drawPopulation();
    }
    if (now - this.lastLists > 500) {
      this.lastLists = now;
      this.drawRoles();
      this.drawPriorities();
      this.drawTech();
      this.drawHall();
    }
    this.refreshTimeline(false);
    if (now - this.lastSel > 250) {
      this.lastSel = now;
      this.updateSelected();
    }

    // threat banner
    const banner = $('alertBanner');
    if (banner) {
      if (c.threat > 0.6) {
        banner.textContent = '⚠ predator in the colony — alarm pheromone broadcast';
        banner.classList.add('show');
      } else if (c.stock.fruit < 1 && c.pop > 6 && this.sim.world.fruit.length < 4) {
        banner.textContent = '⚠ the stores are empty — famine';
        banner.classList.add('show');
      } else {
        banner.classList.remove('show');
      }
    }
  }

  updateSelected() {
    const id = this.viewer.selectedId;
    const a = id ? this.sim.agents.find((x) => x.id === id && x.alive) : null;
    const card = $('selectedCard');
    if (!card) return;
    if (!a) {
      card.classList.add('empty');
      $('selTitle').textContent = 'No fly selected';
      $('selBody').innerHTML = '<p class="muted">Click a fly in the cutaway, or press <kbd>F</kbd> to follow the busiest forager.</p>';
      $('brainBars').innerHTML = '';
      return;
    }
    card.classList.remove('empty');
    const role = a.role || 'Wanderer';
    $('selTitle').innerHTML = `<span class="dot" style="background:${roleColor(role)}"></span> Fly #${a.id} · ${role}`;
    const carrying = a.carrying ? `${a.carrying.type} ${a.carrying.amount.toFixed(2)}` : 'nothing';
    const pct = (v) => `${Math.round(clamp01(v) * 100)}%`;
    $('selBody').innerHTML = `
      <div class="selGrid">
        <div><small>energy</small><b>${a.energy.toFixed(0)}</b></div>
        <div><small>health</small><b>${a.health.toFixed(0)}</b></div>
        <div><small>age</small><b>${(a.age * 120).toFixed(0)}s</b></div>
        <div><small>mode</small><b>${a.mode}</b></div>
        <div><small>carrying</small><b>${carrying}</b></div>
        <div><small>generation</small><b>${a.generation}</b></div>
      </div>
      <div class="selStats">
        <span><i>eaten</i> ${a.stats.food.toFixed(1)}</span>
        <span><i>fed brood</i> ${a.stats.fed.toFixed(1)}</span>
        <span><i>built</i> ${a.stats.built}</span>
        <span><i>fights</i> ${a.stats.kills}</span>
      </div>
      <div class="meter"><span style="width:${pct(a.energy / 100)}%"></span></div>
      <div class="roleHint">behaviour · ${(() => {
        const total = a.beh.reduce((s, v) => s + Math.max(0, v), 0) || 1;
        const parts = ROLE_NAMES.map((n, i) => [n, a.beh[i] / total]).filter(([, v]) => v > 0.06)
          .sort((x, y) => y[1] - x[1]).slice(0, 4)
          .map(([n, v]) => `${n.slice(0, 4)} ${(v * 100).toFixed(0)}%`);
        return parts.join(' · ') || '—';
      })()}</div>`;
    this.drawBrain(a);
  }

  drawBrain(a) {
    const el = $('brainBars');
    if (!el) return;
    if (!a.obs || !this.sim.policy) { el.innerHTML = ''; return; }
    const heads = [ACTION_NAMES.move, ACTION_NAMES.vertical, ACTION_NAMES.mode, ACTION_NAMES.interact, ACTION_NAMES.signal];
    const probs = probsFor(this.sim.policy, a.obs);
    const rows = heads.map((names, h) => {
      const p = probs[h];
      const top = Array.from(p).map((v, i) => [names[i], v]).sort((x, y) => y[1] - x[1]).slice(0, 2);
      return `<div class="brainRow"><i>${['move', 'vert', 'mode', 'use', 'scent'][h]}</i><b>${top.map(([n, v]) => `${n} ${(v * 100).toFixed(0)}%`).join(' · ')}</b></div>`;
    }).join('');
    el.innerHTML = `<div class="brainTitle">brain · shared policy + role embedding</div>${rows}`;
  }

  refreshTimeline(force) {
    const items = this.sim.events.items;
    if (!force && items.length === this.lastEventCount) return;
    this.lastEventCount = items.length;
    const el = $('timeline');
    if (!el) return;
    const icon = { milestone: '★', birth: '·', death: '†', brood: '◦', structure: '▣', tech: '✦', famine: '!', disaster: '☂', predator: '✦', war: '⚔', trade: '⇄', season: '☀', generation: '✧', role: '◈' };
    el.innerHTML = items.slice(-16).reverse().map((e) => `
      <li class="ev ${e.type}">
        <span class="evIcon">${icon[e.type] || '·'}</span>
        <span class="evBody"><b>${e.text}</b><small>day ${Number(e.day || 0).toFixed(1)}${e.colony ? ` · colony ${e.colony}` : ''}</small></span>
      </li>`).join('') || '<li class="muted">The chronicle starts when the first fly moves.</li>';
  }

  drawPopulation() {
    const cv = $('popCanvas');
    if (!cv) return;
    const stats = this.sim.stats;
    fitCanvas(cv);
    const g = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(20,16,12,0.55)';
    g.fillRect(0, 0, w, h);
    // grid
    g.strokeStyle = 'rgba(240,220,180,0.08)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(0, (h * i) / 4);
      g.lineTo(w, (h * i) / 4);
      g.stroke();
    }
    if (stats.length < 2) {
      g.fillStyle = 'rgba(242,227,200,0.45)';
      g.font = '11px "DM Mono", monospace';
      g.fillText('collecting…', 10, 20);
      return;
    }
    const pad = 4;
    const draw = (key, color, width = 1.8, scale = null) => {
      let min = Infinity, max = -Infinity;
      for (const s of stats) { const v = s[key] ?? 0; if (v < min) min = v; if (v > max) max = v; }
      if (!Number.isFinite(min)) return;
      if (scale) { min = 0; max = scale; }
      if (max - min < 1e-6) max = min + 1;
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      stats.forEach((s, i) => {
        const x = (i / (stats.length - 1)) * (w - pad * 2) + pad;
        const y = h - pad - (((s[key] ?? 0) - min) / (max - min)) * (h - pad * 2);
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
    };
    draw('pop', '#e0a34a', 2.2);
    draw('food', '#7fae6a', 1.6);
    draw('score', '#7fa8c8', 1.4);
    draw('brood', '#a98fc4', 1.2);
    // legend
    const legend = [['pop', '#e0a34a'], ['food', '#7fae6a'], ['score', '#7fa8c8'], ['brood', '#a98fc4']];
    g.font = '10px "DM Mono", monospace';
    legend.forEach(([k, c], i) => {
      g.fillStyle = c;
      g.fillRect(6 + i * 52, 6, 7, 7);
      g.fillStyle = 'rgba(242,227,200,0.7)';
      g.fillText(k, 16 + i * 52, 13);
    });
  }

  drawRoles() {
    const el = $('roleList');
    if (!el) return;
    const counts = this.sim.roleState?.counts || [];
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    el.innerHTML = ROLE_NAMES.map((n, i) => {
      const v = counts[i] || 0;
      const w = (v / total) * 100;
      return `<div class="roleRow"><span class="roleDot" style="background:${roleColor(n)}"></span><span class="roleName">${n}</span><span class="roleBar"><i style="width:${w}%;background:${roleColor(n)}"></i></span><b>${v}</b></div>`;
    }).join('');
  }

  drawPriorities() {
    const el = $('priorityList');
    if (!el) return;
    const p = this.sim.colonies.A.priorities;
    const names = this.sim.cfg.coordinator.priorities;
    el.innerHTML = names.map((n, i) => `
      <div class="prioRow"><span>${n}</span><span class="prioBar"><i style="width:${(p[i] * 100).toFixed(0)}%"></i></span><b>${(p[i] * 100).toFixed(0)}</b></div>`).join('');
  }

  drawTech() {
    const el = $('techList');
    if (!el) return;
    const c = this.sim.colonies.A;
    const tech = this.sim.cfg.colony.tech;
    if (!this.sim.flags.tech) {
      el.innerHTML = '<p class="muted">Tech tree unlocks at stage 3. The colony starts with instinct only.</p>';
      return;
    }
    el.innerHTML = TECH_ORDER.map((k) => {
      const done = !!c.tech[k];
      const cost = tech[k].cost;
      const pct = done ? 100 : Math.min(100, (c.rp / cost) * 100);
      return `<div class="techRow ${done ? 'done' : ''}">
        <span class="techIcon">${done ? '✦' : '◇'}</span>
        <span class="techName">${TECH_LABEL[k]}<small>${tech[k].effect}</small></span>
        <span class="techBar"><i style="width:${pct}%"></i></span>
      </div>`;
    }).join('');
  }

  drawHall() {
    const el = $('hallList');
    if (!el) return;
    const hall = this.sim.hall || [];
    if (!hall.length) {
      el.innerHTML = '<p class="muted">No champion yet. A generation is crowned every two days.</p>';
      return;
    }
    el.innerHTML = hall.slice(0, 4).map((h, i) => `
      <div class="hallRow"><span class="hallRank">${i + 1}</span><b>gen ${h.generation}</b><span>score ${fmt(h.score, 0)}</span><small>${h.stage}</small><button class="mini ghost" data-champ="${i}">field</button></div>`).join('');
    el.querySelectorAll('[data-champ]').forEach((b) => b.addEventListener('click', () => this.cb.onChampion?.(Number(b.dataset.champ))));
  }

  setFiles(items, outputs = []) {
    const el = $('filesList');
    if (!el) return;
    const sig = JSON.stringify(items.map((i) => [i.key, i.savedAt, i.bytes])) + '|' + outputs.length;
    if (sig === this.lastFileSig) return;
    this.lastFileSig = sig;
    const rows = items.map((i) => `
      <li class="fileRow">
        <div class="fileMain"><b>${escapeHtml(i.name)}</b><small>${new Date(i.savedAt).toLocaleString()} · ${(i.bytes / 1024).toFixed(0)} KB · gen ${i.meta?.generation ?? '—'} · score ${i.meta?.score ?? '—'}</small></div>
        <div class="fileBtns"><button class="mini" data-load="${escapeHtml(i.key)}">Load</button><button class="mini ghost" data-del="${escapeHtml(i.key)}">Delete</button></div>
      </li>`).join('');
    const outRows = outputs.slice(0, 40).map((o) => `
      <li class="fileRow"><div class="fileMain"><b>${escapeHtml(o.file)}</b><small>${(o.bytes / 1024).toFixed(0)} KB</small></div><a class="mini" href="/flycolony/runs/${escapeHtml(o.file)}" target="_blank" rel="noreferrer">Open</a></li>`).join('');
    el.innerHTML = `
      <div class="fileSection"><h4>Checkpoints <small>${items.length}</small></h4><ul class="fileList">${rows || '<li class="muted">No checkpoints yet. Press Ctrl+S to make one.</li>'}</ul></div>
      <div class="fileSection"><h4>Run outputs <small>${outputs.length}</small></h4><ul class="fileList">${outRows || '<li class="muted">Headless runs land in flycolony/runs/. Start the Node server to browse them here.</li>'}</ul></div>`;
    el.querySelectorAll('[data-load]').forEach((b) => b.addEventListener('click', () => this.cb.onLoad?.(b.dataset.load)));
    el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => this.cb.onDelete?.(b.dataset.del)));
  }

  openFiles(open) {
    $('filesDrawer')?.classList.toggle('open', open);
  }
}

function fitCanvas(cv) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = cv.getBoundingClientRect();
  const w = Math.max(120, Math.floor(r.width * dpr));
  const h = Math.max(60, Math.floor(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
}

function probsFor(policy, obs) {
  policy.forward(obs);
  const out = [];
  for (let h = 0; h < policy.heads.length; h++) {
    const k = policy.heads[h];
    const off = policy.headOffset[h];
    let max = -Infinity;
    for (let i = 0; i < k; i++) max = Math.max(max, policy.lastLogits[off + i]);
    let sum = 0;
    const p = new Float32Array(k);
    for (let i = 0; i < k; i++) { p[i] = Math.exp(policy.lastLogits[off + i] - max); sum += p[i]; }
    for (let i = 0; i < k; i++) p[i] /= sum || 1;
    out.push(p);
  }
  return out;
}

export function roleColor(name) {
  const map = {
    Forager: '#e0a34a', Carrier: '#7fc8a9', Nurse: '#8fa8e0', Builder: '#e0705a',
    Scout: '#c58fe0', Guard: '#8fd6e0', Farmer: '#d7c25a', Researcher: '#b0b0b0', Wanderer: '#8b7f6c',
  };
  return map[name] || '#8b7f6c';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
