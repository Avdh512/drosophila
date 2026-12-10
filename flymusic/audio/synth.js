// flymusic/audio/synth.js — the whole studio's sound, synthesized.
// Ukulele = Karplus-Strong. Piano, xylophone, drums, bass and wing hum are
// oscillators/noise. A generated impulse response supplies the room.

import { midiToFreq } from './theory.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class StudioSynth {
  constructor(config) {
    this.config = config;
    this.ctx = null;
    this.ready = false;
    this.buses = new Map();
    this.hums = new Map();
    this.karplus = new Map();
    this._noise = null;
    this._solo = new Set();
    this._muted = new Set();
    this._volumes = new Map();
    this._cacheOrder = [];
    this.onNote = null; // (event) => void, used by the app's note log
  }

  async init() {
    if (this.ready) return this;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ sampleRate: this.config.audio.sampleRate });
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.config.music.masterVolume;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 3.2;
    this.compressor.attack.value = 0.006;
    this.compressor.release.value = 0.26;

    this.mix = ctx.createGain();
    this.mix.gain.value = 1;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.78;

    this.recorderSource = ctx.createGain();
    this.recorderSource.gain.value = 1;

    this.mix.connect(this.compressor);
    this.compressor.connect(this.master);
    this.master.connect(this.analyser);
    this.master.connect(this.recorderSource);
    this.analyser.connect(ctx.destination);

    // reverb send with a generated, warm room IR
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._makeImpulse(this.config.audio.reverbSeconds);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = this.config.music.reverb;
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.85;
    this.mix.connect(this.reverbSend);
    this.reverbSend.connect(this.reverb);
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.compressor);

    this._noise = this._makeNoise(2.0);
    this.ready = true;
    if (ctx.state === 'suspended') await ctx.resume();
    return this;
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  get suspended() {
    return !this.ctx || this.ctx.state !== 'running';
  }

  async resume() {
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
  }

  _makeImpulse(seconds) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const len = Math.floor(seconds * sr);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // early reflections + smooth late tail
        const early = i < sr * 0.09 && i % Math.floor(sr * 0.011) < 22 ? 0.7 : 0;
        d[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, 2.25) + early * 0.25) * 0.55;
      }
    }
    return buf;
  }

  _makeNoise(seconds = 2) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** A per-fly output bus (volume / mute / solo). */
  bus(id, opts = {}) {
    if (this.buses.has(id)) return this.buses.get(id);
    const ctx = this.ctx;
    const g = ctx.createGain();
    const pan = ctx.createStereoPanner();
    g.gain.value = opts.volume ?? 0.9;
    pan.pan.value = opts.pan ?? 0;
    g.connect(pan);
    pan.connect(this.mix);
    const entry = { gain: g, pan, id };
    this.buses.set(id, entry);
    this._volumes.set(id, opts.volume ?? 0.9);
    return entry;
  }

  setFlyVolume(id, v) {
    this._volumes.set(id, v);
    const b = this.buses.get(id);
    if (b) b.gain.gain.setTargetAtTime(this._effective(id), this.ctx.currentTime, 0.05);
  }

  setMuted(id, muted) {
    if (muted) this._muted.add(id);
    else this._muted.delete(id);
    this._refreshBus(id);
  }

  setSolo(id, solo) {
    if (solo) this._solo.add(id);
    else this._solo.delete(id);
    for (const key of this.buses.keys()) this._refreshBus(key);
  }

  clearSolo() {
    this._solo.clear();
    for (const key of this.buses.keys()) this._refreshBus(key);
  }

  soloed() {
    return [...this._solo];
  }

  _effective(id) {
    if (this._muted.has(id)) return 0;
    if (this._solo.size && !this._solo.has(id)) return 0;
    return this._volumes.get(id) ?? 0.9;
  }

  _refreshBus(id) {
    const b = this.buses.get(id);
    if (b) b.gain.gain.setTargetAtTime(this._effective(id), this.ctx.currentTime, 0.035);
  }

  setMasterVolume(v) {
    this.config.music.masterVolume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setReverb(v) {
    this.config.music.reverb = v;
    if (this.reverbSend) this.reverbSend.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
  }

  // ------------------------------------------------------------ Karplus ---
  _karplusBuffer(midi) {
    const key = String(midi);
    if (this.karplus.has(key)) {
      this._touch(key);
      return this.karplus.get(key);
    }
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const freq = midiToFreq(midi);
    const dur = clamp(this.config.audio.stringDecay * (1.08 - (midi - 60) * 0.002), 1.2, 4.5);
    const len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);

    const N = Math.max(2, Math.round(sr / freq));
    const ring = new Float32Array(N);
    let lp = 0;
    for (let i = 0; i < N; i++) {
      const n = Math.random() * 2 - 1;
      lp = lp * 0.32 + n * 0.68; // soften the exciter
      ring[i] = lp;
    }
    // pick-position comb
    const pick = Math.max(1, Math.floor(N * 0.22));
    const seed = ring.slice();
    for (let i = 0; i < N; i++) ring[i] = seed[i] - 0.55 * seed[(i + pick) % N];

    const brightness = clamp(this.config.audio.stringBrightness, 0, 1);
    const a = 0.56 + brightness * 0.36;
    const damping = Math.pow(0.0015, 1 / Math.max(1, sr * dur * 0.72));
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const cur = ring[idx];
      const nxt = ring[(idx + 1) % N];
      const filtered = a * cur + (1 - a) * nxt;
      ring[idx] = filtered * damping;
      out[i] = cur;
      idx = (idx + 1) % N;
    }
    // tiny fade-in/out to avoid clicks
    const fade = Math.min(64, Math.floor(len * 0.02));
    for (let i = 0; i < fade; i++) {
      out[i] *= i / fade;
      out[len - 1 - i] *= i / fade;
    }
    this.karplus.set(key, buf);
    this._cacheOrder.push(key);
    while (this._cacheOrder.length > 72) {
      const old = this._cacheOrder.shift();
      this.karplus.delete(old);
    }
    return buf;
  }

  _touch(key) {
    const i = this._cacheOrder.indexOf(key);
    if (i >= 0) {
      this._cacheOrder.splice(i, 1);
      this._cacheOrder.push(key);
    }
  }

  _out(id, pan = 0, gain = 1) {
    if (id && this.buses.has(id)) {
      const b = this.buses.get(id);
      b.pan.pan.setTargetAtTime(clamp(pan, -1, 1), this.ctx.currentTime, 0.03);
      return b.gain;
    }
    const g = this.ctx.createGain();
    const p = this.ctx.createStereoPanner();
    g.gain.value = gain;
    p.pan.value = clamp(pan, -1, 1);
    g.connect(p);
    p.connect(this.mix);
    return g;
  }

  pluck(midi, opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = opts.when ?? ctx.currentTime;
    const string = opts.string ?? 0;
    const id = opts.flyId;
    const out = this._out(id, opts.pan ?? (string - 1.5) * 0.16, opts.gain ?? 1);
    const src = ctx.createBufferSource();
    src.buffer = this._karplusBuffer(midi);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 72;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 300 + string * 32;
    body.Q.value = 0.9;
    body.gain.value = 3.4;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2400 + string * 850 + (opts.brightness ?? 0.5) * 1800;

    const g = ctx.createGain();
    const velocity = clamp(opts.velocity ?? 0.86, 0.02, 1.4);
    // fast attack, then let the KS buffer decay naturally
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, velocity) * 0.5, t + 0.006);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, velocity) * 0.32, t + 0.09);
    g.gain.setTargetAtTime(0.0001, t + 0.09, 0.6);

    src.connect(hp);
    hp.connect(body);
    body.connect(tone);
    tone.connect(g);
    g.connect(out);
    const send = ctx.createGain();
    send.gain.value = 0.34;
    g.connect(send);
    send.connect(this.reverbSend);
    src.start(t);
    src.stop(t + src.buffer.duration + 0.05);

    src.onended = () => {
      try {
        g.disconnect();
        send.disconnect();
      } catch {}
    };
    if (opts.muted) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(0.0001, t);
    }
    const ev = { midi, when: t, gain: velocity, voice: 'ukulele', string, muted: !!opts.muted };
    this.onNote?.(ev);
    return ev;
  }

  strum(shapeNotes, opts = {}) {
    const notes = shapeNotes.filter((n) => n !== null && n !== undefined);
    const when = opts.when ?? this.now;
    const spread = opts.spread ?? this.config.audio.chordSpread;
    const dir = opts.direction ?? 'down';
    const order = dir === 'up' ? [...notes].reverse() : notes;
    order.forEach((n, i) => {
      this.pluck(n, {
        when: when + i * spread,
        flyId: opts.flyId,
        string: i,
        gain: (opts.gain ?? 1) * (1 - i * 0.03),
        velocity: opts.velocity ?? 0.9,
        muted: opts.muted?.[i] || false,
      });
    });
    return notes.length;
  }

  keyboard(midi, opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = opts.when ?? ctx.currentTime;
    const f = midiToFreq(midi);
    const out = this._out(opts.flyId, opts.pan ?? 0, opts.gain ?? 1);
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = 'sine';
    mod.type = 'sine';
    carrier.frequency.value = f;
    mod.frequency.value = f * 2.005;
    modGain.gain.value = f * (opts.bright ?? 0.9);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3800;
    const g = ctx.createGain();
    const vel = clamp(opts.velocity ?? 0.6, 0.01, 1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * vel, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.12 * vel, t + 0.32);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (opts.dur ?? 1.35));
    const trem = ctx.createOscillator();
    const tremGain = ctx.createGain();
    trem.frequency.value = 5.2;
    tremGain.gain.value = 0.018 * vel;
    trem.connect(tremGain);
    tremGain.connect(g.gain);
    carrier.connect(lp);
    lp.connect(g);
    g.connect(out);
    const send = ctx.createGain();
    send.gain.value = 0.28;
    g.connect(send);
    send.connect(this.reverbSend);
    carrier.start(t);
    mod.start(t);
    trem.start(t);
    const end = t + (opts.dur ?? 1.35) + 0.08;
    carrier.stop(end);
    mod.stop(end);
    trem.stop(end);
    this.onNote?.({ midi, when: t, gain: vel, voice: 'keyboard' });
    return { midi, when: t };
  }

  xylophone(midi, opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = opts.when ?? ctx.currentTime;
    const f = midiToFreq(midi);
    const out = this._out(opts.flyId, opts.pan ?? 0, opts.gain ?? 1);
    const g = ctx.createGain();
    const vel = clamp(opts.velocity ?? 0.55, 0.01, 1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3 * vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (opts.dur ?? 0.7));
    for (const [mul, amp, decay] of [[1, 1, 0.7], [3.93, 0.36, 0.22], [9.2, 0.12, 0.1]]) {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f * mul;
      og.gain.setValueAtTime(amp, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + (opts.dur ?? 0.7) * decay);
      o.connect(og);
      og.connect(g);
      o.start(t);
      o.stop(t + (opts.dur ?? 0.7) + 0.02);
    }
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = Math.min(9000, f * 2.2);
    bp.Q.value = 0.7;
    g.connect(bp);
    bp.connect(out);
    const send = ctx.createGain();
    send.gain.value = 0.22;
    bp.connect(send);
    send.connect(this.reverbSend);
    this.onNote?.({ midi, when: t, gain: vel, voice: 'xylophone' });
    return { midi, when: t };
  }

  bass(midi, opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = opts.when ?? ctx.currentTime;
    const f = midiToFreq(midi);
    const out = this._out(opts.flyId, opts.pan ?? 0, opts.gain ?? 1);
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o.type = 'triangle';
    o2.type = 'sine';
    o.frequency.value = f;
    o2.frequency.value = f * 0.5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.4);
    const g = ctx.createGain();
    const vel = clamp(opts.velocity ?? 0.7, 0.01, 1);
    const dur = opts.dur ?? 0.9;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3 * vel, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp);
    o2.connect(lp);
    lp.connect(g);
    g.connect(out);
    o.start(t);
    o2.start(t);
    o.stop(t + dur + 0.02);
    o2.stop(t + dur + 0.02);
    this.onNote?.({ midi, when: t, gain: vel, voice: 'bass' });
    return { midi, when: t };
  }

  drum(kind = 'kick', opts = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = opts.when ?? ctx.currentTime;
    const out = this._out(opts.flyId, opts.pan ?? 0, opts.gain ?? 1);
    const vel = clamp(opts.velocity ?? 0.9, 0.01, 1.5);
    const sendAmt = opts.reverb ?? 0.08;
    const send = ctx.createGain();
    send.gain.value = sendAmt;
    const connectSend = (node) => {
      node.connect(out);
      node.connect(send);
      send.connect(this.reverbSend);
    };

    if (kind === 'kick') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(44, t + 0.13);
      g.gain.setValueAtTime(0.85 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(g);
      connectSend(g);
      o.start(t);
      o.stop(t + 0.45);
    } else if (kind === 'snare' || kind === 'clap' || kind === 'rim') {
      const noise = ctx.createBufferSource();
      noise.buffer = this._noise;
      const bp = ctx.createBiquadFilter();
      bp.type = kind === 'rim' ? 'bandpass' : 'highpass';
      bp.frequency.value = kind === 'rim' ? 1700 : kind === 'clap' ? 1400 : 1500;
      bp.Q.value = kind === 'rim' ? 3 : 0.7;
      const g = ctx.createGain();
      const dur = kind === 'clap' ? 0.18 : kind === 'rim' ? 0.06 : 0.2;
      g.gain.setValueAtTime(0.42 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      noise.connect(bp);
      bp.connect(g);
      connectSend(g);
      noise.start(t);
      noise.stop(t + dur + 0.02);
      if (kind === 'snare') {
        const o = ctx.createOscillator();
        const og = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(190, t);
        o.frequency.exponentialRampToValueAtTime(120, t + 0.1);
        og.gain.setValueAtTime(0.17 * vel, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(og);
        connectSend(og);
        o.start(t);
        o.stop(t + 0.14);
      }
    } else if (kind === 'hat' || kind === 'openhat' || kind === 'shaker' || kind === 'crash') {
      const noise = ctx.createBufferSource();
      noise.buffer = this._noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = kind === 'crash' ? 3500 : kind === 'shaker' ? 4200 : 6800;
      const g = ctx.createGain();
      const dur = kind === 'crash' ? 1.1 : kind === 'openhat' ? 0.32 : kind === 'shaker' ? 0.08 : 0.045;
      g.gain.setValueAtTime((kind === 'crash' ? 0.28 : 0.22) * vel, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      noise.connect(hp);
      hp.connect(g);
      connectSend(g);
      noise.start(t);
      noise.stop(t + dur + 0.02);
    } else if (kind === 'tom' || kind === 'lowtom') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(kind === 'lowtom' ? 140 : 210, t);
      o.frequency.exponentialRampToValueAtTime(kind === 'lowtom' ? 74 : 118, t + 0.22);
      g.gain.setValueAtTime(0.55 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      o.connect(g);
      connectSend(g);
      o.start(t);
      o.stop(t + 0.36);
    } else if (kind === 'cowbell') {
      for (const f of [540, 800]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'square';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.075 * vel, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.connect(g);
        connectSend(g);
        o.start(t);
        o.stop(t + 0.2);
      }
    } else {
      // generic click
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 900;
      g.gain.setValueAtTime(0.2 * vel, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g);
      connectSend(g);
      o.start(t);
      o.stop(t + 0.06);
    }
    const ev = { midi: null, when: t, gain: vel, voice: kind === 'kick' ? 'kick' : kind };
    this.onNote?.(ev);
    return ev;
  }

  metronome(accent = false, when = null) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = when ?? ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1560 : 1040;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(this.config.music.metronomeVolume, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.connect(g);
    g.connect(this.mix);
    o.start(t);
    o.stop(t + 0.06);
  }

  // ---------------------------------------------------------- wing hum ---
  humVoice(id, opts = {}) {
    if (!this.ready) return;
    if (this.hums.has(id)) return this.hums.get(id);
    const ctx = this.ctx;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    const bus = this.bus(id);
    o1.type = 'sawtooth';
    o2.type = 'sine';
    o1.frequency.value = opts.freq ?? 130;
    o2.frequency.value = (opts.freq ?? 130) * 2.01;
    o2.detune.value = 6;
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.Q.value = 0.6;
    g.gain.value = 0;
    o1.connect(lp);
    o2.connect(lp);
    lp.connect(g);
    g.connect(bus.gain);
    o1.start();
    o2.start();
    const voice = { o1, o2, g, lp, id };
    this.hums.set(id, voice);
    return voice;
  }

  setHum(id, midi, level = null) {
    const v = this.humVoice(id, { freq: midiToFreq(midi) });
    if (!v) return;
    const f = midiToFreq(midi);
    const t = this.now;
    v.o1.frequency.setTargetAtTime(f, t, 0.08);
    v.o2.frequency.setTargetAtTime(f * 2.01, t, 0.08);
    const vol = level ?? this.config.audio.flyHumVolume;
    v.g.gain.setTargetAtTime(vol, t, 0.12);
  }

  stopHum(id) {
    const v = this.hums.get(id);
    if (!v) return;
    v.g.gain.setTargetAtTime(0, this.now, 0.06);
  }

  stopAllHums() {
    for (const id of this.hums.keys()) this.stopHum(id);
  }

  // --------------------------------------------------------- analysis ---
  spectrumData(out = null) {
    if (!this.analyser) return null;
    const arr = out || new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(arr);
    return arr;
  }

  waveformData(out = null) {
    if (!this.analyser) return null;
    const arr = out || new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(arr);
    return arr;
  }

  level() {
    if (!this.analyser) return 0;
    const arr = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(arr);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
    return Math.min(1, Math.sqrt(sum / arr.length) / 120);
  }

  /** Low/mid/high energy, for the reactive lights. */
  bands() {
    if (!this.analyser) return { low: 0, mid: 0, high: 0 };
    const arr = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(arr);
    const n = arr.length;
    const avg = (a, b) => {
      let s = 0;
      for (let i = a; i < b; i++) s += arr[i];
      return s / Math.max(1, b - a) / 255;
    };
    return {
      low: avg(0, Math.floor(n * 0.08)),
      mid: avg(Math.floor(n * 0.08), Math.floor(n * 0.4)),
      high: avg(Math.floor(n * 0.4), n),
    };
  }

  suspend() {
    return this.ctx?.suspend();
  }

  resumeContext() {
    return this.ctx?.resume();
  }

  close() {
    try {
      this.ctx?.close();
    } catch {}
  }
}
