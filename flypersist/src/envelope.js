// flypersist/src/envelope.js — the one checkpoint envelope used by every
// module, browser and Node. Small, JSON-only, checksummed and versioned.
//
// A checkpoint is:
//   { format, module, schemaVersion, kind, id, savedAt, meta, checksum, payload }
//
// `payload` is whatever the module's get_state() returned. The layer never
// looks inside it except for the small metric fields modules publish in meta.

export const FORMAT = 'flypersist.ckpt';
export const API_VERSION = 1;

/** FNV-1a, 32-bit. Fast, dependency-free, stable across browser and Node. */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Stable stringify (sorted keys) so a checksum cannot depend on key order. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function checksumOf(payload) {
  return fnv1a(stableStringify(payload));
}

export function payloadSize(payload) {
  try {
    return new Blob([JSON.stringify(payload)]).size;
  } catch {
    return JSON.stringify(payload).length;
  }
}

export function makeEnvelope({
  module,
  schemaVersion = 1,
  kind = 'latest',
  id = 'main',
  payload,
  meta = {},
  savedAt = new Date().toISOString(),
}) {
  // Snapshot before checksumming. Modules often hand us their live state
  // object; without this, the curriculum could mutate it while the async
  // IndexedDB write is in flight and the read-back would fail verification.
  const snapshot = snapshotPayload(payload);
  return {
    format: FORMAT,
    apiVersion: API_VERSION,
    module,
    schemaVersion,
    kind,
    id,
    savedAt,
    meta,
    checksum: checksumOf(snapshot),
    payload: snapshot,
  };
}

export function snapshotPayload(payload) {
  if (payload == null || typeof payload !== 'object') return payload;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(payload); } catch {}
  }
  try { return JSON.parse(JSON.stringify(payload)); } catch (err) {
    throw new Error(`checkpoint payload is not serialisable: ${err.message}`);
  }
}

export function verifyEnvelope(env, module = null) {
  if (!env || typeof env !== 'object') return { ok: false, error: 'empty checkpoint' };
  if (env.format !== FORMAT) return { ok: false, error: `not a flypersist checkpoint (${env.format})` };
  if (module && env.module !== module) return { ok: false, error: `module mismatch: ${env.module} != ${module}` };
  if (!('payload' in env)) return { ok: false, error: 'missing payload' };
  const sum = checksumOf(env.payload);
  if (env.checksum && env.checksum !== sum) {
    return { ok: false, error: `checksum mismatch (${env.checksum} != ${sum})` };
  }
  return { ok: true, checksum: sum };
}

// --------------------------------------------------------------- migrations ---
// Modules register `fromVersion -> upgrade(payload, meta)` steps. Loading a
// version-N checkpoint walks N..target-1. A failure is reported, never hidden.
const migrations = new Map(); // module -> Map(fromVersion -> fn)

export function registerMigration(module, fromVersion, upgrade) {
  if (!migrations.has(module)) migrations.set(module, new Map());
  migrations.get(module).set(Number(fromVersion), upgrade);
}

export function hasMigrationPath(module, fromVersion, toVersion) {
  const map = migrations.get(module);
  for (let v = Number(fromVersion); v < Number(toVersion); v++) {
    if (!map || !map.has(v)) return false;
  }
  return true;
}

/**
 * Upgrade an envelope in place-of-copy. Returns { ok, env, applied, error }.
 * A checkpoint with no path fails with a clear message; callers fall back to a
 * previous checkpoint instead of crashing.
 */
export function migrateEnvelope(env, targetVersion, { module = env?.module, onLog } = {}) {
  if (!env) return { ok: false, error: 'empty checkpoint' };
  let current = env.schemaVersion ?? 0;
  targetVersion = Number(targetVersion ?? current);
  if (current === targetVersion) return { ok: true, env, applied: 0 };
  if (current > targetVersion) {
    return { ok: false, error: `checkpoint schema ${current} is newer than this build (${targetVersion})` };
  }
  const map = migrations.get(module) || new Map();
  let payload = env.payload;
  let meta = { ...(env.meta || {}) };
  let applied = 0;
  for (let v = current; v < targetVersion; v++) {
    const step = map.get(v);
    if (!step) {
      return {
        ok: false,
        error: `no migration path for ${module} schema ${v} -> ${v + 1} (have ${[...map.keys()].join(',') || 'none'})`,
      };
    }
    const next = step(payload, meta, env);
    payload = next && typeof next === 'object' && 'payload' in next ? next.payload : next;
    if (next && typeof next === 'object' && next.meta) meta = { ...meta, ...next.meta };
    applied++;
    onLog?.(`migrated ${module} schema ${v} -> ${v + 1}`);
  }
  const out = {
    ...env,
    schemaVersion: targetVersion,
    payload,
    meta,
    checksum: checksumOf(payload),
    migratedFrom: current,
  };
  return { ok: true, env: out, applied };
}

export function clearMigrationsForTests() {
  migrations.clear();
}
