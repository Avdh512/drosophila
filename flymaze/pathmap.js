// flymaze/pathmap.js — the saved flight path, drawn as a multi-floor map.
// No video: every escape produces a PNG + JSON record of where the fly went.

import { FLY_PALETTE } from '../flycore/flymodel.js';

/**
 * @param {object} maze
 * @param {Array<{t:number,x:number,y:number,z:number}>} frames
 * @param {{fly?:number,time?:number,generation?:number,seed?:number,mode?:string}} meta
 * @returns {HTMLCanvasElement}
 */
export function buildPathCanvas(maze, frames, meta = {}) {
  const levels = maze.levels;
  const cols = Math.min(4, Math.max(1, levels));
  const rows = Math.ceil(levels / cols);
  const panelW = 320;
  const panelH = 250;
  const gap = 18;
  const headerH = 92;
  const footerH = 56;
  const pad = 20;
  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + cols * panelW + (cols - 1) * gap;
  canvas.height = headerH + rows * panelH + (rows - 1) * gap + footerH;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.fillStyle = '#0b110d';
  ctx.fillRect(0, 0, W, H);
  // dotted paper texture
  ctx.fillStyle = 'rgba(220, 235, 220, 0.055)';
  for (let y = 10; y < H; y += 18) {
    for (let x = 10; x < W; x += 18) ctx.fillRect(x, y, 1.5, 1.5);
  }

  const accent = FLY_PALETTE[(meta.fly || 0) % FLY_PALETTE.length];
  ctx.fillStyle = '#f4ecda';
  ctx.font = '700 34px Georgia, serif';
  ctx.fillText('Flymaze / escape path', pad, 46);
  ctx.font = '12px "DM Mono", monospace';
  ctx.fillStyle = '#9fb3a2';
  const bits = [
    `seed ${meta.seed ?? maze.seed}`,
    `generation ${meta.generation ?? '—'}`,
    `fly ${String((meta.fly ?? 0) + 1).padStart(2, '0')}`,
    `time ${meta.time != null ? meta.time.toFixed(1) + 's' : '—'}`,
    meta.mode || 'rl',
  ];
  ctx.fillText(bits.join('  ·  '), pad, 70);
  ctx.fillStyle = accent;
  ctx.fillRect(W - pad - 150, 28, 150, 8);
  ctx.fillStyle = '#9fb3a2';
  ctx.font = '11px "DM Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText('one floor at a time', W - pad, 60);
  ctx.textAlign = 'left';

  for (let l = 0; l < levels; l++) {
    const col = l % cols;
    const row = Math.floor(l / cols);
    const x0 = pad + col * (panelW + gap);
    const y0 = headerH + row * (panelH + gap);
    drawFloor(ctx, maze, l, x0, y0, panelW, panelH, frames, accent, meta);
  }

  ctx.fillStyle = '#72857a';
  ctx.font = '11px "DM Mono", monospace';
  ctx.fillText(
    'saved from the lived simulation · pheromone memory and the policy checkpoint are separate files',
    pad,
    H - 22,
  );
  ctx.fillStyle = accent;
  ctx.fillRect(pad, H - 12, Math.min(120, W * 0.1), 4);
  return canvas;
}

function drawFloor(ctx, maze, level, x0, y0, w, h, frames, accent, meta) {
  const W = maze.width;
  const H = maze.depth;
  const pad = 12;
  const labelH = 24;
  const s = Math.min((w - pad * 2) / W, (h - pad * 2 - labelH) / H);
  const ox = x0 + (w - W * s) / 2;
  const oy = y0 + labelH + (h - labelH - H * s) / 2;
  const px = (x) => ox + x * s;
  const pz = (z) => oy + z * s;
  const cx = (x) => ox + (x + 0.5) * s;
  const cz = (z) => oy + (z + 0.5) * s;

  ctx.fillStyle = '#111a14';
  ctx.strokeStyle = '#2a3a30';
  ctx.lineWidth = 1;
  roundRect(ctx, x0, y0, w, h, 10);
  ctx.fill();
  ctx.stroke();

  // floor label
  ctx.fillStyle = level === maze.exit.level ? '#8fffc4' : '#c6d5c9';
  ctx.font = '600 12px "DM Sans", sans-serif';
  ctx.fillText(`FLOOR ${String(level + 1).padStart(2, '0')}`, x0 + pad, y0 + 18);
  ctx.fillStyle = '#6f8376';
  ctx.font = '10px "DM Mono", monospace';
  if (level === maze.start.level) ctx.fillText('entrance', x0 + 92, y0 + 18);
  if (level === maze.exit.level) ctx.fillText('exit window', x0 + 92, y0 + 18);

  // cells
  for (let x = 0; x < W; x++) {
    for (let z = 0; z < H; z++) {
      ctx.fillStyle = (x + z) % 2 ? 'rgba(62, 84, 67, .32)' : 'rgba(55, 76, 60, .32)';
      ctx.fillRect(px(x), pz(z), s, s);
    }
  }
  // shafts
  for (const sh of maze.shafts) {
    if (level < sh.from || level > sh.to) continue;
    ctx.fillStyle = 'rgba(55, 151, 231, .3)';
    ctx.strokeStyle = 'rgba(90, 170, 240, .65)';
    ctx.beginPath();
    ctx.arc(cx(sh.x), cz(sh.z), Math.max(2.5, (sh.radius / maze.cell) * s * 0.8), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  // walls
  ctx.strokeStyle = 'rgba(208, 225, 211, .48)';
  ctx.lineWidth = Math.max(1, s * 0.07);
  ctx.lineCap = 'round';
  for (let x = 0; x <= W; x++) {
    for (let z = 0; z < H; z++) {
      let wall = x === 0 || x === W;
      if (!wall) wall = maze.wallW[(level * W + x) * H + z] === 1;
      if (!wall) continue;
      ctx.beginPath();
      ctx.moveTo(px(x), pz(z));
      ctx.lineTo(px(x), pz(z + 1));
      ctx.stroke();
    }
  }
  for (let x = 0; x < W; x++) {
    for (let z = 0; z <= H; z++) {
      let wall = z === 0 || z === H;
      if (!wall) wall = maze.wallN[(level * W + x) * H + z] === 1;
      if (!wall) continue;
      ctx.beginPath();
      ctx.moveTo(px(x), pz(z));
      ctx.lineTo(px(x + 1), pz(z));
      ctx.stroke();
    }
  }
  // starts + hub + exit
  for (const st of maze.starts || [maze.start]) {
    if (st.level !== level) continue;
    ctx.strokeStyle = '#ffd46a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx(st.cell[0]), cz(st.cell[1]), Math.max(3, s * 0.32), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (maze.hub && maze.hub.level === level) {
    ctx.strokeStyle = '#d12a22';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx(maze.hub.cell[0]), cz(maze.hub.cell[1]), Math.max(3, s * 0.38), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (maze.exit.level === level) {
    const ex = cx(maze.exit.cell[0]);
    const ez = cz(maze.exit.cell[1]);
    ctx.fillStyle = '#8fffc4';
    ctx.shadowColor = '#8fffc4';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(ex, ez - s * 0.34);
    ctx.lineTo(ex + s * 0.3, ez);
    ctx.lineTo(ex, ez + s * 0.34);
    ctx.lineTo(ex - s * 0.3, ez);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // the path, floor by floor
  const pts = [];
  for (const f of frames) {
    const c = maze.cellAt(f.x, f.y, f.z);
    pts.push({ l: c.l, X: ox + (f.x / maze.cell) * s, Z: oy + (f.z / maze.cell) * s });
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1.6, s * 0.13);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = accent;
  ctx.shadowBlur = 5;
  let run = false;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.l !== level) {
      run = false;
      continue;
    }
    if (!run) {
      ctx.beginPath();
      ctx.moveTo(p.X, p.Z);
      run = true;
    }
    ctx.lineTo(p.X, p.Z);
    if (i === pts.length - 1 || (pts[i + 1] && pts[i + 1].l !== level)) {
      ctx.stroke();
      run = false;
    }
  }
  ctx.shadowBlur = 0;
  const first = pts.find((p) => p.l === level);
  const last = [...pts].reverse().find((p) => p.l === level);
  for (const p of [first, last]) {
    if (!p) continue;
    ctx.fillStyle = '#f4ecda';
    ctx.beginPath();
    ctx.arc(p.X, p.Z, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
