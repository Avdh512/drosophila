import { N_N, N_SENS, N_LOCAL, N_DESC, EDGE_SRC, EDGE_DST, NEURON_INH } from './brain.js';
import { LEVELS } from './levels.js';

const $ = (id) => document.getElementById(id);
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');

function statusOf(f) {
  if (f.status === 'alumni') return { key: 'grad', text: 'alumni' };
  if (f.status === 'struggling') return { key: 'struggle', text: 'struggling' };
  return { key: 'learn', text: 'learning' };
}

export class UI {
  constructor(world) {
    this.world = world;
    this.el = {
      labels: $('labels'),
      learning: $('statLearning'),
      grad: $('statGrad'),
      speed: $('statSpeed'),
      btnSpeed: $('btnSpeed'),
      btnPause: $('btnPause'),
      btnBoard: $('btnBoard'),
      btnBoardClose: $('btnBoardClose'),
      board: $('board'),
      boardList: $('boardList'),
      detail: $('detail'),
      btnBack: $('btnBack'),
      dSwatch: $('dSwatch'),
      dName: $('dName'),
      dLevel: $('dLevel'),
      dStatus: $('dStatus'),
      dReturn: $('dReturn'),
      dGen: $('dGen'),
      dCatch: $('dCatch'),
      dBrain: $('dBrain'),
      dExam: $('dExam'),
      dSpikes: $('dSpikes'),
      dNote: $('dNote'),
      graph: $('graph'),
      brain: $('brain'),
      toasts: $('toasts'),
      hint: $('hintText'),
      boot: $('boot'),
    };
    this.labels = [];
    this.focused = -1;
    this.edgeLayer = this.buildEdgeLayer();
    this.toastTimer = null;
  }

  buildLabels(count) {
    this.el.labels.innerHTML = '';
    this.labels = [];
    for (let i = 0; i < count; i++) {
      const d = document.createElement('div');
      d.className = 'label hidden';
      d.innerHTML =
        '<div class="row"><span class="name"></span><span class="yr"></span></div>' +
        '<div class="bar"><i></i></div>' +
        '<div class="sub"><span class="st"><span class="dot"></span><span class="stt"></span></span><b class="meta"></b></div>';
      this.el.labels.appendChild(d);
      this.labels.push({
        root: d,
        name: d.querySelector('.name'),
        yr: d.querySelector('.yr'),
        bar: d.querySelector('.bar i'),
        dot: d.querySelector('.dot'),
        stt: d.querySelector('.stt'),
        meta: d.querySelector('.meta'),
        sig: '',
      });
    }
  }

  positionLabels(focused) {
    const w = this.world;
    for (let i = 0; i < this.labels.length; i++) {
      const L = this.labels[i];
      const a = w.arenas[i];
      const hidden = focused >= 0;
      if (hidden) {
        L.root.classList.add('hidden');
        continue;
      }
      const p = w.project(a.x, 0.62, a.z);
      const on = p.visible && p.y > 60 && p.y < window.innerHeight - 40;
      L.root.classList.toggle('hidden', !on);
      if (on) {
        L.root.style.left = `${p.x.toFixed(1)}px`;
        L.root.style.top = `${p.y.toFixed(1)}px`;
      }
    }
  }

  label(i, f) {
    const L = this.labels[i];
    if (!L) return;
    const lv = LEVELS[f.level] || LEVELS[0];
    const st = statusOf(f);
    const sig = `${f.name}|${f.level}|${f.gen}|${st.key}|${Math.round(f.catchRate * 100)}`;
    if (L.sig === sig) return;
    L.sig = sig;
    L.name.textContent = f.name;
    L.yr.textContent = lv.name;
    L.dot.className = `dot ${st.key === 'struggle' ? 'struggle' : st.key === 'grad' ? 'grad' : ''}`;
    L.stt.textContent = st.text;
    const pct = f.status === 'alumni' ? 100 : Math.min(100, Math.round(f.catchRate * 100));
    L.bar.style.width = `${pct}%`;
    L.bar.style.background =
      st.key === 'grad' ? 'var(--amber)' : st.key === 'struggle' ? 'var(--coral)' : 'var(--mint)';
    L.meta.textContent = `g${f.gen} · ${pct}%`;
  }

  setTop(learning, grads, speed) {
    this.el.learning.textContent = String(learning);
    this.el.grad.textContent = String(grads);
    this.el.speed.textContent = fmt(speed, 1);
  }

  open(f) {
    this.focused = f.id;
    this.el.detail.classList.add('open');
    this.el.detail.setAttribute('aria-hidden', 'false');
    this.el.dSwatch.style.background = f.color;
    this.el.dSwatch.style.color = f.color;
    this.el.dName.textContent = f.name;
    this.el.hint.textContent = 'drag to orbit · esc to go back';
  }

  close() {
    this.focused = -1;
    this.el.detail.classList.remove('open');
    this.el.detail.setAttribute('aria-hidden', 'true');
    this.el.hint.textContent = 'click a fly to open its world';
    this.lastDetail = '';
  }

  updateDetail(f, brain, spikeHz) {
    if (this.focused !== f.id) return;
    const lv = LEVELS[f.level] || LEVELS[0];
    const st = statusOf(f);
    this.el.dLevel.textContent = `${lv.name} · ${lv.place}`;
    this.el.dStatus.textContent = st.text;
    this.el.dStatus.className = `chip ${st.key === 'struggle' ? 'struggle' : st.key === 'grad' ? 'grad' : ''}`;
    this.el.dReturn.textContent = fmt(f.ret, 1);
    this.el.dGen.textContent = String(f.gen);
    this.el.dCatch.textContent = `${Math.round(f.catchRate * 100)}%`;
    this.el.dBrain.textContent = fmt(spikeHz, 0);
    this.el.dExam.textContent = f.status === 'alumni' ? 'graduated' : `exam ${f.examHits}/3`;
    let hz = 0;
    if (brain) {
      for (let i = 0; i < N_N; i++) hz += brain.rate[i];
      hz = (hz / N_N) * 60;
    }
    this.el.dSpikes.textContent = `${hz.toFixed(0)} Hz mean`;
    this.el.dNote.textContent =
      f.status === 'alumni'
        ? 'Alumni. A new freshman takes this desk shortly.'
        : f.status === 'struggling'
          ? 'Stuck: the spider keeps escaping. It is still training.'
          : 'Reaches a held-out spider three times in a row to graduate.';

    this.drawGraph(f.curve, f.color);
    this.drawBrain(brain, f.color);
  }

  resizeCanvas(c) {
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
    this.resizeCanvas(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);

    // grid
    g.strokeStyle = 'rgba(255,255,255,0.055)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (H * i) / 4;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }

    if (!curve || curve.length < 2) {
      g.fillStyle = 'rgba(255,255,255,0.28)';
      g.font = `${Math.round(H * 0.1)}px ui-monospace, monospace`;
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
    const xAt = (i) => (i / (n - 1)) * (W - 8) + 4;
    const yAt = (v) => H - 6 - ((v - lo) / (hi - lo)) * (H - 12);

    // zero line
    if (lo < 0 && hi > 0) {
      g.strokeStyle = 'rgba(255,255,255,0.14)';
      g.setLineDash([4, 5]);
      g.beginPath();
      g.moveTo(0, yAt(0));
      g.lineTo(W, yAt(0));
      g.stroke();
      g.setLineDash([]);
    }

    // area
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, hexA(color, 0.32));
    grad.addColorStop(1, hexA(color, 0.01));
    g.beginPath();
    g.moveTo(xAt(0), H);
    for (let i = 0; i < n; i++) g.lineTo(xAt(i), yAt(curve[i]));
    g.lineTo(xAt(n - 1), H);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    // line
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xAt(i);
      const y = yAt(curve[i]);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.5, W / 380);
    g.lineJoin = 'round';
    g.stroke();

    // head dot
    g.beginPath();
    g.arc(xAt(n - 1), yAt(curve[n - 1]), Math.max(2, W / 260), 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();

    // scale labels
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.font = `${Math.max(9, Math.round(H * 0.075))}px ui-monospace, monospace`;
    g.textAlign = 'left';
    g.fillText(fmt(hi - pad, 0), 4, 12);
    g.textAlign = 'right';
    g.fillText(`g${n}`, W - 6, 12);
  }

  buildEdgeLayer() {
    const W = 640;
    const H = 260;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const pos = this.nodePositions(W, H);
    g.strokeStyle = 'rgba(130,170,210,0.10)';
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
    for (let i = 0; i < N_SENS; i++) pos[i] = { x: 34, y: 30 + (i * (H - 60)) / (N_SENS - 1) };
    for (let i = 0; i < N_LOCAL; i++) {
      const col = i % 4;
      const row = (i / 4) | 0;
      pos[N_SENS + i] = { x: 190 + col * 62, y: 26 + (row * (H - 52)) / 7 };
    }
    for (let i = 0; i < N_DESC; i++) {
      pos[N_SENS + N_LOCAL + i] = { x: W - 34, y: 34 + (i * (H - 68)) / (N_DESC - 1) };
    }
    return pos;
  }

  drawBrain(brain, color) {
    const c = this.el.brain;
    if (!c) return;
    this.resizeCanvas(c);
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
      if (i < N_SENS) base = '#79e0c0';
      else if (i >= N_SENS + N_LOCAL) base = '#ffc46b';
      else base = NEURON_INH[i] ? '#ff8574' : '#8fb8ff';

      if (spike) {
        g.beginPath();
        g.arc(p.x, p.y, 9, 0, Math.PI * 2);
        g.fillStyle = hexA(base, 0.28);
        g.fill();
      }
      g.beginPath();
      g.arc(p.x, p.y, i < N_SENS || i >= N_SENS + N_LOCAL ? 5 : 4.4, 0, Math.PI * 2);
      g.fillStyle = hexA(base, 0.22 + rate * 0.78);
      g.fill();
      if (spike) {
        g.lineWidth = 1.4;
        g.strokeStyle = '#ffffff';
        g.stroke();
      }
    }

    g.font = `${Math.round(H * 0.055)}px ui-monospace, monospace`;
    g.fillStyle = 'rgba(255,255,255,0.38)';
    g.textAlign = 'left';
    g.fillText('senses', 14, 16);
    g.textAlign = 'center';
    g.fillText('local interneurons', W * 0.42, 16);
    g.textAlign = 'right';
    g.fillText('descending', W - 12, 16);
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
    }, 2600);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
  }

  setBoard(items) {
    const list = this.el.boardList;
    list.innerHTML = '';
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'nobody yet — the first exam pass lands here.';
      list.appendChild(li);
      return;
    }
    const shown = items.slice(-14);
    const hidden = items.length - shown.length;
    if (hidden > 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = `${hidden} earlier graduation${hidden === 1 ? '' : 's'}`;
      list.appendChild(li);
    }
    for (let i = 0; i < shown.length; i++) {
      const it = shown[i];
      const li = document.createElement('li');
      const when = new Date(it.at);
      const hh = String(when.getHours()).padStart(2, '0');
      const mm = String(when.getMinutes()).padStart(2, '0');
      li.innerHTML = `<span class="n">${String(hidden + i + 1).padStart(2, '0')}</span>
        <span class="who" style="color:${it.color}">${escapeHtml(it.name)}</span>
        <span class="what">${escapeHtml(it.levelName)}<br>${hh}:${mm} · g${it.gen}</span>`;
      list.appendChild(li);
    }
  }

  toggleBoard(open) {
    const isOpen = typeof open === 'boolean' ? open : !this.el.board.classList.contains('open');
    this.el.board.classList.toggle('open', isOpen);
    this.el.board.setAttribute('aria-hidden', String(!isOpen));
  }

  setBooted() {
    this.el.boot.classList.add('gone');
  }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
