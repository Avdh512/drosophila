// flymusic/audio/clock.js — lookahead tempo clock.
// One source of truth for beats, bars and audible scheduling.

export class TempoClock {
  constructor(opts = {}) {
    this.ctx = opts.ctx || null;
    this.bpm = opts.bpm ?? 92;
    this.beatsPerBar = opts.beatsPerBar ?? 4;
    this.subdivision = opts.subdivision ?? 1;
    this.swing = opts.swing ?? 0;
    this.lookahead = opts.lookahead ?? 0.14;
    this.intervalMs = opts.intervalMs ?? 25;
    this.onSchedule = opts.onSchedule || null; // (beat, time, info) audio-safe
    this.onTick = opts.onTick || null; // (tick, time, info) audio-safe
    this.onBeat = opts.onBeat || null; // visual, called from update()
    this.onBar = opts.onBar || null;

    this.running = false;
    this.beat = 0; // next beat index to schedule
    this.tick = 0;
    this.nextTime = 0;
    this.startTime = 0;
    this._timer = null;
    this._visualQueue = [];
    this._lastVisualBeat = -1;
  }

  get beatDuration() {
    return 60 / this.bpm;
  }

  get barDuration() {
    return this.beatDuration * this.beatsPerBar;
  }

  start(ctx = this.ctx, when = null) {
    if (!ctx) throw new Error('TempoClock needs an AudioContext');
    this.ctx = ctx;
    this.stop(false);
    this.running = true;
    this.beat = 0;
    this.tick = 0;
    this.startTime = when ?? ctx.currentTime + 0.08;
    this.nextTime = this.startTime;
    this._visualQueue.length = 0;
    this._lastVisualBeat = -1;
    this._scheduleLoop();
    this._timer = setInterval(() => this._scheduleLoop(), this.intervalMs);
  }

  stop(clearQueue = true) {
    this.running = false;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (clearQueue) this._visualQueue.length = 0;
  }

  setBpm(bpm) {
    const t = this.ctx ? this.ctx.currentTime : 0;
    const phase = this.phase(t);
    this.bpm = Math.max(30, Math.min(240, bpm));
    if (this.running) {
      // preserve the current phase across a tempo change
      this.startTime = t - phase * this.beatDuration;
      this.nextTime = this.startTime + this.beat * this.beatDuration;
      if (this.nextTime < t) this.nextTime = t + 0.02;
    }
  }

  setSwing(v) {
    this.swing = Math.max(0, Math.min(0.6, v));
  }

  setSubdivision(v) {
    this.subdivision = Math.max(1, Math.min(4, Math.round(v)));
  }

  /** Current beat position as a float (0 = first beat of the bar). */
  phase(time = this.ctx ? this.ctx.currentTime : 0) {
    if (!this.running) return 0;
    return Math.max(0, (time - this.startTime) / this.beatDuration);
  }

  beatFloat(time = this.ctx ? this.ctx.currentTime : 0) {
    return this.phase(time);
  }

  barFloat(time) {
    return this.phase(time) / this.beatsPerBar;
  }

  /** Time of a future (or past) beat index, relative to start. */
  timeOfBeat(index) {
    return this.startTime + index * this.beatDuration;
  }

  /** Nearest beat time to `time`, for scoring rhythm. */
  nearestBeat(time) {
    const b = Math.round((time - this.startTime) / this.beatDuration);
    return { beat: b, time: this.startTime + b * this.beatDuration };
  }

  _scheduleLoop() {
    if (!this.running || !this.ctx) return;
    const horizon = this.ctx.currentTime + this.lookahead;
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 128) {
      const beatIndex = this.beat;
      const tickIndex = this.tick;
      const sub = this.subdivision;
      const info = {
        beat: beatIndex,
        bar: Math.floor(beatIndex / this.beatsPerBar),
        beatInBar: beatIndex % this.beatsPerBar,
        tick: tickIndex,
        beatDuration: this.beatDuration,
        barDuration: this.barDuration,
        bpm: this.bpm,
        downbeat: beatIndex % this.beatsPerBar === 0,
      };
      try {
        this.onSchedule?.(beatIndex, this.nextTime, info);
      } catch (err) {
        console.error('[clock] schedule callback failed', err);
      }
      this._visualQueue.push({ beat: beatIndex, time: this.nextTime, info });
      this.beat++;
      // schedule subdivision ticks (including the beat itself)
      for (let s = 1; s < sub; s++) {
        const st = this.nextTime + (s * this.beatDuration) / sub;
        this.onTick?.(tickIndex, st, { ...info, sub: s, of: sub });
      }
      this.tick += sub;
      this.nextTime += this.beatDuration;
    }
  }

  /** Call every animation frame: emits visual beats exactly once. */
  update(now = this.ctx ? this.ctx.currentTime : 0) {
    if (!this.running) return;
    while (this._visualQueue.length && this._visualQueue[0].time <= now + 0.002) {
      const q = this._visualQueue.shift();
      if (q.beat === this._lastVisualBeat) continue;
      this._lastVisualBeat = q.beat;
      try {
        this.onBeat?.(q.beat, q.info);
      } catch (err) {
        console.error('[clock] beat callback failed', err);
      }
      if (q.info.downbeat) this.onBar?.(q.info.bar, q.info);
    }
  }

  /** True when the clock is within `windowMs` of a beat. */
  onBeatWindow(windowMs = 90, now = this.ctx ? this.ctx.currentTime : 0) {
    const local = (now - this.startTime) % this.beatDuration;
    const dist = Math.min(local, this.beatDuration - local) * 1000;
    return dist <= windowMs ? dist : null;
  }
}
