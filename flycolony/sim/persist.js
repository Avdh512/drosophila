// flycolony/sim/persist.js — checkpoints and run outputs.
//
// Reuses the flycore adapters (IndexedDB / Node files with temp+rename) but with
// its own envelope format so a Flymaze checkpoint can never be mis-loaded here.
// The browser prefers the tiny Node server (real files in checkpoints/), then
// IndexedDB, then memory.

import { FileAdapter, IdbAdapter, MemoryAdapter, fnv1a } from '../../flycore/persistence.js';

export const FORMAT = 'flycolony.ckpt';
export const FORMAT_VERSION = 1;

export function makeEnvelope(name, payload, meta = {}) {
  const body = JSON.stringify(payload);
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    name,
    savedAt: new Date().toISOString(),
    meta,
    checksum: fnv1a(body),
    bytes: body.length,
    payload,
  };
}

export function verifyEnvelope(env) {
  if (!env || env.format !== FORMAT || !env.payload) {
    return { ok: false, error: `not a ${FORMAT} checkpoint` };
  }
  const body = JSON.stringify(env.payload);
  const sum = fnv1a(body);
  if (env.checksum && sum !== env.checksum) {
    return { ok: false, error: `checksum mismatch (${env.checksum} != ${sum})` };
  }
  return { ok: true, sum };
}

/** Checkpoint store on top of any flycore adapter. */
export class ColonyStore {
  constructor(adapter, opts = {}) {
    this.adapter = adapter;
    this.dir = opts.dir || 'checkpoints';
    this.label = opts.label || 'store';
    this.log = [];
    this.lastError = null;
  }

  _note(msg) {
    this.log.push(msg);
    if (this.log.length > 400) this.log.shift();
    if (typeof console !== 'undefined') console.log(`[flycolony/${this.label}] ${msg}`);
  }

  async save(name, payload, meta = {}) {
    try {
      const env = makeEnvelope(name, payload, meta);
      await this.adapter.put(name, env);
      this._note(`saved ${name} (${(env.bytes / 1024).toFixed(0)} KB, ${env.checksum})`);
      return env;
    } catch (err) {
      this.lastError = String(err);
      this._note(`SAVE FAILED ${name}: ${err}`);
      throw err;
    }
  }

  async load(name) {
    try {
      const env = await this.adapter.get(name);
      if (!env) return null;
      const v = verifyEnvelope(env);
      if (!v.ok) {
        this.lastError = v.error;
        this._note(`load rejected ${name}: ${v.error}`);
        return null;
      }
      return env;
    } catch (err) {
      this.lastError = String(err);
      return null;
    }
  }

  async latest() {
    return this.load('latest');
  }

  async best() {
    return this.load('best');
  }

  async list() {
    let keys = [];
    try {
      keys = await this.adapter.keys();
    } catch {
      return [];
    }
    const out = [];
    for (const k of keys) {
      if (String(k).includes('/')) continue;
      if (String(k).startsWith('_')) continue;
      try {
        const env = await this.adapter.get(k);
        if (!env || env.format !== FORMAT) continue;
        out.push({
          name: env.name || k,
          key: k,
          savedAt: env.savedAt,
          meta: env.meta || {},
          bytes: env.bytes || 0,
          checksum: env.checksum,
        });
      } catch {
        /* unreadable file: skip */
      }
    }
    out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    return out;
  }

  async delete(name) {
    await this.adapter.delete(name);
    this._note(`deleted ${name}`);
  }

  /** Keep latest/best + the newest N milestones. */
  async prune(keep = 40) {
    const list = await this.list();
    const milestones = list.filter((e) => /^(gen|stage|milestone)/.test(e.name));
    const trim = milestones.slice(keep);
    for (const e of trim) await this.adapter.delete(e.key);
    return trim.length;
  }
}

// ------------------------------------------------------------- browser store --

/** Talks to flycolony/server.mjs. Falls back to false when the server is absent. */
export class ServerAdapter {
  constructor(base = '') {
    this.base = base;
    this.ok = false;
    this.info = null;
  }

  async probe() {
    try {
      const res = await fetch(`${this.base}/api/health`, { cache: 'no-store' });
      if (!res.ok) return false;
      this.info = await res.json();
      this.ok = true;
      return true;
    } catch {
      this.ok = false;
      return false;
    }
  }

  async put(key, value) {
    const res = await fetch(`${this.base}/api/checkpoint/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(value),
    });
    if (!res.ok) throw new Error(`save failed: ${res.status} ${await res.text()}`);
    return res.json();
  }

  async get(key) {
    const res = await fetch(`${this.base}/api/checkpoint/${encodeURIComponent(key)}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`load failed: ${res.status}`);
    return res.json();
  }

  async delete(key) {
    await fetch(`${this.base}/api/checkpoint/${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  async keys() {
    const res = await fetch(`${this.base}/api/checkpoints`, { cache: 'no-store' });
    if (!res.ok) return [];
    const j = await res.json();
    return (j.items || []).map((i) => i.key);
  }
}

/**
 * Pick the best available storage. Called once at boot.
 * @returns {Promise<{store:ColonyStore, mode:string, info:object}>}
 */
export async function createStore(opts = {}) {
  if (opts.mode === 'memory' || typeof indexedDB === 'undefined') {
    if (typeof indexedDB !== 'undefined' && opts.mode !== 'memory') {
      const store = new ColonyStore(new IdbAdapter('flycolony', 'ckpt'), { label: 'idb' });
      return { store, mode: 'idb', info: { persistence: 'IndexedDB' } };
    }
    const store = new ColonyStore(new MemoryAdapter(), { label: 'memory' });
    return { store, mode: 'memory', info: { persistence: 'memory (no browser storage)' } };
  }
  const server = new ServerAdapter(opts.base || '');
  if (await server.probe()) {
    const store = new ColonyStore(server, { label: 'server' });
    return { store, mode: 'server', info: { persistence: 'server files', ...server.info } };
  }
  const store = new ColonyStore(new IdbAdapter('flycolony', 'ckpt'), { label: 'idb' });
  return { store, mode: 'idb', info: { persistence: 'IndexedDB' } };
}

/** Node-side store: real files, atomic writes. */
export function createFileStore(dir, opts = {}) {
  return new ColonyStore(new FileAdapter(dir), { dir, label: 'files', ...opts });
}

// ----------------------------------------------------------------- outputs ---

export function statsCSV(history) {
  const head = 'time,day,season,pop,adults,brood,larvae,eggs,food,yeast,material,water,rp,structures,tech,score,deaths,births,generation,temp';
  const rows = history.map((s) =>
    [s.t, s.day?.toFixed?.(3) ?? s.day, s.season, s.pop, s.adults, s.brood, s.larvae, s.eggs,
      Number(s.food).toFixed(2), Number(s.yeast || 0).toFixed(2), Number(s.material).toFixed(2),
      Number(s.water || 0).toFixed(2), Number(s.rp).toFixed(2), s.structures, s.tech,
      Number(s.score).toFixed(1), s.deaths, s.births, s.generation, Number(s.temp || 0).toFixed(1),
    ].join(','),
  );
  return [head, ...rows].join('\n');
}

export function rolesCSV(roleHistory) {
  const names = ['Forager', 'Carrier', 'Nurse', 'Builder', 'Scout', 'Guard', 'Farmer', 'Researcher', 'Wanderer'];
  const head = ['generation', 'at', ...names].join(',');
  const rows = roleHistory.map((r) => [r.generation, r.at, ...names.map((n) => r.counts?.[names.indexOf(n)] || 0)].join(','));
  return [head, ...rows].join('\n');
}

/** Human-readable end-of-run report. */
export function buildReport({ meta, evals, hall, events, stats, roles, training }) {
  const first = evals?.[0];
  const last = evals?.[evals.length - 1];
  const delta = (a, b, k, digits = 1) => {
    if (!a || !b) return '—';
    const d = (b[k] ?? 0) - (a[k] ?? 0);
    const sign = d >= 0 ? '+' : '';
    return `${(b[k] ?? 0).toFixed(digits)} (${sign}${d.toFixed(digits)})`;
  };
  const lines = [];
  lines.push(`# Flycolony run report`);
  lines.push('');
  lines.push(`- **Seed**: ${meta.seed}`);
  lines.push(`- **Stage**: ${meta.stage} (${meta.stageLabel || ''})`);
  lines.push(`- **Started**: ${meta.startedAt}`);
  lines.push(`- **Finished**: ${new Date().toISOString()}`);
  lines.push(`- **Iterations**: ${training?.iterations ?? '—'}`);
  lines.push(`- **Hardware**: ${meta.hardware || 'unknown'}`);
  lines.push(`- **Runtime**: ${training?.seconds ? `${training.seconds.toFixed(1)} s` : '—'}`);
  lines.push('');
  lines.push('## Generation 1 vs latest');
  if (first && last) {
    lines.push('');
    lines.push('| metric | first evaluation | latest evaluation | change |');
    lines.push('|---|---|---|---|');
    for (const [k, label, digits] of [
      ['harvest', 'food harvested (mass)', 1],
      ['delivered', 'food delivered', 1],
      ['pop', 'population', 0],
      ['adults', 'adults', 0],
      ['brood', 'brood', 0],
      ['avgEnergy', 'mean energy', 1],
      ['score', 'colony score', 1],
      ['births', 'births', 0],
      ['deaths', 'deaths', 0],
    ]) {
      lines.push(`| ${label} | ${(first[k] ?? 0).toFixed(digits)} | ${delta(first, last, k, digits)} |`);
    }
  } else {
    lines.push('_No evaluation was recorded._');
  }
  lines.push('');
  lines.push('## Hall of champion colonies');
  if (hall?.length) {
    lines.push('');
    lines.push('| generation | stage | score | colony |');
    lines.push('|---|---|---|---|');
    for (const h of hall) lines.push(`| ${h.generation} | ${h.stage} | ${h.score} | ${h.colony} |`);
  } else {
    lines.push('_No champion recorded yet._');
  }
  lines.push('');
  lines.push('## Timeline highlights');
  const highlights = (events || []).filter((e) => ['milestone', 'tech', 'structure', 'war', 'trade', 'disaster', 'predator', 'famine'].includes(e.type));
  if (highlights.length) {
    for (const e of highlights.slice(-25)) lines.push(`- day ${Number(e.day || 0).toFixed(1)} — ${e.text}`);
  } else {
    lines.push('_No historic events yet._');
  }
  lines.push('');
  lines.push('## Emerging roles (latest)');
  if (roles?.length) {
    const r = roles[roles.length - 1];
    const names = ['Forager', 'Carrier', 'Nurse', 'Builder', 'Scout', 'Guard', 'Farmer', 'Researcher', 'Wanderer'];
    const total = r.counts.reduce((a, b) => a + b, 0) || 1;
    lines.push('');
    for (let i = 0; i < names.length; i++) {
      if (!r.counts[i]) continue;
      lines.push(`- ${names[i]}: ${r.counts[i]} (${((100 * r.counts[i]) / total).toFixed(0)}%)`);
    }
  } else {
    lines.push('_No role clustering recorded._');
  }
  lines.push('');
  lines.push('## Honest notes');
  lines.push('');
  lines.push('- Roles are clusters of behaviour histograms, not scripted jobs.');
  lines.push('- Mating has an innate drive floor; the policy modulates timing and brood care.');
  lines.push('- Hero-fly physics is flycore\'s continuous flight model, not MuJoCo (not available in this runtime).');
  lines.push(`- Last checkpoint score: ${stats?.length ? Number(stats[stats.length - 1].score).toFixed(1) : '—'}.`);
  lines.push('');
  return lines.join('\n');
}
