// flypersist/src/idb.js — a tiny promise wrapper over IndexedDB plus the
// database schema. One origin-wide database (`flypersist`) is the reason every
// module page and the Hub can see the same checkpoints.
//
// Object stores:
//   checkpoints  key -> small summary { key, module, kind, id, savedAt, size,
//                checksum, schemaVersion, meta }  (cheap to list)
//   payloads     key -> the full checksummed envelope (large)
//   meta         key -> arbitrary small JSON (registry, manifests, metrics,
//                presence heartbeats)
//   artifacts    key -> { key, module, path, blob, size, mtime, meta }
//   logs         autoincrement -> { module, event, detail, at }

export const DB_NAME = 'flypersist';
export const DB_VERSION = 2;
export const STORES = ['checkpoints', 'payloads', 'meta', 'artifacts', 'logs'];

let dbPromise = null;

export function idbAvailable() {
  return typeof indexedDB !== 'undefined';
}

export function openDB() {
  if (!idbAvailable()) return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('checkpoints')) {
        const s = db.createObjectStore('checkpoints', { keyPath: 'key' });
        s.createIndex('module', 'module');
        s.createIndex('module_kind', ['module', 'kind']);
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('payloads')) db.createObjectStore('payloads', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('artifacts')) {
        const s = db.createObjectStore('artifacts', { keyPath: 'key' });
        s.createIndex('module', 'module');
      }
      if (!db.objectStoreNames.contains('logs')) {
        const s = db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        s.createIndex('module', 'module');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
  });
  return dbPromise;
}

export function reqP(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function txP(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  });
}

export async function get(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return reqP(tx.objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return reqP(tx.objectStore(store).getAll());
}

export async function getAllByModule(store, module) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  const idx = tx.objectStore(store).index('module');
  return reqP(idx.getAll(module));
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await txP(tx);
  return value;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await txP(tx);
}

export async function keys(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return reqP(tx.objectStore(store).getAllKeys());
}

/**
 * Atomic "save with verification and swap":
 *   1. put the record under a temporary key inside one readwrite transaction
 *   2. read it back and compare the checksum
 *   3. put it under the real key and delete the temp key
 *   4. commit
 * A crash during 1–3 leaves the previous value untouched; IndexedDB rolls the
 * whole transaction back. This is the browser equivalent of temp+rename.
 */
export async function putAtomic(store, record, verify) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const tmpKey = `__tmp__${record.key}__${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const tmp = { ...record, key: tmpKey };
  os.put(tmp);
  await new Promise((resolve, reject) => {
    const back = os.get(tmpKey);
    back.onsuccess = () => {
      const value = back.result;
      let ok = false;
      try { ok = !verify || verify(value); } catch { ok = false; }
      if (!ok) {
        try { tx.abort(); } catch {}
        reject(new Error(`verification failed for ${record.key}`));
        return;
      }
      try {
        os.put(record);
        os.delete(tmpKey);
        resolve();
      } catch (err) {
        reject(err);
      }
    };
    back.onerror = () => reject(back.error);
  });
  await txP(tx);
  return record;
}

export async function estimate() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0, ratio: e.quota ? (e.usage || 0) / e.quota : 0 };
    }
  } catch {}
  return { usage: 0, quota: 0, ratio: 0 };
}

export async function requestPersist() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {}
  return false;
}

/**
 * Atomic checkpoint write across the summary and payload stores. The temp
 * payload is written, read back and verified, then the real payload + summary
 * are written and the temp deleted — all in one transaction. A crash mid-save
 * rolls back, so the previous latest stays loadable.
 */
export async function putCheckpointAtomic(summary, env, verify) {
  const db = await openDB();
  const tx = db.transaction(['checkpoints', 'payloads'], 'readwrite');
  const sumStore = tx.objectStore('checkpoints');
  const payStore = tx.objectStore('payloads');
  const tmpKey = `__tmp__${summary.key}__${Date.now()}_${Math.random().toString(36).slice(2)}`;
  payStore.put({ key: tmpKey, env });
  await new Promise((resolve, reject) => {
    const back = payStore.get(tmpKey);
    back.onsuccess = () => {
      let ok = false;
      try { ok = !verify || verify(back.result?.env); } catch { ok = false; }
      if (!ok) {
        try { tx.abort(); } catch {}
        reject(new Error(`atomic verify failed for ${summary.key}`));
        return;
      }
      try {
        payStore.put({ key: summary.key, env });
        payStore.delete(tmpKey);
        sumStore.put(summary);
        resolve();
      } catch (err) {
        reject(err);
      }
    };
    back.onerror = () => reject(back.error);
  });
  await txP(tx);
  return summary;
}

export async function getPayload(key) {
  const row = await get('payloads', key);
  return row?.env || null;
}

export async function deleteCheckpoint(key) {
  const db = await openDB();
  const tx = db.transaction(['checkpoints', 'payloads'], 'readwrite');
  tx.objectStore('checkpoints').delete(key);
  tx.objectStore('payloads').delete(key);
  await txP(tx);
}

export async function appendLog(entry) {
  try {
    const db = await openDB();
    const tx = db.transaction('logs', 'readwrite');
    tx.objectStore('logs').add(entry);
    await txP(tx);
  } catch {
    /* logging must never break a save */
  }
}

export async function recentLogs(module = null, limit = 200) {
  try {
    const all = module ? await getAllByModule('logs', module) : await getAll('logs');
    return all.slice(-limit).reverse();
  } catch {
    return [];
  }
}

