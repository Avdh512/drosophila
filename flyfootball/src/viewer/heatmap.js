// flyfootball/src/viewer/heatmap.js — 2D position heat map for the panel.

export class Heatmap {
  constructor(canvas, cfg) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cfg = cfg;
    this.w = 60;
    this.h = 36;
    this.off = document.createElement('canvas');
    this.off.width = this.w;
    this.off.height = this.h;
    this.og = this.off.getContext('2d');
    this.home = new Float32Array(this.w * this.h);
    this.away = new Float32Array(this.w * this.h);
    this.max = 1;
    this.shown = 0;
  }

  reset() {
    this.home.fill(0);
    this.away.fill(0);
    this.max = 1;
  }

  add(flies) {
    const p = this.cfg.pitch;
    for (const f of flies) {
      const x = f.p[0];
      const z = f.p[2];
      if (Math.abs(x) > p.width / 2 || Math.abs(z) > p.length / 2) continue;
      const ix = Math.floor(((x + p.width / 2) / p.width) * this.w);
      const iz = Math.floor(((z + p.length / 2) / p.length) * this.h);
      if (ix < 0 || ix >= this.w || iz < 0 || iz >= this.h) continue;
      const arr = f.team === 0 ? this.home : this.away;
      arr[iz * this.w + ix] += 1;
      this.max = Math.max(this.max, arr[iz * this.w + ix]);
    }
  }

  draw() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0d2216');
    g.addColorStop(1, '#0a1810');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    this.og.clearRect(0, 0, this.w, this.h);
    this.og.globalCompositeOperation = 'lighter';
    const cellW = this.w / 1;
    for (let z = 0; z < this.h; z++) {
      for (let x = 0; x < this.w; x++) {
        const hv = this.home[z * this.w + x] / this.max;
        const av = this.away[z * this.w + x] / this.max;
        if (hv < 0.02 && av < 0.02) continue;
        if (hv >= av) this.og.fillStyle = `rgba(224,112,90,${Math.min(0.85, hv)})`;
        else this.og.fillStyle = `rgba(111,159,224,${Math.min(0.85, av)})`;
        this.og.fillRect(x, z, 1, 1);
      }
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.8;
    ctx.drawImage(this.off, 0, 0, W, H);
    ctx.restore();

    // pitch lines
    ctx.strokeStyle = 'rgba(243,234,211,.5)';
    ctx.lineWidth = 1;
    const pad = 7;
    ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
    ctx.beginPath();
    ctx.moveTo(pad, H / 2); ctx.lineTo(W - pad, H / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, H * 0.13, 0, Math.PI * 2);
    ctx.stroke();
    // goals
    const gw = (this.cfg.pitch.goalWidth / this.cfg.pitch.width) * (W - pad * 2);
    ctx.strokeStyle = 'rgba(224,178,58,.75)';
    ctx.strokeRect(W / 2 - gw / 2, pad - 3, gw, 3);
    ctx.strokeRect(W / 2 - gw / 2, H - pad, gw, 3);
    // labels
    ctx.fillStyle = 'rgba(157,171,152,.75)';
    ctx.font = '7px "DM Mono", monospace';
    ctx.fillText('HOME', 10, H - 10);
    ctx.textAlign = 'right';
    ctx.fillText('AWAY', W - 10, H - 10);
    ctx.textAlign = 'left';
  }

  decay(factor = 0.995) {
    for (let i = 0; i < this.home.length; i++) {
      this.home[i] *= factor;
      this.away[i] *= factor;
    }
  }
}
