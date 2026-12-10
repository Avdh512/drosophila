// flymusic/persistence/adapters.js — one storage API, three backends.
//   server      → real files through flymusic/server.mjs (atomic writes)
//   indexeddb   → browser-owned durable storage when opened statically
//   memory      → last-resort (private mode); downloads still work
// NodeFileAdapter is used by the resume test and proves the same manager
// round-trips real files.

export class MemoryAdapter {
  constructor(prefix = '') {
    this.prefix = prefix;
    this.map = new Map();
  }
  async put(name, data) {
    this.map.set(this.prefix + name, data);
  }
  async get(name) {
    return this.map.has(this.prefix + name) ? this.map.get(this.prefix + name) : null;
  }
  async delete(name) {
    this.map.delete(this.prefix + name);
  }
  async list() {
    return [...this.map.keys()]
      .filter((k) => k.startsWith(this.prefix))
      .map((k) => ({ name: k.slice(this.prefix.length), size: String(this.map.get(k)).length, mtime: Date.now() }));
  }
  async has(name) {
    return this.map.has(this.prefix + name);
  }
}

export class NodeFileAdapter {
  constructor(dir) {
    this.dir = dir;
    this.fs = null;
    this.path = null;
  }
  async init() {
    if (this.fs) return;
    this.fs = await import('node:fs/promises');
    this.path = await import('node:path');
    await this.fs.mkdir(this.dir, { recursive: true });
  }
  _file(name) {
    const safe = String(name).replace(/\\/g, '/').split('/').map((p) => p.replace(/[^a-zA-Z0-9_.-]/g, '_')).join('/');
    return this.path.join(this.dir, safe);
  }
  async put(name, data) {
    await this.init();
    const final = this._file(name);
    await this.fs.mkdir(this.path.dirname(final), { recursive: true });
    const tmp = `${final}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    const buf = typeof data === 'string' ? data : Buffer.from(data);
    await this.fs.writeFile(tmp, buf);
    // fsync before rename so a crash cannot leave a torn latest checkpoint
    try {
      const fh = await this.fs.open(tmp, 'r+');
      await fh.sync();
      await fh.close();
    } catch {}
    await this.fs.rename(tmp, final);
  }
  async get(name) {
    await this.init();
    try {
      return await this.fs.readFile(this._file(name), 'utf8');
    } catch {
      return null;
    }
  }
  async delete(name) {
    await this.init();
    try {
      await this.fs.unlink(this._file(name));
    } catch {}
  }
  async list() {
    await this.init();
    const out = [];
    const walk = async (dir, rel = '') => {
      let items = [];
      try {
        items = await this.fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const it of items) {
        if (it.name.endsWith('.tmp') || it.name.includes('.tmp-')) continue;
        const full = this.path.join(dir, it.name);
        const r = rel ? `${rel}/${it.name}` : it.name;
        if (it.isDirectory()) await walk(full, r);
        else {
          const st = await this.fs.stat(full);
          out.push({ name: r, size: st.size, mtime: st.mtimeMs });
        }
      }
    };
    await walk(this.dir);
    return out;
  }
  async has(name) {
    await this.init();
    try {
      await this.fs.access(this._file(name));
      return true;
    } catch {
      return false;
    }
  }
}

export class ServerAdapter {
  constructor(apiBase, dir) {
    this.apiBase = apiBase.replace(/\/$/, '');
    this.dir = dir;
  }
  _url(name) {
    const p = `${this.dir}/${name}`.replace(/\/+/g, '/');
    return `${this.apiBase}/file?path=${encodeURIComponent(p)}`;
  }
  async put(name, data) {
    const isBlob = typeof Blob !== 'undefined' && data instanceof Blob;
    const isText = typeof data === 'string';
    const body = isText || isBlob ? data : new Uint8Array(data);
    const headers = {};
    if (isText) headers['content-type'] = 'text/plain; charset=utf-8';
    else if (isBlob) headers['content-type'] = data.type || 'application/octet-stream';
    else headers['content-type'] = 'application/octet-stream';
    const res = await fetch(this._url(name), { method: 'POST', headers, body });
    if (!res.ok) throw new Error(`server save failed: ${res.status}`);
    return res.json().catch(() => ({}));
  }
  async get(name) {
    const res = await fetch(this._url(name), { cache: 'no-store' });
    if (!res.ok) return null;
    return res.text();
  }
  async delete(name) {
    const res = await fetch(this._url(name), { method: 'DELETE' });
    return res.ok;
  }
  async list() {
    const res = await fetch(`${this.apiBase}/list?dir=${encodeURIComponent(this.dir)}`, { cache: 'no-store' });
    if (!res.ok) return [];
    const j = await res.json();
    return Array.isArray(j.files) ? j.files : [];
  }
  async has(name) {
    // list() avoids a guaranteed 404 in the console on first run
    const files = await this.list().catch(() => []);
    return files.some((f) => f.name === name);
  }
  url(name) {
    return this._url(name);
  }
}

export class IdbAdapter {
  constructor(prefix = '', dbName = 'flymusic-v1', storeName = 'files') {
    this.prefix = prefix;
    this.dbName = dbName;
    this.storeName = storeName;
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
        if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }
  async put(name, data) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put({
        data,
        updated: Date.now(),
        size: typeof data === 'string' ? data.length : (data?.size ?? data?.byteLength ?? 0),
      }, this.prefix + name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async get(name) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(this.prefix + name);
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => reject(req.error);
    });
  }
  async delete(name) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(this.prefix + name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async list() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const keys = store.getAllKeys();
      const vals = store.getAll();
      tx.oncomplete = () => {
        const out = [];
        for (let i = 0; i < keys.result.length; i++) {
          const k = String(keys.result[i]);
          if (!k.startsWith(this.prefix)) continue;
          const v = vals.result[i] || {};
          out.push({ name: k.slice(this.prefix.length), size: v.size || 0, mtime: v.updated || 0 });
        }
        resolve(out);
      };
      tx.onerror = () => reject(tx.error);
    });
  }
  async has(name) {
    const v = await this.get(name);
    return v !== null && v !== undefined;
  }
}

/**
 * Probe for the bundled save server once. If unavailable, fall back to IDB.
 * `backend` is displayed in the UI so the user always knows where saves go.
 */
export async function detectBackend(apiBase = 'api') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`${apiBase}/ping`, { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const j = await res.json().catch(() => ({}));
      if (j && j.ok) return { backend: 'server', label: 'Files (flymusic/)' };
    }
  } catch {
    clearTimeout(timer);
  }
  if (typeof indexedDB !== 'undefined') return { backend: 'indexeddb', label: 'Browser storage (IndexedDB)' };
  return { backend: 'memory', label: 'Temporary (downloads only)' };
}

export function makeAdapter(backend, { apiBase = 'api', dir = '', prefix = '' } = {}) {
  if (backend === 'server') return new ServerAdapter(apiBase, dir);
  if (backend === 'indexeddb') return new IdbAdapter(prefix);
  return new MemoryAdapter(prefix);
}
