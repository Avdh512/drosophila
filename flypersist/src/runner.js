// flypersist/src/runner.js — the continuous, single-instance runner.
//
// Two modes:
//   tick   — the layer calls def.step() in a loop (reference modules, tests)
//   native — the module already owns its loop; the runner only manages the
//            lock, heartbeat, autosave, visibility saves and pause/stop.
//
// Single-instance: Web Locks when available (all same-origin module pages share
// the origin lock manager), else a localStorage lease. A second tab gets
// status 'locked-elsewhere' and does not train.
//
// Throttling honesty: hidden tabs are throttled by the browser (often to 1
// timer/second, sometimes 1/minute). We keep the loop alive, slow it down
// explicitly when hidden, and never pretend a background browser is 24/7.

const HEARTBEAT_MS = 5000;
const LEASE_KEY = 'flypersist:lease:';
const LEASE_STALE_MS = 20000;

export class ContinuousRunner {
  constructor(def) {
    this.name = def.name;
    this.mode = def.mode || (def.step ? 'tick' : 'native');
    this.step = def.step || null;
    this.control = def.control || {};
    this.save = def.save; // async (reason) => report
    this.presence = def.presence; // async (patch) => void
    this.onStatus = def.onStatus || (() => {});
    this.stepMs = def.stepMs ?? 16;
    this.autosaveMs = def.autosaveMs ?? 30000;
    this.saveEverySteps = def.saveEverySteps ?? 0;
    this.requestWakeLock = !!def.requestWakeLock;
    this.speed = 1;

    this.state = 'idle'; // idle | running | paused | locked-elsewhere | stopped | error
    this.steps = 0;
    this.episodes = 0;
    this.stage = def.stage ?? null;
    this.lastSaveAt = null;
    this.lastSaveMs = 0;
    this.lastError = null;
    this.hidden = typeof document !== 'undefined' ? !!document.hidden : false;
    this.lockedElsewhere = false;
    this._timer = null;
    this._alive = false;
    this._heartbeat = null;
    this._release = null;
    this._lockHeld = false;
    this._lastTick = 0;
    this._trainingMsBase = def.trainingMs ?? 0;
    this._trainingMs = def.trainingMs ?? 0;
    this._listeners = [];
    this._wake = null;
    this._bound = false;
  }

  // --------------------------------------------------------------- lifecycle ---

  async acquireLock() {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      const name = `flypersist:run:${this.name}`;
      const token = Symbol('lock');
      this._lockToken = token;
      const acquired = await new Promise((resolve) => {
        navigator.locks
          .request(name, { mode: 'exclusive', ifAvailable: true }, (lock) => {
            if (!lock || this._lockToken !== token) {
              this.lockedElsewhere = true;
              this.state = 'locked-elsewhere';
              resolve(false);
              return undefined;
            }
            this._lockHeld = true;
            this.lockedElsewhere = false;
            resolve(true);
            // Hold the lock for the runner's lifetime.
            return new Promise((release) => { this._release = release; });
          })
          .catch((err) => {
            this.lastError = String(err);
            resolve(false);
          });
      });
      return acquired;
    }
    return this._acquireLease();
  }

  _acquireLease() {
    try {
      const raw = localStorage.getItem(LEASE_KEY + this.name);
      const lease = raw ? JSON.parse(raw) : null;
      if (lease && Date.now() - lease.at < LEASE_STALE_MS && lease.id !== this._runnerId) {
        this.lockedElsewhere = true;
        this.state = 'locked-elsewhere';
        this.onStatus(this.status());
        return false;
      }
    } catch {}
    this._leaseTimer = setInterval(() => {
      try {
        localStorage.setItem(LEASE_KEY + this.name, JSON.stringify({ id: this._runnerId, at: Date.now() }));
      } catch {}
    }, HEARTBEAT_MS);
    try {
      localStorage.setItem(LEASE_KEY + this.name, JSON.stringify({ id: this._runnerId, at: Date.now() }));
    } catch {}
    return true;
  }

  _runnerId = Math.random().toString(36).slice(2) + Date.now().toString(36);

  async releaseLock() {
    this._lockToken = null;
    try { this._release?.(); } catch {}
    this._release = null;
    this._lockHeld = false;
    try {
      if (this._leaseTimer) clearInterval(this._leaseTimer);
      const raw = localStorage.getItem(LEASE_KEY + this.name);
      const lease = raw ? JSON.parse(raw) : null;
      if (lease?.id === this._runnerId) localStorage.removeItem(LEASE_KEY + this.name);
    } catch {}
  }

  _bindPageHooks() {
    if (this._bound || typeof window === 'undefined') return;
    this._bound = true;
    this._onVisibility = () => {
      this.hidden = !!document.hidden;
      this.onStatus(this.status());
      if (this.hidden) {
        this.save?.('hidden').then((r) => this._noteSave(r)).catch((e) => this._noteError(e));
      } else if (this.requestWakeLock) {
        this._requestWake();
      }
    };
    this._onPageHide = () => {
      this.save?.('pagehide').then((r) => this._noteSave(r)).catch((e) => this._noteError(e));
      this._releaseLeaseOnUnload();
    };
    this._onBeforeUnload = () => {
      // beforeunload is not guaranteed. Frequent autosaves are the real net;
      // this is only a last-chance best-effort save.
      try { this.save?.('beforeunload'); } catch {}
      this._releaseLeaseOnUnload();
    };
    this._onFreeze = () => {
      this.save?.('freeze').catch(() => {});
    };
    document.addEventListener('visibilitychange', this._onVisibility);
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('beforeunload', this._onBeforeUnload);
    document.addEventListener('freeze', this._onFreeze);
  }

  _releaseLeaseOnUnload() {
    try {
      const raw = localStorage.getItem(LEASE_KEY + this.name);
      const lease = raw ? JSON.parse(raw) : null;
      if (lease?.id === this._runnerId) localStorage.removeItem(LEASE_KEY + this.name);
    } catch {}
  }

  async _requestWake() {
    if (!this.requestWakeLock || typeof navigator === 'undefined' || !navigator.wakeLock) return;
    try {
      this._wake = await navigator.wakeLock.request('screen');
      this._wake.addEventListener?.('release', () => { this._wake = null; });
    } catch {
      /* battery saver / unsupported: not fatal */
    }
  }

  _setState(next) {
    if (this.state === next) return;
    this.state = next;
    this.onStatus(this.status());
    this.presence?.(this.status()).catch(() => {});
  }

  // ------------------------------------------------------------------- start ---

  async start(opts = {}) {
    if (this._alive) return this.status();
    const ok = await this.acquireLock();
    if (!ok) {
      this.onStatus(this.status());
      return this.status();
    }
    this._alive = true;
    this._bindPageHooks();
    this._setState(opts.paused ? 'paused' : 'running');
    if (!opts.paused) this.control.start?.();
    if (this.requestWakeLock) this._requestWake();

    this._trainingMs = this._trainingMsBase;
    this._lastTick = now();
    this._heartbeat = setInterval(() => this._beat(), HEARTBEAT_MS);
    this._beat();

    if (this.mode === 'tick') this._loop();
    else this._nativeSaveLoop();
    return this.status();
  }

  async _nativeSaveLoop() {
    // Native loops are already running; the runner still needs a clock for
    // time-based autosaves and heartbeats.
    const tickSave = async () => {
      if (!this._alive) return;
      await this.maybeSave('interval');
      this._timer = setTimeout(tickSave, Math.max(250, Math.min(this.autosaveMs, 5000)));
    };
    this._timer = setTimeout(tickSave, Math.min(this.autosaveMs, 5000));
  }

  async _loop() {
    if (!this._alive) return;
    if (this.state === 'paused') {
      this._timer = setTimeout(() => this._loop(), 200);
      return;
    }
    const t0 = now();
    try {
      const r = await this.step?.({ speed: this.speed, hidden: this.hidden });
      if (r) {
        if (r.steps) this.steps += r.steps;
        if (r.episode) this.episodes += r.episode;
        if (r.stage != null) this.stage = r.stage;
        if (r.milestone) await this.maybeSave(r.milestone, { milestone: r.milestone });
      }
      if (this.steps >= next(this.saveEverySteps, this._stepsAtLastSave)) {
        await this.maybeSave('steps');
      }
    } catch (err) {
      this._noteError(err);
      this._setState('error');
    }
    const spent = now() - t0;
    this._trainingMs += spent;
    const interval = Math.max(0, this.stepMs / Math.max(0.05, this.speed) - spent);
    if (!this._alive) return;
    // Hidden tabs are throttled. Slow explicitly rather than building a queue.
    const delay = this.hidden ? Math.max(interval, 250) : interval;
    this._timer = setTimeout(() => this._loop(), delay);
  }

  // ------------------------------------------------------------------ pause ---

  async pause() {
    if (!this._alive) return this.status();
    this._setState('paused');
    this.control.pause?.();
    try { await this.save?.('pause'); } catch (e) { this._noteError(e); }
    return this.status();
  }

  async resume() {
    if (!this._alive) return this.start();
    this._setState('running');
    this.control.resume?.();
    return this.status();
  }

  async stop(reason = 'stop') {
    if (!this._alive) return this.status();
    this._alive = false;
    if (this._timer) clearTimeout(this._timer);
    if (this._heartbeat) clearInterval(this._heartbeat);
    this.control.stop?.();
    try { await this.save?.(reason); } catch (e) { this._noteError(e); }
    try { this._wake?.release?.(); } catch {}
    this._wake = null;
    await this.presence?.({ ...this.status(), status: 'stopped' }).catch(() => {});
    this._setState('stopped');
    await this.releaseLock();
    return this.status();
  }

  setSpeed(speed) {
    this.speed = Math.max(0.05, Number(speed) || 1);
    this.control.speed?.(this.speed);
    return this.status();
  }

  async saveNow(reason = 'manual') {
    const r = await this.save?.(reason);
    this._noteSave(r);
    return r;
  }

  async maybeSave(reason) {
    const t = Date.now();
    if (reason === 'interval' && this.lastSaveAt && t - this.lastSaveAt < this.autosaveMs) return null;
    const r = await this.save?.(reason);
    this._noteSave(r);
    return r;
  }

  _noteSave(report) {
    if (!report) return;
    this.lastSaveAt = Date.now();
    this.lastSaveMs = report.saveMs ?? 0;
    this._stepsAtLastSave = this.steps;
    this.onStatus(this.status());
  }

  _noteError(err) {
    this.lastError = String(err?.message || err);
    this.onStatus(this.status());
  }

  async _beat() {
    try {
      const t = Date.now();
      if (this.state === 'running' && this._lastBeatAt) {
        this._trainingMs += Math.min(t - this._lastBeatAt, HEARTBEAT_MS * 2);
      }
      this._lastBeatAt = t;
      await this.presence?.(this.status());
    } catch {}
  }

  status() {
    return {
      name: this.name,
      state: this.state,
      running: this.state === 'running',
      paused: this.state === 'paused',
      lockedElsewhere: this.lockedElsewhere,
      steps: this.steps,
      episodes: this.episodes,
      stage: this.stage,
      speed: this.speed,
      hidden: this.hidden,
      lastSaveAt: this.lastSaveAt ? new Date(this.lastSaveAt).toISOString() : null,
      lastSaveMs: this.lastSaveMs,
      lastError: this.lastError,
      totalTrainingMs: Math.round(this._trainingMs),
      autosaveMs: this.autosaveMs,
      saveEverySteps: this.saveEverySteps,
      mode: this.mode,
    };
  }
}

function next(n, base) {
  const v = Number(n || 0);
  return v > 0 ? Number(base || 0) + v : Infinity;
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
