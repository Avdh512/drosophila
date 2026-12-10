// flymaze/ui.js — the cozy dashboard. DOM/canvas only; actions are emitted to
// main.js through onAction(). Nothing here touches the simulation directly.

import { FLY_PALETTE } from '../flycore/flymodel.js';
import { clamp, wrapPi } from '../flycore/math.js';

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmtTime(t) {
  if (t === null || t === undefined || !Number.isFinite(t)) return '—';
  if (t < 60) return `${t.toFixed(1)}s`;
  const m = Math.floor(t / 60);
  return `${m}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

function fmtAgo(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export class UI {
  constructor(cfg, onAction) {
    this.cfg = cfg;
    this.onAction = onAction;
    this.sim = null;
    this.maze = null;
    this.level = 0;
    this.selected = 0;
    this.heat = false;
    this.xray = false;
    this.paused = false;
    this.speedIdx = 0;
    this.mode = cfg.mode;
    this.recent = [];
    this.clock = 0;
    this.lastGraph = 0;
    this.lastBrain = 0;
    this.lastInspector = 0;
    this.files = { checkpoints: [], outputs: [] };
    this.fileTab = 'checkpoints';
    this.lastEscapeCount = 0;
    this._toastTimer = 0;
    this.bind();
    this.buildLevelTabs(3);
    this.drawHexOverlay();
  }

  bind() {
    document.addEventListener('click', (e) => {
      const cam = e.target.closest('[data-camera]');
      if (cam) {
        document.querySelectorAll('[data-camera]').forEach((b) => b.classList.toggle('active', b === cam));
        this.onAction('camera', cam.dataset.camera);
        return;
      }
      const preset = e.target.closest('[data-preset]');
      if (preset) {
        document.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('active', b === preset));
        this.onAction('preset', preset.dataset.preset);
        return;
      }
      const speed = e.target.closest('[data-speed]');
      if (speed) {
        this.setSpeed(Number(speed.dataset.speed));
        this.onAction('speed', Number(speed.dataset.speed));
        return;
      }
      const mode = e.target.closest('[data-mode]');
      if (mode) {
        this.setMode(mode.dataset.mode);
        this.onAction('mode', mode.dataset.mode);
        return;
      }
      const tab = e.target.closest('[data-filetab]');
      if (tab) {
        this.fileTab = tab.dataset.filetab;
        document.querySelectorAll('[data-filetab]').forEach((b) => b.classList.toggle('active', b === tab));
        this.renderFiles();
        return;
      }
      const levelBtn = e.target.closest('[data-level]');
      if (levelBtn) {
        this.onAction('level', Number(levelBtn.dataset.level));
        return;
      }
      const act = e.target.closest('[data-action]');
      if (act) {
        const a = act.dataset.action;
        if (a === 'scroll') {
          const target = document.querySelector(act.dataset.target);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        if (a === 'togglePause') this.onAction('togglePause');
        else if (a === 'newSeed') this.onAction('newSeed');
        else if (a === 'zoomIn') this.onAction('zoom', -1);
        else if (a === 'zoomOut') this.onAction('zoom', 1);
        else if (a === 'cycleSpeed') {
          const next = (this.speedIdx + 1) % this.cfg.loop.speeds.length;
          this.setSpeed(next);
          this.onAction('speed', next);
        } else if (a === 'toggleHeat') {
          this.heat = !this.heat;
          $('btnHeat').classList.toggle('active', this.heat);
          this.onAction('heat', this.heat);
        } else if (a === 'toggleCeilings') {
          this.xray = !this.xray;
          $('btnXray').classList.toggle('active', this.xray);
          this.onAction('xray', this.xray);
        } else if (a === 'followSelected') this.onAction('followSelected');
        else if (a === 'possessSelected') this.onAction('possessSelected');
        else if (a === 'nextGen') this.onAction('nextGen');
        else if (a === 'replayBest') this.onAction('replayBest');
        else if (a === 'daily') this.onAction('daily');
        else if (a === 'savePath') this.onAction('savePath');
        else if (a === 'record') this.onAction('savePath');
        else if (a === 'saveNow') this.onAction('saveNow');
        else if (a === 'resetBeginner') this.onAction('resetBeginner');
        else if (a === 'refreshFiles') this.onAction('refreshFiles');
        else if (a === 'loadCkpt') this.onAction('loadCkpt', act.dataset.key);
        else if (a === 'downloadCkpt') this.onAction('downloadCkpt', act.dataset.key);
        else if (a === 'deleteCkpt') this.onAction('deleteCkpt', act.dataset.key);
        else if (a === 'downloadOut') this.onAction('downloadOut', act.dataset.path);
        else if (a === 'deleteOut') this.onAction('deleteOut', act.dataset.path);
        return;
      }
      const sw = e.target.closest('[data-exp]');
      if (sw) {
        this.onAction('experiment', { name: sw.dataset.exp, value: sw.checked });
      }
    });

    document.querySelectorAll('[data-exp]').forEach((el) => {
      el.addEventListener('change', () => {
        this.onAction('experiment', { name: el.dataset.exp, value: el.checked });
      });
    });

    const wind = $('windRange');
    if (wind) {
      wind.addEventListener('input', () => {
        $('windVal').textContent = `${Number(wind.value).toFixed(1)}×`;
        this.onAction('wind', Number(wind.value));
      });
    }

    const flyRange = $('flyRange');
    if (flyRange) {
      flyRange.addEventListener('input', () => {
        $('flyVal').textContent = flyRange.value;
      });
      flyRange.addEventListener('change', () => {
        this.onAction('flies', Number(flyRange.value));
      });
    }

    const mem = $('persistMemory');
    if (mem) {
      mem.addEventListener('change', () => this.onAction('memoryPersist', mem.checked));
    }

    const stage = $('stage');
    if (stage) {
      let t = setTimeout(() => $('stageHint').classList.add('faded'), 12000);
      stage.addEventListener('pointerdown', () => {
        $('stageHint').classList.add('faded');
        clearTimeout(t);
      });
    }

    const ro = new ResizeObserver(() => this.drawHexOverlay());
    const eyeHex = $('eyeHex');
    if (eyeHex) ro.observe(eyeHex);
  }

  setMaze(maze) {
    this.maze = maze;
    this.buildLevelTabs(maze.levels);
    this.level = 0;
    this.buildLevelTabs(maze.levels);
    $('stageLevel').textContent = `floor 1 / ${maze.levels}`;
    $('chipSeed').textContent = `seed ${maze.seed}`;
    $('mapFloorBadge').textContent = 'floor 1';
  }

  setSim(sim) {
    this.sim = sim;
    this.mode = sim.mode;
    this.setMode(sim.mode);
    this.drawGraph();
  }

  buildLevelTabs(n) {
    const box = $('levelTabs');
    if (!box) return;
    box.innerHTML = '';
    for (let l = 0; l < n; l++) {
      const b = document.createElement('button');
      b.dataset.level = String(l);
      b.textContent = `floor ${l + 1}`;
      b.classList.toggle('active', l === this.level);
      box.appendChild(b);
    }
  }

  setLevel(level) {
    this.level = clamp(level, 0, (this.maze?.levels || 3) - 1);
    document.querySelectorAll('[data-level]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.level) === this.level);
    });
    $('mapFloorBadge').textContent = `floor ${this.level + 1}`;
    $('stageLevel').textContent = `floor ${this.level + 1} / ${this.maze?.levels || 3}`;
  }

  setSelected(i) {
    this.selected = i;
    const f = this.sim?.flies[i];
    const n = `fly ${String(i + 1).padStart(2, '0')}`;
    $('stageFly').textContent = `following ${n}`;
    $('eyeFlyLabel').textContent = n;
    $('inspectFlyLabel').textContent = n;
    $('inspectAvatar').textContent = String(i + 1);
    $('inspectAvatar').style.background = `linear-gradient(180deg, ${FLY_PALETTE[i % FLY_PALETTE.length]}55, ${FLY_PALETTE[i % FLY_PALETTE.length]}22)`;
    if (f) $('inspectName').textContent = `Fly ${String(i + 1).padStart(2, '0')}`;
    this.drawInspector();
    this.drawMinimap();
  }

  setPaused(p) {
    this.paused = p;
    const btn = $('btnHeroPause');
    if (btn) {
      btn.innerHTML = p
        ? '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4.5v11l8-5.5-8-5.5Z"/></svg> Resume the run'
        : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 5v10M13.5 5v10"/></svg> Pause the run';
    }
    $('stagePause').textContent = p ? '▶' : '❚❚';
    $('stagePause').classList.toggle('active', p);  }

  setSpeed(idx) {
    this.speedIdx = idx;
    const label = `${this.cfg.loop.speeds[idx]}×`;
    $('stageSpeed').textContent = label;
    $('speedLabel').textContent = label;
    document.querySelectorAll('#speedButtons [data-speed]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.speed) === idx);
    });
  }

  setMode(mode) {
    this.mode = mode;
    $('chipMode').textContent = mode === 'rl' ? 'reinforcement learning' : 'evolution';
    $('curveMode').textContent = mode === 'rl' ? 'shared REINFORCE' : 'evolution';
    $('brainMode').textContent = mode === 'rl' ? 'shared REINFORCE' : 'linear policy';
    $('sideModePill').textContent = mode === 'rl' ? 'rl' : 'evolution';
    $('sideModeName').textContent = mode === 'rl' ? 'Learning the tower' : 'Evolving the colony';
    $('brainNote').textContent =
      mode === 'rl'
        ? '25 senses → 16 hidden → 4 actions. One REINFORCE policy is shared by every fly in the generation.'
        : '25 senses → 4 actions. Evolution changes the weights; the red edges are the strongest right now.';
    document.querySelectorAll('#modeButtons [data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }

  setExperiment(name, value) {
    const el = document.querySelector(`[data-exp="${name}"]`);
    if (el) el.checked = !!value;
  }

  setWind(v) {
    const el = $('windRange');
    if (el) el.value = String(v);
    $('windVal').textContent = `${Number(v).toFixed(1)}×`;
  }

  setFlyCount(n) {
    const range = $('flyRange');
    if (range) range.value = String(n);
    const val = $('flyVal');
    if (val) val.textContent = String(n);
  }

  setHeat(on) {
    this.heat = on;
    $('btnHeat').classList.toggle('active', on);
  }

  setXray(on) {
    this.xray = on;
    $('btnXray').classList.toggle('active', on);
  }

  setRecording() {
    /* clip recording removed — paths are saved as maps instead */
  }

  setClipReady() {
    /* clip recording removed */
  }

  setMemoryPersist(on) {
    const el = $('persistMemory');
    if (el) el.checked = !!on;
  }

  setDailyKey(key) {
    $('dailyKey').textContent = key;
  }

  setBooted() {
    const b = $('boot');
    if (b) b.classList.add('gone');
  }

  bootNote(text) {
    const n = $('bootNote');
    if (n) n.textContent = text;
  }

  setNote(text) {
    $('runNote').textContent = text;
  }

  addRecentEscape(ev) {
    this.recent.unshift({
      fly: ev.fly,
      time: ev.time,
      generation: ev.generation,
      color: FLY_PALETTE[ev.fly % FLY_PALETTE.length],
      at: Date.now(),
    });
    if (this.recent.length > 4) this.recent.pop();
    this.renderRecent();
  }

  renderRecent() {
    const el = $('recentList');
    if (!el) return;
    if (!this.recent.length) {
      el.innerHTML = '<li class="empty">waiting for the first fly…</li>';
      return;
    }
    el.innerHTML = this.recent
      .map(
        (r) => `<li><span class="rDot" style="background:${r.color}"></span>
        <b>Fly ${String(r.fly + 1).padStart(2, '0')}</b>
        <span>gen ${r.generation}</span><em>${fmtTime(r.time)}</em></li>`,
      )
      .join('');
  }

  toast(html, kind = '') {
    const box = $('toasts');
    if (!box) return;
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.innerHTML = `<i></i><div>${html}</div>`;
    box.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transform = 'translateY(6px)';
      t.style.transition = '0.25s';
      setTimeout(() => t.remove(), 280);
    }, (this.cfg.ui.toastSeconds || 3.4) * 1000);
  }

  refreshFiles(checkpoints = [], outputs = []) {
    this.files = { checkpoints, outputs };
    this.renderFiles();
  }

  renderFiles() {
    const box = $('fileList');
    if (!box) return;
    const list = this.fileTab === 'checkpoints' ? this.files.checkpoints : this.files.outputs;
    if (!list.length) {
      box.innerHTML = `<p class="emptyState">${
        this.fileTab === 'checkpoints'
          ? 'No checkpoints yet. One is written after every generation.'
          : 'No output files yet. The first escape writes the replay + stats.'
      }</p>`;
      return;
    }
    if (this.fileTab === 'checkpoints') {
      box.innerHTML = list
        .slice()
        .reverse()
        .map((c) => {
          const name = c.name || c.key;
          const badge = name === 'latest' ? 'latest' : name === 'best' ? 'best' : 'gen';
          return `<div class="fileRow">
            <span class="fileIcon">${esc(badge.slice(0, 4))}</span>
            <div class="fileMain"><b title="${esc(name)}">${esc(name)}.ckpt</b><small>${esc(fmtAgo(c.savedAt))}${c.meta?.generation !== undefined ? ` · gen ${c.meta.generation}` : ''}</small></div>
            <div class="fileBtns">
              <button data-action="loadCkpt" data-key="${esc(c.key)}" title="Load">load</button>
              <button data-action="downloadCkpt" data-key="${esc(c.key)}" title="Download">↓</button>
              <button data-action="deleteCkpt" data-key="${esc(c.key)}" title="Delete">×</button>
            </div>
          </div>`;
        })
        .join('');
    } else {
      box.innerHTML = list
        .slice()
        .reverse()
        .map((o) => {
          const path = o.path || o;
          const size = o.size ? `${(o.size / 1024).toFixed(1)} KB` : '';
          const short = path.split('/').slice(-2).join('/');
          return `<div class="fileRow">
            <span class="fileIcon">${esc((path.split('.').pop() || 'file').toUpperCase().slice(0, 4))}</span>
            <div class="fileMain"><b title="${esc(path)}">${esc(short)}</b><small>${esc(size)}</small></div>
            <div class="fileBtns">
              <button data-action="downloadOut" data-path="${esc(path)}">↓</button>
              <button data-action="deleteOut" data-path="${esc(path)}">×</button>
            </div>
          </div>`;
        })
        .join('');
    }
  }

  setLeaderboard(list = []) {
    const el = $('leaderboard');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = '<li class="empty">no records yet</li>';
      return;
    }
    el.innerHTML = list
      .slice(0, 6)
      .map(
        (r, i) => `<li><span class="rank">${String(i + 1).padStart(2, '0')}</span>
        <b>${esc(r.name || `Fly ${String((r.fly ?? 0) + 1).padStart(2, '0')}`)}</b>
        <span>gen ${r.generation ?? '?'}</span><em>${fmtTime(r.time)}</em></li>`,
      )
      .join('');
  }

  updateTicker(meta = {}) {
    const sim = this.sim;
    if (!sim) return;
    this.clock += 0.08;
    const flies = sim.flies || [];
    const escaped = flies.filter((f) => f.escaped).length;
    const alive = flies.length - escaped;
    const times = flies.filter((f) => f.escaped).map((f) => f.escapeTime);
    const best = times.length ? Math.min(...times) : null;
    const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
    const fits = flies.map((f) => f.fitness || 0);
    const bestFit = fits.length ? Math.max(...fits) : 0;
    const stats = sim.lastGenStats;

    $('topGen').textContent = this.level + 1;
    $('topEsc').textContent = sim.escapedCount;
    $('heroGen').textContent = this.level + 1;
    $('heroEscaped').textContent = sim.escapedCount;
    $('heroBest').textContent = fmtTime(sim.bestEscape?.time ?? best);
    $('heroRate').textContent = `${Math.round((escaped / Math.max(1, flies.length)) * 100)}%`;
    $('sideEscaped').textContent = sim.escapedCount;
    $('sidePop').textContent = flies.length;
    $('sideAlive').textContent = alive;
    $('sideCrashes').textContent = flies.reduce((a, f) => a + (f.crashes || 0), 0);
    $('sideTime').textContent = `${sim.genTime.toFixed(0)}s`;
    $('sideBest').textContent = fmtTime(best);
    $('sideAvg').textContent = fmtTime(avg);
    $('escapeBar').style.width = `${clamp((escaped / Math.max(1, flies.length)) * 100, 0, 100)}%`;
    $('sideModeNote').textContent =
      sim.generation === 0
        ? 'generation 0 · gathering at the middle'
        : `generation ${sim.generation} · ${sim.hubState?.count || 0}/${flies.length} at the middle`;
    $('chipGoal').textContent = sim.hubState?.reached
      ? `exit unlocked · ${sim.hubState.count}/${flies.length} gathered`
      : `gather at the middle · ${sim.hubState?.count || 0}/${flies.length}`;
    $('chipGoal').classList.toggle('gold', !!sim.hubState?.reached);

    $('statGen').textContent = this.level + 1;
    $('statAlive').textContent = alive;    $('statEscaped').textContent = sim.escapedCount;
    $('statBestFit').textContent = Math.round(bestFit);
    $('statBestTime').textContent = fmtTime(best);
    $('statAvgTime').textContent = fmtTime(avg);
    $('chipSeed').textContent = `seed ${sim.maze.seed}`;
    $('stageLevel').textContent = `floor ${this.level + 1} / ${sim.maze.levels}`;

    if (meta.selected !== undefined && meta.selected !== this.selected) this.selected = meta.selected;
    if (meta.level !== undefined && meta.level !== this.level) this.setLevel(meta.level);
    if (meta.paused !== undefined && meta.paused !== this.paused) this.setPaused(meta.paused);
    if (meta.speedIdx !== undefined && meta.speedIdx !== this.speedIdx) this.setSpeed(meta.speedIdx);
    if (meta.mode && meta.mode !== this.mode) this.setMode(meta.mode);
    if (meta.recording !== undefined) this.setRecording(meta.recording);
    this.drawMinimap();
    if (this.clock - this.lastInspector > 0.22) {
      this.lastInspector = this.clock;
      this.drawInspector();
    }
    if (this.clock - this.lastGraph > 0.8) {
      this.lastGraph = this.clock;
      this.drawGraph();
      this.drawLeaderboardFromSim();
    }
    if (this.clock - this.lastBrain > 0.35) {
      this.lastBrain = this.clock;
      this.drawBrain();
    }
    const f = flies[this.selected];
    if (f) {
      $('eyeFlyLabel').textContent = `fly ${String(this.selected + 1).padStart(2, '0')}`;
      $('eyeLoom').textContent = f.sensor.looming.toFixed(2);
      $('eyeWall').textContent = Number.isFinite(f.sensor.minDist) ? `${f.sensor.minDist.toFixed(1)}m` : '—';
    }
  }

  drawLeaderboardFromSim() {
    const sim = this.sim;
    if (!sim) return;
    const entries = (sim.history || [])
      .filter((h) => h.bestTime != null)
      .slice(-12)
      .map((h) => ({ name: `gen ${h.generation}`, time: h.bestTime, generation: h.generation }));
    if (sim.bestEscape) entries.push({ name: `gen ${sim.bestEscape.generation} champion`, time: sim.bestEscape.time, generation: sim.bestEscape.generation });
    entries.sort((a, b) => a.time - b.time);
    this.setLeaderboard(entries);
  }

  drawInspector() {
    const sim = this.sim;
    if (!sim) return;
    const f = sim.flies[this.selected];
    if (!f) return;

    $('inspectName').textContent = `Fly ${String(this.selected + 1).padStart(2, '0')}`;
    $('inspectStatus').textContent = `${f.status} · floor ${this.level + 1} · gen ${sim.generation}${f.hubReached ? ' · hub ✓' : ''}`;
    const genes = [
      ['wing power', f.genes.wingPower, 0.55, 1.6],
      ['turn speed', f.genes.turnSpeed, 0.55, 1.7],
      ['vision', f.genes.visionRange, 6, 18],
      ['caution', f.genes.caution, 0, 1],
      ['curiosity', f.genes.curiosity, 0, 1],
    ];
    const bars = $('geneBars');
    if (bars) {
      bars.innerHTML = genes
        .map(([label, v, lo, hi]) => {
          const p = clamp(((v - lo) / (hi - lo)) * 100, 2, 100);
          return `<div class="geneRow"><span>${label}</span><span class="bar"><i style="width:${p}%"></i></span><em>${Number(v).toFixed(2)}</em></div>`;
        })
        .join('');
    }
    const dec = f.lastDecision || { thrust: 0, yaw: 0, pitch: 0, roll: 0 };
    const rows = [
      ['thrust', dec.thrust, 0, 1],
      ['yaw', dec.yaw, -1, 1],
      ['pitch', dec.pitch, -1, 1],
      ['roll', dec.roll, -1, 1],
    ];
    const db = $('decisionBars');
    if (db) {
      db.innerHTML = rows
        .map(([label, v, lo, hi]) => {
          const p = clamp(((v - lo) / (hi - lo)) * 100, 1, 100);
          return `<div><span>${label}</span><span class="bar"><i style="width:${p}%"></i></span><em>${Number(v).toFixed(2)}</em></div>`;
        })
        .join('');
    }
    $('decisionSource').textContent =
      sim.player.enabled && sim.player.index === this.selected
        ? 'you'
        : sim.mode === 'rl'
          ? 'shared policy'
          : 'genome';
    $('inspectFitness').textContent = Math.round(f.fitness || 0);
    $('inspectProgress').textContent = `${Math.round(f.progress || 0)} cells`;
    $('inspectCrashes').textContent = f.crashes || 0;
    $('inspectStuck').textContent = `${(f.stuckTime || 0).toFixed(0)}s`;
    $('btnPossess').classList.toggle('active', sim.player.enabled && sim.player.index === this.selected);
  }

  drawMinimap() {
    const sim = this.sim;
    const maze = sim?.maze || this.maze;
    const canvas = $('minimap');
    if (!maze || !canvas) return;
    const ctx = canvas.getContext('2d');
    const W = maze.width;
    const H = maze.depth;
    const L = this.level;
    const w = canvas.width;
    const h = canvas.height;
    const pad = 16;
    const s = Math.min((w - pad * 2) / W, (h - pad * 2) / H);
    const ox = (w - W * s) / 2;
    const oy = (h - H * s) / 2;
    const px = (x) => ox + x * s;
    const pz = (z) => oy + z * s;
    const cx = (x) => ox + (x + 0.5) * s;
    const cz = (z) => oy + (z + 0.5) * s;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#10160f';
    ctx.fillRect(0, 0, w, h);
    // floor cells
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < H; z++) {
        ctx.fillStyle = (x + z) % 2 ? 'rgba(63, 84, 62, .28)' : 'rgba(55, 74, 55, .28)';
        ctx.fillRect(px(x), pz(z), s, s);
      }
    }
    // heat map
    if (this.heat && sim) {
      const dg = sim.danger;
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < H; z++) {
          const v = dg[(L * W + x) * H + z] || 0;
          if (v <= 0.03) continue;
          const a = clamp(v / 2.2, 0.04, 0.55);
          ctx.fillStyle = `rgba(196, 110, 100, ${a})`;
          ctx.beginPath();
          ctx.arc(cx(x), cz(z), s * 0.34, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // shafts
    for (const sh of maze.shafts) {
      if (L < sh.from || L > sh.to) continue;
      ctx.fillStyle = 'rgba(111, 159, 224, .24)';
      ctx.strokeStyle = 'rgba(130, 178, 236, .5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx(sh.x), cz(sh.z), Math.max(3, (sh.radius / maze.cell) * s * 0.8), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // walls
    ctx.strokeStyle = 'rgba(206, 220, 198, .52)';
    ctx.lineWidth = Math.max(1, s * 0.055);
    ctx.lineCap = 'round';
    const wallW = maze.wallW;
    const wallN = maze.wallN;
    for (let x = 0; x <= W; x++) {
      for (let z = 0; z < H; z++) {
        let wall = x === 0 || x === W;
        if (!wall) wall = wallW[(L * W + x) * H + z] === 1;
        if (!wall) continue;
        ctx.beginPath();
        ctx.moveTo(px(x), pz(z));
        ctx.lineTo(px(x), pz(z + 1));
        ctx.stroke();
      }
    }
    for (let x = 0; x < W; x++) {
      for (let z = 0; z <= H; z++) {
        let wall = z === 0 || z === H;
        if (!wall) wall = wallN[(L * W + x) * H + z] === 1;
        if (!wall) continue;
        ctx.beginPath();
        ctx.moveTo(px(x), pz(z));
        ctx.lineTo(px(x + 1), pz(z));
        ctx.stroke();
      }
    }
    // hazards
    for (const hz of maze.hazards) {
      if (hz.level !== L) continue;
      ctx.fillStyle =
        hz.type === 'fan'
          ? 'rgba(229, 192, 123, .7)'
          : hz.type === 'paper'
            ? 'rgba(232, 210, 122, .75)'
            : hz.type === 'web'
              ? 'rgba(203, 216, 212, .6)'
              : hz.type === 'hand'
                ? 'rgba(214, 154, 154, .8)'
                : 'rgba(143, 182, 255, .55)';
      ctx.beginPath();
      ctx.arc(cx(hz.cell[0]), cz(hz.cell[1]), Math.max(2, s * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
    // start pads
    for (const st of maze.starts || [maze.start]) {
      if (st.level !== L) continue;
      ctx.strokeStyle = '#e5c07b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx(st.cell[0]), cz(st.cell[1]), s * 0.32, 0, Math.PI * 2);
      ctx.stroke();
    }
    // central hub
    if (maze.hub && maze.hub.level === L) {
      const reached = !!sim?.hubState?.reached;
      ctx.strokeStyle = reached ? '#8fffc4' : '#ffd46a';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx(maze.hub.cell[0]), cz(maze.hub.cell[1]), s * 0.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = reached ? 'rgba(143,255,196,.35)' : 'rgba(209,42,34,.35)';
      ctx.beginPath();
      ctx.arc(cx(maze.hub.cell[0]), cz(maze.hub.cell[1]), s * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // exit
    if (maze.exit.level === L) {
      const ex = cx(maze.exit.cell[0]);
      const ez = cz(maze.exit.cell[1]);
      ctx.fillStyle = '#8fffc4';
      ctx.shadowColor = '#8fffc4';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(ex, ez - s * 0.34);
      ctx.lineTo(ex + s * 0.3, ez);
      ctx.lineTo(ex, ez + s * 0.34);
      ctx.lineTo(ex - s * 0.3, ez);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    // selected fly path, highlighted in every map mode
    if (sim) {
      const f = sim.flies[this.selected];
      if (f && f.trail?.length) {
        ctx.strokeStyle = FLY_PALETTE[this.selected % FLY_PALETTE.length];
        ctx.lineWidth = 2.2;
        ctx.shadowColor = ctx.strokeStyle;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        let first = true;
        for (const p of f.trail) {
          if (maze.cellAt(p.x, p.y, p.z).l !== L) continue;
          const X = ox + (p.x / maze.cell) * s;
          const Z = oy + (p.z / maze.cell) * s;
          if (first) {
            ctx.moveTo(X, Z);
            first = false;
          } else ctx.lineTo(X, Z);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
    }
    // flies on this level
    if (sim) {
      for (let i = 0; i < sim.flies.length; i++) {
        const f = sim.flies[i];
        const cell = maze.cellAt(f.body.pos.x, f.body.pos.y, f.body.pos.z);
        if (cell.l !== L) continue;
        const X = ox + (f.body.pos.x / maze.cell) * s;
        const Z = oy + (f.body.pos.z / maze.cell) * s;
        const color = FLY_PALETTE[i % FLY_PALETTE.length];
        if (i === this.selected) {
          ctx.strokeStyle = 'rgba(255, 250, 236, .95)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(X, Z, 6, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (sim.player.enabled && i === sim.player.index) {
          ctx.strokeStyle = '#e5c07b';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(X, Z, 8.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(X, Z, f.escaped ? 2 : 4, 0, Math.PI * 2);
        ctx.fill();
        if (f.escaped) {
          ctx.strokeStyle = 'rgba(255,255,255,.6)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(X, Z, 6, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  drawGraph() {
    const canvas = $('curve');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const hist = this.sim?.history || [];
    const ml = 44;
    const mr = 46;
    const mt = 18;
    const mb = 30;
    const plotW = w - ml - mr;
    const plotH = h - mt - mb;
    ctx.strokeStyle = 'rgba(222, 209, 183, .55)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = mt + (plotH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(ml, y);
      ctx.lineTo(w - mr, y);
      ctx.stroke();
      ctx.fillStyle = '#a4977f';
      ctx.font = '10px "DM Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(((4 - i) / 4) * 100)), ml - 7, y + 3);
    }
    if (!hist.length) {
      ctx.fillStyle = '#9b8f7a';
      ctx.font = 'italic 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('the first generation is still flying…', w / 2, h / 2);
      return;
    }
    const data = hist.slice(-60);
    const maxFit = Math.max(10, ...data.map((d) => Math.max(d.bestFitness || 0, d.avgFitness || 0)));
    const X = (i) => ml + (i / Math.max(1, data.length - 1)) * plotW;
    const Y = (v) => mt + plotH - clamp(v / maxFit, 0, 1) * plotH;
    const line = (key, color, width = 2) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      data.forEach((d, i) => {
        const y = Y(d[key] || 0);
        if (i === 0) ctx.moveTo(X(i), y);
        else ctx.lineTo(X(i), y);
      });
      ctx.stroke();
    };
    line('bestFitness', '#5f7b5a', 2.4);
    line('avgFitness', '#d69a9a', 1.8);
    // success on the right axis
    ctx.strokeStyle = '#c99b4a';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    data.forEach((d, i) => {
      const y = mt + plotH - clamp(d.successRate || 0, 0, 1) * plotH;
      if (i === 0) ctx.moveTo(X(i), y);
      else ctx.lineTo(X(i), y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    // last point
    const last = data[data.length - 1];
    ctx.fillStyle = '#5f7b5a';
    ctx.beginPath();
    ctx.arc(X(data.length - 1), Y(last.bestFitness || 0), 3.4, 0, Math.PI * 2);
    ctx.fill();
    // gen labels
    ctx.fillStyle = '#a4977f';
    ctx.font = '9.5px "DM Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`gen ${data[0].generation}`, ml, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText(`gen ${last.generation}`, w - mr, h - 8);
    // right axis labels
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b08b3f';
    ctx.fillText('100%', w - mr + 8, mt + 4);
    ctx.fillText('0%', w - mr + 8, mt + plotH);
  }

  drawBrain() {
    const sim = this.sim;
    const canvas = $('brain');
    if (!sim || !canvas) return;
    const f = sim.flies[this.selected];
    if (!f) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const nIn = 25;
    const nOut = 4;
    const hidden = sim.mode === 'rl' ? sim.cfg.rl.hidden : 0;
    const nH = hidden;
    const leftX = 76;
    const rightX = w - 78;
    const midX = (leftX + rightX) / 2;
    const topY = 26;
    const botY = h - 24;
    const inY = (i) => topY + (i / (nIn - 1)) * (botY - topY);
    const outY = (i) => topY + 18 + (i / (nOut - 1)) * (botY - topY - 36);
    const hidY = (i) => topY + ((i + 0.5) / nH) * (botY - topY);

    const groups = [
      ['retina', 12, '#7d9a77'],
      ['smell', 4, '#d69a9a'],
      ['memory', 6, '#e5c07b'],
      ['body', 3, '#6e8fa6'],
    ];
    const inputs = f.input || new Float32Array(25);
    const action = f.action || new Float32Array(4);

    const W2 = f.policy?.w;
    const linear = nH === 0;
    const o = f.policy?.offsets ? f.policy.offsets() : { o1: 0, o2: 0, o3: 0, o4: 0 };

    // edges
    if (W2) {
      if (linear) {
        for (let i = 0; i < nIn; i++) {
          for (let k = 0; k < nOut; k++) {
            const weight = W2[k * nIn + i] || 0;
            if (Math.abs(weight) < 0.12) continue;
            ctx.strokeStyle = weight > 0 ? `rgba(95,123,90,${clamp(Math.abs(weight) / 2.4, 0.035, 0.42)})` : `rgba(184,115,111,${clamp(Math.abs(weight) / 2.4, 0.035, 0.4)})`;
            ctx.lineWidth = clamp(Math.abs(weight) * 0.8, 0.35, 1.9);
            ctx.beginPath();
            ctx.moveTo(leftX + 5, inY(i));
            ctx.lineTo(rightX - 5, outY(k));
            ctx.stroke();
          }
        }
      } else {
        for (let i = 0; i < nIn; i += 2) {
          for (let j = 0; j < nH; j++) {
            const weight = W2[o.o1 + j * nIn + i] || 0;
            if (Math.abs(weight) < 0.5) continue;
            ctx.strokeStyle = weight > 0 ? 'rgba(95,123,90,.12)' : 'rgba(184,115,111,.11)';
            ctx.lineWidth = clamp(Math.abs(weight) * 0.5, 0.3, 1.2);
            ctx.beginPath();
            ctx.moveTo(leftX + 5, inY(i));
            ctx.lineTo(midX, hidY(j));
            ctx.stroke();
          }
        }
        for (let j = 0; j < nH; j++) {
          for (let k = 0; k < nOut; k++) {
            const weight = W2[o.o3 + k * nH + j] || 0;
            if (Math.abs(weight) < 0.3) continue;
            ctx.strokeStyle = weight > 0 ? 'rgba(95,123,90,.18)' : 'rgba(184,115,111,.16)';
            ctx.lineWidth = clamp(Math.abs(weight) * 0.7, 0.3, 1.6);
            ctx.beginPath();
            ctx.moveTo(midX, hidY(j));
            ctx.lineTo(rightX - 5, outY(k));
            ctx.stroke();
          }
        }
      }
    }

    // group brackets + labels
    let start = 0;
    for (const [label, count, color] of groups) {
      const y0 = inY(start) - 5;
      const y1 = inY(start + count - 1) + 5;
      ctx.strokeStyle = color + '88';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(24, y0);
      ctx.lineTo(24, y1);
      ctx.stroke();
      ctx.fillStyle = '#8f8371';
      ctx.font = '9px "DM Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, 31, (y0 + y1) / 2 + 3);
      start += count;
    }

    // input nodes
    for (let i = 0; i < nIn; i++) {
      const v = clamp(Math.abs(inputs[i] || 0), 0, 1);
      const g = i < 12 ? '#7d9a77' : i < 16 ? '#d69a9a' : i < 22 ? '#e5c07b' : '#6e8fa6';
      ctx.fillStyle = g;
      ctx.globalAlpha = 0.25 + v * 0.75;
      ctx.beginPath();
      ctx.arc(leftX, inY(i), 2.2 + v * 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (nH) {
      const hv = f.policy?.hidden || [];
      for (let j = 0; j < nH; j++) {
        const v = clamp(Math.abs(hv[j] || 0), 0, 1);
        ctx.fillStyle = '#5f7b5a';
        ctx.globalAlpha = 0.25 + v * 0.75;
        ctx.beginPath();
        ctx.arc(midX, hidY(j), 2.5 + v * 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // output nodes
    const outLabels = ['thrust', 'yaw', 'pitch', 'roll'];
    for (let k = 0; k < nOut; k++) {
      const v = clamp(Math.abs(action[k] || 0), 0, 1);
      ctx.fillStyle = '#6e8fa6';
      ctx.globalAlpha = 0.3 + v * 0.7;
      ctx.beginPath();
      ctx.arc(rightX, outY(k), 4 + v * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#6f6455';
      ctx.font = '9.5px "DM Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(outLabels[k], rightX + 12, outY(k) + 3);
    }

    // pulse
    const pulse = 0.5 + 0.5 * Math.sin(this.clock * 4);
    ctx.strokeStyle = `rgba(95,123,90,${0.25 + pulse * 0.25})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(rightX, outY(0), 12 + pulse * 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawHexOverlay() {
    const canvas = $('eyeHex');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const r = Math.max(4, w / 44);
    const dx = r * 1.5;
    const dy = r * Math.sqrt(3);
    ctx.strokeStyle = 'rgba(220, 240, 230, .16)';
    ctx.lineWidth = Math.max(0.5, dpr * 0.6);
    for (let col = 0; col * dx < w + r; col++) {
      for (let row = 0; row * dy < h + r; row++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 ? dy / 2 : 0);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i + Math.PI / 6;
          const X = cx + Math.cos(a) * r * 0.9;
          const Y = cy + Math.sin(a) * r * 0.9;
          if (i === 0) ctx.moveTo(X, Y);
          else ctx.lineTo(X, Y);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    // dark vignette like a compound eye
    const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.18, w / 2, h / 2, Math.max(w, h) * 0.62);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,.62)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // eye seam
    ctx.strokeStyle = 'rgba(10, 14, 10, .75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
  }
}
