// flyfootball/src/viewer/storage.js — browser-local persistence (IndexedDB),
// reusing flycore's generic IdbAdapter. Server files are preferred when
// server.mjs is running; local files always work on a static host.

import { IdbAdapter, fnv1a } from '../../../flycore/persistence.js';

export class LocalStore {
  constructor() {
    this.adapter = new IdbAdapter('flyfootball', 'kv');
    this.ready = false;
  }

  async init() {
    try { await this.adapter.open(); this.ready = true; } catch { this.ready = false; }
    return this.ready;
  }

  async put(key, value) {
    await this.init();
    return this.adapter.put(key, value);
  }

  async get(key) {
    await this.init();
    return this.adapter.get(key);
  }

  async delete(key) {
    await this.init();
    return this.adapter.delete(key);
  }

  async list(prefix = '') {
    await this.init();
    const keys = await this.adapter.keys();
    return keys.filter((k) => String(k).startsWith(prefix)).sort();
  }

  async listCheckpoints() {
    const keys = await this.list('ckpt:');
    const out = [];
    for (const k of keys) {
      const env = await this.get(k);
      if (!env || env.format !== 'flyfootball.ckpt') continue;
      out.push({
        name: k.slice(5),
        savedAt: env.savedAt,
        iteration: env.payload?.counter?.iteration ?? 0,
        stage: env.payload?.counter?.stage ?? 0,
        elo: env.meta?.elo ?? null,
        note: env.meta?.note || 'browser local',
        local: true,
      });
    }
    return out;
  }

  async listReplays() {
    const keys = await this.list('replay:');
    const out = [];
    for (const k of keys) {
      const r = await this.get(k);
      if (!r || r.format !== 'flyfootball.replay') continue;
      out.push({
        name: k.slice(7),
        savedAt: r.savedAt,
        score: r.score,
        frames: r.frames?.length || 0,
        note: r.note || 'browser local',
        local: true,
      });
    }
    return out;
  }
}

export function makeCheckpointEnvelope(name, payload, meta = {}) {
  const body = JSON.stringify(payload);
  return {
    format: 'flyfootball.ckpt',
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    meta,
    checksum: fnv1a(body),
    payload,
  };
}

export async function apiAvailable() {
  // The save API only exists on the optional local Node server. Avoid a noisy
  // 404 on GitHub Pages / Surge / file://.
  try {
    const host = location.hostname;
    if (!(host === 'localhost' || host === '127.0.0.1' || host === '::1')) return false;
  } catch {
    return false;
  }
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 900);
    const res = await fetch('/api/health', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchJSON(url, fallback = null) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

export async function saveToServer(kind, name, value) {
  const endpoint = kind === 'replay' ? '/api/save-replay' : '/api/save-checkpoint';
  const body = kind === 'replay' ? { name, replay: value } : { name, checkpoint: value, entry: { name, note: 'viewer save' } };
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`save failed (${res.status})`);
  return res.json();
}
