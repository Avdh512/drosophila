// Persistence client. Prefers the local Node server (real folders, atomic
// writes). Falls back to IndexedDB when the app is opened as a static page or
// from file://, so the gallery and resume flow still work.

import {
  checkpointPayload,
  validateCheckpoint,
  checkpointScore,
  milestoneName,
  galleryBaseName,
  makeRunStamp,
} from './persist-core.js';

const DB_NAME = 'flypaint-files';
const DB_STORE = 'files';

export class Persist {
  constructor() {
    this.mode = 'idb';
    this.health = null;
    this.runId = null;
    this.db = null;
    this.onSave = null;
    this.onLog = null;
    this._urlCache = new Map();
  }

  async init() {
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      if (r.ok) {
        const h = await r.json();
        // Only flypaint's own server (it reports a dataDir) may claim the save
        // API. The repo-wide flypersist server also exposes /api/health; it
        // must not be mistaken for the paint server.
        if (h && h.ok && (h.dataDir || h.service === 'flypaint')) {
          this.mode = 'server';
          this.health = h;
        }
      }
    } catch {
      this.mode = 'idb';
    }
    if (this.mode === 'idb') {
      this.db = await openDB();
      this.log('Disk API unavailable — using browser storage. Run `node flypaint/server.mjs` for real folders.');
    } else {
      this.log(`Disk API ready — ${this.health.dataDir}`);
    }
    return this.mode;
  }

  get isServer() {
    return this.mode === 'server';
  }

  log(msg) {
    console.info(`[flypaint] ${msg}`);
    this.onLog?.(msg);
  }

  async saveText(kind, name, text, { append = false } = {}) {
    if (this.isServer) {
      const r = await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name, data: text, encoding: 'utf8', append }),
      });
      if (!r.ok) throw new Error(`save failed: ${r.status} ${await r.text()}`);
      const j = await r.json();
      this._announce(kind, name, j.bytes);
      return j;
    }
    const size = new Blob([text]).size;
    await idbPut(this.db, kind, name, { text, size });
    this._announce(kind, name, size);
    return { ok: true, kind, name, bytes: size };
  }

  async saveDataURL(kind, name, dataURL) {
    const comma = dataURL.indexOf(',');
    const b64 = dataURL.slice(comma + 1);
    if (this.isServer) {
      const r = await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name, data: b64, encoding: 'base64' }),
      });
      if (!r.ok) throw new Error(`save failed: ${r.status} ${await r.text()}`);
      const j = await r.json();
      this._announce(kind, name, j.bytes);
      return j;
    }
    const size = Math.round((b64.length * 3) / 4);
    await idbPut(this.db, kind, name, { dataURL, size });
    this._announce(kind, name, size);
    return { ok: true, kind, name, bytes: size };
  }

  _announce(kind, name, bytes) {
    const line = `Saved ✓  ${kind}/${name}${bytes ? ` (${(bytes / 1024).toFixed(1)} KB)` : ''}`;
    console.info(`[save] ${line}`);
    this.onSave?.({ kind, name, bytes, line });
  }

  async list(kind) {
    if (this.isServer) {
      const r = await fetch(`/api/list?kind=${encodeURIComponent(kind)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`list failed: ${r.status}`);
      const j = await r.json();
      return j.files || [];
    }
    return idbList(this.db, kind);
  }

  async loadText(kind, name) {
    if (this.isServer) {
      const r = await fetch(`/api/load?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`load failed: ${r.status}`);
      return r.text();
    }
    const row = await idbGet(this.db, kind, name);
    if (!row) throw new Error(`missing ${kind}/${name}`);
    if (row.text != null) return row.text;
    if (row.dataURL) return row.dataURL;
    throw new Error(`unsupported ${kind}/${name}`);
  }

  async loadJSON(kind, name) {
    return JSON.parse(await this.loadText(kind, name));
  }

  async getURL(kind, name) {
    const key = `${kind}/${name}`;
    if (this._urlCache.has(key)) return this._urlCache.get(key);
    let url;
    if (this.isServer) {
      url = `/api/load?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
    } else {
      const row = await idbGet(this.db, kind, name);
      url = row?.dataURL;
    }
    if (url) this._urlCache.set(key, url);
    return url;
  }

  async delete(kind, name) {
    if (this.isServer) {
      const r = await fetch('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name }),
      });
      if (!r.ok) throw new Error(`delete failed: ${r.status}`);
      this._urlCache.delete(`${kind}/${name}`);
      this.log(`deleted ${kind}/${name}`);
      return;
    }
    await idbDelete(this.db, kind, name);
    this._urlCache.delete(`${kind}/${name}`);
    this.log(`deleted ${kind}/${name}`);
  }

  // ------------------------------------------------------------- run setup ---
  async startRun(config, env) {
    if (this.isServer) {
      try {
        const r = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config, env, stamp: makeRunStamp() }),
        });
        if (r.ok) {
          const j = await r.json();
          this.runId = j.runId;
          this.log(`run ${j.runId} → ${j.path}`);
          return j;
        }
      } catch (err) {
        this.log(`run folder creation failed: ${err.message}; using browser storage`);
      }
    }
    this.runId = makeRunStamp();
    const base = `runs/${this.runId}`;
    await this.saveText('runs', `${this.runId}/config.json`, JSON.stringify(config, null, 2));
    await this.saveText('runs', `${this.runId}/env.json`, JSON.stringify(env, null, 2));
    await this.saveText('runs', `${this.runId}/train-log.csv`, 'stage,episode,generation,attempt,reward,loss,time_seconds,note\n');
    return { runId: this.runId, path: base };
  }

  async writeRunFile(name, text, opts = {}) {
    if (!this.runId) return;
    return this.saveText('runs', `${this.runId}/${name}`, text, opts);
  }

  async appendTrainingRow(row) {
    if (!this.runId) return;
    const line = Array.isArray(row) ? row.join(',') : String(row);
    if (this.isServer) {
      await this.saveText('runs', `${this.runId}/train-log.csv`, `${line}\n`, { append: true });
    } else {
      // IndexedDB: read/append/write.
      const name = `${this.runId}/train-log.csv`;
      const prev = await this.loadText('runs', name).catch(() => 'stage,episode,generation,attempt,reward,loss,time_seconds,note\n');
      await this.saveText('runs', name, prev + line + '\n');
    }
  }

  // ------------------------------------------------------------ checkpoints ---
  async saveCheckpoint(state, { milestone = false, best = false } = {}) {
    const payload = checkpointPayload(state);
    const json = JSON.stringify(payload);
    const saved = [];
    await this.saveText('checkpoints', 'latest.ckpt', json);
    saved.push('latest.ckpt');
    if (best) {
      await this.saveText('checkpoints', 'best.ckpt', json);
      saved.push('best.ckpt');
    }
    if (milestone) {
      let names = [];
      try {
        names = (await this.list('checkpoints')).map((f) => f.name);
      } catch {
        names = [];
      }
      const name = milestoneName(payload.stage, names);
      await this.saveText('checkpoints', name, json);
      saved.push(name);
    }
    let removed = [];
    try {
      removed = await this.pruneCheckpoints(5);
    } catch (err) {
      this.log(`checkpoint cleanup skipped: ${err.message || err}`);
    }
    return removed.length ? saved.filter((name) => !removed.includes(name)) : saved;
  }

  // Keep the five strongest checkpoints. latest.ckpt is always kept so the
  // fly can resume; best.ckpt is kept while it exists. Everything else is
  // ranked by its best score, then by save time.
  async pruneCheckpoints(limit = 5) {
    const files = (await this.list('checkpoints')).filter((f) => f.name.endsWith('.ckpt'));
    if (files.length <= limit) return [];
    const entries = [];
    for (const f of files) {
      let data = null;
      try {
        data = JSON.parse(await this.loadText('checkpoints', f.name));
      } catch {
        data = null;
      }
      entries.push({
        name: f.name,
        protectedName: f.name === 'latest.ckpt' || f.name === 'best.ckpt',
        score: checkpointScore(data),
        savedAt: Date.parse(data?.savedAt) || f.mtime || 0,
      });
    }
    entries.sort((a, b) => {
      if (a.protectedName !== b.protectedName) return a.protectedName ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return b.savedAt - a.savedAt;
    });
    const keep = new Set(entries.slice(0, limit).map((e) => e.name));
    const removed = [];
    for (const e of entries) {
      if (keep.has(e.name)) continue;
      try {
        await this.delete('checkpoints', e.name);
        removed.push(e.name);
      } catch {
        // Leave unreadable/locked files alone rather than failing the save.
      }
    }
    if (removed.length) this.log(`kept top ${limit} checkpoints; removed ${removed.join(', ')}`);
    return removed;
  }

  async loadLatest() {
    try {
      const text = await this.loadText('checkpoints', 'latest.ckpt');
      const data = JSON.parse(text);
      const check = validateCheckpoint(data);
      if (!check.ok) throw new Error(check.reason);
      return { data, name: 'latest.ckpt' };
    } catch {
      return null;
    }
  }

  async loadCheckpoint(name) {
    const data = JSON.parse(await this.loadText('checkpoints', name));
    const check = validateCheckpoint(data);
    if (!check.ok) throw new Error(check.reason);
    return data;
  }

  // ---------------------------------------------------------------- gallery ---
  async saveGallery(entry) {
    const counter = entry.counter ?? 0;
    const base = galleryBaseName(entry.stage, counter, entry.seed);
    const png = `${base}.png`;
    await this.saveDataURL('gallery', png, entry.dataURL);
    const meta = {
      version: 1,
      id: base,
      title: entry.title || titleFor(entry.stage, entry.seed),
      stage: entry.stage,
      stageName: entry.stageName,
      seed: entry.seed,
      counter,
      score: entry.score,
      pass: !!entry.pass,
      strokes: entry.strokes ?? 0,
      colors: entry.colors || [],
      tools: entry.tools || [],
      seconds: entry.seconds ?? 0,
      createdAt: new Date().toISOString(),
      seedConfig: entry.seedConfig || null,
      report: entry.report || null,
      style: entry.style || 'oil',
      signature: true,
      files: {
        png,
        meta: `${base}.json`,
        strokes: `${base}_strokes.json`,
        beforeAfter: entry.beforeAfterURL ? `${base}_beforeafter.png` : null,
        target: entry.targetURL ? `${base}_target.png` : null,
      },
    };
    await this.saveText('gallery', `${base}.json`, JSON.stringify(meta, null, 2));
    await this.saveText('gallery', `${base}_strokes.json`, JSON.stringify({
      id: base,
      stage: entry.stage,
      seed: entry.seed,
      width: entry.width || 1024,
      height: entry.height || 768,
      strokes: entry.strokeData || [],
    }, null, 2));
    if (entry.beforeAfterURL) await this.saveDataURL('gallery', `${base}_beforeafter.png`, entry.beforeAfterURL);
    if (entry.targetURL) await this.saveDataURL('gallery', `${base}_target.png`, entry.targetURL);
    return { base, png, meta: `${base}.json`, baseName: `${base}.png` };
  }

  async saveGallerySample(entry) {
    const base = galleryBaseName(entry.stage, entry.counter ?? 0, entry.seed);
    const name = `samples/${base}.png`;
    await this.saveDataURL('gallery', name, entry.dataURL);
    await this.saveText('gallery', `samples/${base}.json`, JSON.stringify({
      id: base,
      title: entry.title || titleFor(entry.stage, entry.seed),
      stage: entry.stage,
      seed: entry.seed,
      score: entry.score,
      createdAt: new Date().toISOString(),
      note: 'seeded sample generated by the demo painter',
    }, null, 2));
    return name;
  }

  async listGallery() {
    const files = await this.list('gallery');
    const metas = files.filter((f) => f.name.endsWith('.json') && !f.name.endsWith('_strokes.json') && !f.name.includes('samples/'));
    const out = [];
    for (const f of metas) {
      try {
        const meta = JSON.parse(await this.loadText('gallery', f.name));
        if (!meta || !meta.stage) continue;
        meta.url = await this.getURL('gallery', meta.files?.png || f.name.replace(/\.json$/, '.png'));
        if (!meta.url) continue;
        out.push(meta);
      } catch {
        // ignore incomplete pairs
      }
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return out;
  }

  async saveGrowthTimeline(dataURL) {
    const stamp = makeRunStamp();
    const name = `growth_timeline_${stamp}.png`;
    await this.saveDataURL('gallery', name, dataURL);
    return name;
  }

  async saveReportCard(stage, report) {
    await this.saveText('gallery', `report_card_stage${stage}_${makeRunStamp()}.json`, JSON.stringify(report, null, 2));
    if (this.runId) await this.writeRunFile(`report-card-stage${stage}.json`, JSON.stringify(report, null, 2));
  }
}

function titleFor(stage, seed) {
  const titles = {
    1: ['A Brave Little Mark', 'First Contact', 'The Brush Learns'],
    2: ['Lines Make Friends', 'The Alphabet of Strokes', 'Slow is Smooth'],
    3: ['Colour Is Friendship', 'Wet Little Rainbows', 'A Kind Mix'],
    4: ['Shapes at Play', 'A Sun and a Roof', 'Kind Little Shapes'],
    5: ['Far and Near', 'A Path for the Eye', 'A Composed Quiet'],
    6: ['Happy Little World', 'The Lake Remembers', 'One Quiet Cabin', 'No Mistakes'],
  };
  const list = titles[stage] || titles[6];
  return list[Math.abs(seed) % list.length];
}

// ------------------------------------------------------------------ IndexedDB --
function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, mode) {
  return db.transaction(DB_STORE, mode).objectStore(DB_STORE);
}

function idbPut(db, kind, name, value) {
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const row = { key: `${kind}/${name}`, kind, name, ...value, mtime: Date.now() };
    const req = tx(db, 'readwrite').put(row);
    req.onsuccess = () => resolve(row);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(db, kind, name) {
  if (!db) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = tx(db, 'readonly').get(`${kind}/${name}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function idbList(db, kind) {
  if (!db) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const req = tx(db, 'readonly').getAll();
    req.onsuccess = () => {
      const rows = (req.result || []).filter((r) => r.kind === kind);
      resolve(rows.map((r) => ({ name: r.name, size: r.size || 0, mtime: r.mtime || 0 })));
    };
    req.onerror = () => reject(req.error);
  });
}

function idbDelete(db, kind, name) {
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const req = tx(db, 'readwrite').delete(`${kind}/${name}`);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
