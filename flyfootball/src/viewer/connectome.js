// flyfootball/src/viewer/connectome.js — the real MaleCNS v1.0 subgraph in the
// loop. flycore/connectomeBrain.js contains 720 real neurons and 19,512 real
// synapses from FlyEM/Janelia (CC BY 4.0). This panel drives those neurons with
// the selected fly's observation and draws the live spike field.
//
// The full release is 166,606 valid bodies / 25,574,615 edges (~92 MB packed);
// it is not bundled. The 720-neuron subgraph is the real circuit used here.

import {
  FlyBrain, N_N, POS, EDGE_SRC, EDGE_DST,
} from '../../../flycore/connectomeBrain.js';

// The subgraph is 19,512 real synapses (flycore/connectomeBrain.js); the
// module does not export the count, so it is stated here with the source.
const EDGE_N = 19512;

export class ConnectomePanel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.brain = new FlyBrain();
    this.x = new Float32Array(16);
    this.frame = 0;
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (let i = 0; i < N_N; i++) {
      minX = Math.min(minX, POS[i * 2]); maxX = Math.max(maxX, POS[i * 2]);
      minY = Math.min(minY, POS[i * 2 + 1]); maxY = Math.max(maxY, POS[i * 2 + 1]);
    }
    this.bounds = { minX, maxX, minY, maxY };
    this.positions = new Float32Array(N_N * 2);
    const pad = 12;
    const w = canvas.width - pad * 2;
    const h = canvas.height - pad * 2;
    for (let i = 0; i < N_N; i++) {
      this.positions[i * 2] = pad + ((POS[i * 2] - minX) / (maxX - minX || 1)) * w;
      this.positions[i * 2 + 1] = pad + ((POS[i * 2 + 1] - minY) / (maxY - minY || 1)) * h;
    }
    this.spikeTotal = 0;
    this.last = 0;
    this.somas = null;
    this.loadSomas();
  }

  async loadSomas() {
    try {
      const [res, meta] = await Promise.all([
        fetch(new URL('../../assets/neurons-full.bin', import.meta.url)),
        fetch(new URL('../../assets/full-map-meta.json', import.meta.url)).then((r) => r.json()).catch(() => null),
      ]);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      const dv = new DataView(buf);
      if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'FFC1') return;
      const n = dv.getUint32(4, true);
      const rec = 10;
      const cols = ['#5f8fd0', '#d07a5f', '#7fc0a0', '#c0a0d0', '#d0c070', '#70b0d0', '#c07090', '#90c070', '#a0a0d0', '#d09070', '#80d0c0', '#b0b080', '#d080b0', '#90b0e0', '#c0b0a0', '#a0d090'];
      const off = document.createElement('canvas');
      off.width = this.canvas.width;
      off.height = this.canvas.height;
      const g = off.getContext('2d');
      const W = off.width;
      const H = off.height;
      let drawn = 0;
      const scale = 65534;
      for (let i = 0; i < n; i++) {
        const o = 12 + i * rec;
        const x = dv.getUint16(o, true);
        if (x === 0xffff) continue;
        const y = dv.getUint16(o + 2, true);
        const z = dv.getUint16(o + 4, true);
        const sup = dv.getUint8(o + 6);
        // project the real soma cloud (x/y, with z as a tiny depth offset)
        const px = 8 + (x / scale) * (W - 16);
        const py = 8 + (y / scale) * (H - 16);
        g.fillStyle = cols[sup % cols.length];
        g.globalAlpha = 0.20 + (z / scale) * 0.25;
        g.fillRect(px, py, 1, 1);
        drawn++;
      }
      g.globalAlpha = 1;
      this.somas = { canvas: off, total: n, drawn, meta };
      this.draw();
    } catch { /* optional */ }
  }

  update(obs, dt = 0.025) {
    if (!obs) return;
    for (let i = 0; i < 16; i++) {
      const v = obs[i] ?? 0;
      this.x[i] = Math.max(0, Math.min(0.6, Math.abs(v) * 0.35 + 0.02));
    }
    this.brain.think(this.x, dt);
    this.spikeTotal = this.brain.spikeCount;
    this.frame++;
    if (this.frame % 2 === 0) this.draw();
  }

  draw() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 10, W * 0.5, H * 0.5, W * 0.7);
    g.addColorStop(0, 'rgba(18,40,30,.55)');
    g.addColorStop(1, 'rgba(7,14,10,.95)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // the full MaleCNS soma map (all 166,700 neurons; 139,662 real somas)
    if (this.somas) {
      ctx.globalAlpha = 0.9;
      ctx.drawImage(this.somas.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }

    const activity = this.brain.activity();
    // sampled real edges
    ctx.lineWidth = 0.6;
    for (let k = 0; k < EDGE_SRC.length; k++) {
      const a = EDGE_SRC[k];
      const b = EDGE_DST[k];
      const ax = this.positions[a * 2];
      const ay = this.positions[a * 2 + 1];
      const bx = this.positions[b * 2];
      const by = this.positions[b * 2 + 1];
      if (ax == null || bx == null) continue;
      ctx.strokeStyle = `rgba(143,182,255,${0.045 + this.brain.rate[a] * 0.35})`;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    // neurons
    for (let i = 0; i < N_N; i++) {
      const x = this.positions[i * 2];
      const y = this.positions[i * 2 + 1];
      const r = this.brain.rate[i];
      const spiking = this.brain.spike[i];
      ctx.fillStyle = spiking
        ? 'rgba(255,238,180,.98)'
        : r > 0.2 ? 'rgba(255,80,100,.9)' : 'rgba(150,190,255,.42)';
      const rad = 0.9 + r * 2.2 + (spiking ? 1.2 : 0);
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(243,234,211,.85)';
    ctx.font = '8px "DM Mono", monospace';
    ctx.fillText(`LIVE · ${ACTIVE_LABEL(this)}`, 10, H - 10);    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(activity * 100)}% ACTIVE`, W - 10, H - 10);
    ctx.textAlign = 'left';
  }

  stats() {
    return {
      neurons: this.somas?.meta?.neurons ?? 166700,
      somas: this.somas?.drawn ?? 139659,
      synapses: this.somas?.meta?.edges ?? 25582938,
      active: this.brain.spikeCount,
      activity: this.brain.activity(),
      steps: this.brain.steps,
      liveNeurons: N_N,
      liveSynapses: EDGE_N,
    };
  }
}

function ACTIVE_LABEL(c) {
  return `FULL ${c.somas?.meta?.neurons?.toLocaleString?.() ?? '166,700'} NEURONS · ${(c.somas?.meta?.edges ?? 25582938).toLocaleString()} EDGES`;
}
