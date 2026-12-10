// The real canvas: an offscreen 2D buffer that the brush actually paints into.
// It is the single source of truth for the 3D easel texture, the studio view,
// scoring, gallery PNGs and timelapse replays.

import { CONFIG } from '../../config.js';
import { mulberry32 } from '../../../flycore/rng.js';
import { mixHexes, hexToRgb, rgbToHex } from './color.js';

const PAPER = CONFIG.canvas.paper;

function makePaper(w, h, seed = 7) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const rng = mulberry32(seed);
  g.fillStyle = PAPER;
  g.fillRect(0, 0, w, h);

  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const n = (rng() - 0.5) * 8;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.9));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.7));
    }
  }
  g.putImageData(img, 0, 0);

  // Weave: fine horizontal + vertical threads.
  g.save();
  g.globalAlpha = 0.045;
  g.strokeStyle = '#6a5138';
  g.lineWidth = 1;
  for (let y = 0; y < h; y += 4) {
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(w, y + 0.5);
    g.stroke();
  }
  g.strokeStyle = '#ffffff';
  for (let x = 0; x < w; x += 4) {
    g.beginPath();
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, h);
    g.stroke();
  }
  g.restore();

  // Soft deckled vignette.
  const v = g.createRadialGradient(w * 0.5, h * 0.48, h * 0.25, w * 0.5, h * 0.5, h * 0.82);
  v.addColorStop(0, 'rgba(255,255,255,0)');
  v.addColorStop(1, 'rgba(105,78,44,0.12)');
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);

  // A hairline deckle edge.
  g.strokeStyle = 'rgba(126,98,61,0.18)';
  g.lineWidth = 2;
  g.strokeRect(7, 7, w - 14, h - 14);
  return c;
}

export class PaintEngine {
  constructor(width = CONFIG.canvas.width, height = CONFIG.canvas.height, seed = 7) {
    this.width = width;
    this.height = height;
    this.buffer = document.createElement('canvas');
    this.buffer.width = width;
    this.buffer.height = height;
    this.ctx = this.buffer.getContext('2d', { willReadFrequently: true });
    this.paper = makePaper(width, height, seed);
    this.ctx.drawImage(this.paper, 0, 0);

    // Coarse wetness + recent-colour grid. Sampling this is an array lookup,
    // not a getImageData() per dab — the difference is night and day on large
    // sky / water fills.
    this.wetScale = 0.125;
    this.wetW = Math.max(2, Math.round(width * this.wetScale));
    this.wetH = Math.max(2, Math.round(height * this.wetScale));
    this.wetGrid = new Uint8Array(this.wetW * this.wetH);
    this.colorGrid = new Array(this.wetW * this.wetH).fill(null);

    this.version = 0;
    this.seed = seed;
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.tool = 'round';
    this.color = '#315a9a';
    this.size = CONFIG.brush.defaultSize;
    this.pressure = CONFIG.brush.defaultPressure;
    this.opacity = CONFIG.brush.opacity;
    this.load = CONFIG.brush.loadMax;
    this.maxLoad = CONFIG.brush.loadMax;
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
    this.last = null;
    this.sx = 0;
    this.sy = 0;
    this.sp = 0;
    this.dist = 0;
    this.dirty = true;
    this.recording = true;
    this.stats = { dabs: 0, dips: 0, paintOut: 0, offCanvas: 0 };
    this.onPaintOut = null;
    this._lastMixPoint = -999;
    this._mixColor = this.color;
    this._strokeSnapshot = null;
    this._strokeIndex = 0;
    this._wetFadeAt = 0;
    // AI attempts use a fast line rasterizer (still real pixels on the same
    // canvas). Manual painting uses the full bristle engine below.
    this.fastMode = false;
  }

  reset(seed = this.seed) {
    this.seed = seed;
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.drawImage(this.paper, 0, 0);
    this.wetGrid.fill(0);
    this.colorGrid.fill(null);
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
    this.last = null;
    this.version++;
    this.dirty = true;
    this.stats = { dabs: 0, dips: 0, paintOut: 0, offCanvas: 0 };
  }

  setTool(tool) {
    this.tool = CONFIG.brush.tools[tool] ? tool : 'round';
    const t = CONFIG.brush.tools[this.tool];
    this.size = t.size;
    this.opacity = t.opacity;
  }

  setColor(hex) {
    this.color = hex;
    this._mixColor = hex;
  }

  dip() {
    this.load = this.maxLoad;
    this.stats.dips++;
    this.dirty = true;
    return this.load;
  }

  snapshot() {
    const img = this.ctx.getImageData(0, 0, this.width, this.height);
    this.undoStack.push({ img, strokes: this.strokes.slice() });
    if (this.undoStack.length > 8) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push({ img: this.ctx.getImageData(0, 0, this.width, this.height), strokes: this.strokes.slice() });
    this.ctx.putImageData(prev.img, 0, 0);
    this.strokes = prev.strokes;
    this.version++;
    this.dirty = true;
    return true;
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push({ img: this.ctx.getImageData(0, 0, this.width, this.height), strokes: this.strokes.slice() });
    this.ctx.putImageData(next.img, 0, 0);
    this.strokes = next.strokes;
    this.version++;
    this.dirty = true;
    return true;
  }

  clear(snapshot = true) {
    if (snapshot) this.snapshot();
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.drawImage(this.paper, 0, 0);
    this.wetGrid.fill(0);
    this.colorGrid.fill(null);
    this.strokes = [];
    this.version++;
    this.dirty = true;
  }

  beginStroke(x, y, pressure = this.pressure, opts = {}) {
    if (!this.fastMode && this._strokeSnapshot == null) this.snapshot();
    this._strokeIndex++;
    this.sx = x;
    this.sy = y;
    this.sp = pressure;
    this.last = { x, y };
    this.dist = 0;
    this.current = {
      id: `${Date.now().toString(36)}_${this._strokeIndex.toString(36)}`,
      tool: opts.tool || this.tool,
      color: opts.color || this.color,
      size: opts.size || this.size,
      opacity: opts.opacity ?? this.opacity,
      pressure,
      seed: opts.seed ?? Math.floor(this.rng() * 1e9),
      points: [[x / this.width, y / this.height, pressure]],
      loadStart: this.load,
      loadEnd: this.load,
      mix: opts.wetMix ?? CONFIG.brush.wetMix,
      startedAt: Date.now(),
    };
    if (this.fastMode) this._fastSegment(x, y, x + 0.01, y, 0, pressure);
    else this.dab(x, y, 0, pressure, 1);
    this.dirty = true;
  }

  _fastSegment(x0, y0, x1, y1, angle, pressure) {
    const s = this.current;
    if (!s) return;
    const ctx = this.ctx;
    const size = Math.max(1, (s.size || this.size) * (0.4 + 0.6 * pressure));
    const tool = s.tool || 'round';
    const alpha = Math.max(0.03, Math.min(1, (s.opacity ?? this.opacity) * (0.55 + 0.45 * pressure)));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = s.color || this.color;
    ctx.fillStyle = s.color || this.color;
    ctx.globalAlpha = alpha;
    if (tool === 'fan') {
      ctx.lineWidth = Math.max(0.8, size * 0.22);
      for (let i = -1; i <= 1; i++) {
        const off = i * size * 0.24;
        ctx.beginPath();
        ctx.moveTo(x0, y0 + off);
        ctx.lineTo(x1, y1 + off);
        ctx.stroke();
      }
    } else if (tool === 'flat') {
      ctx.lineWidth = size * 1.15;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    } else if (tool === 'knife') {
      ctx.lineWidth = size * 0.9;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.35;
      ctx.strokeStyle = '#fff8e8';
      ctx.lineWidth = Math.max(0.6, size * 0.1);
      ctx.beginPath();
      ctx.moveTo(x0, y0 - size * 0.2);
      ctx.lineTo(x1, y1 - size * 0.2);
      ctx.stroke();
    } else if (tool === 'sponge') {
      ctx.globalAlpha = alpha * 0.55;
      const n = 3;
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / (n + 1);
        ctx.beginPath();
        ctx.arc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, size * (0.18 + (i % 2) * 0.08), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.lineWidth = size * 0.82;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
    this._markWet(x1, y1, size * 0.55, s.color || this.color);
    this.stats.dabs++;
    this.dirty = true;
  }

  moveTo(x, y, pressure = this.pressure, opts = {}) {
    if (!this.current) return;
    const smoothing = opts.smoothing ?? CONFIG.brush.smoothing;
    if (this.fastMode) {
      this.sx = x;
      this.sy = y;
      this.sp = pressure;
    } else {
      this.sx += (x - this.sx) * (1 - smoothing);
      this.sy += (y - this.sy) * (1 - smoothing);
      this.sp += (pressure - this.sp) * 0.35;
    }
    const tx = this.sx;
    const ty = this.sy;
    const px = this.last.x;
    const py = this.last.y;
    const dx = tx - px;
    const dy = ty - py;
    const len = Math.hypot(dx, dy);
    if (len < 0.01) return;
    if (this.fastMode) {
      this._fastSegment(px, py, tx, ty, Math.atan2(dy, dx), this.sp);
      this.current.points.push([tx / this.width, ty / this.height, this.sp]);
      this.load = Math.max(0, this.load - len * CONFIG.brush.loadDrain * (0.45 + this.current.size / 70) * (0.6 + this.sp));
      this.dist += len;
      this.last = { x: tx, y: ty };
      this.dirty = true;
      if (this.load <= 0.001 && this.stats.paintOut === 0) {
        this.stats.paintOut++;
        this.onPaintOut?.();
      }
      return;
    }
    const spacing = Math.max(0.8, this.current.size * CONFIG.brush.spacing * 0.45);
    const steps = Math.max(1, Math.ceil(len / spacing));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ix = px + dx * t;
      const iy = py + dy * t;
      const p = this.sp;
      this.dab(ix, iy, Math.atan2(dy, dx), p, 1);
      this.current.points.push([ix / this.width, iy / this.height, p]);
      this.load = Math.max(0, this.load - (len / steps) * CONFIG.brush.loadDrain * (0.45 + this.current.size / 70) * (0.6 + p));
      if (this.load <= 0.001 && this.current && this.stats.paintOut === 0) {
        this.stats.paintOut++;
        this.onPaintOut?.();
      }
    }
    this.dist += len;
    this.last = { x: tx, y: ty };
    this.dirty = true;
  }

  endStroke() {
    if (!this.current) return null;
    this.current.loadEnd = this.load;
    this.current.endedAt = Date.now();
    this.current.distance = this.dist;
    if (this.current.points.length > 1) this.strokes.push(this.current);
    const done = this.current;
    this.current = null;
    this.last = null;
    this._strokeSnapshot = null;
    this.version++;
    this.dirty = true;
    return done;
  }

  // ------------------------------------------------------------- dab engine --
  _cell(x, y) {
    const wx = Math.max(0, Math.min(this.wetW - 1, (x * this.wetScale) | 0));
    const wy = Math.max(0, Math.min(this.wetH - 1, (y * this.wetScale) | 0));
    return wy * this.wetW + wx;
  }

  _sampleWet(x, y) {
    return this.wetGrid[this._cell(x, y)] / 255;
  }

  _sampleColor(x, y) {
    return this.colorGrid[this._cell(x, y)] || PAPER;
  }

  _markWet(x, y, radius, color) {
    const cx = x * this.wetScale;
    const cy = y * this.wetScale;
    const r = Math.max(0.6, radius * this.wetScale);
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.wetW - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.wetH - 1, Math.ceil(cy + r));
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - cx;
        const dy = yy - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const i = yy * this.wetW + xx;
        const add = Math.round(36 * (1 - Math.sqrt(d2) / (r + 0.001)));
        this.wetGrid[i] = Math.min(255, this.wetGrid[i] + add);
        this.colorGrid[i] = color;
      }
    }
  }

  _mixFor(x, y, base, wet) {
    const mix = wet * (this.current?.mix ?? CONFIG.brush.wetMix);
    if (mix < 0.02) return base;
    const dest = this._sampleColor(x, y);
    return mixHexes([
      [base, 1 - mix * 0.72],
      [dest, mix * 0.72],
    ]);
  }

  dab(x, y, angle, pressure, scale = 1) {
    if (x < -this.size || y < -this.size || x > this.width + this.size || y > this.height + this.size) {
      this.stats.offCanvas++;
      return;
    }
    const tool = this.current?.tool || this.tool;
    const size = (this.current?.size || this.size) * (0.35 + 0.65 * pressure) * scale;
    const load = Math.max(0, this.load);
    const dry = load < 0.08 ? Math.max(0.18, load / 0.08) : 1;
    const opacity = (this.current?.opacity ?? this.opacity) * dry;
    const base = this.current?.color || this.color;
    const wet = this._sampleWet(x, y);
    let color = base;
    if (wet > 0.015) {
      // Re-mix only every moment, not every 1px dab, for performance.
      this._lastMixPoint++;
      if (this._lastMixPoint % 3 === 0 || this._mixColor === base) {
        this._mixColor = this._mixFor(x, y, base, wet);
      }
      color = this._mixColor;
    }
    this._mixColor = color;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (tool === 'round') {
      const n = 5;
      for (let i = 0; i < n; i++) {
        const a = this.rng() * Math.PI * 2;
        const r = (this.rng() - 0.5) * size * 0.55;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        const rr = size * (0.26 + this.rng() * 0.22);
        const grd = ctx.createRadialGradient(px, py, rr * 0.1, px, py, rr);
        const rgb = hexToRgb(color);
        grd.addColorStop(0, `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * 0.34})`);
        grd.addColorStop(0.55, `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * 0.22})`);
        grd.addColorStop(1, `rgba(${rgb.r},${rgb.g},${rgb.b},0)`);
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.arc(px, py, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tool === 'flat') {
      ctx.translate(x, y);
      ctx.rotate(angle + 0.18);
      const w = size * 1.6;
      const hh = size * 0.52;
      for (let i = 0; i < 4; i++) {
        const off = (i - 1.5) * hh * 0.42;
        const rgb = hexToRgb(i % 2 ? color : mixHexes([[color, 0.86], ['#ffffff', 0.14]]));
        ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * (0.22 + i * 0.045)})`;
        ctx.fillRect(-w / 2 + this.rng() * 2, off - hh * 0.18, w, hh * 0.42);
      }
      const rgb = hexToRgb(color);
      ctx.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * 0.45})`;
      ctx.lineWidth = Math.max(1, size * 0.06);
      ctx.beginPath();
      ctx.moveTo(-w / 2, -hh * 0.5);
      ctx.lineTo(w / 2, -hh * 0.44);
      ctx.stroke();
    } else if (tool === 'fan') {
      ctx.translate(x, y);
      ctx.rotate(angle);
      const n = 9;
      const spread = 0.9 + this.rng() * 0.5;
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1) - 0.5) * spread;
        const len = size * (0.85 + this.rng() * 0.5);
        const rgb = hexToRgb(mixHexes([[color, 0.82 + this.rng() * 0.18], ['#ffffff', this.rng() * 0.12]]));
        ctx.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * (0.15 + this.rng() * 0.18)})`;
        ctx.lineWidth = Math.max(0.7, size * 0.045);
        ctx.beginPath();
        ctx.moveTo(-len * 0.5, t * size * 0.35);
        ctx.quadraticCurveTo(-len * 0.1, t * size * 0.7, len * 0.5, t * size * 0.95);
        ctx.stroke();
      }
    } else if (tool === 'knife') {
      ctx.translate(x, y);
      ctx.rotate(angle);
      const w = size * 1.8;
      const hh = size * 0.5;
      const rgb = hexToRgb(color);
      ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * 0.72})`;
      ctx.beginPath();
      ctx.moveTo(-w / 2, -hh * 0.5);
      ctx.lineTo(w / 2, -hh * 0.42 + this.rng() * hh * 0.1);
      ctx.lineTo(w / 2 - size * 0.1, hh * 0.5);
      ctx.lineTo(-w / 2 + size * 0.06, hh * 0.42);
      ctx.closePath();
      ctx.fill();
      const light = hexToRgb(mixHexes([[color, 0.55], ['#ffffff', 0.45]]));
      ctx.strokeStyle = `rgba(${light.r},${light.g},${light.b},${opacity * 0.55})`;
      ctx.lineWidth = Math.max(0.8, size * 0.035);
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 2, -hh * 0.5 + 1);
      ctx.lineTo(w / 2 - 2, -hh * 0.42);
      ctx.stroke();
      // little scraped ridges
      ctx.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * 0.35})`;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(-w * 0.2 + i * w * 0.2, -hh * 0.2);
        ctx.lineTo(-w * 0.1 + i * w * 0.2, hh * 0.3);
        ctx.stroke();
      }
    } else if (tool === 'sponge') {
      for (let i = 0; i < 14; i++) {
        const a = this.rng() * Math.PI * 2;
        const r = this.rng() * size * 0.85;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        const rr = size * (0.05 + this.rng() * 0.12);
        const rgb = hexToRgb(color);
        ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity * (0.12 + this.rng() * 0.22)})`;
        ctx.beginPath();
        ctx.arc(px, py, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    this._markWet(x, y, size * (tool === 'sponge' ? 0.8 : 0.6), color);
    this.stats.dabs++;
    this.dirty = true;
  }

  tick(dt = 1 / 60) {
    // Fade wetness slowly so yesterday's paint does not keep mixing forever.
    const now = performance.now();
    if (now - this._wetFadeAt < 450) return;
    this._wetFadeAt = now;
    for (let i = 0; i < this.wetGrid.length; i++) {
      if (this.wetGrid[i]) this.wetGrid[i] = Math.max(0, this.wetGrid[i] - 3);
    }
  }

  // --------------------------------------------------------------- replay ----
  applyPlan(plan, { clear = true, onStroke = null } = {}) {
    if (clear) this.clear(false);
    for (const s of plan.strokes || []) {
      this.setTool(s.tool || 'round');
      this.setColor(s.color || '#4a3528');
      this.beginStroke(s.points[0][0] * this.width, s.points[0][1] * this.height, s.points[0][2] ?? 0.6, {
        size: (s.size || 22) * (this.width / 1024),
        opacity: s.opacity ?? 0.85,
        wetMix: s.mix ?? CONFIG.brush.wetMix,
        seed: s.seed,
      });
      for (let i = 1; i < s.points.length; i++) {
        const p = s.points[i];
        this.moveTo(p[0] * this.width, p[1] * this.height, p[2] ?? 0.6);
      }
      const stroke = this.endStroke();
      onStroke?.(stroke, s);
    }
    this.version++;
    this.dirty = true;
  }

  // --------------------------------------------------------------- output ----
  toCanvas({ stylize = null } = {}) {
    if (!stylize || stylize === 'oil') {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.height;
      c.getContext('2d').drawImage(this.buffer, 0, 0);
      return c;
    }
    return stylizeCanvas(this.buffer, stylize);
  }

  toDataURL(type = 'image/png', quality = 0.94, opts = {}) {
    return this.toCanvas(opts).toDataURL(type, quality);
  }

  drawTo(ctx, x = 0, y = 0, w = this.width, h = this.height) {
    ctx.drawImage(this.buffer, x, y, w, h);
  }

  getMaskStats() {
    // Cheap paint coverage estimate from the wet history + stroke lengths.
    let dist = 0;
    for (const s of this.strokes) dist += s.distance || 0;
    return { distance: dist, strokes: this.strokes.length, dabs: this.stats.dabs };
  }

  paintEffect(s, record = true) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s.opacity ?? 1));
    if (s.tool === 'gradient') {
      let grd;
      if (s.dir === 'horizontal') grd = ctx.createLinearGradient((s.x0 ?? 0) * this.width, 0, (s.x1 ?? 1) * this.width, 0);
      else grd = ctx.createLinearGradient(0, (s.y0 ?? 0) * this.height, 0, (s.y1 ?? 1) * this.height);
      grd.addColorStop(0, s.color0 || s.color || '#fff');
      grd.addColorStop(1, s.color1 || s.color || '#000');
      ctx.fillStyle = grd;
      ctx.fillRect((s.x0 ?? 0) * this.width, (s.y0 ?? 0) * this.height, ((s.x1 ?? 1) - (s.x0 ?? 0)) * this.width, ((s.y1 ?? 1) - (s.y0 ?? 0)) * this.height);
    } else if (s.tool === 'glow') {
      const cx = (s.x ?? 0.5) * this.width;
      const cy = (s.y ?? 0.5) * this.height;
      const r = Math.max(1, (s.r ?? 0.2) * Math.min(this.width, this.height));
      const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grd.addColorStop(0, s.color0 || 'rgba(255,240,200,.5)');
      grd.addColorStop(0.55, s.color1 || 'rgba(255,230,180,.18)');
      grd.addColorStop(1, s.color2 || 'rgba(255,230,180,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    ctx.restore();
    if (record) {
      this.strokes.push({ ...s, id: `fx_${Date.now().toString(36)}`, distance: 0 });
    }
    this.version++;
    this.dirty = true;
  }

  addSignature() {
    const ctx = this.ctx;
    const x = this.width - 104;
    const y = this.height - 54;
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = '#3a2a20';
    ctx.fillStyle = '#3a2a20';
    ctx.lineWidth = 2;
    // Tiny six-foot fly print.
    for (let i = 0; i < 3; i++) {
      const a = i * 0.9 - 0.9;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * 3, y + Math.sin(a) * 3);
        ctx.lineTo(x + Math.cos(a) * (9 + i * 2), y + Math.sin(a) * (9 + i * 2) + s * 3);
        ctx.stroke();
      }
    }
    ctx.beginPath();
    ctx.ellipse(x, y, 4.2, 7, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'italic 13px "DM Sans", sans-serif';
    ctx.globalAlpha = 0.55;
    ctx.fillText('fly bob ross', x + 14, y + 6);
    ctx.restore();
    this.version++;
    this.dirty = true;
  }
}

export function stylizeCanvas(source, name) {
  const w = source.width;
  const h = source.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const g = out.getContext('2d');
  if (name === 'pixel') {
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(w / 8));
    small.height = Math.max(1, Math.round(h / 8));
    const sg = small.getContext('2d');
    sg.imageSmoothingEnabled = true;
    sg.drawImage(source, 0, 0, small.width, small.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(small, 0, 0, w, h);
    return out;
  }
  if (name === 'watercolor') {
    g.filter = 'blur(0.7px) saturate(0.92) brightness(1.03)';
    g.drawImage(source, 0, 0);
    g.filter = 'none';
    g.globalAlpha = 0.16;
    g.globalCompositeOperation = 'multiply';
    g.drawImage(source, 0, 0);
    const v = g.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, h * 0.8);
    v.addColorStop(0, 'rgba(255,255,255,0)');
    v.addColorStop(1, 'rgba(95,75,50,0.18)');
    g.fillStyle = v;
    g.globalAlpha = 1;
    g.fillRect(0, 0, w, h);
    return out;
  }
  if (name === 'impressionist') {
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(w / 3));
    small.height = Math.max(1, Math.round(h / 3));
    const sg = small.getContext('2d');
    sg.drawImage(source, 0, 0, small.width, small.height);
    g.imageSmoothingEnabled = true;
    g.filter = 'saturate(1.16) contrast(1.03)';
    g.drawImage(small, 0, 0, w, h);
    g.filter = 'none';
    g.globalAlpha = 0.22;
    g.drawImage(source, 0, 0);
    return out;
  }
  // oil: the default, slightly richer.
  g.filter = 'saturate(1.08) contrast(1.035)';
  g.drawImage(source, 0, 0);
  g.filter = 'none';
  g.globalAlpha = 0.1;
  g.globalCompositeOperation = 'overlay';
  g.drawImage(source, 0, 0);
  return out;
}
