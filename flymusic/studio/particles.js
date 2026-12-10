// flymusic/studio/particles.js — note particles, wingbeat trails and speech.

import * as THREE from '../../flycore/vendor/three.module.min.js';

const MAX = 260;

function circleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,235,180,0.9)');
  grd.addColorStop(0.75, 'rgba(255,190,120,0.25)');
  grd.addColorStop(1, 'rgba(255,190,120,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class NoteParticles {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.enabled = opts.enabled !== false;
    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(MAX * 3);
    this.colors = new Float32Array(MAX * 3);
    this.sizes = new Float32Array(MAX);
    this.lives = new Float32Array(MAX);
    this.vels = new Float32Array(MAX * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.lives, 1));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: circleTexture() } },
      vertexShader: `
        attribute vec3 aColor; attribute float aSize; attribute float aLife;
        varying vec3 vColor; varying float vLife;
        void main() {
          vColor = aColor; vLife = aLife;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (260.0 / max(0.1, -mv.z)) * (0.25 + aLife * 0.9);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uTex; varying vec3 vColor; varying float vLife;
        void main() {
          vec4 t = texture2D(uTex, gl_PointCoord);
          if (t.a < 0.02) discard;
          gl_FragColor = vec4(vColor, t.a * (0.15 + vLife * 0.85));
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
    this.cursor = 0;
    this.alive = 0;
  }

  spawn(position, color, count = 6, opts = {}) {
    if (!this.enabled) return;
    const col = new THREE.Color(color || '#ffd27a');
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;
      const spread = opts.spread ?? 0.35;
      this.positions[i * 3] = position.x + (Math.random() - 0.5) * spread;
      this.positions[i * 3 + 1] = position.y + Math.random() * 0.25;
      this.positions[i * 3 + 2] = position.z + (Math.random() - 0.5) * spread;
      const sp = opts.speed ?? 0.55;
      this.vels[i * 3] = (Math.random() - 0.5) * sp;
      this.vels[i * 3 + 1] = 0.35 + Math.random() * sp;
      this.vels[i * 3 + 2] = (Math.random() - 0.5) * sp;
      this.colors[i * 3] = col.r;
      this.colors[i * 3 + 1] = col.g;
      this.colors[i * 3 + 2] = col.b;
      this.sizes[i] = (opts.size ?? 0.13) * (0.6 + Math.random() * 0.8);
      this.lives[i] = 1;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < MAX; i++) {
      if (this.lives[i] <= 0) continue;
      alive++;
      this.lives[i] -= dt * 0.55;
      this.positions[i * 3] += this.vels[i * 3] * dt;
      this.positions[i * 3 + 1] += this.vels[i * 3 + 1] * dt;
      this.positions[i * 3 + 2] += this.vels[i * 3 + 2] * dt;
      this.vels[i * 3 + 1] -= dt * 0.35;
      if (this.lives[i] < 0) this.lives[i] = 0;
    }
    this.alive = alive;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
  }
}

export class WingTrail {
  constructor(scene, color = '#e0705a', points = 36) {
    this.scene = scene;
    this.n = points;
    this.pos = new Float32Array(points * 3);
    this.points = [];
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.line = new THREE.Line(this.geo, this.mat);
    this.line.frustumCulled = false;
    this.line.renderOrder = 3;
    scene.add(this.line);
    this.filled = 0;
    this.initialized = false;
  }

  setColor(color) {
    this.mat.color.set(color);
  }

  push(p, dt = 0) {
    if (!this.initialized) {
      this.initialized = true;
      for (let i = 0; i < this.n; i++) this.points.push({ x: p.x, y: p.y, z: p.z });
    }
    this.points.push({ x: p.x, y: p.y, z: p.z });
    while (this.points.length > this.n) this.points.shift();
    const count = this.points.length;
    for (let i = 0; i < count; i++) {
      const q = this.points[i];
      this.pos[i * 3] = q.x;
      this.pos[i * 3 + 1] = q.y;
      this.pos[i * 3 + 2] = q.z;
    }
    this.filled = count;
    this.geo.setDrawRange(0, count);
    this.geo.attributes.position.needsUpdate = true;
    this.mat.opacity = 0.18 + Math.min(0.38, (count / this.n) * 0.38);
  }

  clear() {
    this.filled = 0;
    this.points.length = 0;
    this.initialized = false;
    this.geo.setDrawRange(0, 0);
    this.geo.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.scene.remove(this.line);
  }
}

export class SpeechBubble {
  constructor(scene, flyName) {
    this.scene = scene;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 170;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.scale.set(1.9, 0.63, 1);
    this.sprite.visible = false;
    this.sprite.renderOrder = 10;
    scene.add(this.sprite);
    this.flyName = flyName;
    this.timer = 0;
    this.text = '';
  }

  say(text, seconds = 3.2) {
    this.text = String(text).slice(0, 120);
    this.timer = seconds;
    this.sprite.visible = true;
    this._draw();
  }

  _draw() {
    const g = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,249,236,0.97)';
    g.strokeStyle = 'rgba(160,135,100,0.7)';
    g.lineWidth = 3;
    const r = 26;
    g.beginPath();
    g.moveTo(r, 12);
    g.arcTo(w - 12, 12, w - 12, h - 34, r);
    g.arcTo(w - 12, h - 34, 12, h - 34, r);
    g.lineTo(80, h - 34);
    g.lineTo(52, h - 8);
    g.lineTo(58, h - 34);
    g.arcTo(12, h - 34, 12, 12, r);
    g.arcTo(12, 12, w - 12, 12, r);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(90,70,50,0.9)';
    g.font = '600 18px "DM Sans", sans-serif';
    g.fillText(this.flyName, 28, 46);
    g.fillStyle = '#2e2a24';
    g.font = '500 23px "DM Sans", sans-serif';
    const words = this.text.split(' ');
    let line = '';
    let y = 84;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (g.measureText(test).width > w - 56 && line) {
        g.fillText(line, 28, y);
        line = word;
        y += 29;
      } else line = test;
      if (y > h - 30) break;
    }
    if (line) g.fillText(line, 28, y);
    this.tex.needsUpdate = true;
  }

  update(dt, position) {
    if (this.timer > 0) {
      this.timer -= dt;
      this.sprite.position.set(position.x, position.y + 0.95, position.z);
      this.mat.opacity = Math.min(1, this.timer * 2);
      if (this.timer <= 0) this.sprite.visible = false;
    }
  }

  dispose() {
    this.tex.dispose();
    this.mat.dispose();
    this.scene.remove(this.sprite);
  }
}

export class ParticleField {
  constructor(scene) {
    this.scene = scene;
    this.notes = new NoteParticles(scene);
    this.trails = new Map();
  }

  trail(id, color) {
    if (!this.trails.has(id)) this.trails.set(id, new WingTrail(this.scene, color));
    return this.trails.get(id);
  }

  spawnNote(pos, color, count) {
    this.notes.spawn(pos, color, count);
  }

  update(dt) {
    this.notes.update(dt);
    for (const t of this.trails.values()) {
      // trails are pushed by the band; just keep opacity stable
      t.mat.opacity = Math.min(0.6, t.mat.opacity);
    }
  }
}
