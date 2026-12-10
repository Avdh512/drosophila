// Stroke recipe helpers shared by the planner, targets and the live animator.
// All coordinates are normalised 0..1. `size` is in reference pixels at 1024×768.

import { mixHexes, lightenHex, darkenHex } from './color.js';

export function pt(x, y, p = 0.62) {
  return [x, y, p];
}

export function addStroke(out, stroke) {
  if (!stroke || !stroke.points || stroke.points.length === 0) return;
  out.push({
    tool: 'round',
    color: '#4a3528',
    size: 20,
    opacity: 0.82,
    mix: 0.5,
    ...stroke,
  });
}

export function addLine(out, x0, y0, x1, y1, opts = {}) {
  const {
    color = '#4a3528',
    size = 20,
    opacity = 0.82,
    pressure = 0.6,
    tool = 'round',
    mix = 0.5,
    steps = null,
    jitter = 0,
    rng = Math.random,
    taper = false,
    wobble = 0,
  } = opts;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const n = steps ?? Math.max(2, Math.ceil(dist * 70));
  const pts = [];
  const nx = -(y1 - y0) / (dist || 1);
  const ny = (x1 - x0) / (dist || 1);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const j = jitter ? (rng() - 0.5) * jitter : 0;
    const w = wobble ? Math.sin(t * Math.PI * 2 + 1.3) * wobble : 0;
    const off = j + w;
    const p = taper ? pressure * (0.45 + 0.55 * Math.sin(Math.PI * t)) : pressure;
    pts.push(pt(x0 + (x1 - x0) * t + nx * off, y0 + (y1 - y0) * t + ny * off, p));
  }
  addStroke(out, { tool, color, size, opacity, mix, points: pts, pressure });
}

export function addCurve(out, points, opts = {}) {
  const {
    color = '#4a3528',
    size = 20,
    opacity = 0.82,
    pressure = 0.6,
    tool = 'round',
    mix = 0.5,
    jitter = 0,
    rng = Math.random,
    smooth = true,
  } = opts;
  const pts = [];
  const n = Math.max(3, Math.ceil((points.length - 1) * 24));
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * (points.length - 1);
    const i0 = Math.floor(t);
    const i1 = Math.min(points.length - 1, i0 + 1);
    const f = t - i0;
    let x;
    let y;
    if (smooth && i0 > 0 && i1 < points.length - 1) {
      const p0 = points[i0 - 1];
      const p1 = points[i0];
      const p2 = points[i0 + 1];
      const p3 = points[Math.min(points.length - 1, i0 + 2)];
      const f2 = f * f;
      const f3 = f2 * f;
      x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * f + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * f2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * f3);
      y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * f + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * f2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * f3);
    } else {
      x = points[i0][0] + (points[i1][0] - points[i0][0]) * f;
      y = points[i0][1] + (points[i1][1] - points[i0][1]) * f;
    }
    if (jitter) {
      x += (rng() - 0.5) * jitter;
      y += (rng() - 0.5) * jitter;
    }
    pts.push(pt(x, y, pressure));
  }
  addStroke(out, { tool, color, size, opacity, mix, points: pts, pressure });
}

export function addDot(out, x, y, r, opts = {}) {
  const {
    color = '#4a3528',
    opacity = 0.85,
    tool = 'round',
    rng = Math.random,
    pressure = 0.72,
    mix = 0.4,
  } = opts;
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const px = x + Math.cos(a) * r * 0.35;
    const py = y + Math.sin(a) * r * 0.35;
    addStroke(out, {
      tool,
      color,
      size: r * 2.4,
      opacity,
      mix,
      pressure,
      points: [pt(px, py, pressure), pt(px + r * 0.02, py + r * 0.02, pressure)],
    });
  }
}

export function polygonIntersections(poly, y) {
  const xs = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
      const t = (y - a[1]) / (b[1] - a[1]);
      xs.push(a[0] + (b[0] - a[0]) * t);
    }
  }
  return xs.sort((p, q) => p - q);
}

export function addFillPoly(out, poly, opts = {}) {
  const {
    color = '#8a6a4a',
    rows = 10,
    tool = 'flat',
    opacity = 0.8,
    sizeScale = 1.5,
    rng = Math.random,
    variation = 0.08,
    mix = 0.55,
    pressure = 0.65,
  } = opts;
  const ys = poly.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const step = (y1 - y0) / rows;
  for (let i = 0; i < rows; i++) {
    const y = y0 + step * (i + 0.5);
    const xs = polygonIntersections(poly, y);
    if (xs.length < 2) continue;
    const left = xs[0];
    const right = xs[xs.length - 1];
    if (right - left < 0.005) continue;
    const c = variation > 0
      ? mixHexes([[color, 1 - rng() * variation], [rng() > 0.5 ? '#ffffff' : '#2a1a12', rng() * variation]])
      : color;
    addLine(out, left + 0.004, y, right - 0.004, y, {
      color: c,
      size: Math.max(4, step * 768 * sizeScale),
      opacity,
      pressure: pressure * (0.75 + rng() * 0.35),
      tool,
      mix,
      steps: 2,
      jitter: 0.0015,
      rng,
    });
  }
}

export function addFillEllipse(out, cx, cy, rx, ry, opts = {}) {
  const poly = [];
  const n = opts.sides || 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    poly.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  addFillPoly(out, poly, opts);
}

export function addFillRect(out, x, y, w, h, opts = {}) {
  addFillPoly(out, [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ], opts);
}

export function addCloud(out, cx, cy, scale, opts = {}) {
  const {
    color = '#f7f2e6',
    shade = '#dfd8ca',
    rng = Math.random,
    opacity = 0.6,
    tool = 'fan',
  } = opts;
  const blobs = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < blobs; i++) {
    const t = (i / (blobs - 1) - 0.5) * 2;
    const bx = cx + t * scale * 0.8;
    const by = cy + Math.sin(t * 2.2) * scale * 0.14 + (rng() - 0.5) * scale * 0.1;
    const rx = scale * (0.2 + rng() * 0.18);
    const ry = rx * (0.55 + rng() * 0.25);
    addFillEllipse(out, bx, by, rx, ry, {
      color: i % 3 === 0 ? shade : color,
      rows: 3,
      tool,
      opacity: opacity * (0.55 + rng() * 0.5),
      sizeScale: 1.15,
      rng,
      variation: 0.05,
      mix: 0.35,
    });
  }
}

export function addMountain(out, cx, baseY, width, height, opts = {}) {
  const {
    color = '#6a7280',
    shade = '#4a5260',
    snow = null,
    rng = Math.random,
    jag = 0.35,
    rows = 14,
  } = opts;
  const left = cx - width / 2;
  const right = cx + width / 2;
  const peak = cx + (rng() - 0.5) * width * 0.18;
  const poly = [
    [left, baseY],
    [left + width * 0.16, baseY - height * 0.32],
    [left + width * 0.3, baseY - height * 0.55],
    [peak - width * 0.06, baseY - height * (0.84 + rng() * 0.12)],
    [peak + width * 0.04, baseY - height * 0.82],
    [right - width * 0.24, baseY - height * 0.48],
    [right - width * 0.1, baseY - height * 0.24],
    [right, baseY],
  ];
  // Add little ridges to the far side.
  for (let i = 0; i < 5; i++) {
    poly.splice(4 + i, 0, [
      peak + width * (0.08 + i * 0.06),
      baseY - height * (0.76 - i * 0.1) + (rng() - 0.5) * height * jag * 0.12,
    ]);
  }
  addFillPoly(out, poly, { color, rows: Math.max(6, Math.round(rows * 0.7)), tool: 'knife', opacity: 1, sizeScale: 2.5, rng, variation: 0.07, mix: 0.2 });
  // sunlit face
  addFillPoly(out, [
    [peak, baseY - height * 0.9],
    [peak + width * 0.07, baseY - height * 0.72],
    [peak + width * 0.16, baseY - height * 0.4],
    [peak + width * 0.06, baseY - height * 0.2],
    [peak + width * 0.02, baseY - height * 0.45],
  ], { color: lightenHex(color, 0.22), rows: 4, tool: 'knife', opacity: 0.42, sizeScale: 1.6, rng, variation: 0.06, mix: 0.3 });
  // shadow face
  addFillPoly(out, [
    [peak, baseY - height * 0.9],
    [peak - width * 0.08, baseY - height * 0.64],
    [peak - width * 0.16, baseY - height * 0.32],
    [peak - width * 0.05, baseY - height * 0.18],
    [peak - width * 0.015, baseY - height * 0.5],
  ], { color: shade, rows: 4, tool: 'knife', opacity: 0.38, sizeScale: 1.6, rng, variation: 0.06, mix: 0.3 });
  if (snow) {
    // A solid, slightly jagged snow cap. This is what reads as "mountain"
    // at gallery size; a handful of white streaks did not.
    addFillPoly(out, [
      [peak - width * 0.13, baseY - height * 0.6],
      [peak - width * 0.075, baseY - height * 0.76],
      [peak - width * 0.03, baseY - height * 0.9],
      [peak + width * 0.028, baseY - height * 0.88],
      [peak + width * 0.07, baseY - height * 0.74],
      [peak + width * 0.13, baseY - height * 0.58],
      [peak + width * 0.07, baseY - height * 0.62],
      [peak + width * 0.02, baseY - height * 0.56],
      [peak - width * 0.03, baseY - height * 0.63],
      [peak - width * 0.08, baseY - height * 0.57],
    ], {
      color: snow, rows: 4, tool: 'knife', opacity: 0.96, sizeScale: 2.1, rng, variation: 0.03, mix: 0.08,
    });
    // shadow folds in the snow
    for (let i = 0; i < 3; i++) {
      const t = (i + 1) / 4;
      addLine(out, peak - width * 0.08 + width * 0.16 * t, baseY - height * 0.86, peak - width * 0.04 + width * 0.11 * t, baseY - height * 0.58, {
        color: mixHexes([['#b9c5d6', .7], [snow, .3]],),
        size: 5 + rng() * 5, opacity: 0.4, tool: 'knife', pressure: 0.55, steps: 2, rng, mix: 0.15,
      });
    }
  }
  // A crisp ridge line.
  addLine(out, peak, baseY - height * 0.86, peak - width * 0.02, baseY - height * 0.12, {
    color: mixHexes([['#1f2630', .55], [shade, .45]]), size: 3 + width * 3, opacity: 0.35, tool: 'knife', pressure: 0.55, steps: 2, rng, mix: 0.1,
  });
}

export function addEvergreen(out, x, baseY, height, opts = {}) {
  const {
    color = '#2f4a32',
    dark = '#1f3324',
    snow = null,
    rng = Math.random,
    spread = 0.08,
    layers = 4,
  } = opts;
  // A solid, layered silhouette reads as an evergreen at both gallery size
  // and thumbnail size. Thin fan strokes alone looked like sticks.
  addLine(out, x, baseY, x, baseY - height * 0.2, {
    color: '#4a3122', size: Math.max(4, height * 90), opacity: 0.95, tool: 'flat', pressure: 0.7, steps: 2, rng, mix: 0.25,
  });
  const baseW = Math.max(0.008, height * (0.3 + spread * 1.2));
  for (let i = 0; i < layers; i++) {
    const t = layers <= 1 ? 0 : i / (layers - 1);
    const y = baseY - height * (0.06 + t * 0.72);
    const w = baseW * (1 - t * 0.58);
    const top = y - height * (0.24 + (1 - t) * 0.03);
    const c = mixHexes([[color, 0.88 - t * 0.08], [dark, 0.12 + t * 0.16]]);
    const poly = [
      [x - w, y],
      [x + w, y],
      [x + w * 0.18, top + height * 0.03],
      [x, top],
      [x - w * 0.42, top + height * 0.08],
    ];
    addFillPoly(out, poly, {
      color: c,
      rows: 5,
      tool: 'flat',
      opacity: 0.97,
      sizeScale: 1.9,
      rng,
      variation: 0.07,
      mix: 0.2,
    });
    // sunlit left edge
    addLine(out, x - w * 0.62, y - 0.002, x - w * 0.04, top + height * 0.02, {
      color: lightenHex(c, 0.22), size: Math.max(2, height * 55), opacity: 0.32, tool: 'flat', pressure: 0.5, steps: 2, rng, mix: 0.2,
    });
    if (snow) {
      addFillPoly(out, [
        [x - w * 0.72, y - 0.002],
        [x + w * 0.72, y - 0.002],
        [x + w * 0.14, y - height * 0.13],
        [x, y - height * 0.19],
        [x - w * 0.38, y - height * 0.12],
      ], {
        color: snow, rows: 2, tool: 'knife', opacity: 0.72, sizeScale: 1.3, rng, variation: 0.03, mix: 0.1,
      });
    }
  }
  addLine(out, x, baseY - height * 0.45, x, baseY - height * 1.0, {
    color: dark, size: Math.max(2, height * 45), opacity: 0.7, tool: 'flat', pressure: 0.55, steps: 2, rng, mix: 0.15,
  });
}

export function addBush(out, x, y, scale, opts = {}) {
  const { rng = Math.random, color = '#4f6a3a' } = opts;
  for (let i = 0; i < 6; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * scale;
    addLine(out, x + Math.cos(a) * r, y + Math.sin(a) * r, x + Math.cos(a + 0.5) * r * 1.2, y + Math.sin(a + 0.5) * r * 1.2, {
      color: mixHexes([[color, 0.85], ['#1f3324', 0.15]]),
      size: 7 + rng() * 8,
      opacity: 0.5,
      tool: 'sponge',
      pressure: 0.55,
      steps: 2,
      rng,
      mix: 0.3,
    });
  }
}

export function addCabin(out, x, baseY, scale, opts = {}) {
  const { rng = Math.random, snow = null } = opts;
  const w = scale;
  const h = scale * 0.55;
  // walls
  addFillRect(out, x - w / 2, baseY - h, w, h, {
    color: '#6f4a33',
    rows: 7,
    tool: 'flat',
    opacity: 0.9,
    sizeScale: 1.6,
    rng,
    variation: 0.16,
    mix: 0.35,
  });
  // roof
  addFillPoly(out, [
    [x - w * 0.62, baseY - h],
    [x, baseY - h - scale * 0.42],
    [x + w * 0.62, baseY - h],
    [x + w * 0.52, baseY - h + scale * 0.06],
    [x, baseY - h - scale * 0.28],
    [x - w * 0.52, baseY - h + scale * 0.06],
  ], { color: '#4a3228', rows: 6, tool: 'knife', opacity: 0.9, sizeScale: 1.3, rng, variation: 0.12, mix: 0.3 });
  if (snow) {
    addFillPoly(out, [
      [x - w * 0.6, baseY - h],
      [x, baseY - h - scale * 0.4],
      [x + w * 0.6, baseY - h],
      [x + w * 0.45, baseY - h - scale * 0.04],
      [x, baseY - h - scale * 0.3],
      [x - w * 0.45, baseY - h - scale * 0.04],
    ], { color: snow, rows: 4, tool: 'knife', opacity: 0.9, sizeScale: 1.4, rng, variation: 0.04, mix: 0.15 });
  }
  // door
  addFillRect(out, x - w * 0.09, baseY - h * 0.62, w * 0.18, h * 0.62, {
    color: '#3a2720',
    rows: 4,
    tool: 'flat',
    opacity: 0.95,
    sizeScale: 1.2,
    rng,
    variation: 0.08,
    mix: 0.2,
  });
  // warm window
  addFillRect(out, x + w * 0.16, baseY - h * 0.66, w * 0.18, h * 0.22, {
    color: '#f2b45c',
    rows: 3,
    tool: 'flat',
    opacity: 0.95,
    sizeScale: 1.1,
    rng,
    variation: 0.04,
    mix: 0.15,
  });
  addLine(out, x + w * 0.16, baseY - h * 0.55, x + w * 0.34, baseY - h * 0.55, {
    color: '#5a3a22', size: 3, opacity: 0.7, tool: 'flat', pressure: 0.6, steps: 1, rng,
  });
  // smoke
  for (let i = 0; i < 4; i++) {
    const t = i / 4;
    addLine(out, x - w * 0.16 + Math.sin(t * 4) * w * 0.05, baseY - h - scale * 0.42 - t * scale * 0.5, x - w * 0.12 + Math.sin(t * 5) * w * 0.08, baseY - h - scale * 0.5 - t * scale * 0.55, {
      color: 'rgba(240,236,225,0.7)',
      size: 10 + t * 14,
      opacity: 0.22,
      tool: 'fan',
      pressure: 0.4,
      steps: 2,
      rng,
      mix: 0.2,
    });
  }
}

export function addTree(out, x, baseY, height, opts = {}) {
  const { rng = Math.random, leaf = '#4f7a3a', trunk = '#5a3a28' } = opts;
  addLine(out, x, baseY, x + (rng() - 0.5) * height * 0.06, baseY - height * 0.55, {
    color: trunk,
    size: 9,
    opacity: 0.95,
    tool: 'flat',
    pressure: 0.75,
    steps: 3,
    rng,
    mix: 0.3,
  });
  for (let i = 0; i < 18; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * height * 0.28;
    addDot(out, x + Math.cos(a) * r, baseY - height * 0.62 + Math.sin(a) * r * 0.8, height * (0.08 + rng() * 0.06), {
      color: mixHexes([[leaf, 0.8], [rng() > 0.5 ? '#7fa85a' : '#2f4a32', 0.2]]),
      opacity: 0.55,
      rng,
      pressure: 0.6,
      tool: 'sponge',
      mix: 0.35,
    });
  }
}

export function addBirds(out, x, y, scale, opts = {}) {
  const { rng = Math.random, color = '#3a2a20' } = opts;
  for (let i = 0; i < 3; i++) {
    const bx = x + (rng() - 0.5) * scale * 2.4;
    const by = y + (rng() - 0.5) * scale * 0.7;
    const s = scale * (0.12 + rng() * 0.08);
    addCurve(out, [
      [bx - s, by],
      [bx - s * 0.45, by - s * 0.5],
      [bx, by - s * 0.1],
      [bx + s * 0.45, by - s * 0.5],
      [bx + s, by],
    ], { color, size: 2.5, opacity: 0.55, tool: 'round', pressure: 0.5, rng, mix: 0.2 });
  }
}

export function addSignatureStrokes(out, w = 1024, h = 768) {
  // A tiny painted fly footprint + initials, in the bottom-right corner.
  const x = 0.915;
  const y = 0.93;
  for (let i = 0; i < 3; i++) {
    const yy = y + (i - 1) * 0.012;
    addLine(out, x - 0.018, yy, x + 0.018, yy + (i - 1) * 0.004, {
      color: '#4a3528', size: 2.2, opacity: 0.5, tool: 'round', pressure: 0.4, steps: 1, mix: 0.1,
    });
  }
  addDot(out, x, y, 2.4, { color: '#4a3528', opacity: 0.55, pressure: 0.45 });
}

export { lightenHex, darkenHex };
