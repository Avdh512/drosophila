import { N_N, N_SENS, N_LOCAL, EDGE_SRC, EDGE_DST, NEURON_INH } from './brain.js';
import { LEVELS } from './levels.js';

const $ = (id) => document.getElementById(id);
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const SHORT = { es: 'ES', pg: 'PG', cem: 'CEM', ars: 'ARS' };
const WIN_POINTS = 3;

export class UI {
  constructor(colors) {
    this.colors = colors;
    this.focused = -1;
    this.boardItems = [];
    this.edgeLayer = this.buildEdgeLayer();
    this.sparkSig = ['', '', '', ''];
    this.el = {
      scrim: $('scrim'),
      detail: $('detail'),
      board: $('board'),
      boardList: $('boardList'),
      dKick: $('dKick'),
      dName: $('dName'),
      dLevel: $('dLevel'),
      dAlgo: $('dAlgo'),
      dPips: $('dPips'),
      dPoints: $('dPoints'),
      dGen: $('dGen'),
      dCatch: $('dCatch'),
      dBrain: $('dBrain'),
      dExam: $('dExam'),
      dSpikes: $('dSpikes'),
      dNote: $('dNote'),
      graph: $('graph'),
      brain: $('brain'),
      toasts: $('toasts'),
      boot: $('boot'),
      winner: $('winner'),
      winMatch: $('winMatch'),
      winName: $('winName'),
      winSub: $('winSub'),
      winEsc: $('winEsc'),
      winCount: $('winCount'),
      escapes: $('escapes'),
      esc2: $('esc2'),
      stripMatch: $('stripMatch'),
      matchNo2: $('matchNo2'),
      chipMatch: $('chipMatch'),
      stageHint: $('stageHint'),
      eyeLabel: $('eyeLabel'),
    };
  }

  setTop(match, escapes, w0, w1, w2, w3) {
    this.el.matchNo2.textContent = String(match);
    this.el.stripMatch.textContent = String(match);
    this.el.chipMatch.textContent = `match ${match}`;
    this.el.escapes.textContent = String(escapes);
    this.el.esc2.textContent = String(escapes);
  }

  setRanks(sorted) {
    const ord = ['1st', '2nd', '3rd', '4th'];
    const list = document.getElementById('standingsList');
    if (list) list.innerHTML = '';
    for (let p = 0; p < sorted.length; p++) {
      const f = sorted[p];
      const plate = document.getElementById(`plate${f.id}rank`);
      if (plate) plate.textContent = ord[p];
      const badge = document.getElementById(`card${f.id}rank`);
      if (badge) badge.textContent = ord[p];
      if (list) {
        const li = document.createElement('li');
        li.innerHTML = `<b>${p + 1}</b><span class="sw" style="background:${this.colors[f.id]}"></span><span>${esc(f.name)}</span><em>${f.points || 0}</em>`;
        list.appendChild(li);
      }
    }
  }

  updateFly(i, f, rate) {
    const lv = LEVELS[f.level] || LEVELS[0];
    const short = SHORT[f.algo] || '—';
    const pct = `${Math.round(f.catchRate * 100)}%`;
    const st =
      f.status === 'alumni'
        ? { key: 'winner', text: 'alumni' }
        : f.status === 'struggling'
          ? { key: 'struggle', text: 'struggling' }
          : { key: '', text: 'learning' };

    $(`name${i}`).textContent = f.name;
    $(`year${i}`).textContent = `${lv.name} · ${short}`;
    $(`catch${i}`).textContent = String(f.points || 0);
    $(`sw${i}`).style.background = this.colors[i];
    $(`sw${i}`).style.color = this.colors[i];

    $(`card${i}sw`).style.background = this.colors[i];
    $(`card${i}name`).textContent = f.name;
    $(`card${i}algo`).textContent = short;
    $(`card${i}status`).textContent = st.text;
    $(`card${i}status`).className = `status ${st.key}`;
    $(`card${i}year`).textContent = lv.name;
    $(`card${i}gen`).textContent = `g${f.gen} · ${f.escapes || 0} esc`;
    $(`card${i}points`).textContent = String(f.points || 0);
    $(`card${i}catch`).textContent = pct;
    $(`card${i}ret`).textContent = fmt(f.ret, 1);
    $(`card${i}rate`).textContent = fmt(rate, 1);
    const plate = document.getElementById(`plate${i}pts`);
    if (plate) plate.textContent = String(f.points || 0);

    const pips = $(`card${i}pips`).children;
    for (let j = 0; j < pips.length; j++) {
      pips[j].className = j < (f.points || 0) ? 'on' : '';
    }
    this.drawSpark(i, f.curve, this.colors[i]);
  }

  setNextExam(n) {
    if (!this.el.nextExam) return;
    this.el.nextExam.textContent = Number.isFinite(n) ? `g${n}` : '—';
  }

  /* ---------------- sparkline ---------------- */

  drawSpark(i, curve, color) {
    const c = $(`spark${i}`);
    if (!c) return;
    const last = curve && curve.length ? curve[curve.length - 1] : 0;
    const sig = `${curve ? curve.length : 0}:${last}`;
    if (this.sparkSig[i] === sig) return;
    this.sparkSig[i] = sig;
    this.fit(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);

    if (!curve || curve.length < 2) {
      g.strokeStyle = 'rgba(234,226,204,0.1)';
      g.setLineDash([4, 6]);
      g.beginPath();
      g.moveTo(0, H * 0.7);
      g.lineTo(W, H * 0.7);
      g.stroke();
      return;
    }

    let lo = Infinity;
    let hi = -Infinity;
    for (const v of curve) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < 1) hi = lo + 1;
    const n = curve.length;
    const xAt = (k) => (k / (n - 1)) * (W - 2) + 1;
    const yAt = (v) => H - 4 - ((v - lo) / (hi - lo)) * (H - 10);

    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, hexA(color, 0.22));
    grad.addColorStop(1, hexA(color, 0));
    g.beginPath();
    g.moveTo(xAt(0), H);
    for (let k = 0; k < n; k++) g.lineTo(xAt(k), yAt(curve[k]));
    g.lineTo(xAt(n - 1), H);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    g.beginPath();
    for (let k = 0; k < n; k++) g.lineTo(xAt(k), yAt(curve[k]));
    g.strokeStyle = color;
    g.lineWidth = 1.4;
    g.stroke();

    g.beginPath();
    g.arc(xAt(n - 1), yAt(curve[n - 1]), 2.2, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  }

  /* ---------------- sheets ---------------- */

  openDetail(f) {
    this.focused = f.id;
    this.el.board.classList.remove('open');
    this.el.board.setAttribute('aria-hidden', 'true');
    this.el.detail.classList.add('open');
    this.el.detail.setAttribute('aria-hidden', 'false');
    this.el.scrim.hidden = false;
    this.el.dKick.textContent = `fly ${String(f.id + 1).padStart(2, '0')}`;
    this.el.dName.textContent = f.name;
    this.el.dAlgo.textContent = f.algoLabel;
    this.el.stageHint.innerHTML = 'back to the tray <span>←</span>';
    this.el.eyeLabel.textContent = 'wide field · 96°';
  }

  updateDetail(f, brain, spikeHz) {
    if (this.focused !== f.id) return;
    const lv = LEVELS[f.level] || LEVELS[0];
    this.el.dLevel.textContent = `${lv.name} · ${lv.place}`;
    this.el.dPoints.textContent = `${f.points || 0}/${WIN_POINTS}`;
    this.el.dGen.textContent = String(f.gen);
    this.el.dCatch.textContent = `${Math.round(f.catchRate * 100)}%`;
    this.el.dBrain.textContent = fmt(spikeHz, 0);
    this.el.dExam.textContent = f.status === 'alumni' ? 'alumni' : `exam ${f.examHits}/3 · g${f.untilExam ?? '—'}`;
    this.el.dNote.textContent =
      f.status === 'alumni'
        ? 'Graduated the school; still training at the hardest level.'
        : f.status === 'struggling'
          ? 'Stuck: the spider keeps escaping. It is still training.'
          : 'Reaches a held-out spider three times in a row to graduate.';

    const pips = this.el.dPips.children;
    for (let j = 0; j < pips.length; j++) pips[j].className = j < (f.points || 0) ? 'on' : '';

    let hz = 0;
    if (brain) {
      for (let i = 0; i < N_N; i++) hz += brain.rate[i];
      hz = (hz / N_N) * 60;
    }
    this.el.dSpikes.textContent = `${hz.toFixed(0)} Hz`;

    this.drawGraph(f.curve, this.colors[f.id]);
    this.drawBrain(brain);
  }

  closeSheets() {
    this.focused = -1;
    this.el.detail.classList.remove('open');
    this.el.detail.setAttribute('aria-hidden', 'true');
    this.el.board.classList.remove('open');
    this.el.board.setAttribute('aria-hidden', 'true');
    this.el.scrim.hidden = true;
    this.el.stageHint.innerHTML = 'click a fly <span>→</span>';
  }

  openBoard(items) {
    this.focused = -1;
    this.el.detail.classList.remove('open');
    this.el.detail.setAttribute('aria-hidden', 'true');
    this.setBoard(items);
    this.el.board.classList.add('open');
    this.el.board.setAttribute('aria-hidden', 'false');
    this.el.scrim.hidden = false;
  }

  toggleBoard(items) {
    if (this.el.board.classList.contains('open')) this.closeSheets();
    else this.openBoard(items);
  }

  setBoard(items) {
    this.boardItems = items;
    const list = this.el.boardList;
    list.innerHTML = '';
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'no matches yet — the first three-catch run lands here.';
      list.appendChild(li);
      return;
    }
    const shown = items.slice(-16);
    for (let i = shown.length - 1; i >= 0; i--) {
      const it = shown[i];
      const li = document.createElement('li');
      const when = new Date(it.at);
      const hh = String(when.getHours()).padStart(2, '0');
      const mm = String(when.getMinutes()).padStart(2, '0');
      li.innerHTML = `<span class="n">${String(it.match).padStart(2, '0')}</span>
        <span class="who" style="color:${it.color}">${esc(it.winner)}</span>
        <span class="what">${esc(it.score)} · ${it.escapes ?? 0} esc<br>${hh}:${mm}</span>`;
      list.appendChild(li);
    }
  }

  /* ---------------- winner ---------------- */

  showWinner(name, match, pts, second, color, escapes) {
    this.el.winMatch.textContent = String(match);
    this.el.winName.textContent = name;
    this.el.winName.style.color = color;
    this.el.winSub.textContent = `${pts} catches to ${second}`;
    this.el.winEsc.textContent = String(escapes);
    this.el.winner.hidden = false;
  }

  hideWinner() {
    this.el.winner.hidden = true;
  }

  setCountdown(n) {
    this.el.winCount.textContent = String(n);
  }

  /* ---------------- graph / brain ---------------- */

  fit(c) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  }

  drawGraph(curve, color) {
    const c = this.el.graph;
    if (!c) return;
    this.fit(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);

    g.strokeStyle = 'rgba(234,226,204,0.06)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (H * i) / 4;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }

    if (!curve || curve.length < 2) {
      g.fillStyle = 'rgba(234,226,204,0.28)';
      g.font = `${Math.round(H * 0.09)}px "DM Mono", monospace`;
      g.textAlign = 'center';
      g.fillText('waiting for the first generations…', W / 2, H / 2);
      return;
    }

    let lo = Infinity;
    let hi = -Infinity;
    for (const v of curve) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < 1) hi = lo + 1;
    const pad = (hi - lo) * 0.15;
    lo -= pad;
    hi += pad;
    const n = curve.length;
    const xAt = (k) => (k / (n - 1)) * (W - 8) + 4;
    const yAt = (v) => H - 8 - ((v - lo) / (hi - lo)) * (H - 16);

    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, hexA(color, 0.26));
    grad.addColorStop(1, hexA(color, 0));
    g.beginPath();
    g.moveTo(xAt(0), H);
    for (let k = 0; k < n; k++) g.lineTo(xAt(k), yAt(curve[k]));
    g.lineTo(xAt(n - 1), H);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    g.beginPath();
    for (let k = 0; k < n; k++) g.lineTo(xAt(k), yAt(curve[k]));
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.4, W / 380);
    g.lineJoin = 'round';
    g.stroke();

    g.beginPath();
    g.arc(xAt(n - 1), yAt(curve[n - 1]), 2.4, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();

    g.fillStyle = 'rgba(234,226,204,0.32)';
    g.font = `${Math.max(9, Math.round(H * 0.065))}px "DM Mono", monospace`;
    g.textAlign = 'left';
    g.fillText(fmt(hi - pad, 0), 6, 14);
    g.textAlign = 'right';
    g.fillText(`g${n}`, W - 8, 14);
  }

  buildEdgeLayer() {
    const W = 640;
    const H = 250;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const pos = this.nodePositions(W, H);
    g.strokeStyle = 'rgba(180,205,185,0.11)';
    g.lineWidth = 0.7;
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
    for (let i = 0; i < N_SENS; i++) pos[i] = { x: 34, y: 28 + (i * (H - 56)) / (N_SENS - 1) };
    for (let i = 0; i < N_LOCAL; i++) {
      const col = i % 4;
      const row = (i / 4) | 0;
      pos[N_SENS + i] = { x: 190 + col * 62, y: 24 + (row * (H - 48)) / 7 };
    }
    for (let i = 0; i < 8; i++) {
      pos[N_SENS + N_LOCAL + i] = { x: W - 34, y: 32 + (i * (H - 64)) / 7 };
    }
    return pos;
  }

  drawBrain(brain) {
    const c = this.el.brain;
    if (!c) return;
    this.fit(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    g.drawImage(this.edgeLayer, 0, 0, W, H);

    const pos = this.nodePositions(W, H);
    if (!brain) return;

    for (let i = 0; i < N_N; i++) {
      const p = pos[i];
      const rate = Math.min(1, brain.rate[i] * 1.3);
      const spike = brain.spike[i];
      let base;
      if (i < N_SENS) base = '#9dbb95';
      else if (i >= N_SENS + N_LOCAL) base = '#d9bd7f';
      else base = NEURON_INH[i] ? '#e0705a' : '#6f9fe0';

      if (spike) {
        g.beginPath();
        g.arc(p.x, p.y, 9, 0, Math.PI * 2);
        g.fillStyle = hexA(base, 0.26);
        g.fill();
      }
      g.beginPath();
      g.arc(p.x, p.y, i < N_SENS || i >= N_SENS + N_LOCAL ? 4.8 : 4.2, 0, Math.PI * 2);
      g.fillStyle = hexA(base, 0.2 + rate * 0.8);
      g.fill();
      if (spike) {
        g.lineWidth = 1.3;
        g.strokeStyle = 'rgba(255,255,255,0.8)';
        g.stroke();
      }
    }

    g.font = `${Math.round(H * 0.052)}px "DM Mono", monospace`;
    g.fillStyle = 'rgba(234,226,204,0.36)';
    g.textAlign = 'left';
    g.fillText('senses', 12, 16);
    g.textAlign = 'center';
    g.fillText('local interneurons', W * 0.42, 16);
    g.textAlign = 'right';
    g.fillText('descending', W - 10, 16);
  }

  toast(html) {
    const d = document.createElement('div');
    d.className = 'toast';
    d.innerHTML = html;
    this.el.toasts.appendChild(d);
    setTimeout(() => {
      d.style.transition = 'opacity .4s, transform .4s';
      d.style.opacity = '0';
      d.style.transform = 'translateY(6px)';
      setTimeout(() => d.remove(), 450);
    }, 2800);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
  }

  setBooted() {
    this.el.boot.classList.add('gone');
  }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
