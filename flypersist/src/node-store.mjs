// flypersist/src/node-store.mjs — the disk backend. Same API as BrowserStore:
// atomic temp+fsync+rename, checksums, rollback, migrations, metrics, registry.
// Designed for the Node trainers (flyfootball, flycolony) and for tests.
//
// Layout (under the repo's flypersist/):
//   data/<module>/checkpoints/{latest,best,rollback,auto,milestone}/<id>.json
//   data/<module>/artifacts/<path>
//   data/<module>/metrics/<name>.json
//   data/<module>/presence.json
//   data/<module>/manifest.json
//   registry.json
//   logs/<module>.log

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeEnvelope, verifyEnvelope, migrateEnvelope, checksumOf, FORMAT, API_VERSION,
} from './envelope.js';
import { BACKUP_FORMAT } from './store.js';

export const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));

function stampId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export class NodeStore {
  constructor({ root = path.join(REPO_ROOT, 'flypersist'), backend = 'disk' } = {}) {
    this.root = path.resolve(root);
    this.data = path.join(this.root, 'data');
    this.logDir = path.join(this.root, 'logs');
    this.registryFile = path.join(this.root, 'registry.json');
    this.backend = backend;
    this.targets = new Map();
    this.keepAutosaves = 5;
    this.keepMilestones = 300;
    this.autoSeq = 0;
    // Test hooks
    this.failAfterTemp = false;
  }

  async init() {
    await fs.mkdir(this.data, { recursive: true });
    await fs.mkdir(this.logDir, { recursive: true });
    if (!this._cleaned) {
      this._cleaned = true;
      this._cleanupTemp(this.data).catch(() => {});
    }
    return this;
  }

  async _cleanupTemp(dir) {
    let ents = [];
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await this._cleanupTemp(full);
      else if (e.name.includes('.tmp-')) {
        const st = await fs.stat(full).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 60 * 60 * 1000) await fs.unlink(full).catch(() => {});
      }
    }
  }

  setSchema(module, version) {
    this.targets.set(module, Number(version) || 1);
  }

  target(module) {
    return this.targets.get(module) || 1;
  }

  moduleDir(module) {
    return path.join(this.data, safe(module));
  }

  ckptFile(module, kind, id = 'main') {
    return path.join(this.moduleDir(module), 'checkpoints', safe(kind), `${safe(id)}.json`);
  }

  metricFile(module, name) {
    return path.join(this.moduleDir(module), 'metrics', `${safe(name)}.json`);
  }

  presenceFile(module) {
    return path.join(this.moduleDir(module), 'presence.json');
  }

  manifestFile(module) {
    return path.join(this.moduleDir(module), 'manifest.json');
  }

  // ----------------------------------------------------------------- atomic ---

  async atomicWrite(file, text) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await fs.writeFile(tmp, text, 'utf8');
    try {
      const fh = await fs.open(tmp, 'r+');
      await fh.sync();
      await fh.close();
    } catch {}
    if (this.failAfterTemp && (!this.failAfterTempMatch || file.includes(this.failAfterTempMatch))) {
      // Crash simulation: the temp file exists, the final file is untouched.
      throw new Error('simulated crash after temp write');
    }
    try {
      await fs.rename(tmp, file);
    } catch {
      await fs.copyFile(tmp, file);
      await fs.unlink(tmp).catch(() => {});
    }
    return file;
  }

  async readJSON(file, fallback = null) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
  }

  // ------------------------------------------------------------------- save ---

  async save(module, input) {
    await this.init();
    const kind = input.kind || 'latest';
    const meta = { ...(input.meta || {}), reason: input.reason || input.meta?.reason || kind };
    const schemaVersion = Number(input.schemaVersion ?? this.target(module));
    const savedAt = meta.savedAt || new Date().toISOString();
    let id = input.id || (kind === 'auto' ? String(++this.autoSeq).padStart(4, '0') : 'main');

    if (['milestone', 'stage', 'season'].includes(kind)) {
      let n = 2;
      const base = id;
      while (await exists(this.ckptFile(module, kind, id))) id = `${base}-${n++}`;
    }

    const env = makeEnvelope({ module, schemaVersion, kind, id, payload: input.payload, meta, savedAt });
    const file = this.ckptFile(module, kind, id);
    const text = JSON.stringify(env);

    if (kind === 'latest') {
      const old = await this.readJSON(this.ckptFile(module, 'latest', 'main'), null);
      if (old && verifyEnvelope(old, module).ok) {
        const rollbackFile = this.ckptFile(module, 'rollback', 'main');
        const rollbackEnv = { ...old, kind: 'rollback', id: 'main' };
        await this.atomicWrite(rollbackFile, JSON.stringify(rollbackEnv));
        await this._updateManifest(module, {
          key: `ckpt:${module}:rollback:main`, kind: 'rollback', id: 'main',
          savedAt: old.savedAt, size: JSON.stringify(rollbackEnv).length,
          checksum: old.checksum, schemaVersion: old.schemaVersion, meta: old.meta || {},
          reason: 'rollback', file: path.relative(this.root, rollbackFile),
        });
      }
    }

    await this.atomicWrite(file, text);
    const written = await this.readJSON(file, null);
    const v = verifyEnvelope(written, module);
    if (!v.ok) throw new Error(`post-write verification failed: ${v.error}`);

    const summary = {
      key: `ckpt:${module}:${kind}:${id}`,
      module, kind, id, savedAt,
      size: Buffer.byteLength(text),
      checksum: env.checksum,
      schemaVersion,
      meta,
      reason: meta.reason || kind,
      file: path.relative(this.root, file),
    };
    await this._updateManifest(module, summary);
    await this._updateRegistry(module, summary, meta);
    await this.log(module, 'save', { kind, id, reason: meta.reason, size: summary.size, savedAt });
    if (kind === 'auto') await this.prune(module);
    return { ok: true, env, summary, key: summary.key, savedAt, size: summary.size };
  }

  async load(module, { kind = 'latest', id = 'main', includeFallback = true } = {}) {
    await this.init();
    const tried = [];
    const errors = [];
    const candidates = [];
    const push = (k, i) => {
      const key = `ckpt:${module}:${k}:${i}`;
      if (!tried.includes(key)) { tried.push(key); candidates.push({ kind: k, id: i, key }); }
    };
    push(kind, id);
    if (includeFallback && kind === 'latest') { push('rollback', 'main'); push('best', 'main'); }
    if (includeFallback) {
      for (const c of await this.listCheckpoints(module)) {
        if (['milestone', 'stage', 'season'].includes(c.kind)) push(c.kind, c.id);
      }
    }
    for (const c of candidates) {
      const env = await this.readJSON(this.ckptFile(module, c.kind, c.id), null);
      if (!env) continue;
      const v = verifyEnvelope(env, module);
      if (!v.ok) { errors.push(`${c.key}: ${v.error}`); continue; }
      const m = migrateEnvelope(env, this.target(module), { module });
      if (!m.ok) { errors.push(`${c.key}: ${m.error}`); continue; }
      await this.log(module, 'load', { key: c.key, savedAt: env.savedAt, migrated: m.applied || 0 });
      return {
        ok: true, env: m.env, payload: m.env.payload, meta: m.env.meta || {},
        savedAt: m.env.savedAt, kind: c.kind, id: c.id, key: c.key,
        migrated: m.applied || 0,
        fellBack: c.key !== candidates[0].key ? candidates[0].key : null,
        errors,
      };
    }
    if (tried.length) await this.log(module, 'load-failed', { tried, errors });
    return { ok: false, errors, tried };
  }

  async restore(module, id, kind = 'milestone') {
    return this.load(module, { kind, id, includeFallback: false });
  }

  // ------------------------------------------------------------------- list ---

  async listCheckpoints(module) {
    // The manifest is written with every save and keeps tail reads / the Hub
    // cheap even when checkpoints are multi-megabyte. Fall back to a scan if it
    // is missing (first run, old data).
    const manifest = await this.readJSON(this.manifestFile(module), null);
    if (Array.isArray(manifest?.checkpoints) && manifest.checkpoints.length) {
      return manifest.checkpoints.map((c) => ({
        ...c,
        module,
        meta: {
          score: c.score ?? null, stage: c.stage ?? null, step: c.step ?? null,
          reason: c.reason ?? c.kind,
        },
      })).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    }
    return this._scanCheckpoints(module);
  }

  async _scanCheckpoints(module) {
    const base = path.join(this.moduleDir(module), 'checkpoints');
    const out = [];
    let kinds = [];
    try { kinds = await fs.readdir(base, { withFileTypes: true }); } catch { return out; }
    for (const k of kinds) {
      if (!k.isDirectory()) continue;
      let files = [];
      try { files = await fs.readdir(path.join(base, k.name)); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.json') || f.includes('.tmp')) continue;
        const file = path.join(base, k.name, f);
        const env = await this.readJSON(file, null);
        if (!env || env.format !== FORMAT) continue;
        const st = await fs.stat(file).catch(() => null);
        out.push({
          key: `ckpt:${module}:${k.name}:${f.replace(/\.json$/, '')}`,
          module, kind: k.name, id: f.replace(/\.json$/, ''),
          savedAt: env.savedAt, size: st?.size || 0, checksum: env.checksum,
          schemaVersion: env.schemaVersion, meta: env.meta || {},
          reason: env.meta?.reason, file: path.relative(this.root, file),
        });
      }
    }
    return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  }

  async best(module) {
    const rows = await this.listCheckpoints(module);
    const scored = rows.filter((r) => Number.isFinite(Number(r.meta?.score)));
    if (scored.length) return scored.reduce((a, b) => (Number(b.meta.score) > Number(a.meta.score) ? b : a));
    return rows.find((r) => r.kind === 'best') || null;
  }

  async latest(module) {
    const rows = await this.listCheckpoints(module);
    return rows.find((r) => r.kind === 'latest') || null;
  }

  async deleteCheckpoint(module, id, kind = 'milestone') {
    await fs.unlink(this.ckptFile(module, kind, id)).catch(() => {});
    await this.log(module, 'delete', { kind, id });
    await this._rebuildManifest(module);
  }

  async prune(module) {
    const rows = await this.listCheckpoints(module);
    const autos = rows.filter((r) => r.kind === 'auto').sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const milestones = rows.filter((r) => ['milestone', 'stage', 'season'].includes(r.kind))
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const drop = [...autos.slice(this.keepAutosaves), ...milestones.slice(this.keepMilestones)];
    let freed = 0;
    for (const r of drop) {
      freed += r.size;
      await fs.unlink(this.ckptFile(module, r.kind, r.id)).catch(() => {});
    }
    if (drop.length) {
      await this.log(module, 'prune', { removed: drop.length, freed });
      await this._rebuildManifest(module);
    }
    return { removed: drop.length, freed };
  }

  // ---------------------------------------------------------------- metrics ---

  async logMetric(module, name, step, values = {}, opts = {}) {
    const file = this.metricFile(module, name);
    const row = (await this.readJSON(file, null)) || { module, name, points: [] };
    row.points.push({ step: Number(step) || 0, values: values || {}, at: new Date().toISOString() });
    const cap = opts.cap ?? 5000;
    if (row.points.length > cap) row.points.splice(0, row.points.length - cap);
    row.updated = new Date().toISOString();
    await this.atomicWrite(file, JSON.stringify(row));
    return row;
  }

  async getMetrics(module, name) {
    const row = await this.readJSON(this.metricFile(module, name), null);
    return row?.points || [];
  }

  async listMetricNames(module) {
    const dir = path.join(this.moduleDir(module), 'metrics');
    let files = [];
    try { files = await fs.readdir(dir); } catch { return []; }
    const out = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const row = await this.readJSON(path.join(dir, f), null);
      if (row?.points) out.push({ name: row.name, points: row.points.length, updated: row.updated });
    }
    return out;
  }

  async metricsSummary(module, limit = 48) {
    const out = {};
    for (const n of (await this.listMetricNames(module)).slice(0, 8)) {
      const pts = await this.getMetrics(module, n.name);
      const stride = Math.max(1, Math.ceil(pts.length / limit));
      out[n.name] = pts.filter((_, i) => i % stride === 0).map((p) => ({
        step: p.step, value: Number(p.values?.value ?? 0),
      }));
    }
    return out;
  }

  // --------------------------------------------------------------- registry ---

  async _registryAll() {
    return (await this.readJSON(this.registryFile, null)) || { updatedAt: null, modules: {} };
  }

  async _updateRegistry(module, summary, meta = {}) {
    const reg = await this._registryAll();
    reg.modules = reg.modules || {};
    const prev = reg.modules[module] || {};
    const score = Number(meta.score);
    const bestCandidate = Number(meta.best);
    const entry = {
      ...prev,
      name: module,
      schemaVersion: summary.schemaVersion,
      bestScore: Number.isFinite(bestCandidate)
        ? Math.max(Number(prev.bestScore ?? -Infinity), bestCandidate)
        : Number.isFinite(score)
          ? Math.max(Number(prev.bestScore ?? -Infinity), score)
          : (prev.bestScore ?? null),
      latestScore: Number.isFinite(score) ? score : (prev.latestScore ?? null),
      stage: meta.stage ?? prev.stage ?? null,
      step: meta.step ?? prev.step ?? null,
      episode: meta.episode ?? prev.episode ?? null,
      season: meta.season ?? prev.season ?? null,
      generation: meta.generation ?? prev.generation ?? null,
      totalSteps: Math.max(Number(prev.totalSteps || 0), Number(meta.totalSteps ?? meta.step ?? 0)),
      totalTrainingMs: Number(meta.totalTrainingMs ?? prev.totalTrainingMs ?? 0),
      totalSaves: Number(prev.totalSaves || 0) + 1,
      lastSaved: summary.savedAt,
      lastReason: summary.reason,
      lastSize: summary.size,
      metric: meta.metric || prev.metric || 'score',
      status: prev.status || 'idle',
      url: meta.url || prev.url || null,
      backend: this.backend,
      updatedAt: new Date().toISOString(),
    };
    reg.modules[module] = entry;
    reg.updatedAt = new Date().toISOString();
    await this.atomicWrite(this.registryFile, JSON.stringify(reg, null, 2));
    return entry;
  }

  async setPresence(module, presence = {}) {
    const file = this.presenceFile(module);
    const prev = (await this.readJSON(file, null)) || {};
    const value = { ...prev, ...presence, name: module, backend: this.backend, heartbeatAt: new Date().toISOString() };
    await this.atomicWrite(file, JSON.stringify(value, null, 2));
    const reg = await this._registryAll();
    const r = reg.modules?.[module];
    if (r) {
      Object.assign(r, {
        status: value.status ?? r.status,
        stage: value.stage ?? r.stage,
        step: value.step ?? r.step,
        episode: value.episode ?? r.episode,
        season: value.season ?? r.season,
        generation: value.generation ?? r.generation,
        totalSteps: Math.max(Number(r.totalSteps || 0), Number(value.totalSteps || 0)),
        totalTrainingMs: Math.max(Number(r.totalTrainingMs || 0), Number(value.totalTrainingMs || 0)),
        updatedAt: new Date().toISOString(),
      });
      await this.atomicWrite(this.registryFile, JSON.stringify(reg, null, 2));
    }
    return value;
  }

  async clearPresence(module) {
    return this.setPresence(module, { status: 'stopped', stoppedAt: new Date().toISOString() });
  }

  async presence(module) {
    const v = await this.readJSON(this.presenceFile(module), null);
    if (!v) return null;
    const age = Date.now() - Date.parse(v.heartbeatAt || 0);
    return { ...v, ageMs: age, stale: age > 20000 };
  }

  async registry() {
    const reg = await this._registryAll();
    const out = [];
    for (const [name, entry] of Object.entries(reg.modules || {})) {
      const presence = await this.presence(name);
      const e = { ...entry };
      if (presence) {
        e.status = presence.stale ? 'stopped' : (presence.status || e.status);
        e.heartbeatAt = presence.heartbeatAt;
        e.stage = presence.stage ?? e.stage;
        e.step = presence.step ?? e.step;
        e.episode = presence.episode ?? e.episode;
        e.season = presence.season ?? e.season;
        e.generation = presence.generation ?? e.generation;
        e.totalSteps = Math.max(Number(e.totalSteps || 0), Number(presence.totalSteps || 0));
        e.totalTrainingMs = Math.max(Number(e.totalTrainingMs || 0), Number(presence.totalTrainingMs || 0));
      }
      out.push(e);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- artifacts ---

  async putArtifact(module, rel, blobOrBuffer, meta = {}) {
    const file = path.join(this.moduleDir(module), 'artifacts', safePath(rel));
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    const buf = blobOrBuffer instanceof Uint8Array ? blobOrBuffer : Buffer.from(await blobOrBuffer.arrayBuffer());
    await fs.writeFile(tmp, buf);
    await fs.rename(tmp, file);
    await this.log(module, 'artifact', { path: rel, size: buf.length });
    return { path: rel, size: buf.length, meta };
  }

  async getArtifact(module, rel) {
    try {
      const file = path.join(this.moduleDir(module), 'artifacts', safePath(rel));
      return await fs.readFile(file);
    } catch { return null; }
  }

  async listArtifacts(module) {
    const base = path.join(this.moduleDir(module), 'artifacts');
    const out = [];
    const walk = async (dir, rel = '') => {
      let ents = [];
      try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.name.includes('.tmp')) continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(path.join(dir, e.name), r);
        else {
          const st = await fs.stat(path.join(dir, e.name));
          out.push({ module, path: r, size: st.size, mtime: st.mtime.toISOString() });
        }
      }
    };
    await walk(base);
    return out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  }

  async deleteArtifact(module, rel) {
    await fs.unlink(path.join(this.moduleDir(module), 'artifacts', safePath(rel))).catch(() => {});
    await this.log(module, 'artifact-delete', { path: rel });
  }

  async files(module = null) {
    if (module) {
      return { checkpoints: await this.listCheckpoints(module), artifacts: await this.listArtifacts(module) };
    }
    const reg = await this._registryAll();
    const names = Object.keys(reg.modules || {});
    const checkpoints = [];
    const artifacts = [];
    for (const n of names) {
      checkpoints.push(...await this.listCheckpoints(n));
      artifacts.push(...await this.listArtifacts(n));
    }
    return { checkpoints, artifacts };
  }

  // --------------------------------------------------------------------- log ---

  async log(module, event, detail = {}) {
    const line = JSON.stringify({ at: new Date().toISOString(), module, event, detail });
    try {
      await fs.mkdir(this.logDir, { recursive: true });
      await fs.appendFile(path.join(this.logDir, `${safe(module)}.log`), line + '\n', 'utf8');
    } catch {}
    return { at: new Date().toISOString(), module, event, detail };
  }

  async logs(module = null, limit = 200) {
    const read = async (name) => {
      try {
        const txt = await fs.readFile(path.join(this.logDir, `${safe(name)}.log`), 'utf8');
        return txt.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
      } catch { return []; }
    };
    if (module) return (await read(module)).slice(-limit);
    let names = [];
    try { names = (await fs.readdir(this.logDir)).filter((f) => f.endsWith('.log')).map((f) => f.slice(0, -4)); } catch {}
    const all = [];
    for (const n of names) all.push(...await read(n));
    return all.sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-limit);
  }

  // ---------------------------------------------------------- export/import ---

  async exportBundle(modulesList = null, { includeArtifacts = true, maxArtifactBytes = 2 * 1024 * 1024 } = {}) {
    const wanted = modulesList ? new Set(modulesList) : null;
    const names = wanted ? [...wanted] : Object.keys((await this._registryAll()).modules || {});
    const checkpoints = [];
    for (const n of names) {
      for (const s of await this.listCheckpoints(n)) {
        const env = await this.readJSON(this.ckptFile(n, s.kind, s.id), null);
        if (env) checkpoints.push({ summary: s, env });
      }
    }
    const meta = [];
    for (const n of names) {
      for (const m of await this.listMetricNames(n)) {
        meta.push({ key: `metrics:${n}:${m.name}`, module: n, name: m.name, points: await this.getMetrics(n, m.name) });
      }
      const reg = (await this._registryAll()).modules?.[n];
      if (reg) meta.push({ key: `registry:${n}`, value: reg });
    }
    let artifacts = [];
    if (includeArtifacts) {
      for (const n of names) {
        for (const a of await this.listArtifacts(n)) {
          if (a.size > maxArtifactBytes) continue;
          const buf = await this.getArtifact(n, a.path);
          artifacts.push({ ...a, data: buf ? buf.toString('base64') : null });
        }
      }
    }
    return {
      format: BACKUP_FORMAT, apiVersion: API_VERSION,
      exportedAt: new Date().toISOString(), modules: names,
      checkpoints, meta, artifacts,
    };
  }

  async importBundle(bundle, { overwrite = false } = {}) {
    if (!bundle || bundle.format !== BACKUP_FORMAT) throw new Error('not a flypersist backup');
    let restored = 0;
    for (const item of bundle.checkpoints || []) {
      const { summary, env } = item;
      if (!env || env.format !== FORMAT || !verifyEnvelope(env, env.module).ok) continue;
      if (!overwrite && await exists(this.ckptFile(env.module, env.kind, env.id))) continue;
      await this.atomicWrite(this.ckptFile(env.module, env.kind, env.id), JSON.stringify(env));
      await this._updateManifest(env.module, summary);
      await this._updateRegistry(env.module, summary, env.meta || {});
      restored++;
    }
    for (const m of bundle.meta || []) {
      if (m.points && m.module) await this.atomicWrite(this.metricFile(m.module, m.name), JSON.stringify(m));
      else if (m.key?.startsWith('registry:')) {
        const reg = await this._registryAll();
        reg.modules = reg.modules || {};
        reg.modules[m.key.slice('registry:'.length)] = m.value;
        await this.atomicWrite(this.registryFile, JSON.stringify(reg, null, 2));
      }
    }
    for (const a of bundle.artifacts || []) {
      if (!a?.path || !a.data) continue;
      const file = path.join(this.moduleDir(a.module), 'artifacts', safePath(a.path));
      if (!overwrite && await exists(file)) continue;
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, Buffer.from(a.data, 'base64'));
    }
    await this.log('hub', 'import', { restored });
    return { ok: true, restored };
  }

  async storage() {
    let bytes = 0;
    const walk = async (dir) => {
      let ents = [];
      try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else { const st = await fs.stat(full).catch(() => null); bytes += st?.size || 0; }
      }
    };
    await walk(this.root);
    return { usage: bytes, quota: 0, ratio: 0, backend: 'disk' };
  }

  // --------------------------------------------------------------- manifest ---

  async _updateManifest(module, summary) {
    const file = this.manifestFile(module);
    const row = (await this.readJSON(file, null)) || { module, checkpoints: [] };
    row.checkpoints = row.checkpoints.filter((c) => c.key !== summary.key);
    row.checkpoints.push({
      key: summary.key, kind: summary.kind, id: summary.id, savedAt: summary.savedAt,
      size: summary.size, schemaVersion: summary.schemaVersion,
      score: summary.meta?.score ?? null, stage: summary.meta?.stage ?? null,
      step: summary.meta?.step ?? null, file: summary.file,
    });
    row.checkpoints.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    row.updatedAt = new Date().toISOString();
    await this.atomicWrite(file, JSON.stringify(row, null, 2));
  }

  async _rebuildManifest(module) {
    const rows = await this._scanCheckpoints(module);
    await this.atomicWrite(this.manifestFile(module), JSON.stringify({
      module,
      updatedAt: new Date().toISOString(),
      checkpoints: rows.map((r) => ({
        key: r.key, kind: r.kind, id: r.id, savedAt: r.savedAt, size: r.size,
        schemaVersion: r.schemaVersion, score: r.meta?.score ?? null,
        stage: r.meta?.stage ?? null, step: r.meta?.step ?? null, file: r.file,
      })),
    }, null, 2));
  }
}

export function safe(name) {
  return String(name).replace(/[^a-zA-Z0-9_.-]/g, '_');
}

export function safePath(rel) {
  return String(rel).replace(/\\/g, '/').split('/').filter(Boolean).map(safe).join('/');
}

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}
