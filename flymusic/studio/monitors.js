// flymusic/studio/monitors.js — three DAW screens with real live canvases.
// waveform + spectrum · piano roll · mixer/learning. Updated at ~15 Hz.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { noteName } from '../audio/theory.js';

const W = 512;
const H = 300;

function canvasTexture() {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { canvas: c, ctx: c.getContext('2d'), tex };
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export class MonitorWall {
  constructor({ config, scene, onSelect }) {
    this.config = config;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'monitors';
    const d = config.studio.desk;
    this.group.position.set(...d.pos);
    this.group.rotation.y = d.rotY || 0;
    scene.add(this.group);
    this.screens = [];
    this.onSelect = onSelect || (() => {});
    this._build();
  }

  _build() {
    const desk = this.config.studio.desk.pos;
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.6, metalness: 0.15 });
    const standMat = new THREE.MeshStandardMaterial({ color: 0x1e1a18, roughness: 0.7 });
    const offsets = [-2.15, 0, 2.15];
    const kinds = ['scope', 'roll', 'mix'];
    offsets.forEach((ox, i) => {
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.35, 0.12), bezelMat);
      bezel.position.set(ox, 2.55, -0.02);
      bezel.castShadow = true;
      this.group.add(bezel);
      const s = canvasTexture();
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.9, 1.2),
        new THREE.MeshBasicMaterial({ map: s.tex, toneMapped: false }),
      );
      screen.position.set(ox, 2.55, 0.052);
      screen.userData.kind = kinds[i];
      screen.userData.monitor = i;
      this.group.add(screen);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.64, 12), standMat);
      neck.position.set(ox, 1.7, 0);
      this.group.add(neck);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.42), standMat);
      base.position.set(ox, 1.4, 0);
      this.group.add(base);
      this.screens.push({ ...s, screen, kind: kinds[i], index: i, last: 0 });
    });
    // tiny LED strip under the desk edge
    const led = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.035, 0.035), new THREE.MeshBasicMaterial({ color: 0xffb066 }));
    led.position.set(0, 2.12, 0.52);
    this.group.add(led);
    this.led = led;
  }

  update(state, force = false) {
    const now = performance.now();
    for (const s of this.screens) {
      if (!force && now - s.last < 1000 / (this.config.ui.monitorHz || 15)) continue;
      s.last = now;
      if (s.kind === 'scope') this._drawScope(s, state);
      else if (s.kind === 'roll') this._drawRoll(s, state);
      else this._drawMix(s, state);
      s.tex.needsUpdate = true;
    }
    if (this.led) this.led.material.color.setHSL(0.08 + (state.beatPulse || 0) * 0.02, 0.8, 0.55 + (state.beatPulse || 0) * 0.2);
  }

  _frame(ctx, title, accent = '#8fd6c0') {
    ctx.fillStyle = '#12181a';
    ctx.fillRect(0, 0, W, H);
    // subtle grid
    ctx.strokeStyle = 'rgba(140,210,190,0.055)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.fillStyle = accent;
    ctx.font = '600 15px "DM Mono", monospace';
    ctx.fillText(title, 16, 24);
    ctx.fillStyle = 'rgba(230,240,235,0.35)';
    ctx.font = '11px "DM Mono", monospace';
  }

  _drawScope(s, state) {
    const ctx = s.ctx;
    this._frame(ctx, 'SCOPE · WAVE + SPECTRUM', '#9fe0c4');
    const wave = state.waveform;
    const spec = state.spectrum;
    // spectrum bars
    if (spec) {
      const n = 48;
      const bw = (W - 32) / n;
      for (let i = 0; i < n; i++) {
        const v = spec[Math.floor((i / n) * spec.length * 0.72)] / 255;
        const h = v * 92;
        const hue = 155 + (i / n) * 55;
        ctx.fillStyle = `hsla(${hue}, 62%, ${38 + v * 28}%, 0.72)`;
        ctx.fillRect(16 + i * bw, 132 + (92 - h), bw - 2, h);
      }
    }
    // waveform
    if (wave) {
      ctx.strokeStyle = '#f0c987';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < W - 32; i++) {
        const v = wave[Math.floor((i / (W - 32)) * wave.length)] / 128 - 1;
        const x = 16 + i;
        const y = 234 + v * 34;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(230,240,235,0.65)';
    ctx.font = '12px "DM Mono", monospace';
    ctx.fillText(`${state.tempo || 92} BPM`, 16, 280);
    ctx.fillText(`${state.beatInBar ?? 0} / ${state.beatsPerBar ?? 4}`, 112, 280);
    ctx.fillText(`${state.key || 'C'} ${state.scale || 'majorPentatonic'}`, 200, 280);
    // level meter
    const lvl = state.level ?? 0;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(W - 150, 270, 130, 8);
    ctx.fillStyle = lvl > 0.8 ? '#e0705a' : '#9fe0c4';
    ctx.fillRect(W - 150, 270, 130 * Math.min(1, lvl * 1.6), 8);
  }

  _drawRoll(s, state) {
    const ctx = s.ctx;
    this._frame(ctx, 'PIANO ROLL · LIVE', '#e0a0b8');
    const notes = state.notes || [];
    const beat = state.beatFloat || 0;
    const bars = 8;
    const beatW = (W - 40) / bars;
    const lo = 48;
    const hi = 84;
    const rowH = (H - 72) / (hi - lo);
    // keys
    for (let m = lo; m <= hi; m++) {
      const pc = m % 12;
      const black = [1, 3, 6, 8, 10].includes(pc);
      ctx.fillStyle = black ? 'rgba(10,14,14,0.6)' : 'rgba(180,230,210,0.035)';
      if (!black) ctx.fillRect(0, 40 + (hi - m) * rowH, W, rowH);
    }
    // notes
    for (const n of notes) {
      const b = ((n.beat ?? 0) - (beat - bars / 2) + bars) % bars;
      const x = 20 + b * beatW;
      const y = 40 + (hi - Math.max(lo, Math.min(hi, n.midi))) * rowH;
      const w = Math.max(5, (n.dur || 0.5) * beatW);
      ctx.fillStyle = n.color || 'rgba(240,190,140,0.85)';
      roundRect(ctx, x, y - rowH * 0.38, w, Math.max(3, rowH * 0.9), 2);
      ctx.fill();
    }
    // playhead
    ctx.strokeStyle = 'rgba(255,220,160,0.9)';
    ctx.lineWidth = 2;
    const px = 20 + (bars / 2) * beatW;
    ctx.beginPath();
    ctx.moveTo(px, 40);
    ctx.lineTo(px, H - 30);
    ctx.stroke();
    // labels
    ctx.fillStyle = 'rgba(230,240,235,0.55)';
    ctx.font = '11px "DM Mono", monospace';
    ctx.fillText(noteName(72), 20, H - 10);
    ctx.fillText('bar ' + (1 + Math.floor(beat / (state.beatsPerBar || 4))), W - 100, H - 10);
  }

  _drawMix(s, state) {
    const ctx = s.ctx;
    this._frame(ctx, 'MIX · BAND', '#f0c987');
    const flies = state.flies || [];
    const n = Math.max(1, flies.length);
    const colW = (W - 40) / n;
    flies.forEach((f, i) => {
      const x = 20 + i * colW;
      const lvl = f.level ?? 0;
      const hue = f.hue ?? 20;
      ctx.fillStyle = `hsla(${hue}, 55%, 52%, 0.85)`;
      ctx.beginPath();
      ctx.arc(x + colW / 2, 78, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(235,240,235,0.8)';
      ctx.font = '600 11px "DM Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(f.name || 'fly', x + colW / 2, 108);
      // fader
      const top = 128;
      const h = 108;
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x + colW / 2 - 4, top, 8, h);
      ctx.fillStyle = `hsla(${hue}, 60%, 58%, 0.9)`;
      const fh = h * Math.min(1, lvl * 1.7);
      ctx.fillRect(x + colW / 2 - 4, top + h - fh, 8, fh);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(x + colW / 2 - 12, top + h - fh - 3, 24, 4);
      ctx.fillStyle = 'rgba(230,240,235,0.45)';
      ctx.font = '10px "DM Mono", monospace';
      ctx.fillText(f.role || '', x + colW / 2, 258);
      ctx.fillText(f.muted ? 'MUTE' : f.solo ? 'SOLO' : 'live', x + colW / 2, 274);
    });
    // stage + score
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(230,240,235,0.7)';
    ctx.font = '12px "DM Mono", monospace';
    ctx.fillText(`stage ${state.stage ?? 1} · ${Math.round((state.stageScore ?? 0) * 100)}%`, 16, 292);
    // sparkline
    const curve = state.curve || [];
    if (curve.length > 2) {
      ctx.strokeStyle = 'rgba(159,224,196,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < curve.length; i++) {
        const x = W - 150 + (i / (curve.length - 1)) * 130;
        const y = 292 - curve[i].score * 28;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.textAlign = 'left';
  }
}
