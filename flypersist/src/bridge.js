// flypersist/src/bridge.js — the ~10-line module integration.
//
//   import { mount } from '../flypersist/src/bridge.js';
//   mount({ name:'flymaze', schemaVersion:1, getState, setState, getMetrics });
//
// mount() waits for the module to boot, registers it, resumes the latest good
// checkpoint, starts the continuous runner (Keep training by default), wires
// autosave/hidden/pagehide saves, a status pill and the Hub control channel.

import {
  register_module, getStore, configure, onEvent,
} from './api.js';
import { PersistUI } from './bridge-ui.js';

const CHANNEL = 'flypersist-control';

function params() {
  try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); }
}

function waitFor(predicate, timeoutMs = 45000, stepMs = 120) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      let ok = false;
      try { ok = !!predicate(); } catch {}
      if (ok) return resolve(true);
      if (Date.now() - t0 > timeoutMs) return resolve(false);
      setTimeout(tick, stepMs);
    };
    tick();
  });
}

const mounted = new Map();

/**
 * @param {object} def
 * @param {string} def.name
 * @param {number} def.schemaVersion
 * @param {() => boolean} [def.ready]
 * @param {() => any} def.getState
 * @param {(state:any, meta:object) => void} def.setState
 * @param {() => object} [def.getMetrics] {score,best,stage,step,episode,season,generation,metric,curves,config,totalSteps,totalTrainingMs}
 * @param {() => string|number|null} [def.nativeSavedAt] timestamp of the module's own last save
 * @param {'native'|'tick'} [def.mode]
 * @param {() => any} [def.step]
 * @param {object} [def.control] {start,pause,resume,stop,speed}
 * @param {number} [def.autosaveMs=30000]
 * @param {number} [def.saveEverySteps=0]
 * @param {number} [def.speed=1]
 * @param {boolean} [def.ui=true]
 * @param {boolean} [def.autoStart=true]
 * @param {boolean} [def.milestoneOnStage=true]
 * @param {() => void} [def.onFresh]
 * @param {(st:object)=>void} [def.onStatus]
 */
export async function mount(def) {
  if (mounted.has(def.name)) return mounted.get(def.name);
  if (typeof window === 'undefined') return null;

  const q = params();
  const fresh = q.has('fresh');
  const wantContinuous = q.get('continuous') !== '0' && q.get('paused') !== '1';
  const autoStart = def.autoStart !== false;

  const ready = def.ready ? await waitFor(def.ready) : true;
  if (!ready) {
    console.warn(`[flypersist] ${def.name}: module never became ready; persistence is inactive`);
    return null;
  }

  const store = await getStore();
  try { await navigator.storage?.persist?.(); } catch {}

  let ui = def.ui === false ? null : new PersistUI(def.name, {});
  const runnerRef = { current: null };

  const getMetrics = async () => {
    try { return { ...(await def.getMetrics?.() || {}) }; } catch { return {}; }
  };

  const save = async (reason = 'manual', extra = {}) => {
    if (fresh && reason === 'manual' && !extra.force) {
      // Fresh means "do not resume", not "never save". Manual saves are fine.
    }
    const metrics = await getMetrics();
    const report = await handle.save(reason, { ...extra, metrics });
    ui?.setStatus(handle.status(), { stage: metrics.stage, step: metrics.step });
    return report;
  };

  const handle = register_module(
    def.name,
    def.schemaVersion,
    async () => def.getState(),
    async (state, meta) => def.setState(state, meta),
    getMetrics,
    {
      url: def.url || location.href,
      metric: def.metric,
      mode: def.mode,
      step: def.step,
      control: def.control,
      stepMs: def.stepMs,
      autosaveMs: def.autosaveMs ?? 30000,
      saveEverySteps: def.saveEverySteps ?? 0,
      rollingEverySaves: def.rollingEverySaves ?? 6,
      requestWakeLock: def.wakeLock ?? false,
      keepAutosaves: def.keepAutosaves,
      keepMilestones: def.keepMilestones,
      milestoneOnStage: def.milestoneOnStage !== false,
    },
  );
  await handle.init();

  // ------------------------------------------------------------- resume ------
  let resumed = null;
  if (!fresh) {
    try {
      const nativeAt = Number(def.nativeSavedAt?.()) || 0;
      const res = await handle.load({ apply: false });
      if (res?.ok) {
        const persistsAt = Date.parse(res.savedAt || 0) || 0;
        if (!nativeAt || persistsAt >= nativeAt) {
          await def.setState(res.payload, res.meta || {});
          resumed = res;
          const stage = res.meta?.stage ?? res.payload?.stage ?? '—';
          const step = res.meta?.step ?? res.payload?.episode ?? '—';
          const when = res.savedAt ? new Date(res.savedAt).toLocaleString() : 'unknown time';
          ui?.banner(
            `Resumed <b>${def.name}</b> from <b>${when}</b> · stage <b>${stage}</b> · step <b>${step}</b>` +
            (res.migrated ? ` · migrated v${res.migrated}` : '') +
            (res.fellBack ? ` · fell back to ${res.fellBack}` : ''),
          );
          console.info(`[flypersist] resumed ${def.name} from ${res.savedAt} (${res.kind}/${res.id})`);
        } else {
          const metrics = await getMetrics();
          resumed = {
            savedAt: new Date(nativeAt).toISOString(),
            kind: 'native',
            id: 'latest',
            stage: metrics.stage ?? null,
            step: metrics.step ?? null,
          };
          const when = new Date(nativeAt).toLocaleString();
          ui?.banner(
            `Resumed <b>${def.name}</b> from its own checkpoint · <b>${when}</b> · ` +
            `stage <b>${resumed.stage ?? '—'}</b> · step <b>${resumed.step ?? '—'}</b>`,
          );
          console.info(`[flypersist] ${def.name}: native checkpoint is newer; not re-applying flypersist latest`);
        }
      }
      if (res && !res.ok && res.errors?.length) {
        console.warn(`[flypersist] ${def.name}: no usable checkpoint (${res.errors.join('; ')})`);
      }
    } catch (err) {
      console.warn(`[flypersist] ${def.name} resume failed`, err);
      ui?.error(`resume failed: ${err.message || err}`);
    }
  } else {
    ui?.banner(`<b>${def.name}</b>: starting fresh from a clean state. Old checkpoints are kept.`);
    console.info(`[flypersist] ${def.name}: ?fresh=1 — no resume`);
  }

  // The first save after a fresh start makes the decision durable.
  if (fresh) setTimeout(() => save('fresh').catch(() => {}), 1200);

  // --------------------------------------------------------- continuous ------
  const startRunner = async (opts = {}) => {
    if (!autoStart) return null;
    const st = await handle.start_continuous({
      paused: !!opts.paused,
      wakeLock: def.wakeLock,
      autosaveMs: def.autosaveMs ?? 30000,
      saveEverySteps: def.saveEverySteps ?? 0,
    });
    runnerRef.current = handle.runner;
    if (st?.lockedElsewhere) {
      ui?.banner(`<b>${def.name}</b> is already training in another tab. This tab will not double-train.`);
    }
    ui?.setContinuous(!!wantContinuous);
    syncLoop();
    return st;
  };

  let speedIdx = 0;
  const speeds = def.speeds || [1, 2, 4, 8, 0.5];
  const applySpeed = () => {
    const v = speeds[speedIdx % speeds.length];
    handle.set_speed(v);
    if (ui) ui.speedBtn.textContent = v === 0.5 ? '½×' : `${v}×`;
  };

  const onPauseToggle = async () => {
    const st = handle.status();
    if (st.paused) await handle.resume();
    else await handle.pause();
    ui?.setStatus(handle.status(), await getMetrics());
  };

  const onContinuousToggle = async () => {
    const active = runnerRef.current?._alive && handle.status().state !== 'stopped';
    if (active) {
      await handle.stop('run-once');
      ui?.setContinuous(false);
      ui?.banner(`<b>${def.name}</b>: continuous run stopped. You can keep interacting; press Keep on to resume training.`);
    } else {
      speedIdx = 0;
      await startRunner();
      ui?.setContinuous(true);
    }
    ui?.setStatus(handle.status(), await getMetrics());
  };

  const onFresh = async () => {
    if (!confirm(`Start ${def.name} fresh? Old checkpoints and the best run stay on disk; only the current run is reset.`)) return;
    try { await handle.stop('fresh'); } catch {}
    try {
      await store.log(def.name, 'fresh', { at: new Date().toISOString() });
      await def.onFresh?.();
    } catch (err) {
      console.warn('[flypersist] onFresh failed', err);
    }
    const u = new URL(location.href);
    u.searchParams.set('fresh', '1');
    u.searchParams.delete('continuous');
    location.href = u.toString();
  };

  if (ui) {
    ui.handlers = {
      onSave: () => save('manual').catch((e) => ui.error(`save failed: ${e.message || e}`)),
      onPauseToggle,
      onContinuousToggle,
      onFresh,
      onSpeed: () => { speedIdx++; applySpeed(); },
    };
  }

  // Keep the pill's step/stage fresh for native loops (the runner only knows
  // its own tick count).
  let syncTimer = null;
  function syncLoop() {
    if (syncTimer) return;
    syncTimer = setInterval(async () => {
      const metrics = await getMetrics();
      const st = handle.status();
      if (runnerRef.current) {
        if (metrics.step != null) runnerRef.current.steps = Math.max(runnerRef.current.steps, Number(metrics.step) || 0);
        if (metrics.episode != null) runnerRef.current.episodes = Math.max(runnerRef.current.episodes, Number(metrics.episode) || 0);
        if (metrics.stage != null) runnerRef.current.stage = metrics.stage;
      }
      if (ui) ui.setStatus(st, { stage: metrics.stage, step: metrics.step });
    }, 2000);
  }

  // ------------------------------------------------------------- controls ----
  let channel = null;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = async (e) => {
      const msg = e.data || {};
      if (msg.target && msg.target !== '*' && msg.target !== def.name) return;
      if (msg.action === 'save') await save(msg.reason || 'hub-save');
      else if (msg.action === 'pause') await handle.pause();
      else if (msg.action === 'resume') await handle.resume();
      else if (msg.action === 'stop') await handle.stop('hub-stop');
      else if (msg.action === 'start') await startRunner();
      else if (msg.action === 'restore') {
        const r = await handle.restore(msg.id, msg.kind || 'milestone');
        if (r?.ok) ui?.banner(`Loaded <b>${def.name}</b> checkpoint <b>${msg.id}</b> · stage ${r.meta?.stage ?? '—'}`);
      }
      else if (msg.action === 'speed') await handle.set_speed(msg.speed);
      else if (msg.action === 'fresh') await onFresh();
      else if (msg.action === 'ping') channel?.postMessage({ action: 'pong', target: msg.from, module: def.name, status: handle.status() });
      ui?.setStatus(handle.status(), await getMetrics());
    };
  } catch {}

  onEvent((ev) => {
    if (ev.module !== def.name) return;
    // Mirror the event to flypersist/logs/<module>.log when the disk server is
    // present. sendBeacon survives the page closing; a static server just 404s.
    try {
      if (ev.type !== 'status') {
        const body = JSON.stringify({ module: def.name, event: ev.type, detail: ev });
        navigator.sendBeacon?.('/api/log', new Blob([body], { type: 'application/json' }));
      }
    } catch {}
    if (ev.type === 'save') ui?.setStatus(handle.status(), ev);
    if (ev.type === 'save-error') ui?.error(`save failed: ${ev.error}`);
    if (ev.type === 'status') ui?.setStatus(ev.status, { stage: ev.status.stage, step: ev.status.steps });
  });

  if (autoStart) await startRunner({ paused: q.get('paused') === '1' });
  if (fresh) ui?.setContinuous(true);
  // A small first checkpoint makes the module visible on the Hub immediately
  // and gives the user a "Saved ✓" timestamp even if they close early.
  setTimeout(() => save('boot').catch(() => {}), 1800);

  const api = {
    name: def.name,
    handle,
    save,
    load: () => handle.load(),
    list: () => handle.list_checkpoints(),
    restore: (id) => handle.restore(id),
    start: () => startRunner(),
    stop: (reason) => handle.stop(reason),
    pause: () => handle.pause(),
    resume: () => handle.resume(),
    status: () => handle.status(),
    metrics: getMetrics,
    store,
    resumed,
    ui,
    dispose: async () => {
      if (syncTimer) clearInterval(syncTimer);
      channel?.close();
      ui?.destroy();
      await handle.stop('dispose');
      mounted.delete(def.name);
    },
  };
  mounted.set(def.name, api);
  window.__flypersist = api;
  window.dispatchEvent(new CustomEvent('flypersist:ready', { detail: { name: def.name } }));
  console.info(`[flypersist] ${def.name} mounted (v${def.schemaVersion})`);
  return api;
}

export function mountedModule(name) {
  return mounted.get(name);
}

export { configure, getStore };
