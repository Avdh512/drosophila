// flypersist/src/store.js — the browser storage backend. One implementation,
// used by every module page and by the Hub. It handles checkpoint kinds,
// atomic writes, rollback, pruning, metrics, presence and the registry.

import {
  makeEnvelope, verifyEnvelope, migrateEnvelope, hasMigrationPath,
  checksumOf, FORMAT, API_VERSION,
} from './envelope.js';
import * as idb from './idb.js';

export const BACKUP_FORMAT = 'flypersist.backup';
export const DEFAULT_KEEP_AUTOSAVES = 5;
export const DEFAULT_KEEP_MILESTONES = 300;

function pad(n, w = 4) {
  return String(n).padStart(w, '0');
}

export function checkpointKey(module, kind, id = 'main') {
  return `ckpt:${module}:${kind}:${id}`;
}

export class BrowserStore {
  constructor(opts = {}) {
    this.backend = 'indexeddb';
    this.keepAutosaves = opts.keepAutosaves ?? DEFAULT_KEEP_AUTOSAVES;
    this.keepMilestones = opts.keepMilestones ?? DEFAULT_KEEP_MILESTONES;
    this.targets = new Map(); // module -> schema version
    this.autoSeq = 0;
    this.lastError = null;
    this._logBuffer = [];
  }

  setSchema(module, version) {
    this.targets.set(module, Number(version) || 1);
  }

  target(module) {
    return this.targets.get(module) || 1;
  }

  async init() {
    await idb.openDB();
    return this;
  }

  // ------------------------------------------------------------------ save ---

  /**
   * @param {string} module
   * @param {{schemaVersion?:number, kind?:string, id?:string, payload:any,
   *          meta?:object, reason?:string}} input
   */
  async save(module, input) {
    await this.init();
    const kind = input.kind || 'latest';
    const meta = { ...(input.meta || {}), reason: input.reason || input.meta?.reason || kind };
    const schemaVersion = Number(input.schemaVersion ?? this.target(module));
    const savedAt = meta.savedAt || new Date().toISOString();
    let id = input.id || (kind === 'auto' ? pad(++this.autoSeq) : 'main');

    // A milestone must never overwrite an earlier milestone with the same id.
    if (kind === 'milestone' || kind === 'stage' || kind === 'season') {
      let key = checkpointKey(module, kind, id);
      let n = 2;
      while (await idb.get('checkpoints', key)) {
        id = `${input.id || 'milestone'}-${n++}`;
        key = checkpointKey(module, kind, id);
      }
    }

    const env = makeEnvelope({ module, schemaVersion, kind, id, payload: input.payload, meta, savedAt });
    env.apiVersion = API_VERSION;
    const size = new Blob([JSON.stringify(env)]).size;
    const key = checkpointKey(module, kind, id);
    const summary = {
      key, module, kind, id, savedAt, size,
      checksum: env.checksum, schemaVersion, meta,
      reason: meta.reason || kind,
    };

    // Keep the previous good latest as `rollback` before swapping in a new one.
    if (kind === 'latest') {
      const old = await idb.get('checkpoints', checkpointKey(module, 'latest', 'main'));
      if (old) {
        const oldEnv = await idb.getPayload(old.key);
        if (oldEnv && verifyEnvelope(oldEnv, module).ok) {
          const rkey = checkpointKey(module, 'rollback', 'main');
          const rsum = { ...old, key: rkey, kind: 'rollback', id: 'main' };
          await idb.putCheckpointAtomic(rsum, oldEnv, (e) => verifyEnvelope(e, module).ok);
          await this._updateManifest(module, rsum);
        }
      }
    }

    await idb.putCheckpointAtomic(summary, env, (e) => verifyEnvelope(e, module).ok);
    await this._updateManifest(module, summary);
    await this._updateRegistry(module, summary, meta);
    await this.log(module, 'save', { kind, id, reason: meta.reason, size, savedAt });

    if (kind === 'auto') await this.prune(module, { keepAutosaves: this.keepAutosaves });
    return { ok: true, env, summary, key, savedAt, size };
  }

  // ------------------------------------------------------------------ load ---

  /**
   * Load with automatic fallback: exact -> latest -> rollback -> best ->
   * newest milestone. Migrates to the registered schema version. Returns null
   * when nothing usable exists; `errors` explains every rejected candidate.
   */
  async load(module, { kind = 'latest', id = 'main', includeFallback = true } = {}) {
    await this.init();
    const errors = [];
    const tried = [];
    const candidates = [];
    const push = (k, i) => {
      const key = checkpointKey(module, k, i);
      if (!tried.includes(key)) { tried.push(key); candidates.push({ kind: k, id: i, key }); }
    };
    push(kind, id);
    if (includeFallback && kind === 'latest') {
      push('rollback', 'main');
      push('best', 'main');
    }
    if (includeFallback) {
      const all = await this.listCheckpoints(module);
      for (const c of all) {
        if (c.kind === 'milestone' || c.kind === 'stage' || c.kind === 'season') push(c.kind, c.id);
      }
    }

    for (const c of candidates) {
      if (!(await idb.get('checkpoints', c.key))) continue;
      const env = await idb.getPayload(c.key);
      const v = verifyEnvelope(env, module);
      if (!v.ok) { errors.push(`${c.key}: ${v.error}`); continue; }
      const target = this.target(module);
      const m = migrateEnvelope(env, target, { module, onLog: (l) => this._logBuffer.push(l) });
      if (!m.ok) { errors.push(`${c.key}: ${m.error}`); continue; }
      await this.log(module, 'load', { key: c.key, savedAt: m.env.savedAt, migrated: m.applied || 0 });
      return {
        ok: true,
        env: m.env,
        payload: m.env.payload,
        meta: m.env.meta || {},
        savedAt: m.env.savedAt,
        kind: c.kind,
        id: c.id,
        key: c.key,
        migrated: m.applied || 0,
        fellBack: c.key !== candidates[0].key ? candidates[0].key : null,
        errors,
      };
    }
    if (tried.length) {
      await this.log(module, 'load-failed', { tried: tried.length, errors });
    }
    return { ok: false, errors, tried };
  }

  async restore(module, id, kind = 'milestone') {
    return this.load(module, { kind, id, includeFallback: false });
  }

  // ------------------------------------------------------------------ list ---

  async listCheckpoints(module) {
    const rows = await idb.getAllByModule('checkpoints', module);
    return rows
      .filter((r) => !String(r.key).startsWith('__tmp__'))
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  }

  async checkpointsByKind(module, kind) {
    const rows = await this.listCheckpoints(module);
    return rows.filter((r) => r.kind === kind);
  }

  async best(module) {
    const rows = await this.listCheckpoints(module);
    const withScore = rows.filter((r) => Number.isFinite(Number(r.meta?.score)));
    if (withScore.length) {
      return withScore.reduce((a, b) => (Number(b.meta.score) > Number(a.meta.score) ? b : a));
    }
    return rows.find((r) => r.kind === 'best') || null;
  }

  async latest(module) {
    return (await idb.get('checkpoints', checkpointKey(module, 'latest', 'main'))) || null;
  }

  async deleteCheckpoint(module, id, kind = 'milestone') {
    const key = checkpointKey(module, kind, id);
    await idb.deleteCheckpoint(key);
    await this.log(module, 'delete', { key });
    await this._rebuildManifest(module);
  }

  async prune(module, opts = {}) {
    const keepAuto = opts.keepAutosaves ?? this.keepAutosaves;
    const keepMilestones = opts.keepMilestones ?? this.keepMilestones;
    const rows = await this.listCheckpoints(module);
    const autos = rows.filter((r) => r.kind === 'auto').sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const milestones = rows.filter((r) => ['milestone', 'stage', 'season'].includes(r.kind))
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const drop = [...autos.slice(keepAuto), ...milestones.slice(keepMilestones)];
    let freed = 0;
    for (const r of drop) {
      freed += r.size || 0;
      await idb.deleteCheckpoint(r.key);
    }
    if (drop.length) {
      await this.log(module, 'prune', { removed: drop.length, freed });
      await this._rebuildManifest(module);
    }
    return { removed: drop.length, freed };
  }

  // --------------------------------------------------------------- metrics ---

  async logMetric(module, name, step, values = {}, opts = {}) {
    const key = `metrics:${module}:${name}`;
    const row = (await idb.get('meta', key)) || { key, module, name, points: [], updated: null };
    row.points.push({ step: Number(step) || 0, values: values || {}, at: new Date().toISOString() });
    const cap = opts.cap ?? 2000;
    if (row.points.length > cap) row.points.splice(0, row.points.length - cap);
    row.updated = new Date().toISOString();
    await idb.put('meta', row);
    return row;
  }

  async getMetrics(module, name) {
    const row = await idb.get('meta', `metrics:${module}:${name}`);
    return row?.points || [];
  }

  async listMetricNames(module) {
    const all = await idb.getAll('meta');
    return all
      .filter((m) => m.key?.startsWith(`metrics:${module}:`) && m.points)
      .map((m) => ({ name: m.name, points: m.points.length, updated: m.updated }));
  }

  /** Compact per-module curves for the dashboard. */
  async metricsSummary(module, limit = 48) {
    const names = await this.listMetricNames(module);
    const out = {};
    for (const n of names.slice(0, 8)) {
      const pts = await this.getMetrics(module, n.name);
      const stride = Math.max(1, Math.ceil(pts.length / limit));
      out[n.name] = pts.filter((_, i) => i % stride === 0).map((p) => ({
        step: p.step,
        value: Number(p.values?.value ?? p.values?.reward ?? p.values?.score ?? 0),
      }));
    }
    return out;
  }

  // -------------------------------------------------------------- registry ---

  async _updateRegistry(module, summary, meta = {}) {
    const key = `registry:${module}`;
    const prev = (await idb.get('meta', key))?.value || {};
    const score = Number(meta.score);
    const bestCandidate = Number(meta.best);
    const bestScore = Number.isFinite(bestCandidate)
      ? Math.max(Number(prev.bestScore ?? -Infinity), bestCandidate)
      : Number.isFinite(score)
        ? Math.max(Number(prev.bestScore ?? -Infinity), score)
        : (prev.bestScore ?? null);
    const totalSteps = Math.max(
      Number(prev.totalSteps || 0),
      Number(meta.totalSteps ?? meta.step ?? 0),
    );
    const entry = {
      name: module,
      schemaVersion: summary.schemaVersion,
      bestScore,
      latestScore: Number.isFinite(score) ? score : (prev.latestScore ?? null),
      stage: meta.stage ?? prev.stage ?? null,
      step: meta.step ?? prev.step ?? null,
      episode: meta.episode ?? prev.episode ?? null,
      season: meta.season ?? prev.season ?? null,
      generation: meta.generation ?? prev.generation ?? null,
      totalSteps,
      totalTrainingMs: Number(meta.totalTrainingMs ?? prev.totalTrainingMs ?? 0),
      totalSaves: Number(prev.totalSaves || 0) + 1,
      lastSaved: summary.savedAt,
      lastReason: summary.reason || summary.kind,
      lastSize: summary.size,
      metric: meta.metric || prev.metric || 'score',
      status: prev.status || 'idle',
      url: meta.url || prev.url || null,
      backend: this.backend,
      updatedAt: new Date().toISOString(),
    };
    await idb.put('meta', { key, value: entry });
    return entry;
  }

  async setPresence(module, presence = {}) {
    const key = `presence:${module}`;
    const prev = (await idb.get('meta', key))?.value || {};
    const value = {
      ...prev,
      ...presence,
      name: module,
      backend: this.backend,
      heartbeatAt: new Date().toISOString(),
    };
    await idb.put('meta', { key, value });
    // Mirror the live status into the registry so the Hub needs one read.
    const rkey = `registry:${module}`;
    const r = (await idb.get('meta', rkey))?.value;
    if (r) {
      await idb.put('meta', {
        key: rkey,
        value: {
          ...r,
          status: value.status ?? r.status,
          stage: value.stage ?? r.stage,
          step: value.step ?? r.step,
          episode: value.episode ?? r.episode,
          season: value.season ?? r.season,
          generation: value.generation ?? r.generation,
          totalSteps: Math.max(Number(r.totalSteps || 0), Number(value.totalSteps || 0)),
          totalTrainingMs: Math.max(Number(r.totalTrainingMs || 0), Number(value.totalTrainingMs || 0)),
          updatedAt: new Date().toISOString(),
        },
      });
    }
    return value;
  }

  async clearPresence(module) {
    const key = `presence:${module}`;
    const prev = (await idb.get('meta', key))?.value;
    if (prev) await idb.put('meta', { key, value: { ...prev, status: 'stopped', stoppedAt: new Date().toISOString() } });
    const rkey = `registry:${module}`;
    const r = (await idb.get('meta', rkey))?.value;
    if (r) await idb.put('meta', { key: rkey, value: { ...r, status: 'stopped', updatedAt: new Date().toISOString() } });
  }

  async presence(module) {
    const row = await idb.get('meta', `presence:${module}`);
    if (!row?.value) return null;
    const age = Date.now() - Date.parse(row.value.heartbeatAt || 0);
    return { ...row.value, ageMs: age, stale: age > 20000 };
  }

  async registry() {
    const all = await idb.getAll('meta');
    const out = [];
    for (const row of all) {
      if (!row.key?.startsWith('registry:')) continue;
      const module = row.key.slice('registry:'.length);
      const presence = await this.presence(module);
      const entry = { ...row.value };
      if (presence) {
        entry.status = presence.stale ? 'stopped' : (presence.status || entry.status);
        entry.heartbeatAt = presence.heartbeatAt;
        entry.stage = presence.stage ?? entry.stage;
        entry.step = presence.step ?? entry.step;
        entry.episode = presence.episode ?? entry.episode;
        entry.season = presence.season ?? entry.season;
        entry.generation = presence.generation ?? entry.generation;
        entry.totalSteps = Math.max(Number(entry.totalSteps || 0), Number(presence.totalSteps || 0));
        entry.totalTrainingMs = Math.max(Number(entry.totalTrainingMs || 0), Number(presence.totalTrainingMs || 0));
      }
      out.push(entry);
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  // ----------------------------------------------------------------- files ---

  async putArtifact(module, path, blob, meta = {}) {
    const key = `art:${module}/${path}`;
    const rec = { key, module, path, blob, size: blob?.size ?? 0, mtime: new Date().toISOString(), meta };
    await idb.put('artifacts', rec);
    await this.log(module, 'artifact', { path, size: rec.size });
    return rec;
  }

  async getArtifact(module, path) {
    return idb.get('artifacts', `art:${module}/${path}`);
  }

  async listArtifacts(module) {
    const rows = await idb.getAllByModule('artifacts', module);
    return rows.map(({ blob, ...rest }) => rest).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  }

  async deleteArtifact(module, path) {
    await idb.del('artifacts', `art:${module}/${path}`);
    await this.log(module, 'artifact-delete', { path });
  }

  async files(module = null) {
    const [checkpoints, artifacts] = await Promise.all([
      module ? this.listCheckpoints(module) : this._allCheckpoints(),
      module ? this.listArtifacts(module) : this._allArtifacts(),
    ]);
    return { checkpoints, artifacts };
  }

  async _allCheckpoints() {
    const rows = await idb.getAll('checkpoints');
    return rows.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  }

  async _allArtifacts() {
    const rows = await idb.getAll('artifacts');
    return rows.map(({ blob, ...rest }) => rest).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  }

  // ------------------------------------------------------------------- log ---

  async log(module, event, detail = {}) {
    const entry = { module, event, detail, at: new Date().toISOString() };
    this._logBuffer.push(entry);
    if (this._logBuffer.length > 200) this._logBuffer.shift();
    try {
      if (typeof console !== 'undefined') console.log(`[flypersist] ${module} ${event}`, detail);
    } catch {}
    await idb.appendLog(entry);
    return entry;
  }

  async logs(module = null, limit = 200) {
    const rows = await idb.recentLogs(module, limit);
    return rows.map(({ id, ...r }) => r);
  }

  // --------------------------------------------------------- export/import ---

  async exportBundle(modules = null, { includeArtifacts = true, maxArtifactBytes = 2 * 1024 * 1024 } = {}) {
    const allCkpt = await this._allCheckpoints();
    const wanted = modules ? new Set(modules) : null;
    const checkpoints = [];
    for (const s of allCkpt) {
      if (wanted && !wanted.has(s.module)) continue;
      const env = await idb.getPayload(s.key);
      if (env) checkpoints.push({ summary: s, env });
    }
    const meta = (await idb.getAll('meta'))
      .filter((m) => m.key?.startsWith('metrics:') || m.key?.startsWith('registry:'))
      .filter((m) => !wanted || wanted.has(m.key.split(':')[1]) || wanted.has(m.key.split(':')[2]));
    let artifacts = [];
    if (includeArtifacts) {
      const rows = await idb.getAll('artifacts');
      for (const r of rows) {
        if (wanted && !wanted.has(r.module)) continue;
        if ((r.size || 0) > maxArtifactBytes) continue;
        artifacts.push({ ...r, blob: undefined, data: await blobToBase64(r.blob) });
      }
    }
    return {
      format: BACKUP_FORMAT,
      apiVersion: API_VERSION,
      exportedAt: new Date().toISOString(),
      modules: modules || [...new Set(allCkpt.map((c) => c.module))],
      checkpoints,
      meta,
      artifacts,
      skippedLargeArtifacts: artifacts.length ? 0 : undefined,
    };
  }

  async importBundle(bundle, { overwrite = false } = {}) {
    if (!bundle || bundle.format !== BACKUP_FORMAT) throw new Error('not a flypersist backup');
    let restored = 0;
    for (const item of bundle.checkpoints || []) {
      const { summary, env } = item;
      if (!env || env.format !== FORMAT) continue;
      if (!verifyEnvelope(env, env.module).ok) continue;
      const existing = await idb.get('checkpoints', summary.key);
      if (existing && !overwrite) continue;
      await idb.putCheckpointAtomic(
        { ...summary, importedAt: new Date().toISOString() },
        env,
        (e) => verifyEnvelope(e, env.module).ok,
      );
      await this._updateManifest(env.module, summary);
      restored++;
    }
    for (const m of bundle.meta || []) {
      if (!m?.key) continue;
      const existing = await idb.get('meta', m.key);
      if (existing && !overwrite) {
        if (m.points && existing.points) {
          const seen = new Set(existing.points.map((p) => `${p.step}:${p.at}`));
          for (const p of m.points) if (!seen.has(`${p.step}:${p.at}`)) existing.points.push(p);
          await idb.put('meta', existing);
        }
        continue;
      }
      await idb.put('meta', m);
    }
    for (const a of bundle.artifacts || []) {
      if (!a?.key || !a.data) continue;
      const existing = await idb.get('artifacts', a.key);
      if (existing && !overwrite) continue;
      const blob = base64ToBlob(a.data);
      await idb.put('artifacts', { ...a, blob, data: undefined });
    }
    await this.log('hub', 'import', { restored, modules: bundle.modules });
    return { ok: true, restored };
  }

  // --------------------------------------------------------------- storage ---

  async storage() {
    const e = await idb.estimate();
    let checkpointsBytes = 0;
    let artifactsBytes = 0;
    try {
      for (const r of await idb.getAll('checkpoints')) checkpointsBytes += r.size || 0;
      for (const r of await idb.getAll('artifacts')) artifactsBytes += r.size || 0;
    } catch {}
    return { ...e, checkpointsBytes, artifactsBytes };
  }
}

// --------------------------------------------------------------- manifest ---

BrowserStore.prototype._updateManifest = async function _updateManifest(module, summary) {
  const key = `manifest:${module}`;
  const row = (await idb.get('meta', key)) || { key, value: { module, checkpoints: [] } };
  const list = row.value.checkpoints.filter((c) => c.key !== summary.key);
  list.push({
    key: summary.key, kind: summary.kind, id: summary.id, savedAt: summary.savedAt,
    size: summary.size, schemaVersion: summary.schemaVersion,
    score: summary.meta?.score ?? null, stage: summary.meta?.stage ?? null,
    step: summary.meta?.step ?? null,
  });
  list.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  row.value = { module, updatedAt: new Date().toISOString(), checkpoints: list.slice(0, 500) };
  await idb.put('meta', row);
};

BrowserStore.prototype._rebuildManifest = async function _rebuildManifest(module) {
  const rows = await this.listCheckpoints(module);
  const value = {
    module,
    updatedAt: new Date().toISOString(),
    checkpoints: rows.map((r) => ({
      key: r.key, kind: r.kind, id: r.id, savedAt: r.savedAt, size: r.size,
      schemaVersion: r.schemaVersion, score: r.meta?.score ?? null,
      stage: r.meta?.stage ?? null, step: r.meta?.step ?? null,
    })),
  };
  await idb.put('meta', { key: `manifest:${module}`, value });
};

export async function blobToBase64(blob) {
  if (!blob) return null;
  const buf = await blob.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBlob(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes]);
}

export { hasMigrationPath, checksumOf };
