// flyfootball/src/viewer/audio.js — tiny synthesised stadium sound.
// No samples; WebAudio only. Starts after the first user gesture.

export class StadiumAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.started = false;
  }

  async start() {
    if (this.started) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    this._crowd();
    this.started = true;
  }

  _crowd() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.985 + (Math.random() * 2 - 1) * 0.015;
      d[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.55;
    const g = ctx.createGain();
    g.gain.value = 0.55;
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.frequency.value = 0.11;
    lg.gain.value = 0.18;
    lfo.connect(lg).connect(g.gain);
    src.connect(bp).connect(g).connect(this.master);
    src.start();
    lfo.start();
    this.crowdGain = g;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  _env(node, t0, a, d, peak = 0.2) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    node.connect(g).connect(this.master);
    return g;
  }

  kick(power = 1) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.08);
    this._env(o, t, 0.005, 0.12, Math.min(0.5, 0.18 * power));
    o.start(t); o.stop(t + 0.2);
    // click
    const n = this.ctx.createBufferSource();
    const b = this.ctx.createBuffer(1, 600, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = b;
    this._env(n, t, 0.002, 0.05, 0.12);
    n.start(t);
  }

  goal() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      this._env(o, t + i * 0.11, 0.01, 0.4, 0.16);
      o.start(t + i * 0.11); o.stop(t + i * 0.11 + 0.55);
    });
    if (this.crowdGain) {
      this.crowdGain.gain.cancelScheduledValues(t);
      this.crowdGain.gain.setValueAtTime(this.crowdGain.gain.value, t);
      this.crowdGain.gain.linearRampToValueAtTime(0.18, t + 0.15);
      this.crowdGain.gain.linearRampToValueAtTime(0.025, t + 2.4);
    }
  }

  whistle() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    for (const f of [1900, 2100]) {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, t);
      o.frequency.linearRampToValueAtTime(f * 1.06, t + 0.12);
      this._env(o, t, 0.01, 0.14, 0.05);
      o.start(t); o.stop(t + 0.2);
    }
  }

  click() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 1000;
    this._env(o, t, 0.002, 0.03, 0.03);
    o.start(t); o.stop(t + 0.05);
  }
}
