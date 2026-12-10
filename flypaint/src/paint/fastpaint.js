// Fast plan renderer for the training worker and for clean target previews.
// It uses the same normalised stroke recipes as the live brush engine.

import { CONFIG } from '../../config.js';

export function makeCanvas(w, h) {
  // In the worker there is no DOM, so OffscreenCanvas is the right choice.
  // In the page we deliberately use an HTMLCanvasElement so toDataURL() works
  // for targets, gallery images and the 3D CanvasTexture.
  if (typeof document === 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function renderPlanToCanvas(plan, w, h, opts = {}) {
  const { background = false, paper = CONFIG.canvas.paper, alpha = 1 } = opts;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  if (background) {
    g.fillStyle = paper;
    g.fillRect(0, 0, w, h);
  }
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const scale = w / 1024;
  for (const s of plan.strokes || []) {
    drawStroke(g, s, w, h, scale, alpha);
  }
  return c;
}

function drawStroke(g, s, w, h, scale, alpha) {
  const pts = s.points || [];
  const tool = s.tool || 'round';
  if (tool === 'gradient') {
    g.save();
    g.globalAlpha = (s.opacity ?? 1) * alpha;
    let grd;
    if (s.dir === 'horizontal') {
      grd = g.createLinearGradient((s.x0 ?? 0) * w, 0, (s.x1 ?? 1) * w, 0);
    } else {
      grd = g.createLinearGradient(0, (s.y0 ?? 0) * h, 0, (s.y1 ?? 1) * h);
    }
    grd.addColorStop(0, s.color0 || s.color || '#fff');
    grd.addColorStop(1, s.color1 || s.color || '#000');
    g.fillStyle = grd;
    if (s.dir === 'horizontal') g.fillRect((s.x0 ?? 0) * w, (s.y0 ?? 0) * h, ((s.x1 ?? 1) - (s.x0 ?? 0)) * w, ((s.y1 ?? 1) - (s.y0 ?? 0)) * h);
    else g.fillRect((s.x0 ?? 0) * w, (s.y0 ?? 0) * h, ((s.x1 ?? 1) - (s.x0 ?? 0)) * w, ((s.y1 ?? 1) - (s.y0 ?? 0)) * h);
    g.restore();
    return;
  }
  if (tool === 'glow') {
    g.save();
    const cx = (s.x ?? 0.5) * w;
    const cy = (s.y ?? 0.5) * h;
    const r = Math.max(1, (s.r ?? 0.2) * Math.min(w, h));
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grd.addColorStop(0, s.color0 || 'rgba(255,240,200,.5)');
    grd.addColorStop(0.55, s.color1 || 'rgba(255,230,180,.18)');
    grd.addColorStop(1, s.color2 || 'rgba(255,230,180,0)');
    g.globalAlpha = (s.opacity ?? 1) * alpha;
    g.fillStyle = grd;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
    g.restore();
    return;
  }
  if (!pts.length) return;
  const size = Math.max(0.8, (s.size || 20) * scale);
  const op = (s.opacity ?? 0.82) * alpha;
  const color = s.color || '#4a3528';
  const pressure = s.pressure ?? 0.6;
  const width = size * (0.45 + pressure * 0.75) * (tool === 'flat' ? 1.35 : tool === 'knife' ? 1.1 : tool === 'fan' ? 1 : 0.8);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.globalAlpha = Math.max(0, Math.min(1, op * (0.55 + pressure * 0.55)));

  if (tool === 'sponge') {
    // Small irregular dots along the path.
    let n = 0;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 8))) {
      const p = pts[i];
      const jitter = size * 0.5;
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + n * 0.7;
        const rr = (0.12 + ((n * 13) % 7) / 18) * width;
        g.beginPath();
        g.arc(p[0] * w + Math.cos(a) * jitter * 0.35, p[1] * h + Math.sin(a) * jitter * 0.35, rr, 0, Math.PI * 2);
        g.fill();
        n++;
      }
    }
    return;
  }

  if (tool === 'fan') {
    const bands = 5;
    for (let b = 0; b < bands; b++) {
      const off = (b / (bands - 1) - 0.5) * width * 1.4;
      g.lineWidth = Math.max(0.7, width * 0.28);
      g.globalAlpha = Math.max(0, Math.min(1, op * 0.45));
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const x = p[0] * w;
        const y = p[1] * h + off * Math.sin(i * 0.5 + b);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    return;
  }

  g.lineWidth = width;
  g.beginPath();
  if (pts.length === 1) {
    g.arc(pts[0][0] * w, pts[0][1] * h, width * 0.5, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.moveTo(pts[0][0] * w, pts[0][1] * h);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    g.lineTo(p[0] * w, p[1] * h);
  }
  g.stroke();

  if (tool === 'knife') {
    // A crisp sunlit ridge.
    g.globalAlpha = Math.max(0, Math.min(1, op * 0.35));
    g.strokeStyle = '#fff8e8';
    g.lineWidth = Math.max(0.6, width * 0.12);
    g.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const x = p[0] * w;
      const y = p[1] * h - width * 0.28;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
}

export function compositeOnPaper(source, w, h, paper = CONFIG.canvas.paper) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = paper;
  g.fillRect(0, 0, w, h);
  g.drawImage(source, 0, 0, w, h);
  return c;
}

export function rasterize(plan, w, h, opts = {}) {
  const c = renderPlanToCanvas(plan, w, h, opts);
  const g = c.getContext('2d');
  return g.getImageData(0, 0, w, h);
}
