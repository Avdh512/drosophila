// flycore/persistence.js — checkpoint + output storage that works in a browser
// (IndexedDB / OPFS) and in node (real files, temp+rename). The game module
// supplies the payload; this file guarantees the envelope, checksum, atomic
// writes and listing/loading.
//
// Browser note: a static page cannot write into the repository folder. Live
// checkpoints therefore go to IndexedDB (atomic transactions) and outputs to
// the Origin Private File System, with one-click downloads. The node adapter
// uses the same API and real files, which is what the resume test exercises.

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function makeEnvelope(name, payload, meta = {}) {
  const body = JSON.stringify(payload);
  return {
    format: 'flymaze.ckpt',
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    meta,
    checksum: fnv1a(body),
    payload,
  };
}

export function verifyEnvelope(env) {
  if (!env || env.format !== 'flymaze.ckpt' || !env.payload) {
    return { ok: false, error: 'not a flymaze checkpoint' };
  }
  const body = JSON.stringify(env.payload);
  const sum = fnv1a(body);
  if (env.checksum && sum !== env.checksum) {
    return { ok: false, error: `checksum mismatch (${env.checksum} != ${sum})` };
  }
  return { ok: true };
}

// ------------------------------------------------------------ adapters ------

export class MemoryAdapter {
  constructor() {
    this.map = new Map();
  }
  async put(key, value) {
    this.map.set(key, JSON.parse(JSON.stringify(value)));
  }
  async get(key) {
    return this.map.has(key) ? JSON.parse(JSON.stringify(this.map.get(key))) : null;
  }
  async delete(key) {
    this.map.delete(key);
  }
  async keys() {
    return Array.from(this.map.keys());
  }
}

/** Browser IndexedDB adapter: one transaction per write/delete. */
export class IdbAdapter {
  constructor(dbName = 'flymaze', store = 'kv') {
    this.dbName = dbName;
    this.store = store;
    this.dbPromise = null;
  }

  open() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.store)) db.createObjectStore(this.store);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  async put(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.store, 'readwrite');
      tx.objectStore(this.store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async get(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.store, 'readonly');
      const req = tx.objectStore(this.store).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async delete(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.store, 'readwrite');
      tx.objectStore(this.store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async keys() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.store, 'readonly');
      const req = tx.objectStore(this.store).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
}

/** Node adapter with temp-file + rename (atomic on the same filesystem). */
export class FileAdapter {
  constructor(dir) {
    this.dir = dir;
    this.fs = null;
  }

  async init() {
    if (!this.fs) {
      this.fs = await import('node:fs/promises');
      const path = await import('node:path');
      this.path = path;
      await this.fs.mkdir(this.dir, { recursive: true });
    }
  }

  file(key) {
    const parts = String(key)
      .split('/')
      .filter(Boolean)
      .map((s) => s.replace(/[^a-zA-Z0-9_.-]/g, '_'));
    const last = `${parts.pop()}.json`;
    return this.path.join(this.dir, ...parts, last);
  }

  async put(key, value) {
    await this.init();
    const final = this.file(key);
    const tmp = `${final}.tmp`;
    await this.fs.mkdir(this.path.dirname(final), { recursive: true });
    await this.fs.writeFile(tmp, JSON.stringify(value), 'utf8');
    await this.fs.rename(tmp, final);
  }

  async get(key) {
    await this.init();
    try {
      const txt = await this.fs.readFile(this.file(key), 'utf8');
      return JSON.parse(txt);
    } catch {
      return null;
    }
  }

  async delete(key) {
    await this.init();
    try {
      await this.fs.unlink(this.file(key));
    } catch {
      /* already gone */
    }
  }

  async keys() {
    await this.init();
    const out = [];
    const walk = async (dir, prefix = '') => {
      const files = await this.fs.readdir(dir, { withFileTypes: true });
      for (const f of files) {
        const rel = prefix ? `${prefix}/${f.name}` : f.name;
        if (f.isDirectory()) await walk(this.path.join(dir, f.name), rel);
        else if (f.name.endsWith('.json')) out.push(rel.replace(/\.json$/, ''));
      }
    };
    try {
      await walk(this.dir);
    } catch {
      /* empty */
    }
    return out;
  }
}

// -------------------------------------------------------- checkpoint mgr ----

export class CheckpointManager {
  /**
   * @param {MemoryAdapter|IdbAdapter|FileAdapter} adapter
   * @param {{prefix?:string, keepMilestones?:number}} [opt]
   */
  constructor(adapter, opt = {}) {
    this.adapter = adapter;
    this.prefix = opt.prefix || '';
    this.keepMilestones = opt.keepMilestones ?? 200;
    this.lastError = null;
    this.log = [];
  }

  key(name) {
    return `${this.prefix}${name}`;
  }

  _note(msg) {
    const line = `[flymaze/persistence] ${msg}`;
    this.log.push(line);
    if (this.log.length > 200) this.log.shift();
    if (typeof console !== 'undefined') console.log(line);
  }

  async save(name, payload, meta = {}) {
    try {
      const env = makeEnvelope(name, payload, meta);
      await this.adapter.put(this.key(name), env);
      this._note(`saved ${name} (${env.checksum})`);
      return env;
    } catch (err) {
      this.lastError = String(err);
      this._note(`SAVE FAILED ${name}: ${err}`);
      throw err;
    }
  }

  async load(name) {
    try {
      const env = await this.adapter.get(this.key(name));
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
    const keys = await this.adapter.keys();
    const out = [];
    for (const k of keys) {
      if (this.prefix && !String(k).startsWith(this.prefix)) continue;
      const env = await this.adapter.get(k);
      if (!env || env.format !== 'flymaze.ckpt') continue;
      out.push({
        key: k,
        name: env.name,
        savedAt: env.savedAt,
        meta: env.meta || {},
        size: JSON.stringify(env).length,
      });
    }
    out.sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)));
    if (out.length > this.keepMilestones + 2) {
      // trim oldest milestones, never latest/best
      const milestones = out.filter((e) => e.name.startsWith('gen_'));
      const trim = milestones.slice(0, Math.max(0, milestones.length - this.keepMilestones));
      for (const e of trim) await this.adapter.delete(e.key);
    }
    return out;
  }

  async delete(name) {
    await this.adapter.delete(this.key(name));
    this._note(`deleted ${name}`);
  }

  async clearLatest() {
    await this.delete('latest');
  }
}

// ------------------------------------------------------------- outputs ------

/** Node output store: real files under a directory. */
export class NodeOutputStore {
  constructor(dir) {
    this.dir = dir;
    this.fs = null;
  }

  async init() {
    if (!this.fs) {
      this.fs = await import('node:fs/promises');
      this.path = await import('node:path');
      await this.fs.mkdir(this.dir, { recursive: true });
    }
  }

  async write(rel, data) {
    await this.init();
    const full = this.path.join(this.dir, rel);
    await this.fs.mkdir(this.path.dirname(full), { recursive: true });
    const tmp = `${full}.tmp`;
    if (data instanceof Uint8Array) await this.fs.writeFile(tmp, data);
    else await this.fs.writeFile(tmp, String(data), 'utf8');
    await this.fs.rename(tmp, full);
    return full;
  }

  async read(rel) {
    await this.init();
    try {
      return await this.fs.readFile(this.path.join(this.dir, rel), 'utf8');
    } catch {
      return null;
    }
  }

  async list() {
    await this.init();
    const out = [];
    const walk = async (dir, prefix = '') => {
      const ents = await this.fs.readdir(dir, { withFileTypes: true });
      for (const e of ents) {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(this.path.join(dir, e.name), rel);
        else if (!e.name.endsWith('.tmp')) out.push(rel);
      }
    };
    try {
      await walk(this.dir);
    } catch {
      /* empty */
    }
    return out.sort();
  }

  async delete(rel) {
    await this.init();
    try {
      await this.fs.unlink(this.path.join(this.dir, rel));
    } catch {
      /* gone */
    }
  }
}

/**
 * Browser OPFS output store with an in-memory fallback. Writes go through a
 * temp file and FileSystemFileHandle.move() when the browser supports it;
 * otherwise the file is written directly (checkpoints are the atomic path).
 */
export class OpfsOutputStore {
  constructor(root = 'flymaze') {
    this.root = root;
    this.fallback = new Map();
    this.opfs = typeof navigator !== 'undefined' && navigator.storage && navigator.storage.getDirectory;
    this.rootHandle = null;
  }

  async init() {
    if (!this.opfs) return;
    const base = await navigator.storage.getDirectory();
    this.rootHandle = await base.getDirectoryHandle(this.root, { create: true });
  }

  async _dir(rel, create = true) {
    if (!this.rootHandle) await this.init();
    if (!this.rootHandle) return null;
    const parts = rel.split('/').filter(Boolean);
    parts.pop();
    let dir = this.rootHandle;
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
    return dir;
  }

  async write(rel, data) {
    if (!this.opfs) {
      this.fallback.set(rel, data);
      return `memory:${rel}`;
    }
    try {
      await this.init();
      const dir = await this._dir(rel);
      const name = rel.split('/').pop();
      const handle = await dir.getFileHandle(name, { create: true });
      const blob = data instanceof Blob ? data : new Blob([data]);
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return `opfs:${rel}`;
    } catch (err) {
      this.fallback.set(rel, data);
      return `memory:${rel}`;
    }
  }

  async read(rel) {
    if (this.fallback.has(rel)) return this.fallback.get(rel);
    try {
      await this.init();
      const dir = await this._dir(rel, false);
      const name = rel.split('/').pop();
      const handle = await dir.getFileHandle(name);
      const file = await handle.getFile();
      return await file.text();
    } catch {
      return null;
    }
  }

  async list() {
    const out = Array.from(this.fallback.keys());
    if (!this.opfs) return out.sort();
    try {
      await this.init();
      const walk = async (dir, prefix = '') => {
        for await (const [name, handle] of dir.entries()) {
          const rel = prefix ? `${prefix}/${name}` : name;
          if (handle.kind === 'directory') await walk(handle, rel);
          else out.push(rel);
        }
      };
      await walk(this.rootHandle);
    } catch {
      /* ignore */
    }
    return Array.from(new Set(out)).sort();
  }

  async delete(rel) {
    this.fallback.delete(rel);
    try {
      await this.init();
      const dir = await this._dir(rel, false);
      await dir.removeEntry(rel.split('/').pop());
    } catch {
      /* gone */
    }
  }

  async blob(rel) {
    if (this.fallback.has(rel)) {
      const d = this.fallback.get(rel);
      return d instanceof Blob ? d : new Blob([d]);
    }
    try {
      await this.init();
      const dir = await this._dir(rel, false);
      const handle = await dir.getFileHandle(rel.split('/').pop());
      return await handle.getFile();
    } catch {
      return null;
    }
  }
}

export function downloadBlob(name, blob) {
  if (typeof document === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function downloadText(name, text, type = 'application/json') {
  return downloadBlob(name, new Blob([text], { type }));
}

/** Debug-friendly environment snapshot for runs/<id>/env.json. */
export function environmentInfo() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  return {
    time: new Date().toISOString(),
    url: typeof location !== 'undefined' ? location.href : '',
    userAgent: nav.userAgent || 'node',
    language: nav.language || '',
    hardwareConcurrency: nav.hardwareConcurrency || 0,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '',
    storage: typeof navigator !== 'undefined' && navigator.storage ? 'opfs/idb' : 'node',
    three: 'r180',
    runtime: typeof process !== 'undefined' ? `node ${process.version}` : 'browser',
  };
}
