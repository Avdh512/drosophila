// Tiny Web Audio ambience. All sounds are synthesised (CC0-style, no files):
// a slow warm pad, occasional pentatonic piano-ish notes, brush swishes,
// a save click, a fly buzz and a stage-pass chime.

export class AudioEngine {
  constructor(volume = 0.3) {
    this.volume = volume;
    this.enabled = true;
    this.ctx = null;
    this.master = null;
    this.padGain = null;
    this.started = false;
    this.noteTimer = null;
    this.chordIndex = 0;
    this.scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    this.chords = [
      [130.81, 164.81, 196.0, 246.94],
      [146.83, 174.61, 220.0, 261.63],
      [110.0, 130.81, 164.81, 196.0],
      [98.0, 123.47, 146.83, 196.0],
    ];
  }

  start() {
    if (this.started) {
      if (this.ctx?.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? this.volume : 0;
    // gentle warmth
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 24;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(this.ctx.destination);

    // delay/reverb-ish space
    this.delay = this.ctx.createDelay(1.2);
    this.delay.delayTime.value = 0.37;
    this.feedback = this.ctx.createGain();
    this.feedback.gain.value = 0.28;
    this.delay.connect(this.feedback).connect(this.delay);
    const wet = this.ctx.createGain();
    wet.gain.value = 0.22;
    this.delay.connect(wet).connect(this.master);

    this.padGain = this.ctx.createGain();
    this.padGain.gain.value = 0.12;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1200;
    this.padGain.connect(lp).connect(this.master);
    lp.connect(this.delay);

    this.padOscs = [];
    for (let i = 0; i < 4; i++) {
      const o = this.ctx.createOscillator();
      o.type = i === 0 ? 'sine' : 'triangle';
      o.frequency.value = this.chords[0][i];
      const g = this.ctx.createGain();
      g.gain.value = 0.09 / (i + 1);
      o.connect(g).connect(this.padGain);
      o.start();
      this.padOscs.push({ o, g });
    }
    this.started = true;
    this._scheduleNote();
    this._chordTimer = setInterval(() => this._nextChord(), 7200);
  }

  _nextChord() {
    if (!this.ctx) return;
    this.chordIndex = (this.chordIndex + 1) % this.chords.length;
    const chord = this.chords[this.chordIndex];
    const t = this.ctx.currentTime;
    for (let i = 0; i < this.padOscs.length; i++) {
      const { o } = this.padOscs[i];
      o.frequency.setTargetAtTime(chord[i], t, 2.2);
    }
  }

  _scheduleNote() {
    if (!this.ctx) return;
    const wait = 1800 + Math.random() * 3600;
    this.noteTimer = setTimeout(() => {
      if (this.enabled) this.note();
      this._scheduleNote();
    }, wait);
  }

  note(freq = null, dur = 2.6, gain = 0.06) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const f = freq || this.scale[Math.floor(Math.random() * this.scale.length)] * (Math.random() > 0.7 ? 2 : 1);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  _noise(dur = 0.18, freq = 1200, q = 0.8, gain = 0.045) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
  }

  brush() {
    this._noise(0.11, 900 + Math.random() * 900, 0.7, 0.028);
  }

  click() {
    this.note(392, 0.18, 0.035);
  }

  save() {
    if (!this.ctx) return;
    this.note(523.25, 0.5, 0.05);
    setTimeout(() => this.note(659.25, 0.6, 0.045), 90);
    setTimeout(() => this.note(783.99, 0.8, 0.04), 190);
  }

  pass() {
    if (!this.ctx) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => setTimeout(() => this.note(f, 1.8, 0.055), i * 130));
  }

  fail() {
    if (!this.ctx) return;
    this.note(220, 0.7, 0.03);
    setTimeout(() => this.note(196, 0.9, 0.028), 180);
  }

  buzz() {
    this._noise(0.12, 220, 2.2, 0.02);
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.06);
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.06);
  }

  stop() {
    if (this.noteTimer) clearTimeout(this.noteTimer);
    if (this._chordTimer) clearInterval(this._chordTimer);
    if (this.ctx) this.ctx.close();
    this.ctx = null;
    this.started = false;
  }
}
