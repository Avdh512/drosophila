// Prompt → scene planner.
//
// The stage-6 landscape plan always paints the same mountain/lake/cabin
// recipe (it only moves a handful of style knobs). Prompt mode needs more than
// that: "desert canyon" and "beach at sunset" should not come out as the same
// snowy mountain. This module reads the prompt, picks a scene archetype, a
// time of day and a palette, then builds a stroke plan from the shared stroke
// helpers. Everything is deterministic from (prompt, seed) so a paused
// auto-paint loop can be rebuilt exactly after a reload.

import {
  addLine,
  addCurve,
  addDot,
  addFillPoly,
  addFillEllipse,
  addFillRect,
  addCloud,
  addMountain,
  addEvergreen,
  addBush,
  addCabin,
  addTree,
  addBirds,
  addSignatureStrokes,
} from '../paint/strokes.js';
import { mixHexes, lightenHex, darkenHex, softenHex } from '../paint/color.js';
import { mulberry32, clamp, lerp } from '../../../flycore/rng.js';
import { knobsFromStyle } from './planner.js';

const BASE = {
  mountain: {
    skyTop: '#6f97bd', skyLow: '#bfd2d9', sun: '#ffe6b8', cloud: '#fff8ea',
    cloudShade: '#e2d6c3', far: '#8a91a2', rock: '#6b7180', rockShade: '#444b5a',
    waterTop: '#2c5666', waterLow: '#7fa6ae', land: '#5b6a3c', landDark: '#3b4a2c',
    tree: '#24422e', treeDark: '#16261a', flower: '#d9b45c',
  },
  forest: {
    skyTop: '#7fa3b8', skyLow: '#d9dfd0', sun: '#f6e4b2', cloud: '#f7f4e6',
    cloudShade: '#dfe0cf', far: '#7f9185', rock: '#7b8484', rockShade: '#4e5854',
    waterTop: '#3f6b63', waterLow: '#93b6a4', land: '#4a6238', landDark: '#2e4228',
    tree: '#2a4a30', treeDark: '#16291c', flower: '#c9d08a',
  },
  desert: {
    skyTop: '#c1785d', skyLow: '#f6cf94', sun: '#ffe1a1', cloud: '#f7e3cb',
    cloudShade: '#e3c3a2', far: '#b07a62', rock: '#b5643f', rockShade: '#7c3f2c',
    waterTop: '#8f6d52', waterLow: '#d9b98b', land: '#c99a5e', landDark: '#996a42',
    tree: '#6f7c4a', treeDark: '#45502f', flower: '#e0a35c',
  },
  coast: {
    skyTop: '#5f8fb5', skyLow: '#ecdcbf', sun: '#ffe9b8', cloud: '#fdf6e6',
    cloudShade: '#dfd6c0', far: '#8798a8', rock: '#7d7f74', rockShade: '#4f534d',
    waterTop: '#245a6d', waterLow: '#8fc0c6', land: '#9d9a6c', landDark: '#6c6c48',
    tree: '#35563e', treeDark: '#1c3226', flower: '#e2c174',
  },
  meadow: {
    skyTop: '#84a9c9', skyLow: '#f0e2b8', sun: '#ffe8b2', cloud: '#fff9ec',
    cloudShade: '#e4d9bf', far: '#9aa984', rock: '#93937f', rockShade: '#5d6054',
    waterTop: '#5b8790', waterLow: '#a9c6bd', land: '#728c46', landDark: '#46602f',
    tree: '#3d6234', treeDark: '#22391f', flower: '#e8b7c4',
  },
  town: {
    skyTop: '#6c8aa8', skyLow: '#e7d3b4', sun: '#ffe3ac', cloud: '#f9f1e1',
    cloudShade: '#ded3bd', far: '#8e8f93', rock: '#8a8177', rockShade: '#564f48',
    waterTop: '#3c5f6c', waterLow: '#87a8ae', land: '#6c7348', landDark: '#454c2f',
    tree: '#3c5636', treeDark: '#213222', flower: '#d9a95e',
  },
};

const NIGHT = {
  skyTop: '#1b2340', skyLow: '#4d5273', sun: '#eef2ff', cloud: '#737a96',
  cloudShade: '#565d78',
};

function inferScene(text) {
  if (/desert|dune|canyon|mesa|sahara|sand|arizona|utah|badlands/.test(text)) return 'desert';
  if (/sea|ocean|beach|coast|shore|wave|harbour|harbor|island|lighthouse|bay|sail/.test(text)) return 'coast';
  if (/forest|woods|woodland|jungle|pine|redwood|thicket/.test(text)) return 'forest';
  if (/meadow|field|flower|garden|spring|poppy|lavender|tulip|farm|hill/.test(text)) return 'meadow';
  if (/city|town|skyline|street|village|rooftop/.test(text)) return 'town';
  return 'mountain';
}

function readPrompt(text) {
  const t = String(text || '').toLowerCase();
  return {
    scene: inferScene(t),
    night: /night|moon|star|midnight|galaxy|aurora|evening/.test(t),
    sunset: /sunset|sunrise|dusk|dawn|golden|warm|autumn|evening/.test(t),
    snow: /snow|winter|frost|alps|ice|glacier/.test(t),
    autumn: /autumn|fall|harvest|october/.test(t),
    fog: /fog|mist|haze|rain|storm|cloudy/.test(t),
    lake: /lake|water|river|pond|reflection|stream/.test(t),
    cabin: /cabin|house|hut|cottage|home|lodge/.test(t),
    trees: /tree|forest|wood|pine|evergreen/.test(t),
    flowers: /flower|poppy|lavender|tulip|garden|bloom/.test(t),
    boat: /boat|sail|ship|harbour|harbor/.test(t),
    sun: /sun|sunset|sunrise|dawn|dusk|golden/.test(t),
  };
}

function paletteFor(scene, mods) {
  const p = { ...BASE[scene] };
  if (mods.night) {
    Object.assign(p, NIGHT);
    p.waterTop = darkenHex(p.waterTop, 0.45);
    p.waterLow = darkenHex(p.waterLow, 0.35);
    p.land = darkenHex(p.land, 0.5);
    p.landDark = darkenHex(p.landDark, 0.3);
    p.tree = darkenHex(p.tree, 0.4);
    p.treeDark = darkenHex(p.treeDark, 0.3);
    p.rock = darkenHex(p.rock, 0.4);
    p.rockShade = darkenHex(p.rockShade, 0.25);
  } else if (mods.sunset) {
    p.skyTop = mixHexes([[p.skyTop, 0.45], ['#8b6b91', 0.3], ['#c98a76', 0.25]]);
    p.skyLow = mixHexes([[p.skyLow, 0.4], ['#f4b877', 0.6]]);
    p.sun = '#ffd08a';
    p.cloud = mixHexes([[p.cloud, 0.55], ['#ffe0b6', 0.45]]);
    p.cloudShade = mixHexes([[p.cloudShade, 0.6], ['#d8a887', 0.4]]);
  }
  if (mods.snow) {
    p.skyTop = mixHexes([[p.skyTop, 0.6], ['#9fb8cf', 0.4]]);
    p.skyLow = mixHexes([[p.skyLow, 0.5], ['#e6edf2', 0.5]]);
    p.land = mixHexes([[p.land, 0.55], ['#dfe6e6', 0.45]]);
    p.landDark = mixHexes([[p.landDark, 0.7], ['#9fb0af', 0.3]]);
  }
  if (mods.autumn) {
    p.tree = mixHexes([['#8a5a2e', 0.55], [p.tree, 0.45]]);
    p.treeDark = mixHexes([['#5a3a20', 0.6], [p.treeDark, 0.4]]);
    p.land = mixHexes([[p.land, 0.5], ['#c39a52', 0.5]]);
    p.flower = '#e2a24a';
  }
  if (mods.fog) {
    const veil = '#d9dad2';
    for (const key of ['skyLow', 'far', 'rock', 'rockShade', 'land', 'landDark', 'tree', 'treeDark', 'waterLow']) {
      p[key] = softenHex(p[key], 0.28, veil);
    }
  }
  return p;
}

// ------------------------------------------------------------------ helpers --
function skyWash(strokes, p, horizon, rng, mods, k) {
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: 0, y1: horizon + 0.012,
    color0: p.skyTop, color1: p.skyLow, opacity: 1,
  });
  const sunX = 0.14 + k.warmth * 0.2 + rng() * 0.1;
  const sunY = (mods.sunset ? 0.3 : 0.11) + rng() * 0.1;
  strokes.push({
    tool: 'glow', x: sunX, y: sunY, r: mods.night ? 0.07 : 0.11 + rng() * 0.03,
    color0: mods.night ? 'rgba(226,232,255,.42)' : mods.sunset ? 'rgba(255,214,150,.55)' : 'rgba(255,241,204,.45)',
    color1: 'rgba(255,228,176,.10)',
    color2: 'rgba(255,225,170,0)',
    opacity: 0.75,
  });
  if (mods.night) {
    for (let i = 0; i < 26; i++) {
      addDot(strokes, rng(), rng() * Math.max(0.2, horizon - 0.1), 1 + rng() * 1.8, {
        color: rng() > 0.8 ? '#ffe9b0' : '#eef2ff', opacity: 0.35 + rng() * 0.4, rng,
      });
    }
  }
  const rows = 6;
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const y = 0.02 + (horizon - 0.04) * t;
    const color = mixHexes([[p.skyTop, 1 - t], [p.skyLow, t], [i % 2 ? '#ffffff' : '#2f3f6a', 0.05]]);
    addLine(strokes, 0.005, y, 0.995, y + (rng() - 0.5) * 0.002, {
      color, size: Math.max(30, ((horizon - 0.04) / rows) * 768 * 2.4),
      opacity: 0.13, tool: 'flat', pressure: 0.55, steps: 2, jitter: 0.002, rng, mix: 0.35,
    });
  }
  const cloudCount = mods.scene === 'desert' ? Math.round(k.clouds * 1.5) : Math.round(1 + k.clouds * 2);
  for (let i = 0; i < Math.min(3, cloudCount); i++) {
    const cx = 0.1 + rng() * 0.8;
    const cy = 0.07 + rng() * Math.max(0.04, horizon - 0.17);
    const scale = 0.05 + rng() * (mods.scene === 'desert' ? 0.04 : 0.07);
    addCloud(strokes, cx, cy, scale, {
      color: p.cloud, shade: p.cloudShade, rng,
      opacity: 0.45 + rng() * 0.2, tool: i % 2 ? 'fan' : 'round',
    });
  }
  return { sunX, sunY };
}

function treeLine(strokes, p, y, count, rng, opts = {}) {
  for (let i = 0; i < count; i++) {
    const x = 0.02 + (i / Math.max(1, count - 1)) * 0.96 + (rng() - 0.5) * 0.05;
    const h = (opts.h || 0.05) + rng() * (opts.vary || 0.05);
    addEvergreen(strokes, x, y + rng() * 0.012, h, {
      color: mixHexes([[p.tree, 0.7], [p.skyLow, 0.3]]),
      dark: p.treeDark, rng, spread: 0.05, layers: 2,
    });
  }
}

function addMesa(strokes, x, baseY, w, h, p, rng) {
  addFillPoly(strokes, [
    [x - w * 0.5, baseY],
    [x - w * 0.46, baseY - h * 0.55],
    [x - w * 0.36, baseY - h * 0.96],
    [x - w * 0.08, baseY - h * 0.99],
    [x + w * 0.18, baseY - h * 0.97],
    [x + w * 0.4, baseY - h * 0.52],
    [x + w * 0.5, baseY],
  ], { color: p.rock, rows: 18, tool: 'knife', opacity: 1, sizeScale: 1.5, rng, variation: 0.07, mix: 0.18 });
  addLine(strokes, x - w * 0.38, baseY - h * 0.94, x + w * 0.2, baseY - h * 0.9, {
    color: lightenHex(p.rock, 0.24), size: Math.max(3, h * 60), opacity: 0.45, tool: 'flat', pressure: 0.55, steps: 2, rng, mix: 0.2,
  });
  for (let i = 0; i < 4; i++) {
    const t = 0.22 + i * 0.18;
    addLine(strokes, x - w * (0.42 - t * 0.1), baseY - h * t, x + w * (0.4 - t * 0.1), baseY - h * t + 0.004, {
      color: mixHexes([[p.rockShade, 0.5], [p.rock, 0.5]]),
      size: 2 + rng() * 4, opacity: 0.3, tool: 'knife', pressure: 0.45, steps: 2, rng, mix: 0.15,
    });
  }
}

function addDune(strokes, x, baseY, rx, ry, p, rng) {
  addFillEllipse(strokes, x, baseY + ry * 0.55, rx, ry, {
    color: mixHexes([[p.land, 0.7], [p.landDark, 0.3]]), rows: 12, tool: 'flat',
    opacity: 0.96, sizeScale: 1.6, rng, variation: 0.08, mix: 0.3,
  });
  addLine(strokes, x - rx * 0.7, baseY - ry * 0.05, x + rx * 0.55, baseY - ry * 0.14, {
    color: lightenHex(p.land, 0.22), size: Math.max(3, ry * 70), opacity: 0.35, tool: 'flat', pressure: 0.5, steps: 2, rng, mix: 0.2,
  });
}

function addCactus(strokes, x, baseY, h, p, rng) {
  const green = mixHexes([['#5f7a43', 0.8], [p.tree, 0.2]]);
  addLine(strokes, x, baseY, x, baseY - h, { color: green, size: Math.max(5, h * 80), opacity: 0.95, tool: 'flat', pressure: 0.7, steps: 3, rng, mix: 0.2 });
  addLine(strokes, x, baseY - h * 0.45, x - h * 0.3, baseY - h * 0.45, { color: green, size: Math.max(4, h * 55), opacity: 0.9, tool: 'round', pressure: 0.6, steps: 2, rng, mix: 0.2 });
  addLine(strokes, x - h * 0.3, baseY - h * 0.45, x - h * 0.3, baseY - h * 0.72, { color: green, size: Math.max(4, h * 55), opacity: 0.9, tool: 'round', pressure: 0.6, steps: 2, rng, mix: 0.2 });
  addLine(strokes, x, baseY - h * 0.6, x + h * 0.26, baseY - h * 0.6, { color: green, size: Math.max(4, h * 48), opacity: 0.85, tool: 'round', pressure: 0.6, steps: 2, rng, mix: 0.2 });
  addLine(strokes, x + h * 0.26, baseY - h * 0.6, x + h * 0.26, baseY - h * 0.82, { color: green, size: Math.max(4, h * 48), opacity: 0.85, tool: 'round', pressure: 0.6, steps: 2, rng, mix: 0.2 });
}

function addBoat(strokes, x, y, s, p, rng) {
  addFillPoly(strokes, [
    [x - s, y], [x + s, y], [x + s * 0.6, y + s * 0.28], [x - s * 0.6, y + s * 0.28],
  ], { color: '#5a3f2c', rows: 4, tool: 'knife', opacity: 0.95, sizeScale: 1.4, rng, variation: 0.06, mix: 0.2 });
  addLine(strokes, x, y, x, y - s * 1.9, { color: '#3f2c20', size: 3.4, opacity: 0.9, tool: 'round', pressure: 0.6, steps: 2, rng, mix: 0.1 });
  addFillPoly(strokes, [
    [x + 0.004, y - s * 1.86], [x + s * 0.82, y - s * 0.22], [x + 0.004, y - s * 0.22],
  ], { color: mixHexes([['#f7efe0', 0.85], [p.skyLow, 0.15]]), rows: 5, tool: 'flat', opacity: 0.92, sizeScale: 1.2, rng, variation: 0.05, mix: 0.25 });
  addFillPoly(strokes, [
    [x - 0.004, y - s * 1.72], [x - s * 0.62, y - s * 0.26], [x - 0.004, y - s * 0.26],
  ], { color: mixHexes([['#e9dcc6', 0.8], [p.rockShade, 0.2]]), rows: 4, tool: 'fan', opacity: 0.85, sizeScale: 1.1, rng, variation: 0.05, mix: 0.25 });
  addLine(strokes, x - s * 1.15, y + s * 0.32, x + s * 1.15, y + s * 0.32, {
    color: lightenHex(p.waterLow, 0.2), size: 4, opacity: 0.35, tool: 'flat', pressure: 0.45, steps: 2, rng, mix: 0.2,
  });
}

function addWindowGrid(strokes, x, y, w, h, cols, rows, color, rng, opacity = 0.9) {
  const cw = w / cols;
  const ch = h / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      addFillRect(strokes, x + i * cw + cw * 0.22, y + j * ch + ch * 0.22, cw * 0.56, ch * 0.5, {
        color, rows: 1, tool: 'flat', opacity, sizeScale: 0.9, rng, variation: 0.04, mix: 0.1,
      });
    }
  }
}

// --------------------------------------------------------------- archetypes --
function paintMountain(strokes, p, k, rng, mods, horizon) {
  const base = horizon + 0.01;
  for (let r = 1; r >= 0; r--) {
    const depth = r;
    const w = 0.44 + rng() * 0.5;
    const h = (0.1 + 0.24 * k.mountain) * (1 - depth * 0.4) * (0.8 + rng() * 0.35);
    const cx = 0.16 + rng() * 0.68;
    addMountain(strokes, cx, base + depth * 0.01, w, h, {
      color: mixHexes([[p.rock, 0.7 - depth * 0.15], [p.far, 0.3 + depth * 0.15]]),
      shade: p.rockShade,
      snow: k.snow > 0.3 || mods.snow ? mixHexes([['#f8f1e2', 0.92], [p.skyLow, 0.08]]) : null,
      rng, jag: k.jag, rows: 8,
    });
  }
  const waterTop = horizon + 0.012;
  const waterBottom = clamp(horizon + 0.16 + k.lake * 0.22, waterTop + 0.1, 0.86);
  if (waterBottom > waterTop + 0.04) {
    strokes.push({
      tool: 'gradient', x0: 0, x1: 1, y0: waterTop, y1: waterBottom,
      color0: p.waterTop, color1: p.waterLow, opacity: 1,
    });
    for (let i = 0; i < 5; i++) {
      const y = lerp(waterTop, waterBottom, i / 4);
      addLine(strokes, 0.01, y, 0.99, y + (rng() - 0.5) * 0.004, {
        color: mixHexes([[p.waterLow, 0.45], [p.waterTop, 0.55]]),
        size: Math.max(12, ((waterBottom - waterTop) / 5) * 768 * 1.6),
        opacity: 0.16, tool: 'flat', pressure: 0.55, steps: 2, jitter: 0.002, rng, mix: 0.35,
      });
    }
    addLine(strokes, 0.01, waterTop + 0.004, 0.99, waterTop + 0.004, {
      color: 'rgba(255,234,196,.5)', size: 9, opacity: 0.3, tool: 'flat', pressure: 0.45, steps: 2, rng, mix: 0.1,
    });
    for (let i = 0; i < 4; i++) {
      const x = 0.14 + rng() * 0.72;
      const y0 = waterTop + rng() * (waterBottom - waterTop) * 0.4;
      addLine(strokes, x, y0, x + (rng() - 0.5) * 0.02, y0 + 0.05 + rng() * 0.12, {
        color: mixHexes([['#d6b18e', 0.3], [p.waterLow, 0.5], ['#e9d9c4', 0.2]]),
        size: 6 + rng() * 9, opacity: 0.2, tool: 'fan', pressure: 0.42, steps: 3, rng, mix: 0.5,
      });
    }
    treeLine(strokes, p, waterBottom + 0.005, 2 + Math.round(k.trees * 3), rng, { h: 0.035, vary: 0.06 });
  }
  const bankTop = clamp(waterBottom + 0.01, 0.58, 0.92);
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: bankTop, y1: 1,
    color0: mixHexes([[p.land, 0.75], [p.flower, 0.25]]), color1: p.landDark, opacity: 1,
  });
  addFillPoly(strokes, [
    [0, bankTop], [0.25, bankTop - 0.012], [0.5, bankTop + 0.008], [0.75, bankTop - 0.01], [1, bankTop], [1, 1.01], [0, 1.01],
  ], { color: mixHexes([[p.land, 0.65], [p.landDark, 0.35]]), rows: 6, tool: 'flat', opacity: 0.36, sizeScale: 1.3, rng, variation: 0.18, mix: 0.55 });
  for (let i = 0; i < 12; i++) {
    const x = rng();
    const y = bankTop + rng() * (1 - bankTop);
    addLine(strokes, x, y, x + (rng() - 0.5) * 0.012, y - 0.012 - rng() * 0.02, {
      color: mixHexes([[p.land, 0.7], [rng() > 0.6 ? p.flower : p.landDark, 0.3]]),
      size: 2 + rng() * 3, opacity: 0.42, tool: 'round', pressure: 0.5, steps: 2, rng, mix: 0.3,
    });
  }
  const treeCount = 2;
  for (let i = 0; i < treeCount; i++) {
    const left = i % 2 === 0;
    const x = left ? 0.04 + rng() * 0.18 : 0.78 + rng() * 0.18;
    addEvergreen(strokes, x, bankTop + 0.01 + rng() * 0.04, (0.17 + rng() * 0.12) * k.treeH * 1.2, {
      color: p.tree, dark: p.treeDark,
      snow: (mods.snow || k.snow > 0.55) ? '#f4ecdc' : null, rng, spread: 0.08, layers: 4,
    });
  }
  if (k.cabin > 0.3 || /cabin|house|hut|cottage|lodge/.test(mods.text || '')) {
    const x = 0.58 + rng() * 0.14;
    const scale = 0.12 + rng() * 0.04;
    addCabin(strokes, x, bankTop + 0.07, scale, { snow: mods.snow ? '#f4ecdc' : null, rng });
    strokes.push({
      tool: 'glow', x: x + scale * 0.24, y: bankTop + 0.07 - scale * 0.18, r: 0.045,
      color0: 'rgba(255,190,92,.5)', color1: 'rgba(255,190,92,.14)', color2: 'rgba(255,190,92,0)', opacity: 0.85,
    });
    addCurve(strokes, [[x, bankTop + 0.08], [x - 0.02, bankTop + 0.13], [x - 0.04, 0.97]], {
      color: '#8c6a48', size: 8, opacity: 0.5, tool: 'knife', pressure: 0.55, rng, mix: 0.4,
    });
  }
  addBush(strokes, 0.1 + rng() * 0.8, bankTop + 0.05 + rng() * 0.08, 0.02 + rng() * 0.025, { rng, color: mixHexes([[p.land, 0.7], [p.landDark, 0.3]]) });
  return { bankTop };
}

function paintForest(strokes, p, k, rng, mods, horizon) {
  // Layered, misty tree walls instead of a mountain range.
  const mist = mixHexes([[p.skyLow, 0.7], ['#ffffff', 0.3]]);
  for (let band = 0; band < 3; band++) {
    const y = horizon - 0.06 + band * 0.05;
    const count = 10 + band * 4;
    for (let i = 0; i < count; i++) {
      const x = rng();
      const h = (0.05 + rng() * 0.05) * (1 + band * 0.5);
      addEvergreen(strokes, x, y + rng() * 0.02, h, {
        color: mixHexes([[p.tree, 0.4 + band * 0.15], [mist, 0.6 - band * 0.18]]),
        dark: p.treeDark, rng, spread: 0.045, layers: 2,
      });
    }
    addLine(strokes, 0, y + 0.03, 1, y + 0.03, {
      color: 'rgba(240,242,236,.28)', size: 26 + band * 8, opacity: 0.18, tool: 'flat', pressure: 0.4, steps: 2, rng, mix: 0.4,
    });
  }
  const floor = clamp(horizon + 0.18, 0.6, 0.82);
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: floor - 0.04, y1: 1,
    color0: mixHexes([[p.land, 0.7], [p.landDark, 0.3]]), color1: p.landDark, opacity: 1,
  });
  for (let i = 0; i < 8; i++) {
    const x = rng();
    const y = floor + rng() * (1 - floor);
    addLine(strokes, x, y, x + (rng() - 0.5) * 0.01, y - 0.01 - rng() * 0.02, {
      color: mixHexes([[p.land, 0.6], [p.flower, 0.4]]), size: 2 + rng() * 3, opacity: 0.4, tool: 'round', pressure: 0.5, steps: 2, rng, mix: 0.3,
    });
  }
  for (let i = 0; i < 3; i++) {
    const x = 0.12 + i * 0.34 + rng() * 0.1;
    addEvergreen(strokes, x, floor + 0.08 + rng() * 0.08, 0.24 + rng() * 0.16, {
      color: p.tree, dark: p.treeDark, snow: mods.snow ? '#eef2ec' : null, rng, spread: 0.09, layers: 4,
    });
  }
  addTree(strokes, 0.72 + rng() * 0.16, floor + 0.18, 0.3 + rng() * 0.12, {
    rng, leaf: mixHexes([[p.tree, 0.6], [p.flower, 0.4]]), trunk: '#4a3325',
  });
  // A light shaft between the trunks.
  strokes.push({
    tool: 'glow', x: 0.3 + rng() * 0.4, y: horizon + 0.05, r: 0.16,
    color0: 'rgba(255,240,196,.3)', color1: 'rgba(255,240,196,.08)', color2: 'rgba(255,240,196,0)', opacity: 0.6,
  });
  return { bankTop: floor };
}

function paintDesert(strokes, p, k, rng, mods, horizon) {
  const base = clamp(horizon + 0.05, 0.55, 0.72);
  // Two mesas, far then near.
  addMesa(strokes, 0.22 + rng() * 0.14, base, 0.26 + rng() * 0.12, 0.14 + rng() * 0.08, { ...p, rock: mixHexes([[p.rock, 0.55], [p.far, 0.45]]) }, rng);
  addMesa(strokes, 0.68 + rng() * 0.16, base + 0.01, 0.32 + rng() * 0.14, 0.18 + rng() * 0.1, p, rng);
  // Sand sea.
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: base, y1: 1,
    color0: mixHexes([[p.land, 0.75], [p.flower, 0.25]]), color1: p.landDark, opacity: 1,
  });
  for (let i = 0; i < 3; i++) {
    addDune(strokes, 0.1 + i * 0.38 + rng() * 0.1, base + 0.04 + i * 0.09, 0.34 + rng() * 0.16, 0.05 + rng() * 0.04, p, rng);
  }
  for (let i = 0; i < 4; i++) {
    addCactus(strokes, 0.12 + rng() * 0.76, base + 0.1 + rng() * 0.16, 0.09 + rng() * 0.07, p, rng);
  }
  // Dry scrub + stones.
  for (let i = 0; i < 10; i++) {
    const x = rng();
    const y = base + 0.08 + rng() * 0.2;
    addDot(strokes, x, y, 1.4 + rng() * 2, { color: rng() > 0.5 ? p.flower : p.landDark, opacity: 0.5, rng, tool: 'sponge' });
  }
  addBirds(strokes, 0.3 + rng() * 0.4, 0.14 + rng() * 0.1, 0.05, { rng, color: '#4a3226' });
  return { bankTop: base };
}

function paintCoast(strokes, p, k, rng, mods, horizon) {
  const seaTop = clamp(horizon + 0.01, 0.44, 0.62);
  // A soft far headland.
  addFillPoly(strokes, [
    [0, seaTop], [0.12, seaTop - 0.05], [0.27, seaTop - 0.02], [0.36, seaTop], [0, seaTop],
  ], { color: mixHexes([[p.far, 0.6], [p.land, 0.4]]), rows: 5, tool: 'flat', opacity: 0.7, sizeScale: 1.4, rng, variation: 0.08, mix: 0.35 });
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: seaTop, y1: 1,
    color0: p.waterTop, color1: p.waterLow, opacity: 1,
  });
  // Long swell lines.
  for (let i = 0; i < 8; i++) {
    const y = seaTop + 0.03 + (i / 8) * (1 - seaTop) * 0.8;
    const amp = 0.006 + i * 0.002;
    const pts = [];
    for (let x = 0; x <= 1.001; x += 0.1) {
      pts.push([x, y + Math.sin(x * 9 + i * 1.7) * amp]);
    }
    addCurve(strokes, pts, {
      color: mixHexes([[p.waterLow, 0.45], [p.waterTop, 0.55]]),
      size: 3 + i * 1.2, opacity: 0.22 + i * 0.02, tool: 'flat', pressure: 0.45, rng, mix: 0.4,
    });
  }
  for (let i = 0; i < 5; i++) {
    const x = 0.1 + rng() * 0.8;
    const y = seaTop + 0.05 + rng() * 0.3;
    addLine(strokes, x, y, x + 0.03 + rng() * 0.08, y - 0.002, {
      color: 'rgba(250,240,214,.55)', size: 2 + rng() * 3, opacity: 0.28, tool: 'knife', pressure: 0.4, steps: 1, rng, mix: 0.2,
    });
  }
  // Foreground beach.
  const beach = clamp(0.74 + rng() * 0.08, 0.7, 0.86);
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: beach, y1: 1,
    color0: mixHexes([[p.land, 0.55], [p.flower, 0.45]]), color1: mixHexes([[p.landDark, 0.55], [p.waterLow, 0.45]]), opacity: 1,
  });
  addLine(strokes, 0, beach + 0.01, 1, beach + 0.02, {
    color: 'rgba(250,244,226,.7)', size: 10, opacity: 0.35, tool: 'flat', pressure: 0.5, steps: 2, rng, mix: 0.3,
  });
  if (mods.boat) addBoat(strokes, 0.6 + rng() * 0.16, seaTop + 0.1, 0.03 + rng() * 0.012, p, rng);
  addEvergreen(strokes, 0.06, beach + 0.04, 0.16, { color: p.tree, dark: p.treeDark, rng, spread: 0.08, layers: 3 });
  addBirds(strokes, 0.3 + rng() * 0.4, 0.1 + rng() * 0.08, 0.06, { rng, color: '#3c3228' });
  return { bankTop: beach };
}

function paintMeadow(strokes, p, k, rng, mods, horizon) {
  const far = clamp(horizon + 0.08, 0.5, 0.68);
  addFillEllipse(strokes, 0.3 + rng() * 0.1, far + 0.16, 0.5, 0.14, {
    color: mixHexes([[p.far, 0.5], [p.land, 0.5]]), rows: 7, tool: 'flat', opacity: 0.85, sizeScale: 2, rng, variation: 0.08, mix: 0.4,
  });
  addFillEllipse(strokes, 0.78, far + 0.24, 0.46, 0.16, {
    color: mixHexes([[p.land, 0.75], [p.landDark, 0.25]]), rows: 8, tool: 'flat', opacity: 0.9, sizeScale: 2.2, rng, variation: 0.07, mix: 0.4,
  });
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: far + 0.24, y1: 1,
    color0: p.land, color1: p.landDark, opacity: 0.95,
  });
  // Flowers in loose drifts.
  const flowerColors = [p.flower, mixHexes([[p.flower, 0.5], ['#fff3d0', 0.5]]), mixHexes([[p.flower, 0.5], ['#9a4f6f', 0.5]])];
  for (let i = 0; i < 46; i++) {
    const x = rng();
    const y = far + 0.16 + Math.pow(rng(), 0.7) * (0.98 - far - 0.16);
    addDot(strokes, x, y, 1.2 + rng() * 2.2, {
      color: flowerColors[i % flowerColors.length], opacity: 0.55 + rng() * 0.3, rng, tool: 'round', pressure: 0.55,
    });
  }
  addTree(strokes, 0.74 + rng() * 0.14, far + 0.42, 0.3 + rng() * 0.12, {
    rng, leaf: mixHexes([[p.tree, 0.7], ['#7fa85a', 0.3]]), trunk: '#5a3a28',
  });
  // A little fence line.
  for (let i = 0; i < 7; i++) {
    const x = 0.06 + i * 0.055;
    const y = far + 0.36 + Math.sin(i * 0.8) * 0.01;
    addLine(strokes, x, y, x, y - 0.035, { color: '#7a5a3a', size: 2.6, opacity: 0.55, tool: 'flat', pressure: 0.55, steps: 1, rng, mix: 0.2 });
  }
  addLine(strokes, 0.05, far + 0.34, 0.44, far + 0.335, { color: '#7a5a3a', size: 2.2, opacity: 0.5, tool: 'flat', pressure: 0.5, steps: 2, rng, mix: 0.2 });
  addBirds(strokes, 0.34 + rng() * 0.3, 0.14 + rng() * 0.08, 0.05, { rng, color: '#3f3429' });
  return { bankTop: far + 0.3 };
}

function paintTown(strokes, p, k, rng, mods, horizon) {
  const base = clamp(horizon + 0.16, 0.6, 0.78);
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: base - 0.06, y1: 1,
    color0: mixHexes([[p.land, 0.65], [p.landDark, 0.35]]), color1: p.landDark, opacity: 1,
  });
  const winColor = mods.night ? '#ffd27a' : mixHexes([['#f3e3b8', 0.6], [p.skyLow, 0.4]]);
  let x = 0.02 + rng() * 0.06;
  while (x < 0.95) {
    const w = 0.07 + rng() * 0.1;
    const h = 0.08 + rng() * 0.22;
    const y = base - h;
    const wall = mixHexes([[p.rock, 0.45], [p.far, 0.35], [p.skyLow, 0.2]]);
    addFillRect(strokes, x, y, w, h, { color: wall, rows: Math.max(4, Math.round(h * 40)), tool: 'flat', opacity: 0.96, sizeScale: 1.3, rng, variation: 0.09, mix: 0.25 });
    // roof
    addFillPoly(strokes, [[x - 0.006, y], [x + w / 2, y - 0.03 - rng() * 0.02], [x + w + 0.006, y]], {
      color: mixHexes([[p.rockShade, 0.7], ['#7a3f33', 0.3]]), rows: 3, tool: 'knife', opacity: 0.95, sizeScale: 1.2, rng, variation: 0.08, mix: 0.2,
    });
    addWindowGrid(strokes, x + w * 0.12, y + h * 0.18, w * 0.76, h * 0.56, Math.max(1, Math.round(w * 22)), Math.max(1, Math.round(h * 16)), winColor, rng, 0.75);
    x += w + 0.012 + rng() * 0.03;
  }
  // Street/river in front.
  addLine(strokes, 0, base + 0.06, 1, base + 0.07, { color: mixHexes([[p.waterLow, 0.6], [p.landDark, 0.4]]), size: 18, opacity: 0.4, tool: 'flat', pressure: 0.5, steps: 2, rng, mix: 0.4 });
  treeLine(strokes, p, base + 0.1, 4, rng, { h: 0.045, vary: 0.03 });
  if (mods.night) {
    for (let i = 0; i < 5; i++) {
      strokes.push({
        tool: 'glow', x: 0.1 + rng() * 0.8, y: base - 0.02, r: 0.035,
        color0: 'rgba(255,196,110,.45)', color1: 'rgba(255,196,110,.1)', color2: 'rgba(255,196,110,0)', opacity: 0.8,
      });
    }
  }
  return { bankTop: base };
}

// ------------------------------------------------------------------- public --
export function promptScenePlan(prompt, style, spec, seed, opts = {}) {
  const stage = opts.stage || 6;
  const text = String(prompt || '').toLowerCase();
  const mods = readPrompt(text);
  mods.text = text;
  const p = paletteFor(mods.scene, mods);
  const k = knobsFromStyle(stage, style);
  const rng = mulberry32((seed ^ 0x51a7 ^ (mods.scene.length * 7919)) >>> 0);
  const horizon = clamp((mods.scene === 'coast' ? 0.44 : 0.46) + 0.14 * style[1] + (rng() - 0.5) * 0.03, 0.36, 0.66);
  const strokes = [];
  const sun = skyWash(strokes, p, horizon, rng, mods, k);

  let info = { bankTop: horizon + 0.4 };
  if (mods.scene === 'desert') info = paintDesert(strokes, p, k, rng, mods, horizon);
  else if (mods.scene === 'coast') info = paintCoast(strokes, p, k, rng, mods, horizon);
  else if (mods.scene === 'forest') info = paintForest(strokes, p, k, rng, mods, horizon);
  else if (mods.scene === 'meadow') info = paintMeadow(strokes, p, k, rng, mods, horizon);
  else if (mods.scene === 'town') info = paintTown(strokes, p, k, rng, mods, horizon);
  else info = paintMountain(strokes, p, k, rng, mods, horizon);

  // A few soft clouds drift in front of the far layer in most scenes.
  if (mods.scene === 'mountain' || mods.scene === 'forest') {
    addCloud(strokes, 0.22 + rng() * 0.56, horizon - 0.09 - rng() * 0.04, 0.08 + rng() * 0.05, {
      color: mixHexes([[p.cloud, 0.7], [p.skyLow, 0.3]]),
      shade: p.cloudShade, rng, opacity: 0.3, tool: 'fan',
    });
  }
  addSignatureStrokes(strokes, 1024, 768);

  return {
    strokes,
    meta: {
      stage,
      seed,
      master: !!opts.master,
      prompt,
      scene: mods.scene,
      modifiers: { night: mods.night, sunset: mods.sunset, snow: mods.snow, autumn: mods.autumn, fog: mods.fog },
      palette: p,
      style: style.slice(),
      knobs: k,
      horizon,
      sun,
      bankTop: info.bankTop,
      layers: 6,
    },
  };
}

export function promptSceneName(prompt) {
  const mods = readPrompt(prompt);
  const names = { mountain: 'mountain', forest: 'forest', desert: 'desert', coast: 'coast', meadow: 'meadow', town: 'town' };
  const time = mods.night ? 'night ' : mods.sunset ? 'golden hour ' : '';
  const snow = mods.snow && mods.scene !== 'desert' ? 'snowy ' : '';
  return `${time}${snow}${names[mods.scene] || 'landscape'}`;
}
