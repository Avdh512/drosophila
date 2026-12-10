// Curriculum definitions: deterministic specs, reference plans, agent plans,
// and honest scoring. The training worker and the live classroom use exactly
// the same functions, so "what you train" is "what you watch".

import { CONFIG, PALETTE_BY_ID } from '../../config.js';
import { mulberry32, clamp, lerp } from '../../../flycore/rng.js';
import { mixHexes, colorSimilarity, lightenHex, darkenHex } from '../paint/color.js';
import {
  addLine, addCurve, addDot, addFillRect, addFillEllipse, addFillPoly,
  addCloud, addMountain, addEvergreen, addCabin, addTree, addBush, addSignatureStrokes,
} from '../paint/strokes.js';
import { renderPlanToCanvas, makeCanvas } from '../paint/fastpaint.js';

export { renderPlanToCanvas };
import { landscapePlan, MASTER_STYLE } from './planner.js';
import { promptScenePlan } from './prompt-scenes.js';

export const STAGE_LESSONS = {
  1: 'Pick up the brush. Find the canvas. Gentle grip, gentle pressure. A clean little mark is the whole first lesson.',
  2: 'Now the hand learns its alphabet: the straight line, the curve, the dot, the zigzag. Slow is smooth.',
  3: 'Colour is friendship. Yellow and blue make green. Red and yellow make orange. Mix slowly and let the pigments meet.',
  4: 'The world is made of kind little shapes. A circle becomes a sun; a triangle becomes a roof.',
  5: 'Far things are high and pale, near things are low and warm. Give the eye a path to walk.',
  6: 'Sky first, then mountains, then water, then one happy little cabin. No mistakes — only happy accidents.',
};

export function makeSpec(stage, seed) {
  const rng = mulberry32((seed ^ (stage * 0x9e3779b1)) >>> 0);
  if (stage === 1) {
    return {
      stage,
      seed,
      x: 0.38 + rng() * 0.24,
      y: 0.4 + rng() * 0.18,
      angle: (rng() - 0.5) * 0.5,
      pressure: 0.55 + rng() * 0.16,
      length: 0.075 + rng() * 0.05,
      width: 17 + rng() * 8,
      color: '#4a3528',
    };
  }
  if (stage === 2) {
    return {
      stage,
      seed,
      ink: '#44342a',
      exercises: [
        { kind: 'line', y: 0.22 + rng() * 0.02, x0: 0.16, x1: 0.84, size: 21, pressure: 0.62 },
        { kind: 'curve', y: 0.42 + rng() * 0.02, amp: 0.052 + rng() * 0.012, size: 21, pressure: 0.6 },
        { kind: 'dots', y: 0.64 + rng() * 0.02, count: 5, size: 24, pressure: 0.68 },
        { kind: 'zigzag', y: 0.84 + rng() * 0.01, amp: 0.045 + rng() * 0.01, size: 20, pressure: 0.6 },
      ],
    };
  }
  if (stage === 3) {
    const defs = [
      { name: 'Orange', a: 'yellow', b: 'red', base: 0.54 },
      { name: 'Leaf Green', a: 'yellow', b: 'phthalo', base: 0.58 },
      { name: 'Violet', a: 'ultramarine', b: 'crimson', base: 0.56 },
      { name: 'Teal', a: 'phthalo', b: 'titanium', base: 0.72 },
      { name: 'Warm Brown', a: 'sienna', b: 'umber', base: 0.64 },
      { name: 'Rose', a: 'red', b: 'titanium', base: 0.44 },
    ];
    const swatches = defs.map((d, i) => {
      const pa = PALETTE_BY_ID[d.a];
      const pb = PALETTE_BY_ID[d.b];
      const target = mixHexes([[pa.hex, d.base], [pb.hex, 1 - d.base]]);
      const col = i % 3;
      const row = (i / 3) | 0;
      return {
        ...d,
        index: i,
        target,
        x: 0.1 + col * 0.29 + (rng() - 0.5) * 0.015,
        y: 0.13 + row * 0.44 + (rng() - 0.5) * 0.015,
        w: 0.21,
        h: 0.3,
      };
    });
    return { stage, seed, swatches, ink: '#44342a' };
  }
  if (stage === 4) {
    return {
      stage,
      seed,
      shapes: [
        { type: 'sun', index: 0, x: 0.77 + (rng() - 0.5) * 0.04, y: 0.18 + (rng() - 0.5) * 0.03, r: 0.055, color: '#e8c23a' },
        { type: 'cloud', index: 1, x: 0.3 + (rng() - 0.5) * 0.04, y: 0.18 + (rng() - 0.5) * 0.03, scale: 0.105 },
        { type: 'mountain', index: 2, x: 0.24 + (rng() - 0.5) * 0.03, y: 0.63 + (rng() - 0.5) * 0.03, w: 0.4, h: 0.29 },
        { type: 'house', index: 3, x: 0.63 + (rng() - 0.5) * 0.03, y: 0.65 + (rng() - 0.5) * 0.02, scale: 0.16 },
        { type: 'tree', index: 4, x: 0.45 + (rng() - 0.5) * 0.03, y: 0.69 + (rng() - 0.5) * 0.02, h: 0.23 },
      ],
    };
  }
  // Stage 5 and 6 share a landscape spec; the planner supplies the rest.
  return { stage, seed, masterStyle: MASTER_STYLE.slice() };
}

// ------------------------------------------------------------------ guides ---
export function guidePlan(stage, spec) {
  const strokes = [];
  if (stage === 1) {
    // A soft target ring + a centre dot, rendered as a non-scoring guide.
    const n = 28;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = 0.055;
      if (i % 3 === 0) {
        addDot(strokes, spec.x + Math.cos(a) * r, spec.y + Math.sin(a) * r, 0.004, {
          color: 'rgba(80,110,100,0.32)', opacity: 0.5, pressure: 0.3,
        });
      }
    }
  } else if (stage === 2) {
    for (const ex of spec.exercises) {
      if (ex.kind === 'line') addLine(strokes, ex.x0, ex.y, ex.x1, ex.y, { color: 'rgba(70,95,85,0.28)', size: 3, opacity: 0.45, pressure: 0.4 });
      if (ex.kind === 'curve') {
        const pts = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          pts.push([lerp(0.16, 0.84, t), ex.y + Math.sin(t * Math.PI * 2) * ex.amp]);
        }
        addCurve(strokes, pts, { color: 'rgba(70,95,85,0.28)', size: 3, opacity: 0.45, pressure: 0.4 });
      }
      if (ex.kind === 'dots') {
        for (let i = 0; i < ex.count; i++) {
          addDot(strokes, lerp(0.2, 0.8, i / (ex.count - 1)), ex.y, 0.007, { color: 'rgba(70,95,85,0.28)', opacity: 0.4, pressure: 0.3 });
        }
      }
      if (ex.kind === 'zigzag') {
        const pts = [];
        for (let i = 0; i <= 6; i++) pts.push([lerp(0.18, 0.82, i / 6), ex.y + (i % 2 ? -ex.amp : ex.amp)]);
        for (let i = 1; i < pts.length; i++) addLine(strokes, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], { color: 'rgba(70,95,85,0.28)', size: 3, opacity: 0.45, pressure: 0.4 });
      }
    }
  }
  return { strokes, meta: { guide: true } };
}

// ---------------------------------------------------------------- targets ----
export function targetPlan(stage, spec) {
  const strokes = [];
  if (stage === 1) {
    const dx = Math.cos(spec.angle) * spec.length * 0.5;
    const dy = Math.sin(spec.angle) * spec.length * 0.5;
    addLine(strokes, spec.x - dx, spec.y - dy, spec.x + dx, spec.y + dy, {
      color: spec.color,
      size: spec.width,
      opacity: 0.9,
      pressure: spec.pressure,
      tool: 'round',
      steps: 10,
      taper: true,
      mix: 0.2,
    });
    return { strokes, meta: { target: true, stage, center: [spec.x, spec.y] } };
  }
  if (stage === 2) {
    for (const ex of spec.exercises) {
      const color = spec.ink;
      if (ex.kind === 'line') {
        addLine(strokes, ex.x0, ex.y, ex.x1, ex.y, { color, size: ex.size, opacity: 0.88, pressure: ex.pressure, steps: 30, mix: 0.2 });
      } else if (ex.kind === 'curve') {
        const pts = [];
        for (let i = 0; i <= 20; i++) {
          const t = i / 20;
          pts.push([lerp(0.16, 0.84, t), ex.y + Math.sin(t * Math.PI * 2) * ex.amp]);
        }
        addCurve(strokes, pts, { color, size: ex.size, opacity: 0.88, pressure: ex.pressure, mix: 0.2 });
      } else if (ex.kind === 'dots') {
        for (let i = 0; i < ex.count; i++) {
          addDot(strokes, lerp(0.2, 0.8, i / (ex.count - 1)), ex.y, 0.017, { color, opacity: 0.9, pressure: 0.75, mix: 0.2 });
        }
      } else if (ex.kind === 'zigzag') {
        const pts = [];
        for (let i = 0; i <= 6; i++) pts.push([lerp(0.18, 0.82, i / 6), ex.y + (i % 2 ? -ex.amp : ex.amp)]);
        for (let i = 1; i < pts.length; i++) {
          addLine(strokes, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], { color, size: ex.size, opacity: 0.86, pressure: ex.pressure, steps: 8, mix: 0.2 });
        }
      }
    }
    return { strokes, meta: { target: true, stage } };
  }
  if (stage === 3) {
    for (const s of spec.swatches) {
      addFillRect(strokes, s.x, s.y, s.w, s.h, {
        color: s.target,
        rows: 7,
        tool: 'flat',
        opacity: 0.9,
        sizeScale: 1.6,
        variation: 0.04,
        mix: 0.3,
        rng: mulberry32(spec.seed ^ s.index),
      });
    }
    return { strokes, meta: { target: true, stage } };
  }
  if (stage === 4) {
    for (const s of spec.shapes) {
      const rng = mulberry32((spec.seed ^ (s.index + 1) * 0x45d9f3b) >>> 0);
      drawShape(strokes, s, { rng, accurate: true });
    }
    return { strokes, meta: { target: true, stage } };
  }
  // Stage 5/6: the reference is the same planner with master knobs.
  const plan = landscapePlan(MASTER_STYLE, spec, spec.seed, { stage, master: true });
  return plan;
}

function drawShape(out, s, { rng = Math.random, accurate = true, jitter = 0, scaleScale = 1, colorShift = 0, extra = {} } = {}) {
  const x = s.x + (accurate ? 0 : (rng() - 0.5) * jitter);
  const y = s.y + (accurate ? 0 : (rng() - 0.5) * jitter);
  const jr = accurate ? 0 : (rng() - 0.5) * jitter * 2;
  if (s.type === 'sun') {
    const r = s.r * scaleScale;
    addFillEllipse(out, x, y, r, r, {
      color: mixHexes([[s.color, 0.9], [colorShift > 0 ? '#f6e1a0' : '#c78a2a', Math.abs(colorShift)]],),
      rows: 7, tool: 'flat', opacity: 0.9, sizeScale: 1.5, rng, variation: 0.08, mix: 0.3,
    });
    // rays
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      addLine(out, x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2, x + Math.cos(a) * r * 1.65, y + Math.sin(a) * r * 1.65, {
        color: lightenHex(s.color, 0.3), size: 5, opacity: 0.5, tool: 'round', pressure: 0.5, steps: 2, rng, mix: 0.2,
      });
    }
  } else if (s.type === 'cloud') {
    addCloud(out, x, y, s.scale * scaleScale, {
      color: '#f8f1e1',
      shade: '#ded5c4',
      rng,
      opacity: 0.62,
      tool: 'fan',
    });
  } else if (s.type === 'mountain') {
    addMountain(out, x, y, s.w * scaleScale, s.h * scaleScale, {
      color: mixHexes([['#6e7480', 0.85], [colorShift > 0 ? '#9a8a78' : '#4a5260', Math.abs(colorShift)]]),
      shade: '#414a58',
      snow: '#f6efe0',
      rng,
      jag: accurate ? 0.4 : 0.25 + rng() * 0.6,
      rows: 12,
    });
  } else if (s.type === 'house') {
    addCabin(out, x, y, s.scale * scaleScale, { rng, snow: null });
  } else if (s.type === 'tree') {
    addTree(out, x, y, s.h * scaleScale, { rng, leaf: mixHexes([['#4f7a3a', 0.8], [colorShift > 0 ? '#8aa45a' : '#2f4a32', Math.abs(colorShift)]]), trunk: '#5a3a28' });
  }
}

// ------------------------------------------------------------- agent plans ---
export function makePlan(stage, policy, spec, seed = spec.seed, opts = {}) {
  const strokes = [];
  const meta = { stage, seed, style: null };
  if (stage === 1) {
    const st = policy.style({ stage, index: 0, phase: (seed % 97) / 97, features: [spec.x, spec.y, spec.pressure, (spec.angle + 1) / 2], seed });
    meta.style = st;
    const grip = st[0];
    const pressure = clamp(0.08 + 0.9 * st[1], 0.05, 1);
    const jitter = 0.003 + 0.06 * st[2];
    const lenScale = 0.35 + 1.1 * st[3];
    const angle = spec.angle + (st[4] - 0.5) * 1.3;
    const wobble = 0.001 + 0.025 * st[5];
    const widthScale = 0.55 + 0.95 * st[6];
    const cx = spec.x + (st[7] - 0.5) * 0.07;
    const cy = spec.y + (st[8] - 0.5) * 0.07;
    const drop = grip < 0.34;
    meta.grip = grip;
    meta.pressure = pressure;
    meta.pressureScore = clamp(1 - Math.abs(pressure - spec.pressure) * 2.4, 0, 1);
    meta.contact = clamp(1 - Math.hypot(cx - spec.x, cy - spec.y) / 0.16, 0, 1);
    meta.steadiness = clamp(1 - (jitter * 15 + wobble * 12), 0, 1);
    meta.drop = drop;
    if (drop) {
      // The brush slips: a nervous scratch from the edge, plus a tiny dry dab.
      const edge = rngEdge(seed);
      addLine(strokes, edge.x, edge.y, edge.x + (st[9] - 0.5) * 0.35, edge.y + 0.18 + st[7] * 0.2, {
        color: '#5a4a3a', size: spec.width * 0.55 * widthScale, opacity: 0.25, pressure: 0.25, steps: 12, jitter: 0.008, rng: mulberry32(seed), mix: 0.2,
      });
      addDot(strokes, cx, cy, 0.006, { color: '#5a4a3a', opacity: 0.28, pressure: 0.3 });
    } else {
      const dx = Math.cos(angle) * spec.length * 0.5 * lenScale;
      const dy = Math.sin(angle) * spec.length * 0.5 * lenScale;
      addLine(strokes, cx - dx, cy - dy, cx + dx, cy + dy, {
        color: spec.color,
        size: spec.width * widthScale,
        opacity: 0.88,
        pressure,
        tool: 'round',
        steps: 14,
        jitter,
        wobble,
        taper: true,
        rng: mulberry32(seed),
        mix: 0.35,
      });
      addDot(strokes, cx, cy, 0.003, { color: spec.color, opacity: 0.2, pressure: 0.4 });
    }
    return { strokes, meta };
  }

  if (stage === 2) {
    const styles = [];
    for (const ex of spec.exercises) {
      const kindIndex = ['line', 'curve', 'dots', 'zigzag'].indexOf(ex.kind);
      const st = policy.style({
        stage,
        index: kindIndex,
        phase: (seed % 89) / 89,
        features: [kindIndex / 4, ex.y, (ex.x1 ?? 0.8) - (ex.x0 ?? 0.2), ex.kind === 'curve' ? 0.8 : ex.kind === 'zigzag' ? 0.6 : 0.3],
        seed,
      });
      styles.push(st);
      const jitter = 0.002 + 0.05 * st[0];
      const pressure = clamp(0.18 + 0.72 * st[1], 0.08, 1);
      const width = 12 + 20 * st[2];
      const overshoot = (st[3] - 0.5) * 0.085;
      const wobble = 0.0015 + 0.018 * st[4];
      const opacity = 0.62 + 0.3 * st[5];
      const color = mixHexes([[spec.ink, 0.9], [st[6] > 0.5 ? '#2a2018' : '#6a5a4a', Math.abs(st[6] - 0.5) * 0.22]]);
      const rng = mulberry32((seed ^ (kindIndex + 1) * 0x9e3779b1) >>> 0);
      if (ex.kind === 'line') {
        addLine(strokes, ex.x0 - overshoot, ex.y + (st[7] - 0.5) * 0.02, ex.x1 + overshoot, ex.y + (st[8] - 0.5) * 0.02, {
          color, size: width, opacity, pressure, steps: 34, jitter, wobble, rng, mix: 0.35,
        });
      } else if (ex.kind === 'curve') {
        const pts = [];
        const amp = ex.amp * (0.55 + 1.1 * st[7]);
        for (let i = 0; i <= 18; i++) {
          const t = i / 18;
          pts.push([lerp(ex.x0, ex.x1, t), ex.y + Math.sin(t * Math.PI * 2) * amp + (st[8] - 0.5) * 0.05]);
        }
        addCurve(strokes, pts, { color, size: width, opacity, pressure, steps: 2, jitter, rng, mix: 0.35 });
      } else if (ex.kind === 'dots') {
        for (let i = 0; i < ex.count; i++) {
          const x = lerp(0.2, 0.8, i / (ex.count - 1)) + (st[7] - 0.5) * 0.035;
          const y = ex.y + (st[8] - 0.5) * 0.035 + Math.sin(i * 2.1) * 0.004;
          addDot(strokes, x, y, 0.012 + 0.009 * st[2], { color, opacity, pressure, rng, mix: 0.3 });
        }
      } else if (ex.kind === 'zigzag') {
        const pts = [];
        for (let i = 0; i <= 6; i++) {
          pts.push([lerp(0.18, 0.82, i / 6) + (st[7] - 0.5) * 0.02, ex.y + (i % 2 ? -ex.amp : ex.amp) * (0.5 + st[8])]);
        }
        for (let i = 1; i < pts.length; i++) {
          addLine(strokes, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], { color, size: width, opacity, pressure, steps: 6, jitter, wobble, rng, mix: 0.35 });
        }
      }
    }
    meta.style = styles;
    meta.steadiness = clamp(styles.reduce((a, s) => a + (1 - Math.min(1, (0.002 + 0.05 * s[0]) * 14 + (0.0015 + 0.018 * s[4]) * 12)), 0) / styles.length, 0, 1);
    meta.pressureScore = clamp(styles.reduce((a, s) => a + (1 - Math.abs(0.18 + 0.72 * s[1] - 0.62) * 2), 0) / styles.length, 0, 1);
    return { strokes, meta };
  }

  if (stage === 3) {
    const swatchScores = [];
    const styles = [];
    for (const s of spec.swatches) {
      const a = PALETTE_BY_ID[s.a];
      const b = PALETTE_BY_ID[s.b];
      const targetHsv = colorHsv(s.target);
      const st = policy.style({
        stage,
        index: s.index,
        phase: (seed % 83) / 83,
        features: [targetHsv.h / 360, targetHsv.s, targetHsv.v, s.index / 6],
        seed,
      });
      styles.push(st);
      const ratio = clamp(s.base + (st[0] - 0.5) * 0.6 + (st[1] - 0.5) * 0.25, 0.05, 0.95);
      const tint = clamp((st[2] - 0.35) * 0.35, 0, 0.28);
      const shade = clamp((st[3] - 0.72) * 0.3, 0, 0.2);
      const mixed = mixHexes([
        [a.hex, ratio * (1 - tint - shade)],
        [b.hex, (1 - ratio) * (1 - tint - shade)],
        ['#f6f0e2', tint],
        ['#4a3528', shade],
      ]);
      swatchScores.push(colorSimilarity(mixed, s.target));
      const jitter = 0.002 + 0.018 * st[4];
      const grow = 0.88 + 0.16 * st[5];
      const rng = mulberry32((seed ^ (s.index + 1) * 0x85ebca6b) >>> 0);
      addFillRect(strokes, s.x + (1 - grow) * s.w * 0.5, s.y + (1 - grow) * s.h * 0.5, s.w * grow, s.h * grow, {
        color: mixed,
        rows: 6,
        tool: 'flat',
        opacity: 0.9,
        sizeScale: 1.65,
        variation: jitter * 8,
        mix: 0.35,
        rng,
      });
      // A tiny label-like dab of the pure target in the corner, for the report card.
      addDot(strokes, s.x + 0.02, s.y + 0.02, 0.007, { color: s.target, opacity: 0.7, pressure: 0.5, mix: 0.2 });
    }
    meta.style = styles;
    meta.swatchScores = swatchScores;
    meta.colorScore = swatchScores.reduce((a, b) => a + b, 0) / swatchScores.length;
    return { strokes, meta };
  }

  if (stage === 4) {
    const styles = [];
    for (const s of spec.shapes) {
      const st = policy.style({
        stage,
        index: s.index,
        phase: (seed % 79) / 79,
        features: [s.index / 5, s.x, s.y, s.type === 'mountain' ? 0.8 : 0.5],
        seed,
      });
      styles.push(st);
      const jitter = 0.004 + 0.06 * st[0];
      const scaleScale = 0.6 + 0.75 * st[1];
      const colorShift = (st[2] - 0.5) * 0.35;
      const rng = mulberry32((seed ^ (s.index + 1) * 0x27d4eb2f) >>> 0);
      drawShape(strokes, s, {
        rng,
        accurate: false,
        jitter,
        scaleScale,
        colorShift,
        extra: { wobble: st[3] },
      });
      // A small extra scribble on some attempts; the policy learns to suppress it.
      if (st[4] > 0.78) {
        addCurve(strokes, [
          [s.x + (rng() - 0.5) * 0.2, s.y + (rng() - 0.5) * 0.2],
          [s.x + (rng() - 0.5) * 0.2, s.y + (rng() - 0.5) * 0.2],
        ], { color: '#6a5a4a', size: 4, opacity: 0.3, tool: 'round', pressure: 0.3, rng, mix: 0.3 });
      }
    }
    meta.style = styles;
    meta.steadiness = clamp(1 - styles.reduce((a, s) => a + (0.004 + 0.06 * s[0]) * 6, 0) / styles.length, 0, 1);
    meta.colorScore = clamp(1 - styles.reduce((a, s) => a + Math.abs(s[2] - 0.5) * 0.7, 0) / styles.length, 0, 1);
    return { strokes, meta };
  }

  // Stage 5/6 — style vector drives the layered planner.
  let st = policy.style({
    stage,
    index: 0,
    phase: (seed % 71) / 71,
    features: [((seed >>> 8) % 100) / 100, 0.5, 0.5, stage === 6 ? 1 : 0.5],
    seed,
  });
  if (opts.styleOverride) st = opts.styleOverride.slice();
  else if (opts.styleBlend) {
    const { style, t = 0.35 } = opts.styleBlend;
    if (Array.isArray(style)) st = st.map((v, i) => v * (1 - t) + (style[i] ?? v) * t);
  }
  const plan = opts.prompt
    ? promptScenePlan(opts.prompt, st, spec, seed, { stage })
    : landscapePlan(st, spec, seed, { stage });
  plan.meta.style = st;
  if (opts.styleOverride) plan.meta.styleSource = 'override';
  else if (opts.styleBlend) plan.meta.styleSource = 'classmate';
  if (opts.prompt) plan.meta.prompt = opts.prompt;
  return plan;
}

function rngEdge(seed) {
  const r = mulberry32((seed ^ 0xabcdef) >>> 0);
  const side = Math.floor(r() * 4);
  if (side === 0) return { x: 0.02, y: 0.2 + r() * 0.6 };
  if (side === 1) return { x: 0.98, y: 0.2 + r() * 0.6 };
  if (side === 2) return { x: 0.2 + r() * 0.6, y: 0.02 };
  return { x: 0.2 + r() * 0.6, y: 0.98 };
}

function colorHsv(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

// ------------------------------------------------------------------ render ---
export function renderTarget(stage, spec, w, h, opts = {}) {
  const plan = targetPlan(stage, spec);
  return {
    canvas: renderPlanToCanvas(plan, w, h, { background: !!opts.background, paper: opts.paper }),
    plan,
    meta: plan.meta,
  };
}

export function renderPlan(plan, w, h, opts = {}) {
  return renderPlanToCanvas(plan, w, h, { background: !!opts.background });
}

// ----------------------------------------------------------------- scoring ---
export function scorePainted(paintedCanvas, targetCanvas, stage, meta = {}, spec = null, targetMeta = null) {
  const SW = CONFIG.training.scoreRes.width;
  const SH = CONFIG.training.scoreRes.height;
  const p = makeCanvas(SW, SH);
  const pg = p.getContext('2d', { willReadFrequently: true });
  pg.drawImage(paintedCanvas, 0, 0, SW, SH);
  const t = makeCanvas(SW, SH);
  const tg = t.getContext('2d', { willReadFrequently: true });
  tg.drawImage(targetCanvas, 0, 0, SW, SH);
  return scoreImageData(pg.getImageData(0, 0, SW, SH), tg.getImageData(0, 0, SW, SH), stage, meta, spec, targetMeta);
}

export function scorePlan(plan, targetCanvas, stage, meta = {}, spec = null, targetMeta = null) {
  const SW = CONFIG.training.scoreRes.width;
  const SH = CONFIG.training.scoreRes.height;
  const p = renderPlanToCanvas(plan, SW, SH, { background: true });
  const pg = p.getContext('2d', { willReadFrequently: true });
  const t = makeCanvas(SW, SH);
  const tg = t.getContext('2d', { willReadFrequently: true });
  tg.drawImage(targetCanvas, 0, 0, SW, SH);
  return scoreImageData(pg.getImageData(0, 0, SW, SH), tg.getImageData(0, 0, SW, SH), stage, meta, spec, targetMeta);
}

function scoreImageData(pImg, tImg, stage, meta, spec, targetMeta) {
  const W = pImg.width;
  const H = pImg.height;
  const pd = pImg.data;
  const td = tImg.data;
  const paper = CONFIG.canvas.paper;
  const pr = parseInt(paper.slice(1, 3), 16);
  const pgg = parseInt(paper.slice(3, 5), 16);
  const pb = parseInt(paper.slice(5, 7), 16);

  let targetCount = 0;
  let paintCount = 0;
  let inter = 0;
  let union = 0;
  let colorSum = 0;
  let colorN = 0;
  let messCount = 0;
  const grayP = [];
  const grayT = [];
  const mask = [];
  let lumSum = 0;
  let lumSq = 0;

  for (let i = 0; i < pd.length; i += 4) {
    const ta = td[i + 3] / 255;
    const targetOn = ta > 0.08;
    const dr = pd[i] - pr;
    const dg = pd[i + 1] - pgg;
    const db = pd[i + 2] - pb;
    const paintedOn = Math.abs(dr) + Math.abs(dg) + Math.abs(db) > 16;
    if (targetOn) targetCount++;
    if (paintedOn) paintCount++;
    if (targetOn && paintedOn) inter++;
    if (targetOn || paintedOn) {
      union++;
      // composite target over paper
      const tr = td[i] * ta + pr * (1 - ta);
      const tg = td[i + 1] * ta + pgg * (1 - ta);
      const tb = td[i + 2] * ta + pb * (1 - ta);
      const cd = Math.sqrt(0.3 * (pd[i] - tr) ** 2 + 0.59 * (pd[i + 1] - tg) ** 2 + 0.11 * (pd[i + 2] - tb) ** 2);
      colorSum += Math.max(0, 1 - cd / 180);
      colorN++;
      const lum = 0.299 * pd[i] + 0.587 * pd[i + 1] + 0.114 * pd[i + 2];
      const lumT = 0.299 * tr + 0.587 * tg + 0.114 * tb;
      grayP.push(lum);
      grayT.push(lumT);
      mask.push(1);
      lumSum += lum;
      lumSq += lum * lum;
    }
    if (paintedOn && !targetOn) messCount++;
  }

  const coverage = targetCount ? inter / targetCount : 0;
  const iou = union ? inter / union : 0;
  const mess = paintCount ? messCount / paintCount : 1;
  const color = colorN ? colorSum / colorN : 0;
  const ssimVal = ssim(grayP, grayT);
  const visual = clamp(0.42 * color + 0.26 * ssimVal + 0.18 * coverage + 0.14 * (1 - mess), 0, 1);

  // Composition metrics: balance, value contrast, horizon alignment.
  let balance = 0.5;
  let balanceN = 0;
  if (paintCount) {
    const grid = new Array(9).fill(0);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const on = Math.abs(pd[i] - pr) + Math.abs(pd[i + 1] - pgg) + Math.abs(pd[i + 2] - pb) > 16;
        if (!on) continue;
        const gx = Math.min(2, Math.floor((x / W) * 3));
        const gy = Math.min(2, Math.floor((y / H) * 3));
        grid[gy * 3 + gx]++;
        balanceN++;
      }
    }
    const mean = balanceN / 9;
    let variance = 0;
    for (const g of grid) variance += (g - mean) ** 2;
    variance /= 9;
    balance = 1 - clamp(Math.sqrt(variance) / (mean + 1), 0, 1);
  }
  const lumMean = mask.length ? lumSum / mask.length : 0;
  const lumVar = mask.length ? Math.max(0, lumSq / mask.length - lumMean ** 2) : 0;
  const valueContrast = clamp(Math.sqrt(lumVar) / 62, 0, 1);
  const horizon = meta.horizon ?? (spec?.stage >= 5 ? 0.55 : 0.5);
  const targetHorizon = targetMeta?.horizon ?? 0.55;
  const horizonScore = clamp(1 - Math.abs(horizon - targetHorizon) * 4, 0, 1);
  const composition = clamp(0.32 * horizonScore + 0.26 * balance + 0.2 * valueContrast + 0.22 * coverage, 0, 1);

  let score = visual;
  if (stage === 1) {
    const grip = clamp(meta.grip ?? 0.5, 0, 1);
    const pressure = clamp(meta.pressureScore ?? 0.5, 0, 1);
    const contact = clamp(meta.contact ?? 0.5, 0, 1);
    const steady = clamp(meta.steadiness ?? 0.5, 0, 1);
    score = 0.34 * grip + 0.2 * pressure + 0.2 * contact + 0.12 * steady + 0.14 * visual;
  } else if (stage === 2) {
    const steady = clamp(meta.steadiness ?? 0.5, 0, 1);
    const pressure = clamp(meta.pressureScore ?? 0.5, 0, 1);
    score = 0.54 * visual + 0.18 * iou + 0.18 * steady + 0.1 * pressure;
  } else if (stage === 3) {
    const colorScore = clamp(meta.colorScore ?? 0.4, 0, 1);
    score = 0.7 * colorScore + 0.3 * visual;
  } else if (stage === 4) {
    const steady = clamp(meta.steadiness ?? 0.5, 0, 1);
    const colorScore = clamp(meta.colorScore ?? 0.5, 0, 1);
    score = 0.54 * visual + 0.18 * iou + 0.16 * steady + 0.12 * colorScore;
  } else {
    score = 0.48 * visual + 0.2 * ssimVal + 0.32 * composition;
  }
  score = clamp(score, 0, 1);
  return {
    score,
    visual,
    color,
    ssim: ssimVal,
    iou,
    coverage,
    mess,
    composition,
    balance,
    valueContrast,
    stats: { targetCount, paintCount, inter, union },
  };
}

function ssim(a, b) {
  const n = a.length;
  if (!n) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let va = 0;
  let vb = 0;
  let cov = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    va += da * da;
    vb += db * db;
    cov += da * db;
  }
  va /= n;
  vb /= n;
  cov /= n;
  const C1 = 6.5025;
  const C2 = 58.5225;
  return clamp(((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)), 0, 1);
}

export function scoreColor(hex, target) {
  return colorSimilarity(hex, target);
}

export function stageThreshold(stage) {
  return CONFIG.stages.find((s) => s.id === stage)?.pass ?? 0.65;
}
