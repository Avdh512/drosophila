// UI helpers: cards, charts, gallery, files, toasts, teacher captions, mixer.
// No classroom or training logic lives here; main.js owns the state machine.

import { CONFIG } from '../config.js';
import { mixHexes } from './paint/color.js';

const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtPct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}` : '—');

export class UI {
  constructor() {
    this.modals = $$('.modal');
    this.backdrop = $('modalBackdrop');
    this.toastCount = 0;
    this.onStageSelect = null;
    this.tts = false;
    this.voice = null;
    this._bindBase();
    this._buildPaletteStatic();
    this._buildToolButtons();
  }

  _bindBase() {
    $$('.closeModal').forEach((b) => b.addEventListener('click', () => this.closeModals()));
    this.backdrop?.addEventListener('click', () => this.closeModals());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeModals();
    });
    $$('.mtab').forEach((tab) => {
      tab.addEventListener('click', () => {
        $$('.mtab').forEach((t) => t.classList.toggle('active', t === tab));
        $$('.galleryPanel').forEach((p) => p.classList.remove('active'));
        const map = { paintings: 'galleryPaintings', timeline: 'galleryTimeline', critique: 'galleryCritique' };
        $(map[tab.dataset.gtab])?.classList.add('active');
      });
    });
  }

  // ------------------------------------------------------------------ boot ---
  setBoot(pct, line) {
    const bar = $('bootBar');
    if (bar) bar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
    if (line) $('bootLine').textContent = line;
  }
  hideBoot() {
    const b = $('boot');
    if (!b) return;
    b.classList.add('gone');
    setTimeout(() => b.remove(), 500);
  }

  // ----------------------------------------------------------------- tabs ---
  setTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  }

  // ---------------------------------------------------------------- ladder ---
  buildLadder(state, onSelect) {
    const root = $('stageLadder');
    if (!root) return;
    root.innerHTML = '';
    const maxOpen = Math.min(6, (state.passed?.length ? Math.max(...state.passed) : 0) + 1);
    for (const s of CONFIG.stages) {
      const done = state.passed?.includes(s.id);
      const current = state.stage === s.id;
      const open = s.id <= maxOpen;
      const row = document.createElement('button');
      row.className = `lessonRow${done ? ' done' : ''}${current ? ' current' : ''}${open ? '' : ' locked'}`;
      row.type = 'button';
      row.title = open ? `Lesson ${s.id}: ${s.name}` : 'Pass the previous lesson to unlock';
      row.innerHTML = `
        <span class="lessonNum">${done ? '✓' : s.id}</span>
        <span class="lessonMain"><b>${esc(s.name)}</b><span>${s.minutes} min · pass ${Math.round(s.pass * 100)}%</span></span>
        <span class="lessonScore">${done ? fmtPct(state.scores?.[s.id]) : current ? 'now' : '—'}</span>`;
      row.addEventListener('click', () => {
        if (!open) return this.toast(`Pass Lesson ${s.id - 1} first — one happy step at a time.`, 'warn');
        onSelect?.(s.id);
      });
      root.appendChild(row);
    }
    this.setProgress(state);
  }

  setProgress(state) {
    const passed = state.passed?.length || 0;
    const label = $('progressLabel');
    if (label) label.textContent = `${passed} / 6 passed`;
    const bar = $('progressBar');
    if (bar) bar.style.width = `${(passed / 6) * 100}%`;
    const mp = $('metaPassed');
    if (mp) mp.textContent = String(passed);
  }

  setStagePill(stage, scores, passed) {
    const s = CONFIG.stages.find((x) => x.id === stage) || CONFIG.stages[0];
    const el = $('stagePill');
    if (el) el.innerHTML = `<i class="dot"></i> Stage ${s.id} · ${esc(s.name)}`;
    const chartLabel = $('chartLabel');
    if (chartLabel) chartLabel.textContent = `stage ${stage}`;
    this.setStageInfo(stage, scores, passed);
  }

  setStageInfo(stage, scores, passed) {
    const s = CONFIG.stages.find((x) => x.id === stage) || CONFIG.stages[0];
    const st = $('reportTitle');
    if (st) st.textContent = `Stage ${s.id} · ${s.name}`;
  }

  // ----------------------------------------------------------------- score ---
  setScore(score, metrics = {}, state = {}) {
    const pct = Number.isFinite(score) ? Math.round(score * 100) : null;
    const top = $('scoreTop');
    if (top) top.textContent = pct == null ? '—' : String(pct);
    const big = $('scoreBig');
    if (big) big.textContent = pct == null ? '—' : String(pct);
    const ring = $('scoreRing');
    if (ring) ring.style.setProperty('--p', pct == null ? 0 : pct);
    const verdict = $('scoreVerdict');
    const blurb = $('scoreBlurb');
    const threshold = CONFIG.stages.find((s) => s.id === state.stage)?.pass ?? 0.65;
    if (pct == null) {
      if (verdict) verdict.textContent = 'not graded yet';
      if (blurb) blurb.textContent = 'finish an attempt to earn a mark';
    } else if (score >= threshold) {
      if (verdict) verdict.textContent = 'passed — happy little joy';
      if (blurb) blurb.textContent = 'signed, framed and kept in the gallery';
    } else {
      if (verdict) verdict.textContent = 'not yet — a happy accident';
      if (blurb) blurb.textContent = 'try once more; the brush is learning';
    }
    this._metric('mGrip', metrics.grip ?? metrics.steadiness ?? metrics.visual);
    this._metric('mColour', metrics.color ?? metrics.colorScore ?? metrics.visual);
    this._metric('mComp', metrics.composition ?? metrics.iou ?? metrics.visual);
    const reportScore = $('reportScore');
    if (reportScore) reportScore.textContent = pct == null ? '—' : String(pct);
    const reportRing = $('reportRing');
    if (reportRing) reportRing.style.setProperty('--p', pct == null ? 0 : pct);
    const rv = $('reportVerdict');
    if (rv) rv.textContent = pct == null ? 'Not graded yet.' : score >= threshold ? 'Passed. A happy little painting.' : 'Not yet. A happy accident in progress.';
  }

  _metric(id, v) {
    const el = $(id);
    if (!el) return;
    el.style.setProperty('--v', `${Math.max(0, Math.min(100, Math.round((v ?? 0) * 100)))}%`);
  }

  setMetricsDetailed(metrics) {
    const box = $('reportMetrics');
    if (!box) return;
    const rows = [
      ['grip / steadiness', metrics.grip ?? metrics.steadiness],
      ['colour', metrics.color ?? metrics.colorScore],
      ['composition', metrics.composition],
      ['shape / line', metrics.iou],
      ['cleanliness', metrics.mess == null ? null : 1 - metrics.mess],
      ['structure (SSIM)', metrics.ssim],
    ].filter(([, v]) => v != null);
    box.innerHTML = rows.map(([k, v]) => `
      <div class="metricMini"><div><span>${esc(k)}</span><i style="--v:${Math.round(Math.max(0, Math.min(1, v)) * 100)}%"></i></div></div>`).join('');
  }

  // ----------------------------------------------------------------- chart ---
  drawCurve(curve = [], threshold = 0.65, best = null) {
    const canvas = $('rewardChart');
    if (!canvas) return;
    const g = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fffdf8';
    g.fillRect(0, 0, w, h);
    // grid
    g.strokeStyle = 'rgba(120,100,75,.13)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      g.beginPath();
      g.moveTo(18, y);
      g.lineTo(w - 12, y);
      g.stroke();
    }
    const pad = 20;
    const plotW = w - 34;
    const plotH = h - 34;
    const n = Math.max(2, curve.length);
    const x = (i) => pad + (i / Math.max(1, n - 1)) * plotW;
    const y = (v) => h - 17 - Math.max(0, Math.min(1, v)) * plotH;
    // threshold
    g.strokeStyle = 'rgba(201,136,128,.8)';
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(pad, y(threshold));
    g.lineTo(w - 12, y(threshold));
    g.stroke();
    g.setLineDash([]);
    if (!curve.length) {
      g.fillStyle = 'rgba(120,100,75,.45)';
      g.font = '11px "DM Mono", monospace';
      g.fillText('no attempts yet', pad + 8, h / 2);
      return;
    }
    // area
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, 'rgba(126,144,109,.35)');
    grd.addColorStop(1, 'rgba(126,144,109,.02)');
    g.beginPath();
    g.moveTo(x(0), h - 17);
    for (let i = 0; i < curve.length; i++) g.lineTo(x(i), y(curve[i]));
    g.lineTo(x(curve.length - 1), h - 17);
    g.closePath();
    g.fillStyle = grd;
    g.fill();
    // line
    g.strokeStyle = '#6f845f';
    g.lineWidth = 2.2;
    g.beginPath();
    for (let i = 0; i < curve.length; i++) {
      if (i === 0) g.moveTo(x(i), y(curve[i]));
      else g.lineTo(x(i), y(curve[i]));
    }
    g.stroke();
    // dots
    for (let i = 0; i < curve.length; i++) {
      g.fillStyle = i === curve.length - 1 ? '#4f6245' : '#9aad88';
      g.beginPath();
      g.arc(x(i), y(curve[i]), i === curve.length - 1 ? 3.4 : 1.7, 0, Math.PI * 2);
      g.fill();
    }
    if (best != null) {
      g.fillStyle = '#5b4b37';
      g.font = '10px "DM Mono", monospace';
      g.fillText(`${Math.round(best * 100)}`, w - 38, y(best) - 4);
    }
  }

  setChartFoot(best, attempts) {
    const b = $('chartBest');
    if (b) b.textContent = `best ${best == null ? '—' : Math.round(best * 100)}`;
    const a = $('chartAttempts');
    if (a) a.textContent = `${attempts || 0} attempts`;
  }

  // --------------------------------------------------------------- teacher ---
  teacher(text) {
    const el = $('teacherLine');
    if (el) el.textContent = text;
    const bubble = $('teacherBubble');
    if (bubble) {
      bubble.style.animation = 'none';
      void bubble.offsetWidth;
      bubble.style.animation = 'floatIn .45s ease both';
    }
    if (this.tts) this.speak(text);
  }

  teacherTip(stage) {
    const lines = CONFIG.teacher.lines.stage;
    this.teacher(lines[Math.max(0, Math.min(lines.length - 1, stage - 1))] || lines[0]);
  }

  teacherPass() {
    const l = CONFIG.teacher.lines.pass;
    this.teacher(l[Math.floor(Math.random() * l.length)]);
  }

  teacherFail() {
    const l = CONFIG.teacher.lines.fail;
    this.teacher(l[Math.floor(Math.random() * l.length)]);
  }

  teacherAccident() {
    this.teacher(CONFIG.teacher.lines.accident);
  }

  setTTS(on) {
    this.tts = !!on;
    if (on && 'speechSynthesis' in window) {
      const voices = speechSynthesis.getVoices();
      this.voice = voices.find((v) => /en/i.test(v.lang)) || voices[0] || null;
    }
  }

  speak(text) {
    if (!this.tts || !('speechSynthesis' in window) || !text) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = CONFIG.teacher.voiceRate;
      u.pitch = CONFIG.teacher.voicePitch;
      u.volume = 0.75;
      if (this.voice) u.voice = this.voice;
      speechSynthesis.speak(u);
    } catch {
      // speech is optional
    }
  }

  // ---------------------------------------------------------------- tools ----
  _buildPaletteStatic() {
    const palette = $('palette');
    if (!palette) return;
    palette.innerHTML = '';
    for (const p of CONFIG.palette) {
      const b = document.createElement('button');
      b.className = 'paintWell';
      b.dataset.paint = p.id;
      b.style.background = p.hex;
      b.title = p.name;
      b.setAttribute('aria-label', p.name);
      b.addEventListener('click', () => {
        this.onPaintPick?.(p);
        this.selectPaint(p.id);
      });
      palette.appendChild(b);
    }
    this.selectPaint(CONFIG.palette[7].id);
  }

  selectPaint(id) {
    $$('.paintWell').forEach((b) => b.classList.toggle('active', b.dataset.paint === id));
  }

  _buildToolButtons() {
    $$('.toolBtn').forEach((b) => {
      b.addEventListener('click', () => {
        $$('.toolBtn').forEach((x) => x.classList.toggle('active', x === b));
        this.onToolPick?.(b.dataset.tool);
      });
    });
  }

  selectTool(tool) {
    $$('.toolBtn').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  }

  setBrush(size, pressure, load) {
    const sr = $('sizeRange');
    if (sr) sr.value = String(Math.round(size));
    const sv = $('sizeVal');
    if (sv) sv.textContent = String(Math.round(size));
    const pr = $('pressureRange');
    if (pr) pr.value = String(Math.round(pressure * 100));
    const pv = $('pressureVal');
    if (pv) pv.textContent = String(Math.round(pressure * 100));
    this.setLoad(load);
  }

  setLoad(load) {
    const bar = $('loadBar');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Math.round(load * 100)))}%`;
    const sl = $('studioLoad');
    if (sl) sl.textContent = `paint load ${Math.round(load * 100)}%`;
  }

  setCoords(x, y) {
    const el = $('studioCoords');
    if (el) el.textContent = `x ${Math.round(x)} · y ${Math.round(y)}`;
  }

  // ---------------------------------------------------------------- toasts ---
  toast(html, type = '') {
    const wrap = $('toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `miniToast ${type}`;
    el.innerHTML = html;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .3s';
      setTimeout(() => el.remove(), 320);
    }, 2800);
    this.toastCount++;
    if (this.toastCount > 4) {
      while (wrap.children.length > 4) wrap.firstElementChild.remove();
    }
  }

  globalToast(html, type = '') {
    const wrap = $('toastStack');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = html;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .3s';
      setTimeout(() => el.remove(), 320);
    }, 3600);
    while (wrap.children.length > 4) wrap.firstElementChild.remove();
  }

  // --------------------------------------------------------------- modals ----
  openModal(id) {
    this.closeModals(false);
    const m = $(id);
    if (!m) return;
    m.hidden = false;
    if (this.backdrop) this.backdrop.hidden = false;
  }

  closeModals(hideBackdrop = true) {
    $$('.modal').forEach((m) => (m.hidden = true));
    if (hideBackdrop && this.backdrop) this.backdrop.hidden = true;
  }

  isOpen(id) {
    const m = $(id);
    return m && !m.hidden;
  }

  openStudio(on) {
    const s = $('studioOverlay');
    if (s) s.hidden = !on;
  }

  // --------------------------------------------------------------- gallery ---
  setGallery(items, onOpen) {
    const grid = $('galleryGrid');
    const empty = $('galleryEmpty');
    if (!grid) return;
    grid.innerHTML = '';
    if (!items.length) {
      empty?.classList.add('show');
      return;
    }
    empty?.classList.remove('show');
    for (const item of items) {
      const b = document.createElement('button');
      b.className = 'galleryTile';
      b.type = 'button';
      const date = item.createdAt ? new Date(item.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      b.innerHTML = `<img src="${esc(item.url)}" alt="${esc(item.title)}" loading="lazy" />
        <div><b>${esc(item.title || 'Untitled')}</b><span>stage ${item.stage} · ${date} · ${item.score != null ? Math.round(item.score * 100) : '—'}/100</span></div>`;
      b.addEventListener('click', () => onOpen?.(item));
      grid.appendChild(b);
    }
  }

  setGrowthTimeline(url) {
    const img = $('growthTimeline');
    const empty = $('timelineEmpty');
    if (!img) return;
    if (url) {
      img.src = url;
      img.classList.add('show');
      empty?.classList.remove('show');
    } else {
      img.classList.remove('show');
      empty?.classList.add('show');
    }
  }

  setCritique(items, onCopy) {
    const board = $('critiqueBoard');
    if (!board) return;
    board.innerHTML = '';
    const sorted = items.slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    sorted.forEach((it, i) => {
      const d = document.createElement('div');
      d.className = 'critiqueCard';
      d.innerHTML = `<img src="${esc(it.url)}" alt="${esc(it.title)}" />
        <div><span class="rank">${i === 0 ? 'best in class' : `#${i + 1}`}</span><b>${esc(it.title)}</b><span>${Math.round((it.score ?? 0) * 100)}/100 · ${esc(it.author || 'classmate')}</span></div>`;
      board.appendChild(d);
    });
    const btn = $('btnCopyBest');
    if (btn) btn.onclick = () => onCopy?.(sorted[0]);
  }

  // ----------------------------------------------------------------- files ---
  showFiles(ckpts, outputs, h) {
    const cl = $('checkpointList');
    const ol = $('outputList');
    const cc = $('ckptCount');
    const oc = $('outputCount');
    if (cc) cc.textContent = String(ckpts.length);
    if (oc) oc.textContent = String(outputs.length);
    if (cl) {
      cl.innerHTML = '';
      if (!ckpts.length) cl.innerHTML = '<p class="fine">No checkpoints yet. Press Save or finish a stage.</p>';
      for (const f of ckpts) {
        const row = document.createElement('div');
        row.className = 'fileRow';
        const date = f.mtime ? new Date(f.mtime).toLocaleString() : '';
        const isLatest = f.name === 'latest.ckpt';
        row.innerHTML = `<div><b>${esc(f.name)}</b><span>${(f.size / 1024).toFixed(1)} KB · ${esc(date)}</span></div>
          <div class="fileActions">
            <button class="miniBtn" data-a="load">load</button>
            <button class="miniBtn" data-a="replay">replay</button>
            ${isLatest ? '' : '<button class="miniBtn danger" data-a="delete">delete</button>'}
          </div>`;
        row.querySelector('[data-a="load"]').onclick = () => h.onLoadCkpt?.(f.name);
        row.querySelector('[data-a="replay"]').onclick = () => h.onReplayCkpt?.(f.name);
        const del = row.querySelector('[data-a="delete"]');
        if (del) del.onclick = () => h.onDeleteCkpt?.(f.name);
        cl.appendChild(row);
      }
    }
    if (ol) {
      ol.innerHTML = '';
      if (!outputs.length) ol.innerHTML = '<p class="fine">No gallery outputs yet. Finish a painting.</p>';
      for (const f of outputs.slice(0, 80)) {
        const row = document.createElement('div');
        row.className = 'fileRow';
        const date = f.mtime ? new Date(f.mtime).toLocaleDateString() : '';
        row.innerHTML = `<div><b>${esc(f.name)}</b><span>${(f.size / 1024).toFixed(1)} KB · ${esc(date)}</span></div>
          <div class="fileActions">
            <button class="miniBtn" data-a="open">open</button>
            <button class="miniBtn" data-a="replay">replay</button>
            <button class="miniBtn danger" data-a="delete">delete</button>
          </div>`;
        row.querySelector('[data-a="open"]').onclick = () => h.onOpenOutput?.(f.name);
        row.querySelector('[data-a="replay"]').onclick = () => h.onReplayOutput?.(f.name);
        row.querySelector('[data-a="delete"]').onclick = () => h.onDeleteOutput?.(f.name);
        ol.appendChild(row);
      }
    }
  }

  // ---------------------------------------------------------------- report ---
  showReport(report, beforeURL, afterURL) {
    this.openModal('modalReport');
    const s = CONFIG.stages.find((x) => x.id === report.stage);
    $('reportTitle').textContent = `Stage ${report.stage} · ${s?.name || ''}`;
    const score = report.score == null ? null : Math.round(report.score * 100);
    $('reportScore').textContent = score == null ? '—' : String(score);
    $('reportRing').style.setProperty('--p', score ?? 0);
    $('reportVerdict').textContent = report.pass ? 'Passed. Signed and framed.' : 'Not yet — a happy accident in progress.';
    this.setMetricsDetailed(report.metrics || {});
    $('reportTeacherLine').textContent = report.teacher || 'Every mark is a brave little mark.';
    if (report.critic) {
      const box = $('criticLines');
      box.innerHTML = report.critic.map(([k, v]) => `
        <div class="criticLine"><span>${esc(k)}</span><i style="--v:${Math.round(v * 100)}%"></i><b>${Math.round(v * 100)}</b></div>`).join('');
    }
    if (beforeURL) this._drawURL($('reportBefore'), beforeURL);
    if (afterURL) this._drawURL($('reportAfter'), afterURL);
  }

  _drawURL(canvas, url) {
    if (!canvas || !url) return;
    const img = new Image();
    img.onload = () => {
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = url;
  }

  showBeforeAfter(beforeURL, afterURL) {
    if (beforeURL) this._drawURL($('beforeCanvas'), beforeURL);
    if (afterURL) this._drawURL($('afterCanvas'), afterURL);
  }

  // ---------------------------------------------------------------- viewer ---
  showViewer(item, handlers) {
    this.openModal('modalViewer');
    $('viewerTitle').textContent = item.title || 'Untitled';
    $('viewerKicker').textContent = `stage ${item.stage} · from the gallery`;
    $('viewerImage').src = item.url;
    const stats = [
      ['score', item.score != null ? `${Math.round(item.score * 100)}/100` : '—'],
      ['stage', `Stage ${item.stage}`],
      ['seed', String(item.seed ?? '—')],
      ['strokes', String(item.strokes ?? '—')],
      ['time', item.seconds ? `${item.seconds.toFixed(1)}s` : '—'],
      ['made', item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'],
      ['colours', (item.colors || []).slice(0, 6).join(' · ') || '—'],
    ];
    $('viewerStats').innerHTML = stats.map(([k, v]) => `<div class="statLine"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
    $('btnViewerTimelapse').onclick = () => handlers.onTimelapse?.(item);
    $('btnViewerDownload').onclick = () => handlers.onDownload?.(item);
    $('btnViewerLoad').onclick = () => handlers.onLoad?.(item);
    $('btnViewerDelete').onclick = () => handlers.onDelete?.(item);
  }

  // --------------------------------------------------------------- timelapse --
  openTimelapse(info = {}) {
    this.openModal('modalTimelapse');
    const el = $('timelapseInfo');
    if (el) el.textContent = `${info.strokes || 0} strokes`;
  }

  // ------------------------------------------------------------------ mixer ---
  openMixer(targets = [], onUse) {
    this.openModal('modalMix');
    const wells = $('mixWells');
    if (!wells) return;
    wells.innerHTML = '';
    const selected = [1, 7];
    let ratio = 0.5;
    const render = () => {
      const a = CONFIG.palette[selected[0]];
      const b = CONFIG.palette[selected[1]];
      const mixed = mixHexes([[a.hex, ratio], [b.hex, 1 - ratio]]);
      $('mixSwatch').style.background = mixed;
      $('mixHex').textContent = mixed.toUpperCase();
      $('mixRatioVal').textContent = `${Math.round(ratio * 100)} / ${100 - Math.round(ratio * 100)}`;
      $('mixHint').textContent = `${a.name} + ${b.name}`;
      this._mixValue = mixed;
    };
    CONFIG.palette.forEach((p, i) => {
      const b = document.createElement('button');
      b.style.background = p.hex;
      b.title = p.name;
      b.className = selected.includes(i) ? 'active' : '';
      b.addEventListener('click', () => {
        if (selected.includes(i)) return;
        selected[1] = i;
        $$('#mixWells button').forEach((x, j) => x.classList.toggle('active', selected.includes(j)));
        render();
      });
      wells.appendChild(b);
    });
    const slider = $('mixRatio');
    if (slider) {
      slider.value = '50';
      slider.oninput = () => {
        ratio = Number(slider.value) / 100;
        render();
      };
    }
    const tbox = $('mixTargets');
    if (tbox) {
      tbox.innerHTML = targets.map((t) => `<div class="mixTarget"><span style="background:${esc(t.color || t)}"></span>${esc(t.name || 'target')}</div>`).join('');
    }
    $('btnUseMix').onclick = () => {
      onUse?.(this._mixValue);
      this.closeModals();
    };
    render();
  }

  // ------------------------------------------------------------------ misc ---
  setModeChip(text) {
    const el = $('modeChip');
    if (el) el.textContent = text;
  }
  setCameraChip(text) {
    const el = $('cameraChip');
    if (el) el.textContent = text;
  }
  setCameraButtons(mode) {
    $$('.camChip').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
  }

  setThought(text, opts = {}) {
    const clean = String(text || '');
    const t = $('thoughtText');
    if (t) t.textContent = clean;
    const st = $('stageThought');
    if (st) st.textContent = clean;
    if (opts.stage) {
      const ms = $('mindStage');
      if (ms) ms.textContent = `stage ${opts.stage}`;
    }
    if (opts.meta) {
      const mm = $('mindMeta');
      if (mm) mm.textContent = opts.meta;
    }
    if (opts.confidence != null) {
      const c = Math.max(0, Math.min(1, opts.confidence));
      const bar = $('confidenceBar');
      if (bar) bar.style.width = `${Math.round(c * 100)}%`;
      const val = $('confidenceVal');
      if (val) val.textContent = String(Math.round(c * 100));
    }
    if (opts.prompt !== undefined) {
      const mp = $('mindPrompt');
      if (mp) mp.innerHTML = opts.prompt ? `prompt · <b>${esc(opts.prompt)}</b>` : 'no prompt yet';
    }
  }

  setBrain(info = {}) {
    const neurons = Number(info.neurons) || 720;
    const synapses = Number(info.synapses) || 19512;
    const activity = Math.max(0, Math.min(1, Number(info.activity) || 0));
    const spikes = Number(info.spikes) || 0;
    const el = $('brainStatus');
    if (el) {
      el.textContent = `${neurons} neurons \u00b7 ${synapses.toLocaleString()} synapses \u00b7 ${(activity * 100).toFixed(1)}% active \u00b7 ${spikes} spikes`;
    }
    const fill = $('brainFill');
    if (fill) fill.style.width = `${Math.max(4, Math.round(activity * 100))}%`;
  }

  setAutoStatus(text, live = false) {
    const el = $('autoStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('live', !!live);
  }

  setPromptHistory(items = [], { onUse, onOpen } = {}) {
    const box = $('promptHistory');
    if (!box) return;
    box.innerHTML = '';
    if (!items.length) {
      box.innerHTML = '<span class="emptyHistory">No prompts remembered yet. Type one above and press Auto-paint.</span>';
      return;
    }
    for (const it of items.slice(0, 12)) {
      const row = document.createElement('div');
      row.className = 'promptHistRow';
      row.innerHTML = `<div><div>${esc(it.prompt)}</div><b>best ${Math.round((it.bestScore || 0) * 100)}/100 · ${it.attempts || 0} attempts</b></div>
        <div style="display:flex;gap:3px"><button data-a="use">use</button>${it.bestGalleryId ? '<button data-a="open">best</button>' : ''}</div>`;
      row.querySelector('[data-a="use"]').onclick = () => onUse?.(it);
      const open = row.querySelector('[data-a="open"]');
      if (open) open.onclick = () => onOpen?.(it);
      box.appendChild(row);
    }
  }
  setTrainState(text) {
    const el = $('trainState');
    if (el) el.textContent = text;
  }
  setTrainNote(text) {
    const el = $('trainNote');
    if (el) el.textContent = text;
  }
  setMood(stage, score, passed) {
    const moods = [
      ['Mellow', 'a soft, painty day', 55],
      ['Curious', 'the brush is waking up', 64],
      ['Sunny', 'colours are making friends', 72],
      ['Playful', 'shapes are giggling', 78],
      ['Warm', 'the horizon is finding its place', 84],
      ['Radiant', 'a whole little world', 94],
    ];
    const m = moods[Math.max(0, Math.min(5, stage - 1))];
    const big = $('moodBig');
    if (big) big.textContent = m[0];
    const sub = $('moodSub');
    if (sub) sub.textContent = m[1];
    const bar = $('moodBar');
    if (bar) bar.style.width = `${m[2]}%`;
    const note = $('moodNote');
    if (note) note.textContent = passed ? 'the gallery wall is growing' : 'the window light is warm';
  }
  setSaveMode(text) {
    const el = $('filesMode');
    if (el) el.textContent = text;
  }
  setNextVisible(on) {
    const b = $('btnNext');
    if (b) b.hidden = !on;
  }
  setPaintingsCount(n) {
    const el = $('metaPaintings');
    if (el) el.textContent = String(n);
  }
  setRefName(name) {
    const el = $('refName');
    if (el) el.textContent = name || 'no reference yet';
  }
}
