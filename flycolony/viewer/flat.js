// flycolony/viewer/flat.js — a guaranteed-smooth 2D cutaway map.
//
// Used when WebGL is software-rendered (SwiftShader), on very weak GPUs, or when
// the user picks "2D map". Same simulation, same selection, same overlays; just
// drawn with Canvas2D so it holds 60 fps anywhere. Deliberately not a second
// renderer: the 3D canvas is hidden while this one is shown.

const ZONE_COLORS = {
  orchard: '#33482c', compost: '#3d2f20', kitchen: '#5a472c', garden: '#3a462f', open: '#4a3d2e',
};

export class FlatViewer {
  constructor(canvas, sim, cfg) {
    this.canvas = canvas;
    this.sim = sim;
    this.cfg = cfg;
    this.ctx = canvas.getContext('2d');
    this.mode = 'flat';
    this.selectedId = null;
    this.heroIds = sim.heroIds || new Set();
    this.overlays = { pheromone: true, roles: false, heat: false, labels: true, zones: true };
    this.quality = 0;
    this.renderer = { domElement: canvas };
    this.sizes = { w: 1, h: 1, dpr: 1 };
    this.pheroClock = 0;
    this.phero = document.createElement('canvas');
    this.pheroCtx = this.phero.getContext('2d');
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(r.width * dpr));
    const h = Math.max(1, Math.floor(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.sizes = { w, h, dpr };
  }

  setCameraMode() { this.mode = 'flat'; }
  setZone() {}
  orbit() {}
  zoom() {}
  snapFollow() {}
  setQuality() {}

  setOverlay(k, on) {
    this.overlays[k] = on;
  }

  _toScreen(x, z) {
    const { w, h } = this.sizes;
    const s = this.sim.world.size;
    const pad = 14 * this.sizes.dpr;
    return {
      x: pad + (x / s) * (w - pad * 2),
      y: pad + (z / s) * (h - pad * 2),
    };
  }

  _toWorld(px, py) {
    const { w, h } = this.sizes;
    const s = this.sim.world.size;
    const pad = 14 * this.sizes.dpr;
    return {
      x: ((px - pad) / (w - pad * 2)) * s,
      z: ((py - pad) / (h - pad * 2)) * s,
    };
  }

  pick(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const dpr = this.sizes.dpr;
    const px = (clientX - r.left) * dpr;
    const py = (clientY - r.top) * dpr;
    let best = null;
    let bd = 22 * dpr;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const q = this._toScreen(a.x, a.z);
      const d = Math.hypot(q.x - px, q.y - py);
      if (d < bd) { bd = d; best = a.id; }
    }
    return best;
  }

  groundPoint(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return this._toWorld((clientX - r.left) * this.sizes.dpr, (clientY - r.top) * this.sizes.dpr);
  }

  update(dt, selectedAgent) {
    const g = this.ctx;
    const { w, h, dpr } = this.sizes;
    const sim = this.sim;
    const world = sim.world;
    const size = world.size;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    // base
    g.fillStyle = '#0b0907';
    g.fillRect(0, 0, w, h);
    const tile = (x0, z0, x1, z1) => {
      const a = this._toScreen(x0, z0);
      const b = this._toScreen(x1, z1);
      return [a.x, a.y, b.x - a.x, b.y - a.y];
    };

    // zones
    for (const z of world.zoneRects) {
      const [x, y, ww, hh] = tile(z.wx0, z.wz0, z.wx1, z.wz1);
      g.fillStyle = ZONE_COLORS[z.id] || '#3d3226';
      g.fillRect(x, y, ww, hh);
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 1;
      g.strokeRect(x, y, ww, hh);
    }

    // pheromone underlay (coarse, 0.25 s)
    this.pheroClock += dt;
    if (this.overlays.pheromone && this.pheroClock > 0.25) {
      this.pheroClock = 0;
      this._drawPheromone();
    }
    if (this.overlays.pheromone && this.phero.width) {
      g.globalAlpha = 0.55;
      g.drawImage(this.phero, 0, 0, w, h);
      g.globalAlpha = 1;
    }

    // structures / fruit / brood
    for (const key of Object.keys(sim.colonies)) {
      const c = sim.colonies[key];
      for (const s of c.structures) {
        const p = this._toScreen(s.x, s.z);
        const col = s.type === 'nursery' ? '#6fae6a' : s.type === 'storage' ? '#d7a85a' : s.type === 'wall' ? '#9b9488' : '#8fae5a';
        g.fillStyle = col;
        g.fillRect(p.x - 4 * dpr, p.y - 4 * dpr, 8 * dpr, 8 * dpr);
      }
      g.strokeStyle = key === 'B' ? 'rgba(127,168,200,0.45)' : 'rgba(224,163,74,0.35)';
      g.lineWidth = 1.5;
      g.beginPath();
      const n = this._toScreen(c.nest.x, c.nest.z);
      g.arc(n.x, n.y, 20 * dpr, 0, Math.PI * 2);
      g.stroke();
    }
    for (const f of world.fruit) {
      if (f.mass <= 0.02) continue;
      const p = this._toScreen(f.x, f.z);
      g.fillStyle = f.rot > 0.6 ? '#6d4a28' : '#d9862f';
      g.beginPath();
      g.arc(p.x, p.y, (1.6 + Math.min(1.4, f.mass)) * dpr, 0, Math.PI * 2);
      g.fill();
    }
    for (const key of Object.keys(sim.colonies)) {
      for (const b of sim.colonies[key].broods) {
        if (!b.alive) continue;
        const p = this._toScreen(b.x, b.z);
        g.fillStyle = b.stage === 'egg' ? '#f4ead5' : b.stage === 'pupa' ? '#8a5a33' : '#c8b48a';
        g.beginPath();
        g.arc(p.x, p.y, (b.stage === 'pupa' ? 2.4 : 1.5) * dpr, 0, Math.PI * 2);
        g.fill();
      }
    }

    // predators
    for (const p of sim.predators) {
      if (p.dead) continue;
      const q = this._toScreen(p.x, p.z);
      g.fillStyle = '#c2543f';
      g.beginPath();
      g.moveTo(q.x, q.y - 6 * dpr);
      g.lineTo(q.x + 6 * dpr, q.y + 4 * dpr);
      g.lineTo(q.x - 6 * dpr, q.y + 4 * dpr);
      g.closePath();
      g.fill();
    }

    // flies
    const roleMode = this.overlays.roles;
    for (const a of sim.agents) {
      if (!a.alive) continue;
      const p = this._toScreen(a.x, a.z);
      const roleIdx = ['Forager', 'Carrier', 'Nurse', 'Builder', 'Scout', 'Guard', 'Farmer', 'Researcher'].indexOf(a.role);
      const col = roleMode ? ['#e0a34a', '#7fc8a9', '#8fa8e0', '#e0705a', '#c58fe0', '#8fd6e0', '#d7c25a', '#b0b0b0'][roleIdx >= 0 ? roleIdx : 8] || '#8b7f6c'
        : (sim.colonies[a.colony]?.color || '#c48345');
      g.fillStyle = col;
      g.beginPath();
      g.arc(p.x, p.y, (a.mode === 'fly' ? 3.2 : 2.5) * dpr, 0, Math.PI * 2);
      g.fill();
      if (a.mode === 'fly') {
        g.strokeStyle = 'rgba(232,244,248,0.55)';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(p.x, p.y, 5 * dpr, 0, Math.PI * 2);
        g.stroke();
      }
      if (a.carrying) {
        g.fillStyle = '#ffd28a';
        g.fillRect(p.x + 3 * dpr, p.y - 4 * dpr, 2.5 * dpr, 2.5 * dpr);
      }
    }

    // selected ring
    if (selectedAgent && selectedAgent.alive) {
      const p = this._toScreen(selectedAgent.x, selectedAgent.z);
      g.strokeStyle = '#ffd28a';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(p.x, p.y, (9 + Math.sin(performance.now() * 0.006) * 2) * dpr, 0, Math.PI * 2);
      g.stroke();
    }

    // zone labels
    if (this.overlays.labels) {
      g.fillStyle = 'rgba(242,227,200,0.75)';
      g.font = `${11 * dpr}px "DM Sans", sans-serif`;
      for (const z of world.zoneRects) {
        const [x, y] = tile(z.wx0, z.wz0, z.wx1, z.wz1);
        g.fillText(z.label, x + 8 * dpr, y + 16 * dpr);
      }
    }

    // border + scale hint
    g.strokeStyle = 'rgba(224,163,74,0.35)';
    g.lineWidth = 1;
    g.strokeRect(14 * dpr, 14 * dpr, w - 28 * dpr, h - 28 * dpr);
  }

  _drawPheromone() {
    const n = 36;
    const size = this.sizes.w;
    this.phero.width = n;
    this.phero.height = n;
    const g = this.pheroCtx;
    g.clearRect(0, 0, n, n);
    const world = this.sim.world;
    const cap = this.sim.cfg.fields.cap;
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const wx = (x / n) * world.size;
        const wz = (z / n) * world.size;
        const trail = Math.max(world.sampleField('trail', wx, wz, 'A'), world.sampleField('trail', wx, wz, 'B'));
        const alarm = world.sampleField('alarm', wx, wz);
        const food = world.sampleField('food', wx, wz);
        const a = Math.min(1, (trail * 0.8 + alarm + food * 0.35) / cap);
        if (a < 0.03) continue;
        const r = Math.min(255, 180 * a + 120 * (alarm / cap));
        const gg = Math.min(255, 150 * a + 120 * (food / 3.4));
        const b = Math.min(255, 80 * a + 100 * (food / 3.4));
        g.fillStyle = `rgba(${r | 0},${gg | 0},${b | 0},${Math.min(0.55, a * 0.6)})`;
        g.fillRect(x, z, 1, 1);
      }
    }
    void size;
  }
}
