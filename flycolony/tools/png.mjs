// flycolony/tools/png.mjs — dependency-free PNG writer + a small line chart.
// Node only (uses zlib). The browser draws its charts with canvas instead.
//
// Why: the brief asks for learning-curve PNGs under runs/<timestamp>/ and we do
// not want an npm dependency in a no-build repo.

import zlib from 'node:zlib';
import fs from 'node:fs/promises';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

export function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const COLORS = [
  [224, 163, 74], // honey
  [127, 174, 106], // leaf
  [127, 168, 200], // cool
  [194, 84, 63], // rust
  [169, 143, 196], // violet
  [242, 227, 200], // ink
];

class Raster {
  constructor(w, h, bg = [12, 10, 8, 255]) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      this.data[i * 4] = bg[0];
      this.data[i * 4 + 1] = bg[1];
      this.data[i * 4 + 2] = bg[2];
      this.data[i * 4 + 3] = 255;
    }
  }

  px(x, y, rgb, a = 1) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = ((y | 0) * this.w + (x | 0)) * 4;
    this.data[i] = this.data[i] * (1 - a) + rgb[0] * a;
    this.data[i + 1] = this.data[i + 1] * (1 - a) + rgb[1] * a;
    this.data[i + 2] = this.data[i + 2] * (1 - a) + rgb[2] * a;
  }

  rect(x, y, w, h, rgb, a = 1) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.px(xx, yy, rgb, a);
  }

  line(x0, y0, x1, y1, rgb, width = 2) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      for (let ox = 0; ox < width; ox++) for (let oy = 0; oy < width; oy++) this.px(x0 + ox, y0 + oy, rgb, 0.95);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
}

/**
 * Draw a multi-series chart. Each series is {label, values, color?}.
 * Series are normalised independently (the legend/report carries absolutes) so a
 * 0–400 population and a 0–80 energy curve can share one image.
 */
export function chartPNG(series, { width = 960, height = 420, title = '' } = {}) {
  const r = new Raster(width, height);
  const padL = 34, padR = 22, padT = 44, padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  // grid
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    r.line(padL, y, padL + plotW, y, [46, 39, 30], 1);
  }
  for (let i = 0; i <= 8; i++) {
    const x = padL + (plotW * i) / 8;
    r.line(x, padT, x, padT + plotH, [38, 32, 25], 1);
  }
  // title tick marks (procedural title bar instead of font text)
  r.rect(padL, 18, Math.min(plotW, 30 + title.length * 9), 5, [224, 163, 74], 0.85);
  if (!series.length) return encodePNG(width, height, r.data);
  const n = Math.max(...series.map((s) => s.values.length));
  series.forEach((s, si) => {
    const color = s.color || COLORS[si % COLORS.length];
    let min = Infinity, max = -Infinity;
    for (const v of s.values) { if (v < min) min = v; if (v > max) max = v; }
    if (!Number.isFinite(min)) return;
    if (max - min < 1e-9) { max = min + 1; }
    let px = null, py = null;
    for (let i = 0; i < s.values.length; i++) {
      const x = padL + (plotW * i) / Math.max(1, (s.values.length - 1 || 1));
      const y = padT + plotH - ((s.values[i] - min) / (max - min)) * plotH;
      if (px != null) r.line(px, py, x, y, color, 2);
      else r.px(x, y, color, 1);
      px = x; py = y;
    }
    // legend swatch
    const lx = padL + si * 118;
    r.rect(lx, height - 24, 10, 10, color, 1);
    r.rect(lx + 14, height - 22, Math.min(92, 8 + s.label.length * 7), 5, color, 0.35);
  });
  return encodePNG(width, height, r.data);
}

export async function writeChart(file, series, opts) {
  const buf = chartPNG(series, opts);
  await fs.writeFile(file, buf);
  return file;
}

/** Simple labelled SVG version (text is easy in SVG, hard in a hand-rolled raster). */
export function chartSVG(series, { width = 960, height = 420, title = 'Learning curves' } = {}) {
  const padL = 46, padR = 22, padT = 52, padB = 54;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const colors = ['#e0a34a', '#7fae6a', '#7fa8c8', '#c2543f', '#a98fc4', '#f2e3c8'];
  const lines = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push(`<rect width="100%" height="100%" fill="#0c0a08"/>`);
  lines.push(`<text x="${padL}" y="30" fill="#f2e3c8" font-family="Georgia,serif" font-size="19">${escapeXml(title)}</text>`);
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    lines.push(`<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="#2e271f"/>`);
  }
  series.forEach((s, si) => {
    const color = s.color || colors[si % colors.length];
    let min = Math.min(...s.values);
    let max = Math.max(...s.values);
    if (!Number.isFinite(min)) min = 0;
    if (max - min < 1e-9) max = min + 1;
    const pts = s.values.map((v, i) => {
      const x = padL + (plotW * i) / Math.max(1, s.values.length - 1);
      const y = padT + plotH - ((v - min) / (max - min)) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    lines.push(`<polyline fill="none" stroke="${color}" stroke-width="2.2" points="${pts}"/>`);
    const lx = padL + si * 150;
    lines.push(`<rect x="${lx}" y="${height - 28}" width="12" height="12" fill="${color}"/>`);
    lines.push(`<text x="${lx + 18}" y="${height - 17}" fill="#c8b79d" font-family="monospace" font-size="12">${escapeXml(s.label)}</text>`);
  });
  lines.push('</svg>');
  return lines.join('\n');
}

function escapeXml(s) {
  return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}
