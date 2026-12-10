// flyfootball/src/training/persistence.js — the Node persistence layer.
//
// Contract (PLAN.md §7): a checkpoint is one JSON envelope with format,
// version, checksum, config snapshot, actor/critic weights, Adam state, RNG
// state, counters, rating history and timestamp. Writes are temp-file + rename.
// latest/best are full checkpoints; milestones are never overwritten. A resume
// test loads a checkpoint in a fresh process and compares every float.

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fnv1a } from '../../../flycore/persistence.js';

export const CKPT_FORMAT = 'flyfootball.ckpt';
export const REPLAY_FORMAT = 'flyfootball.replay';

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function pathExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

export async function readJSON(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Temp file + rename, with a copy fallback for locked Windows targets. */
export async function atomicWrite(file, data, binary = false) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  if (binary) await fs.writeFile(tmp, data);
  else await fs.writeFile(tmp, typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    // Windows can refuse to replace an open file; copy then remove.
    await fs.copyFile(tmp, file);
    await fs.unlink(tmp).catch(() => {});
  }
  return file;
}

export function makeEnvelope(name, payload, meta = {}) {
  const body = JSON.stringify(payload);
  return {
    format: CKPT_FORMAT,
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    meta,
    checksum: fnv1a(body),
    payload,
  };
}

export function verifyEnvelope(env) {
  if (!env || env.format !== CKPT_FORMAT || !env.payload) {
    return { ok: false, error: 'not a flyfootball checkpoint' };
  }
  const body = JSON.stringify(env.payload);
  if (env.checksum && fnv1a(body) !== env.checksum) {
    return { ok: false, error: 'checksum mismatch' };
  }
  return { ok: true };
}

export class CheckpointStore {
  constructor(root, cfg) {
    this.root = path.resolve(root);
    this.dir = path.resolve(cfg.persistence.checkpointDir);
    this.indexFile = path.join(this.dir, 'index.json');
    this.cfg = cfg;
    this.index = null;
  }

  async init() {
    await ensureDir(this.dir);
    if (!this.index) {
      this.index = (await readJSON(this.indexFile, null)) || { updatedAt: null, checkpoints: [] };
    }
    return this;
  }

  async save(name, payload, meta = {}) {
    await this.init();
    const env = makeEnvelope(name, payload, meta);
    const file = path.join(this.dir, `${safeName(name)}.json`);
    await atomicWrite(file, env);
    const entry = {
      name,
      file: path.basename(file),
      savedAt: env.savedAt,
      checksum: env.checksum,
      episode: payload.counter?.episode ?? 0,
      iteration: payload.counter?.iteration ?? 0,
      stage: payload.counter?.stage ?? 0,
      season: payload.counter?.season ?? 0,
      elo: meta.elo ?? payload.ratings?.elo ?? null,
      score: meta.score ?? null,
      note: meta.note || '',
      size: JSON.stringify(env).length,
    };
    const i = this.index.checkpoints.findIndex((c) => c.name === name);
    if (i >= 0) this.index.checkpoints[i] = entry;
    else this.index.checkpoints.push(entry);
    this.index.checkpoints.sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)));
    await this._prune();
    this.index.updatedAt = new Date().toISOString();
    await atomicWrite(this.indexFile, this.index);
    await atomicWrite(path.join(this.dir, 'LATEST.txt'), `${name}\n${env.savedAt}\n`);
    return { entry, env, file };
  }

  async _prune() {
    const keep = this.cfg.persistence.keepMilestones;
    const milestones = this.index.checkpoints.filter((c) => /^(season|stage|milestone)/.test(c.name));
    if (milestones.length <= keep) return;
    const drop = milestones.slice(0, milestones.length - keep);
    for (const d of drop) {
      await fs.unlink(path.join(this.dir, d.file)).catch(() => {});
      this.index.checkpoints = this.index.checkpoints.filter((c) => c.name !== d.name);
    }
  }

  async load(name) {
    await this.init();
    const entry = this.index.checkpoints.find((c) => c.name === name)
      || (await readJSON(path.join(this.dir, `${safeName(name)}.json`), null));
    const file = entry?.file ? path.join(this.dir, entry.file) : path.join(this.dir, `${safeName(name)}.json`);
    const env = await readJSON(file, null);
    if (!env) return null;
    const v = verifyEnvelope(env);
    if (!v.ok) {
      console.error(`[flyfootball] rejected ${name}: ${v.error}`);
      return null;
    }
    return env;
  }

  async loadLatest() {
    await this.init();
    return this.load('latest');
  }

  async loadBest() {
    await this.init();
    return this.load('best');
  }

  async list() {
    await this.init();
    return this.index.checkpoints.slice().sort((a, b) => b.iteration - a.iteration);
  }

  async delete(name) {
    await this.init();
    const entry = this.index.checkpoints.find((c) => c.name === name);
    if (entry) await fs.unlink(path.join(this.dir, entry.file)).catch(() => {});
    this.index.checkpoints = this.index.checkpoints.filter((c) => c.name !== name);
    this.index.updatedAt = new Date().toISOString();
    await atomicWrite(this.indexFile, this.index);
  }
}

export function safeName(name) {
  return String(name).replace(/[^a-zA-Z0-9_.-]/g, '_');
}

/** Create a unique run folder; never overwrites an earlier run. */
export async function makeRunDir(cfg) {
  const base = path.resolve(cfg.persistence.runDir);
  await ensureDir(base);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let dir = path.join(base, stamp);
  let n = 1;
  while (await pathExists(dir)) {
    dir = path.join(base, `${stamp}-${n++}`);
  }
  await ensureDir(dir);
  return dir;
}

export function environmentInfo(extra = {}) {
  return {
    time: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: (typeof process !== 'undefined' && process.env.NUMBER_OF_PROCESSORS) || null,
    pid: process.pid,
    cwd: process.cwd(),
    ...extra,
  };
}

export async function appendCSV(file, row, header = null) {
  let line = '';
  if (header) line += header.join(',') + '\n';
  line += row.map((v) => (typeof v === 'number' ? (Number.isFinite(v) ? round(v) : 0) : String(v).replaceAll(',', ';'))).join(',') + '\n';
  await ensureDir(path.dirname(file));
  await fs.appendFile(file, line, 'utf8');
}

function round(v) {
  return Math.round(v * 1e6) / 1e6;
}

/** Read a metrics.csv back into rows (used by the viewer and plotting). */
export async function readCSV(file) {
  try {
    const txt = await fs.readFile(file, 'utf8');
    const lines = txt.trim().split(/\r?\n/);
    if (lines.length < 2) return { header: [], rows: [] };
    const header = lines[0].split(',');
    const rows = lines.slice(1).map((l) => l.split(',').map(Number));
    return { header, rows };
  } catch {
    return { header: [], rows: [] };
  }
}

// ------------------------------------------------------------------ PNG -----
// Minimal RGB PNG writer (no dependency): used for learning/Elo curves.

export function writePNG(file, width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const off = y * (width * 3 + 1);
    raw[off] = 0;
    rgb.copy(raw, off + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const chunks = [];
  chunks.push(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(chunk('IHDR', ihdr));
  chunks.push(chunk('IDAT', idat));
  chunks.push(chunk('IEND', Buffer.alloc(0)));
  return atomicWrite(file, Buffer.concat(chunks), true);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0, 0);
  return Buffer.concat([len, t, data, crc]);
}

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const FONT = {
  '0': ['01110','10001','10011','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00010','00100','01000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','10000','11110','00001','00001','11110'],
  '6': ['01110','10000','10000','11110','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
  A:['01110','10001','10001','11111','10001','10001','10001'],
  B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01110','10001','10000','10000','10000','10001','01110'],
  D:['11100','10010','10001','10001','10001','10010','11100'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  F:['11111','10000','10000','11110','10000','10000','10000'],
  G:['01110','10001','10000','10111','10001','10001','01111'],
  H:['10001','10001','10001','11111','10001','10001','10001'],
  I:['01110','00100','00100','00100','00100','00100','01110'],
  J:['00111','00010','00010','00010','10010','10010','01100'],
  K:['10001','10010','10100','11000','10100','10010','10001'],
  L:['10000','10000','10000','10000','10000','10000','11111'],
  M:['10001','11011','10101','10101','10001','10001','10001'],
  N:['10001','11001','10101','10011','10001','10001','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  P:['11110','10001','10001','11110','10000','10000','10000'],
  Q:['01110','10001','10001','10001','10101','10010','01101'],
  R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'],
  T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'],
  V:['10001','10001','10001','10001','10001','01010','00100'],
  W:['10001','10001','10001','10101','10101','11011','10001'],
  X:['10001','10001','01010','00100','01010','10001','10001'],
  Y:['10001','10001','01010','00100','00100','00100','00100'],
  Z:['11111','00001','00010','00100','01000','10000','11111'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
  '.': ['00000','00000','00000','00000','00000','00110','00110'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  ':': ['00000','00110','00110','00000','00110','00110','00000'],
  '/': ['00001','00010','00010','00100','01000','01000','10000'],
  '%': ['11001','11010','00010','00100','01000','01011','10011'],
  '=': ['00000','11111','00000','11111','00000','00000','00000'],
};

function drawText(rgb, W, H, x0, y0, text, color, scale = 2) {
  let x = x0;
  for (const ch of String(text).toUpperCase()) {
    const glyph = FONT[ch] || FONT[' '];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = x + c * scale + dx;
            const py = y0 + r * scale + dy;
            if (px >= 0 && px < W && py >= 0 && py < H) setPx(rgb, W, px, py, color);
          }
        }
      }
    }
    x += 6 * scale;
  }
}

function setPx(rgb, W, x, y, c) {
  const i = (y * W + x) * 3;
  rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
}

function line(rgb, W, H, x0, y0, x1, y1, c, width = 1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + (dx * s) / steps);
    const y = Math.round(y0 + (dy * s) / steps);
    for (let ox = -width; ox <= width; ox++) {
      for (let oy = -width; oy <= width; oy++) {
        const px = x + ox;
        const py = y + oy;
        if (px >= 0 && px < W && py >= 0 && py < H) setPx(rgb, W, px, py, c);
      }
    }
  }
}

/**
 * Write a simple line chart PNG.
 * @param {string} file
 * @param {{title:string, series:Array<{name:string,color:number[],points:number[][]}>, yLabel?:string}} chart
 */
export async function writeLineChartPNG(file, chart, W = 900, H = 460) {
  const bg = [18, 26, 22];
  const grid = [44, 58, 50];
  const axis = [150, 168, 155];
  const rgb = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    rgb[i * 3] = bg[0]; rgb[i * 3 + 1] = bg[1]; rgb[i * 3 + 2] = bg[2];
  }
  const padL = 64;
  const padR = 24;
  const padT = 54;
  const padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  let minX = Infinity; let maxX = -Infinity; let minY = 0; let maxY = -Infinity;
  for (const s of chart.series) {
    for (const p of s.points) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 1; }
  if (!Number.isFinite(maxY)) maxY = 1;
  maxY = Math.max(maxY, 0.001);
  if (maxX === minX) maxX = minX + 1;
  const yPad = (maxY - minY) * 0.08 || 1;
  minY -= yPad; maxY += yPad;

  const sx = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;
  const sy = (y) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;

  // grid + axes
  for (let g = 0; g <= 4; g++) {
    const y = padT + (plotH * g) / 4;
    line(rgb, W, H, padL, y, W - padR, y, grid, 0);
    const val = maxY - ((maxY - minY) * g) / 4;
    drawText(rgb, W, H, 6, y - 7, fmt(val), axis, 1);
  }
  for (let g = 0; g <= 4; g++) {
    const x = padL + (plotW * g) / 4;
    line(rgb, W, H, x, padT, x, H - padB, grid, 0);
  }
  drawText(rgb, W, H, padL, 14, chart.title || 'FLY FOOTBALL', [236, 226, 200], 2);
  drawText(rgb, W, H, W - 150, 16, 'FLYFOOTBALL', [157, 171, 152], 1);

  for (const s of chart.series) {
    let prev = null;
    const pts = s.points.slice().sort((a, b) => a[0] - b[0]);
    for (const p of pts) {
      const x = sx(p[0]);
      const y = sy(p[1]);
      if (prev) line(rgb, W, H, prev[0], prev[1], x, y, s.color, 1);
      prev = [x, y];
    }
  }
  // legend
  let lx = padL;
  for (const s of chart.series) {
    line(rgb, W, H, lx, H - 22, lx + 18, H - 22, s.color, 1);
    drawText(rgb, W, H, lx + 24, H - 29, s.name, [200, 210, 200], 1);
    lx += 24 + String(s.name).length * 6 + 18;
  }
  return writePNG(file, W, H, rgb);
}

function fmt(v) {
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(1)}K`;
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

/** Replay store: one JSON file per match, an index for the Files panel. */
export class ReplayStore {
  constructor(cfg) {
    this.dir = path.resolve(cfg.persistence.replayDir);
    this.indexFile = path.join(this.dir, 'index.json');
  }

  async init() {
    await ensureDir(this.dir);
  }

  async save(name, replay) {
    await this.init();
    replay.format = REPLAY_FORMAT;
    replay.version = 1;
    replay.name = name;
    replay.savedAt = new Date().toISOString();
    const file = path.join(this.dir, `${safeName(name)}.json`);
    await atomicWrite(file, replay);
    const idx = (await readJSON(this.indexFile, { replays: [] })) || { replays: [] };
    idx.replays = idx.replays.filter((r) => r.name !== name);
    idx.replays.push({
      name,
      file: path.basename(file),
      savedAt: replay.savedAt,
      score: replay.score || null,
      frames: replay.frames?.length || 0,
      stage: replay.config?.stage ?? null,
      note: replay.note || '',
    });
    idx.replays.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const keep = this.cfg?.persistence?.keepReplays ?? 40;
    while (idx.replays.length > keep) {
      const drop = idx.replays.pop();
      await fs.unlink(path.join(this.dir, drop.file)).catch(() => {});
    }
    idx.updatedAt = new Date().toISOString();
    await atomicWrite(this.indexFile, idx);
    return { name, file, entry: idx.replays.find((r) => r.name === name) };
  }

  async list() {
    const idx = await readJSON(this.indexFile, { replays: [] });
    return idx.replays || [];
  }

  async load(name) {
    return readJSON(path.join(this.dir, `${safeName(name)}.json`), null);
  }

  async delete(name) {
    const idx = (await readJSON(this.indexFile, { replays: [] })) || { replays: [] };
    const e = idx.replays.find((r) => r.name === name);
    if (e) await fs.unlink(path.join(this.dir, e.file)).catch(() => {});
    idx.replays = idx.replays.filter((r) => r.name !== name);
    await atomicWrite(this.indexFile, idx);
  }
}

export const __test = { crc32, FONT };
