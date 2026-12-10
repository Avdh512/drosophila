// flypersist/src/api.js — the one API every module uses.
//
//   register_module(name, schema_version, get_state, set_state, get_metrics, opts)
//   save(reason) / load() / list_checkpoints() / restore(id) / prune()
//   start_continuous(name) / stop(name) / status(name)
//   log_metric(name, step, values)
//
// The module implements only get_state/set_state (and optionally get_metrics).
// The layer owns checkpoint kinds, atomic storage, migrations, locking,
// autosave, recovery and the registry.

import { BrowserStore, BACKUP_FORMAT } from './store.js';
import { ContinuousRunner } from './runner.js';
import { registerMigration } from './envelope.js';

let store = null;
let storePromise = null;
const modules = new Map();
const listeners = new Set();
const events = [];

export function configure({ store: custom } = {}) {
  if (custom) {
    store = custom;
    custom.init?.();
  }
  return store;
}

export function getStore() {
  if (store) return store;
  if (typeof indexedDB === 'undefined') {
    throw new Error('flypersist: no storage backend. Call configure({store}) in Node.');
  }
  if (!storePromise) storePromise = Promise.resolve(new BrowserStore()).then((s) => s.init());
  return storePromise;
}

export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(event) {
  events.push(event);
  if (events.length > 300) events.shift();
  for (const fn of listeners) {
    try { fn(event); } catch {}
  }
}

export function recentEvents() {
  return events.slice();
}

/** Test-only: forget registered modules (not checkpoints). */
export function clearModulesForTests() {
  modules.clear();
  listeners.clear();
  events.length = 0;
}

/**
 * Register one module.
 *
 * @param {string} name stable id used in storage and the registry
 * @param {number} schemaVersion bumped whenever the payload shape changes
 * @param {() => any} getState JSON-serialisable state (fast, no side effects)
 * @param {(state:any, meta:object) => any} setState restore the module
 * @param {() => object} getMetrics { score, best, stage, step, episode, season,
 *        generation, metric, totalSteps, curves, config } — small, no state
 * @param {object} opts url, mode ('tick'|'native'), step, control, autosaveMs,
 *        saveEverySteps, rollingEverySaves, requestWakeLock, nativeResume,
 *        shouldApply, milestoneOnStage, keepAutosaves, keepMilestones
 */
export function register_module(name, schemaVersion, getState, setState, getMetrics = () => ({}), opts = {}) {
  const existing = modules.get(name);
  if (existing) return existing.handle;

  const mod = {
    name,
    schemaVersion: Number(schemaVersion) || 1,
    getState,
    setState,
    getMetrics,
    opts,
    lastSaveAt: null,
    lastSaveMs: 0,
    lastError: null,
    lastReport: null,
    resumed: null,
    saveCount: 0,
    best: null,
    stage: null,
    runner: null,
    statusText: 'idle',
    onStatus: opts.onStatus || (() => {}),
  };

  const handle = {
    name,
    schemaVersion: mod.schemaVersion,
    opts,
    async init() {
      const s = await getStore();
      s.setSchema?.(name, mod.schemaVersion);
      const reg = (await s.registry?.())?.find((r) => r.name === name);
      if (reg) {
        mod.best = reg.bestScore ?? null;
        mod.stage = reg.stage ?? null;
      }
      return handle;
    },

    /** Write a checkpoint. kind is chosen by the layer, not the module. */
    async save(reason = 'manual', extra = {}) {
      const s = await getStore();
      const t0 = now();
      try {
        const state = await getState();
        if (state == null) {
          return { ok: false, skipped: true, reason: 'module not ready' };
        }
        const metrics = { ...(await getMetrics?.()), ...extra.metrics };
        const score = Number(extra.score ?? metrics.score ?? metrics.best ?? NaN);
        const bestCandidate = Number(extra.best ?? metrics.best ?? score);
        const best = Number.isFinite(bestCandidate) && (mod.best == null || bestCandidate > mod.best);
        if (best) mod.best = bestCandidate;
        const stage = extra.stage ?? metrics.stage ?? mod.stage;
        const stageChanged = stage != null && mod.stage != null && String(stage) !== String(mod.stage);
        mod.stage = stage ?? mod.stage;

        const runnerStatus = mod.runner?.status?.();
        const meta = {
          reason,
          score: Number.isFinite(score) ? score : null,
          best: mod.best,
          stage: stage ?? null,
          step: extra.step ?? metrics.step ?? runnerStatus?.steps ?? null,
          episode: metrics.episode ?? null,
          season: metrics.season ?? null,
          generation: metrics.generation ?? null,
          totalSteps: metrics.totalSteps ?? runnerStatus?.steps ?? null,
          totalTrainingMs: metrics.totalTrainingMs ?? runnerStatus?.totalTrainingMs ?? 0,
          metric: metrics.metric || opts.metric || 'score',
          url: opts.url || null,
          config: metrics.config ? { ...metrics.config } : undefined,
          curves: metrics.curves ? trimCurves(metrics.curves) : undefined,
        };

        const report = await s.save(name, {
          schemaVersion: mod.schemaVersion,
          kind: 'latest',
          id: 'main',
          payload: state,
          meta,
          reason,
        });

        // A rolling autosave is a second, immutable snapshot so a bad latest
        // can be rolled back even if the user saved manually many times.
        if (reason !== 'manual' && reason !== 'stage' && reason !== 'milestone') {
          mod.saveCount++;
          const every = opts.rollingEverySaves ?? 6;
          if (every > 0 && mod.saveCount % every === 0) {
            await s.save(name, {
              schemaVersion: mod.schemaVersion,
              kind: 'auto',
              id: `${Date.now().toString(36)}`,
              payload: state,
              meta,
              reason: 'rolling-autosave',
            });
          }
        }

        if (best) {
          await s.save(name, {
            schemaVersion: mod.schemaVersion,
            kind: 'best',
            id: 'main',
            payload: state,
            meta: { ...meta, reason: 'best-improved' },
            reason: 'best-improved',
          });
        }

        const milestone = extra.milestone
          || (stageChanged && opts.milestoneOnStage ? `stage-${stage}` : null)
          || (reason === 'season' && metrics.season != null ? `season-${metrics.season}` : null);
        if (milestone) {
          await s.save(name, {
            schemaVersion: mod.schemaVersion,
            kind: opts.milestoneKind || 'milestone',
            id: String(milestone),
            payload: state,
            meta: { ...meta, reason: 'milestone', milestone },
            reason: 'milestone',
          });
        }

        // Flush the latest point of any curves the module exposed into the
        // metrics store. Adapters can also call log_metric for full history.
        if (metrics.curves) {
          for (const [metricName, points] of Object.entries(metrics.curves)) {
            if (!Array.isArray(points) || !points.length) continue;
            const p = points[points.length - 1];
            await s.logMetric(name, metricName, p.step ?? p.x ?? 0, {
              value: p.value ?? p.y ?? p,
            });
          }
        }
        if (Number.isFinite(score)) {
          await s.logMetric(name, meta.metric || 'score', meta.step ?? 0, {
            value: score, stage: meta.stage, episode: meta.episode,
          });
        }

        mod.lastSaveAt = new Date().toISOString();
        mod.lastSaveMs = Math.round(now() - t0);
        mod.lastReport = report;
        mod.lastError = null;
        mod.statusText = 'saved';
        emit({ type: 'save', module: name, reason, at: mod.lastSaveAt, ms: mod.lastSaveMs, size: report.size, best });
        return { ...report, saveMs: mod.lastSaveMs };
      } catch (err) {
        mod.lastError = String(err?.message || err);
        mod.statusText = 'save-failed';
        emit({ type: 'save-error', module: name, error: mod.lastError });
        await s?.log?.(name, 'save-failed', { error: mod.lastError, reason }).catch?.(() => {});
        throw err;
      }
    },

    async load({ apply = true } = {}) {
      const s = await getStore();
      const res = await s.load(name);
      if (!res?.ok) {
        mod.statusText = 'no-checkpoint';
        emit({ type: 'load-empty', module: name, errors: res?.errors || [] });
        return res;
      }
      const should = opts.shouldApply ? opts.shouldApply(res) : true;
      if (apply && should) {
        try {
          await setState(res.payload, res.meta);
          mod.resumed = {
            savedAt: res.savedAt,
            kind: res.kind,
            id: res.id,
            stage: res.meta?.stage ?? res.payload?.stage ?? null,
            step: res.meta?.step ?? res.payload?.episode ?? null,
            migrated: res.migrated || 0,
          };
          mod.statusText = 'resumed';
          emit({ type: 'resume', module: name, ...mod.resumed });
        } catch (err) {
          mod.lastError = String(err?.message || err);
          mod.statusText = 'resume-failed';
          emit({ type: 'resume-error', module: name, error: mod.lastError });
          return { ...res, ok: false, error: mod.lastError };
        }
      }
      return res;
    },

    async list_checkpoints() {
      const s = await getStore();
      return s.listCheckpoints(name);
    },

    async restore(id, kind = 'milestone') {
      const s = await getStore();
      const res = await s.restore?.(name, id, kind) || await s.load(name, { kind, id, includeFallback: false });
      if (!res?.ok) return res;
      await setState(res.payload, res.meta);
      emit({ type: 'restore', module: name, id, savedAt: res.savedAt });
      return res;
    },

    async prune(opts2 = {}) {
      const s = await getStore();
      return s.prune(name, { keepAutosaves: opts.keepAutosaves, keepMilestones: opts.keepMilestones, ...opts2 });
    },

    async log_metric(metricName, step, values) {
      const s = await getStore();
      return s.logMetric(name, metricName, step, values);
    },

    async get_metrics(metricName) {
      const s = await getStore();
      return s.getMetrics(name, metricName);
    },

    // ---------------------------------------------------------- continuous ---
    async start_continuous(startOpts = {}) {
      if (mod.runner?._alive) return mod.runner.status();
      const s = await getStore();
      const runner = new ContinuousRunner({
        name,
        mode: opts.mode || (opts.step ? 'tick' : 'native'),
        step: opts.step,
        control: opts.control,
        stepMs: opts.stepMs,
        autosaveMs: startOpts.autosaveMs ?? opts.autosaveMs ?? 30000,
        saveEverySteps: startOpts.saveEverySteps ?? opts.saveEverySteps ?? 0,
        requestWakeLock: startOpts.wakeLock ?? opts.requestWakeLock ?? false,
        trainingMs: mod.lastReport?.meta?.totalTrainingMs ?? 0,
        save: (reason) => handle.save(reason),
        presence: (p) => s.setPresence?.(name, p),
        onStatus: (st) => {
          mod.statusText = st.state;
          mod.onStatus(st);
          emit({ type: 'status', module: name, status: st });
        },
      });
      mod.runner = runner;
      emit({ type: 'continuous-start', module: name });
      return runner.start(startOpts);
    },

    async stop(reason = 'stop') {
      emit({ type: 'continuous-stop', module: name });
      return mod.runner?.stop(reason);
    },

    async pause() {
      emit({ type: 'continuous-pause', module: name });
      return mod.runner?.pause();
    },

    async resume() {
      emit({ type: 'continuous-resume', module: name });
      return mod.runner?.resume();
    },

    async set_speed(speed) {
      return mod.runner?.setSpeed(speed);
    },

    async save_now(reason = 'manual') {
      return handle.save(reason);
    },

    status() {
      if (mod.runner) return mod.runner.status();
      return {
        name,
        state: mod.statusText,
        running: mod.statusText === 'running',
        paused: false,
        steps: mod.lastReport?.meta?.step ?? 0,
        lastSaveAt: mod.lastSaveAt,
        lastSaveMs: mod.lastSaveMs,
        lastError: mod.lastError,
        totalTrainingMs: mod.lastReport?.meta?.totalTrainingMs ?? 0,
      };
    },

    get state() { return mod; },
    get runner() { return mod.runner; },
  };

  mod.handle = handle;
  modules.set(name, mod);

  // Schema registrations can be added by adapters at any time.
  handle.migrate = (fromVersion, fn) => registerMigration(name, fromVersion, fn);
  handle.init().catch(() => {});
  return handle;
}

// ------------------------------------------------------------- top-level API ---

export function module(name) {
  const m = modules.get(name);
  if (!m) throw new Error(`flypersist: module "${name}" is not registered`);
  return m.handle;
}

export async function save(reason = 'manual') {
  const out = {};
  for (const [name, m] of modules) out[name] = await m.handle.save(reason);
  return out;
}

export async function load() {
  const out = {};
  for (const [name, m] of modules) out[name] = await m.handle.load();
  return out;
}

export async function list_checkpoints(name) {
  if (name) return module(name).list_checkpoints();
  const s = await getStore();
  return (await s.files?.())?.checkpoints || [];
}

export async function restore(id, { module: name, kind = 'milestone' } = {}) {
  if (!name) throw new Error('restore(id, {module}) needs a module name');
  return module(name).restore(id, kind);
}

export async function prune(name, opts) {
  if (name) return module(name).prune(opts);
  const s = await getStore();
  const out = {};
  for (const [n, m] of modules) out[n] = await m.handle.prune(opts);
  return out;
}

export function start_continuous(name, opts = {}) {
  return module(name).start_continuous(opts);
}

export function stop(name, reason) {
  return module(name).stop(reason);
}

export function status(name) {
  if (!name) {
    const out = {};
    for (const [n, m] of modules) out[n] = m.handle.status();
    return out;
  }
  return module(name).status();
}

export async function log_metric(name, step, values, metricName = 'score') {
  return module(name).log_metric(metricName, step, values);
}

export async function registry() {
  const s = await getStore();
  return s.registry();
}

export async function files(name = null) {
  const s = await getStore();
  return s.files(name);
}

export async function storage() {
  const s = await getStore();
  return s.storage();
}

export async function exportBundle(modulesList = null, opts) {
  const s = await getStore();
  return s.exportBundle(modulesList, opts);
}

export async function importBundle(bundle, opts) {
  const s = await getStore();
  return s.importBundle(bundle, opts);
}

export { BACKUP_FORMAT };

function trimCurves(curves) {
  const out = {};
  for (const [k, pts] of Object.entries(curves || {})) {
    if (!Array.isArray(pts)) continue;
    out[k] = pts.slice(-120);
  }
  return out;
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
