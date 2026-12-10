// Sketchbook-grade colour helpers.
// Pure pigments use their declared sRGB values; mixtures are computed in an
// RYB-style HSV wheel (red → yellow → green → blue → violet), which gives the
// expected painter's results: yellow + blue = green, red + yellow = orange.
// Distance uses CIELAB ΔE76 so "close" matches what the eye sees.

export function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToRgb(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

export function hexToHsv(hex) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsv(r, g, b);
}

export function hexToLab(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const x = (lin[0] * 0.4124 + lin[1] * 0.3576 + lin[2] * 0.1805) / 0.95047;
  const y = lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722;
  const z = (lin[0] * 0.0193 + lin[1] * 0.1192 + lin[2] * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return { L: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)) };
}

export function deltaE(hexA, hexB) {
  const a = hexToLab(hexA);
  const b = hexToLab(hexB);
  return Math.sqrt((a.L - b.L) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2);
}

export function colorSimilarity(hexA, hexB) {
  // ΔE 0 → 1, ΔE ≈ 60+ → 0.
  return Math.max(0, Math.min(1, 1 - deltaE(hexA, hexB) / 60));
}

export function clampHex(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export function mixHexes(pairs) {
  let wsum = 0;
  let x = 0;
  let y = 0;
  let z = 0;
  let sx = 0;
  let sy = 0;
  for (const [hex, wRaw] of pairs) {
    const w = Math.max(0.0001, Number(wRaw) || 0);
    const { h, s, v } = hexToHsv(hex);
    const rad = (h * Math.PI) / 180;
    // Circular hue average, but bias toward the most saturated pigment so a
    // touch of blue in a lot of white stays a cool blue, not grey.
    const sat = Math.max(0.02, s);
    const ww = w * (0.35 + 0.65 * sat);
    x += Math.cos(rad) * ww;
    y += Math.sin(rad) * ww;
    z += v * w;
    sx += s * w;
    sy += w;
    wsum += ww;
  }
  if (!wsum) return '#808080';
  let h = (Math.atan2(y / wsum, x / wsum) * 180) / Math.PI;
  if (h < 0) h += 360;
  const s = Math.max(0, Math.min(1, sx / sy));
  let v = Math.max(0, Math.min(1, z / sy));
  // Pigment mixing loses a little brightness. White/black still behave.
  const chromatic = pairs.filter(([hex]) => {
    const q = hexToHsv(hex);
    return q.v > 0.12 && q.s > 0.12 && q.v < 0.93;
  }).length;
  if (chromatic > 1) v *= 0.9;
  return rgbToHex(hsvToRgb(h, s, v));
}

export function mixPigmentList(items) {
  return mixHexes(items.map((it) => [it.hex, it.amount]));
}

// Convert a target colour into a plausible pair of palette pigments and a
// starting ratio. Used as a friendly prior for the Stage 3 learner and for the
// manual "colour lab" hint. The learned policy still chooses the final ratio.
export function nearestPigments(targetHex, pigments) {
  const t = hexToHsv(targetHex);
  const chroma = pigments.filter((p) => {
    const q = hexToHsv(p.hex);
    return q.s > 0.16 && q.v > 0.12;
  });
  if (!chroma.length) return [pigments[0], pigments[0], 0.5];
  const score = (p) => {
    const q = hexToHsv(p.hex);
    let dh = Math.abs(q.h - t.h);
    dh = Math.min(dh, 360 - dh);
    return dh + Math.abs(q.s - t.s) * 80 + Math.abs(q.v - t.v) * 100;
  };
  const sorted = chroma.slice().sort((a, b) => score(a) - score(b));
  const a = sorted[0];
  const b = sorted[1] || sorted[0];
  const qa = hexToHsv(a.hex);
  const qb = hexToHsv(b.hex);
  let da = Math.abs(qa.h - t.h);
  da = Math.min(da, 360 - da);
  let db = Math.abs(qb.h - t.h);
  db = Math.min(db, 360 - db);
  const ratio = db / Math.max(0.0001, da + db);
  return [a, b, Math.max(0.08, Math.min(0.92, ratio))];
}

export function softenHex(hex, amount = 0.5, toward = '#f3ead8') {
  return mixHexes([
    [hex, 1 - amount],
    [toward, amount],
  ]);
}

export function darkenHex(hex, amount = 0.25) {
  const { h, s, v } = hexToHsv(hex);
  return rgbToHex(hsvToRgb(h, s, Math.max(0, v * (1 - amount))));
}

export function lightenHex(hex, amount = 0.25) {
  const { h, s, v } = hexToHsv(hex);
  return rgbToHex(hsvToRgb(h, s * (1 - amount * 0.55), Math.min(1, v + (1 - v) * amount)));
}
