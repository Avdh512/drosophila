/* Notebook persistence.
   Events live in IndexedDB.  localStorage only holds tiny display settings.
   If IndexedDB is unavailable the notebook keeps working in memory and raises
   a warning; training is never blocked by storage. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookStorage = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DB_NAME = 'flyalgebra.notebook';
  var DB_VERSION = 1;
  var STORE = 'events';
  var SETTINGS_KEY = 'flyalgebra.notebook.settings.v1';

  var dbPromise = null;
  var memory = [];
  var fallback = false;
  var lastError = '';

  function req(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('IndexedDB request failed')); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB transaction failed')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB transaction aborted')); };
    });
  }

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        reject(new Error('IndexedDB is not available'));
        return;
      }
      var request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var store = db.createObjectStore(STORE, { keyPath: 'eventId' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('topicId', 'curriculum.topicId', { unique: false });
          store.createIndex('source', 'source', { unique: false });
          store.createIndex('bookmarked', 'bookmarked', { unique: false });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('Could not open IndexedDB')); };
    }).catch(function (error) {
      fallback = true;
      lastError = error && error.message ? error.message : String(error);
      return null;
    });
    return dbPromise;
  }

  async function db() {
    var d = await open();
    if (!d) throw new Error(lastError || 'IndexedDB unavailable');
    return d;
  }

  async function all() {
    var d = await open();
    if (!d) return memory.slice();
    var tx = d.transaction(STORE, 'readonly');
    var rows = await req(tx.objectStore(STORE).getAll());
    return rows || [];
  }

  async function get(eventId) {
    var d = await open();
    if (!d) {
      for (var i = 0; i < memory.length; i++) if (memory[i].eventId === eventId) return memory[i];
      return null;
    }
    var tx = d.transaction(STORE, 'readonly');
    return (await req(tx.objectStore(STORE).get(eventId))) || null;
  }

  async function add(event) {
    var d = await open();
    if (!d) {
      for (var i = 0; i < memory.length; i++) {
        if (memory[i].eventId === event.eventId) return { event: memory[i], added: false };
      }
      memory.push(event);
      return { event: event, added: true };
    }
    var existing = await get(event.eventId);
    if (existing) return { event: existing, added: false };
    var tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(event);
    await txDone(tx);
    return { event: event, added: true };
  }

  async function addMany(events) {
    var d = await open();
    var added = 0;
    if (!d) {
      for (var i = 0; i < events.length; i++) {
        var found = false;
        for (var j = 0; j < memory.length; j++) if (memory[j].eventId === events[i].eventId) { found = true; break; }
        if (!found) { memory.push(events[i]); added++; }
      }
      return added;
    }
    var rows = await all();
    var seen = {};
    for (var r = 0; r < rows.length; r++) seen[rows[r].eventId] = true;
    var tx = d.transaction(STORE, 'readwrite');
    var store = tx.objectStore(STORE);
    for (var k = 0; k < events.length; k++) {
      var ev = events[k];
      if (seen[ev.eventId]) continue;
      seen[ev.eventId] = true;
      store.put(ev);
      added++;
    }
    await txDone(tx);
    return added;
  }

  async function update(eventId, patch) {
    var d = await open();
    if (!d) {
      for (var i = 0; i < memory.length; i++) {
        if (memory[i].eventId === eventId) { memory[i] = Object.assign({}, memory[i], patch); return memory[i]; }
      }
      return null;
    }
    var ev = await get(eventId);
    if (!ev) return null;
    var next = Object.assign({}, ev, patch);
    var tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(next);
    await txDone(tx);
    return next;
  }

  async function remove(ids) {
    var d = await open();
    if (!d) {
      memory = memory.filter(function (ev) { return ids.indexOf(ev.eventId) < 0; });
      return ids.length;
    }
    var tx = d.transaction(STORE, 'readwrite');
    var store = tx.objectStore(STORE);
    for (var i = 0; i < ids.length; i++) store.delete(ids[i]);
    await txDone(tx);
    return ids.length;
  }

  async function clear() {
    var d = await open();
    if (!d) { memory = []; return; }
    var tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await txDone(tx);
  }

  async function count() {
    var d = await open();
    if (!d) return memory.length;
    var tx = d.transaction(STORE, 'readonly');
    return (await req(tx.objectStore(STORE).count())) || 0;
  }

  async function pruneAutomatic(limit) {
    var rows = await all();
    var auto = rows.filter(function (ev) { return ev.automatic && !ev.bookmarked; });
    auto.sort(function (a, b) { return (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0); });
    var excess = auto.length - Math.max(0, limit);
    if (excess <= 0) return { removed: 0, ids: [] };
    var ids = auto.slice(0, excess).map(function (ev) { return ev.eventId; });
    await remove(ids);
    return { removed: ids.length, ids: ids };
  }

  function getSettings() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return {};
      var v = JSON.parse(raw);
      return v && typeof v === 'object' ? v : {};
    } catch (e) { return {}; }
  }

  function setSettings(patch) {
    try {
      var next = Object.assign({}, getSettings(), patch);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return next;
    } catch (e) {
      lastError = e && e.message ? e.message : String(e);
      return getSettings();
    }
  }

  return {
    open: open,
    all: all,
    get: get,
    add: add,
    addMany: addMany,
    update: update,
    remove: remove,
    clear: clear,
    count: count,
    pruneAutomatic: pruneAutomatic,
    getSettings: getSettings,
    setSettings: setSettings,
    isFallback: function () { return fallback; },
    lastError: function () { return lastError; }
  };
});
