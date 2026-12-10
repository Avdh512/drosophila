// flymusic/ui/pianoroll.js — clickable 16-step piano roll for imitation.

import { noteName, parseKey, quantize, scalePcs } from '../audio/theory.js';

const ROWS = 12; // one octave, C4..B4
const COLS = 16; // 8 beats of eighth notes
const TOP = 26;
const LEFT = 48;

export class PianoRollEditor {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.key = opts.key || 'C';
    this.scale = opts.scale || 'majorPentatonic';
    this.notes = new Set(); // "row:col"
    this.onPlay = opts.onPlay || (() => {});
    this.onTeach = opts.onTeach || (() => {});
    this.down = false;
    this._bind();
    this.draw();
  }

  setKey(key, scale) {
    this.key = key || this.key;
    this.scale = scale || this.scale;
    this.draw();
  }

  _bind() {
    const pos = (ev) => {
      const r = this.canvas.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * this.canvas.width;
      const y = ((ev.clientY - r.top) / r.height) * this.canvas.height;
      const col = Math.floor(((x - LEFT) / (this.canvas.width - LEFT - 12)) * COLS);
      const row = Math.floor(((y - TOP) / (this.canvas.height - TOP - 14)) * ROWS);
      return { col, row };
    };
    this.canvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.down = true;
      const { col, row } = pos(ev);
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
      const k = `${row}:${col}`;
      if (ev.shiftKey || ev.button === 2) this.notes.delete(k);
      else this.notes.add(k);
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (ev) => {
      if (!this.down) return;
      const { col, row } = pos(ev);
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
      this.notes.add(`${row}:${col}`);
      this.draw();
    });
    window.addEventListener('pointerup', () => { this.down = false; });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  rowToMidi(row) {
    return 71 - row; // B4 at top, C4 at bottom
  }

  getMelody() {
    const pcs = scalePcs(this.key, this.scale);
    const notes = [...this.notes].map((k) => {
      const [row, col] = k.split(':').map(Number);
      const raw = this.rowToMidi(row);
      const midi = quantize(raw, this.key, this.scale);
      return { beat: col * 0.5, dur: 0.5, midi, velocity: 0.8, quantized: midi !== raw };
    });
    notes.sort((a, b) => a.beat - b.beat);
    // merge adjacent identical notes into longer ones
    const merged = [];
    for (const n of notes) {
      const last = merged[merged.length - 1];
      if (last && last.midi === n.midi && Math.abs(n.beat - (last.beat + last.dur)) < 1e-6) last.dur += n.dur;
      else merged.push({ ...n });
    }
    return merged;
  }

  clear() {
    this.notes.clear();
    this.draw();
  }

  play() {
    this.onPlay(this.getMelody());
  }

  teach() {
    this.onTeach(this.getMelody());
  }

  draw() {
    const g = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#fffaf0';
    g.fillRect(0, 0, W, H);
    const gridW = W - LEFT - 12;
    const gridH = H - TOP - 14;
    const cellW = gridW / COLS;
    const cellH = gridH / ROWS;
    const pcs = scalePcs(this.key, this.scale);
    // rows
    for (let r = 0; r < ROWS; r++) {
      const midi = this.rowToMidi(r);
      const inScale = pcs.includes(((midi % 12) + 12) % 12);
      const black = [1, 3, 6, 8, 10].includes(midi % 12);
      g.fillStyle = inScale ? (black ? '#f1e7d3' : '#fbf4e6') : '#f0ebe1';
      g.fillRect(LEFT, TOP + r * cellH, gridW, cellH);
      g.fillStyle = inScale ? '#5a4a36' : '#9b8a74';
      g.font = '10px "DM Mono", monospace';
      g.fillText(noteName(midi), 8, TOP + r * cellH + cellH * 0.7);
      g.strokeStyle = 'rgba(140,120,90,0.1)';
      g.beginPath();
      g.moveTo(LEFT, TOP + r * cellH);
      g.lineTo(LEFT + gridW, TOP + r * cellH);
      g.stroke();
    }
    // columns / beats
    for (let c = 0; c <= COLS; c++) {
      const x = LEFT + c * cellW;
      const beat = c % 2 === 0;
      g.strokeStyle = beat ? 'rgba(110,90,65,0.24)' : 'rgba(140,120,90,0.1)';
      g.lineWidth = beat ? 1.5 : 1;
      g.beginPath();
      g.moveTo(x, TOP);
      g.lineTo(x, TOP + gridH);
      g.stroke();
      if (c < COLS && c % 2 === 0) {
        g.fillStyle = 'rgba(120,100,75,0.5)';
        g.font = '9px "DM Mono", monospace';
        g.fillText(`${c / 2 + 1}`, x + 3, TOP - 8);
      }
    }
    // notes
    for (const k of this.notes) {
      const [r, c] = k.split(':').map(Number);
      const midi = this.rowToMidi(r);
      const x = LEFT + c * cellW + 2;
      const y = TOP + r * cellH + 2;
      g.fillStyle = pcs.includes(((midi % 12) + 12) % 12) ? '#7d9470' : '#d98c86';
      g.beginPath();
      const rr = 4;
      g.roundRect?.(x, y, cellW - 3, cellH - 3, rr);
      if (g.roundRect) g.fill();
      else g.fillRect(x, y, cellW - 3, cellH - 3);
      g.fillStyle = 'rgba(255,250,240,0.9)';
      g.font = '8px "DM Mono", monospace';
      g.fillText(noteName(midi), x + 3, y + cellH * 0.62);
    }
    g.strokeStyle = 'rgba(120,100,75,0.35)';
    g.lineWidth = 1;
    g.strokeRect(LEFT, TOP, gridW, gridH);
    g.fillStyle = 'rgba(110,90,65,0.6)';
    g.font = '10px "DM Sans", sans-serif';
    g.fillText('click to add · shift-click to remove · notes snap to the scale', LEFT, H - 2);
  }
}

export function mountPianoRoll(canvas, buttons, opts = {}) {
  const ed = new PianoRollEditor(canvas, opts);
  if (buttons?.play) buttons.play.addEventListener('click', () => ed.play());
  if (buttons?.teach) buttons.teach.addEventListener('click', () => ed.teach());
  if (buttons?.clear) buttons.clear.addEventListener('click', () => ed.clear());
  return ed;
}
