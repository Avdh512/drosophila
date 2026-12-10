// Stage 5–6 stroke planner.
//
// The planner is rule-guided: it knows the Bob Ross layer order (sky, clouds,
// mountains, water, reflections, distant trees, bank, big evergreens, cabin,
// details). The learned policy does not invent geometry from scratch; it
// chooses the knobs (warmth, horizon, mountain scale, snow, lake, trees,
// clouds, cabin, brush scale). That keeps the output readable while still
// giving Evolution Strategies a real, scoreable parameter space.

import { addLine, addCurve, addDot, addFillPoly, addFillEllipse, addFillRect, addCloud, addMountain, addEvergreen, addBush, addCabin, addTree, addBirds, addSignatureStrokes } from '../paint/strokes.js';
import { mixHexes, lightenHex, darkenHex, softenHex } from '../paint/color.js';
import { mulberry32, clamp, lerp } from '../../../flycore/rng.js';

export const MASTER_STYLE = [0.55, 0.52, 0.6, 0.55, 0.75, 0.7, 0.55, 0.6, 0.55, 0.75];

export function knobsFromStyle(stage, style) {
  const s = style.map((v) => clamp(Number(v) || 0, 0, 1));
  return {
    warmth: 0.18 + 0.7 * s[0],
    horizon: (stage >= 6 ? 0.46 : 0.5) + 0.15 * s[1],
    mountain: 0.45 + 0.65 * s[2],
    jag: 0.25 + 0.65 * s[3],
    snow: 0.25 + 0.75 * s[4],
    lake: 0.4 + 0.55 * s[5],
    trees: 0.25 + 0.8 * s[6],
    treeH: 0.65 + 0.65 * s[7],
    clouds: 0.1 + 0.9 * s[8],
    cabin: s[9],
    brush: 0.8 + 0.4 * s[2],
  };
}

function skyColours(k, stage) {
  const coolTop = stage >= 6 ? '#6f97bd' : '#7fa6c4';
  const warmTop = '#c58d78';
  const coolLow = '#b9d0d8';
  const warmLow = '#f0c59a';
  const top = mixHexes([
    [coolTop, 1 - k.warmth * 0.75],
    [warmTop, k.warmth * 0.75],
  ]);
  const low = mixHexes([
    [coolLow, 1 - k.warmth * 0.9],
    [warmLow, k.warmth * 0.9],
  ]);
  return { top, low };
}

export function landscapePlan(style, spec, seed, opts = {}) {
  const stage = opts.stage || 6;
  const k = knobsFromStyle(stage, style);
  const rng = mulberry32((seed ^ (stage === 6 ? 0x51a7 : 0x2c31)) >>> 0);
  const strokes = [];
  const W = 1;
  const horizon = clamp(k.horizon + (rng() - 0.5) * 0.02, 0.38, 0.66);
  const sky = skyColours(k, stage);
  const isMaster = opts.master || false;

  // ---- 1. sky --------------------------------------------------------------
  // A smooth gradient wash is the base; a few translucent brush rows give it
  // tooth without the hard banding of stacked opaque lines.
  strokes.push({
    tool: 'gradient',
    x0: 0, x1: 1, y0: 0, y1: horizon + 0.012,
    color0: sky.top, color1: sky.low, opacity: 1,
  });
  const sunX = 0.16 + k.warmth * 0.18 + rng() * 0.08;
  const sunY = 0.1 + rng() * 0.12;
  strokes.push({
    tool: 'glow', x: sunX, y: sunY, r: 0.12,
    color0: 'rgba(255,241,204,.5)', color1: 'rgba(255,228,176,.12)', color2: 'rgba(255,225,170,0)',
    opacity: 0.75,
  });
  const skyRows = stage >= 6 ? 7 : 6;
  for (let i = 0; i < skyRows; i++) {
    const t = i / (skyRows - 1);
    const y = 0.02 + (horizon - 0.04) * t;
    const color = mixHexes([[sky.top, 1 - t], [sky.low, t], [i % 2 ? '#ffffff' : '#2f3f6a', 0.05]]);
    addLine(strokes, 0.005, y, 0.995, y + (rng() - 0.5) * 0.002, {
      color,
      size: Math.max(30, ((horizon - 0.04) / skyRows) * 768 * 2.4),
      opacity: 0.14,
      tool: 'flat',
      pressure: 0.55,
      steps: 2,
      jitter: 0.002,
      rng,
      mix: 0.35,
    });
  }

  // ---- 2. clouds -----------------------------------------------------------
  const cloudCount = Math.min(2, Math.round(1 + k.clouds * (stage >= 6 ? 2 : 1.5)));
  for (let i = 0; i < cloudCount; i++) {
    const cx = 0.12 + rng() * 0.76;
    const cy = 0.06 + rng() * Math.max(0.03, horizon - 0.16);
    const scale = 0.06 + rng() * 0.08;
    addCloud(strokes, cx, cy, scale, {
      color: mixHexes([['#fff8ea', 0.88], [sky.low, 0.12]]),
      shade: mixHexes([['#e4d9c7', 0.7], [sky.low, 0.3]]),
      rng,
      opacity: 0.55 + rng() * 0.18,
      tool: i % 2 ? 'fan' : 'round',
    });
  }

  // ---- 3. mountains --------------------------------------------------------
  const mountainBase = horizon + 0.01;
  const ranges = 2;
  for (let r = ranges - 1; r >= 0; r--) {
    const depth = r / Math.max(1, ranges - 1);
    const w = 0.42 + rng() * 0.5;
    const h = (0.08 + 0.22 * k.mountain) * (1 - depth * 0.45) * (0.8 + rng() * 0.35);
    const cx = 0.18 + rng() * 0.64;
    const base = mountainBase + depth * 0.012;
    const body = mixHexes([
      ['#6b7180', 0.65 - depth * 0.2],
      ['#9b8f9e', 0.25 + depth * 0.15],
      ['#dcc6b2', k.warmth * 0.15],
    ]);
    const shade = mixHexes([['#444b5a', 0.7], [body, 0.3]]);
    addMountain(strokes, cx, base, w, h, {
      color: body,
      shade,
      snow: k.snow > 0.35 ? mixHexes([['#f8f1e2', 0.9], [sky.low, 0.1]]) : null,
      rng,
      jag: k.jag,
      rows: stage >= 6 ? 8 : 7,
    });
    // A second smaller shoulder keeps the range from looking like one triangle.
    if (rng() > 0.45) {
      addMountain(strokes, cx + (rng() > 0.5 ? 1 : -1) * w * (0.35 + rng() * 0.2), base + 0.006, w * (0.5 + rng() * 0.2), h * (0.55 + rng() * 0.2), {
        color: softenHex(body, 0.15 + depth * 0.1),
        shade,
        snow: k.snow > 0.5 ? mixHexes([['#f8f1e2', 0.86], [sky.low, 0.14]]) : null,
        rng,
        jag: k.jag * 0.8,
        rows: 7,
      });
    }
  }

  // ---- 4. water ------------------------------------------------------------
  const lakeTop = horizon + 0.012;
  const lakeBottom = clamp(horizon + 0.18 + k.lake * 0.2, horizon + 0.1, 0.88);
  if (lakeBottom > lakeTop + 0.03) {
    strokes.push({
      tool: 'gradient', x0: 0, x1: 1, y0: lakeTop, y1: lakeBottom,
      color0: mixHexes([['#2c5666', .75], [sky.top, .25]]),
      color1: mixHexes([['#7fa6ae', .7], [sky.low, .3]]),
      opacity: 1,
    });
    const waterRows = stage >= 6 ? 6 : 5;
    for (let i = 0; i < waterRows; i++) {
      const t = i / (waterRows - 1);
      const y = lerp(lakeTop, lakeBottom, t);
      const color = mixHexes([
        [mixHexes([['#8fb9bd', 0.65], [sky.low, 0.35]]), 0.5],
        [mixHexes([['#2f5e6c', 0.55], [sky.top, 0.45]]), 0.5],
      ]);
      addLine(strokes, 0.01, y, 0.99, y + (rng() - 0.5) * 0.004, {
        color,
        size: Math.max(14, ((lakeBottom - lakeTop) / waterRows) * 768 * 1.7),
        opacity: 0.16,
        tool: 'flat',
        pressure: 0.55,
        steps: 2,
        jitter: 0.002,
        rng,
        mix: 0.35,
      });
    }
    addLine(strokes, 0.01, lakeTop + 0.004, 0.99, lakeTop + 0.004, {
      color: 'rgba(255,234,196,.55)', size: 10, opacity: 0.35, tool: 'flat', pressure: 0.45, steps: 2, rng, mix: 0.1,
    });
    // reflections
    const reflections = stage >= 6 ? 5 : 4;
    for (let i = 0; i < reflections; i++) {
      const x = 0.15 + rng() * 0.7;
      const y0 = lakeTop + rng() * (lakeBottom - lakeTop) * 0.45;
      const len = 0.05 + rng() * 0.14;
      addLine(strokes, x, y0, x + (rng() - 0.5) * 0.02, y0 + len, {
        color: mixHexes([['#d6b18e', 0.3], ['#e9d9c4', 0.25], ['#5d7f85', 0.45]]),
        size: 7 + rng() * 10,
        opacity: 0.22,
        tool: 'fan',
        pressure: 0.42,
        steps: 3,
        jitter: 0.002,
        rng,
        mix: 0.5,
      });
    }
    // shimmer
    for (let i = 0; i < 5; i++) {
      const x = 0.1 + rng() * 0.8;
      const y = lakeTop + rng() * (lakeBottom - lakeTop);
      addLine(strokes, x, y, x + 0.03 + rng() * 0.08, y, {
        color: 'rgba(250,232,198,0.55)',
        size: 3 + rng() * 4,
        opacity: 0.3,
        tool: 'knife',
        pressure: 0.45,
        steps: 1,
        rng,
        mix: 0.2,
      });
    }
  }

  // ---- 5. distant tree line ------------------------------------------------
  const shoreY = lakeBottom + 0.005;
  const distantCount = stage >= 6 ? 2 + Math.round(k.trees * 2) : 3;
  for (let i = 0; i < distantCount; i++) {
    const x = 0.06 + rng() * 0.88;
    const h = 0.035 + rng() * 0.07;
    addEvergreen(strokes, x, shoreY + rng() * 0.01, h, {
      color: mixHexes([['#35513c', 0.75], [sky.low, 0.25]]),
      dark: '#263a2c',
      rng,
      spread: 0.055,
      layers: 2,
    });
  }

  // ---- 6. foreground bank --------------------------------------------------
  const bankTop = clamp(lakeBottom + 0.01, 0.6, 0.93);
  const bank = [];
  const bankPoints = 9;
  for (let i = 0; i < bankPoints; i++) {
    const t = i / (bankPoints - 1);
    bank.push([t, bankTop + Math.sin(t * 7.2 + 1.2) * 0.012 + (rng() - 0.5) * 0.01]);
  }
  bank.push([1, 1.01], [0, 1.01]);
  strokes.push({
    tool: 'gradient', x0: 0, x1: 1, y0: bankTop, y1: 1,
    color0: mixHexes([['#7b8a4c', .7], ['#c2a766', .3]]),
    color1: mixHexes([['#3b4a2c', .75], ['#1f2b1b', .25]]),
    opacity: 1,
  });
  addFillPoly(strokes, bank, {
    color: mixHexes([['#5b6a3c', 0.55], ['#8a6a42', 0.35], ['#3e4d30', 0.1]]),
    rows: stage >= 6 ? 7 : 6,
    tool: 'flat',
    opacity: 0.38,
    sizeScale: 1.3,
    rng,
    variation: 0.18,
    mix: 0.55,
  });
  // grass / flowers
  for (let i = 0; i < (stage >= 6 ? 14 : 9); i++) {
    const x = rng();
    const y = bankTop + rng() * (1 - bankTop);
    addLine(strokes, x, y, x + (rng() - 0.5) * 0.012, y - 0.012 - rng() * 0.02, {
      color: mixHexes([['#738a4e', 0.7], [rng() > 0.6 ? '#d9b45c' : '#4d6238', 0.3]]),
      size: 2 + rng() * 3,
      opacity: 0.45,
      tool: 'round',
      pressure: 0.5,
      steps: 2,
      rng,
      mix: 0.3,
    });
  }

  // ---- 7. big evergreens ---------------------------------------------------
  const bigTrees = 2;
  for (let i = 0; i < bigTrees; i++) {
    const left = i % 2 === 0;
    const x = left ? 0.04 + rng() * 0.2 : 0.76 + rng() * 0.2;
    const h = (0.16 + rng() * 0.12) * k.treeH * (stage >= 6 ? 1.2 : 1);
    const baseY = bankTop + 0.01 + rng() * 0.04;
    addEvergreen(strokes, x, baseY, h, {
      color: mixHexes([['#24422e', 0.7], ['#3f653e', 0.25], [sky.low, 0.05]]),
      dark: '#16261a',
      snow: k.snow > 0.55 && stage >= 6 ? '#f4ecdc' : null,
      rng,
      spread: 0.08,
      layers: stage >= 6 ? 4 : 3,
    });
  }

  // ---- 8. cabin ------------------------------------------------------------
  if (stage >= 6 && k.cabin > 0.36) {
    const x = 0.58 + rng() * 0.14;
    const scale = 0.12 + rng() * 0.04;
    addCabin(strokes, x, bankTop + 0.07, scale, {
      snow: k.snow > 0.6 ? '#f4ecdc' : null,
      rng,
    });
    strokes.push({
      tool: 'glow', x: x + scale * 0.24, y: bankTop + 0.07 - scale * 0.18, r: 0.045,
      color0: 'rgba(255,190,92,.55)', color1: 'rgba(255,190,92,.16)', color2: 'rgba(255,190,92,0)',
      opacity: 0.9,
    });
    // warm path from the door
    addCurve(strokes, [
      [x, bankTop + 0.08],
      [x - 0.02, bankTop + 0.13],
      [x - 0.04, 0.97],
    ], { color: '#8c6a48', size: 9, opacity: 0.55, tool: 'knife', pressure: 0.55, rng, mix: 0.4 });
  }

  // ---- 9. bushes, birds, signature ----------------------------------------
  for (let i = 0; i < (stage >= 6 ? 2 : 1); i++) {
    addBush(strokes, 0.12 + rng() * 0.76, bankTop + 0.04 + rng() * 0.1, 0.018 + rng() * 0.03, {
      rng,
      color: mixHexes([['#557a43', 0.7], ['#7c8c4a', 0.3]]),
    });
  }
  addBirds(strokes, 0.35 + rng() * 0.3, 0.12 + rng() * 0.1, 0.055, { rng, color: '#3a2e28' });
  if (stage >= 6) addSignatureStrokes(strokes, 1024, 768);

  return {
    strokes,
    meta: {
      stage,
      seed,
      master: isMaster,
      style: style.slice(),
      knobs: k,
      horizon,
      lakeTop,
      lakeBottom,
      bankTop,
      cloudCount,
      bigTrees,
      cabin: stage >= 6 && k.cabin > 0.36,
      layers: 9,
    },
  };
}
