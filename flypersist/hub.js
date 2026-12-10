// flypersist/hub.js — the repo-wide dashboard. Reads the same IndexedDB the
// module pages write, merges the Node registry when the disk server is up,
// and sends controls over BroadcastChannel + the disk control queue.

import { BrowserStore } from './src/store.js';
import * as idb from './src/idb.js';

const CHANNEL = 'flypersist-control';
const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
const store = new BrowserStore();
let modulesMeta = [];
let idbRegistry = [];
let diskRegistry = [];
let view = 'checkpoints';
let diskFiles = { checkpoints: [], artifacts: [] };
let diskLogs = [];
let diskStorage = { usage: 0 };
let lastLogs = [];
const clientId = `hub-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function fmtTime(ms) {
  ms = Number(ms) || 0;
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}
function fmtWhen(iso) {
  if (!iso) return 'never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const age = Date.now() - d.getTime();
  if (age < 60000) return 'just now';
  if (age < 3600000) return `${Math.floor(age / 60000)}m ago`;
  if (age < 86400000) return `${Math.floor(age / 3600000)}h ago`;
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function fmtNum(n) {
  if (n == null || n === '') return '—';
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString() : String(n);
}
function statusOf(entry) {
  if (!entry) return 'stopped';
  if (entry.status) return entry.status;
  return 'idle';
}

// ------------------------------------------------------------------ loading ---

async function loadOnce() {
  try {
    modulesMeta = (await (await fetch('./modules.json', { cache: 'no-store' })).json()).modules || [];
  } catch {
    modulesMeta = [];
  }
  try { idbRegistry = await store.registry(); } catch (e) { idbRegistry = []; }
  try {
    const r = await fetch('/api/registry', { cache: 'no-store' });
    if (r.ok) diskRegistry = (await r.json()).modules || [];
    else diskRegistry = [];
  } catch { diskRegistry = []; }
  try {
    const r = await fetch('/api/files', { cache: 'no-store' });
    if (r.ok) diskFiles = await r.json();
  } catch { diskFiles = { checkpoints: [], artifacts: [] }; }
  try {
    const r = await fetch('/api/logs?limit=200', { cache: 'no-store' });
    if (r.ok) diskLogs = (await r.json()).logs || [];
  } catch { diskLogs = []; }
  try {
    const r = await fetch('/api/storage', { cache: 'no-store' });
    if (r.ok) diskStorage = await r.json();
  } catch { diskStorage = { usage: 0 }; }
}

function merged() {
  const map = new Map();
  for (const m of modulesMeta) map.set(m.name, { meta: m });
  for (const r of diskRegistry) {
    const row = map.get(r.name) || { meta: { name: r.name, title: r.name, url: `../${r.name}/`, stack: 'Node' } };
    row.disk = r;
    map.set(r.name, row);
  }
  for (const r of idbRegistry) {
    const row = map.get(r.name) || { meta: { name: r.name, title: r.name, url: `../${r.name}/`, stack: 'browser' } };
    row.idb = r;
    map.set(r.name, row);
  }
  for (const row of map.values()) {
    row.entry = row.idb || row.disk || null;
  }
  return [...map.values()];
}

// ----------------------------------------------------------------- rendering ---

async function sparkline(module, entry) {
  let pts = [];
  try {
    const summary = await store.metricsSummary(module, 40);
    const key = Object.keys(summary).sort((a, b) => (a === entry?.metric ? -1 : b === entry?.metric ? 1 : 0))[0];
    if (key && summary[key]?.length) pts = summary[key].map((p) => Number(p.value) || 0);
  } catch {}
  if (!pts.length && entry && Number.isFinite(Number(entry.bestScore))) pts = [0, Number(entry.bestScore)];
  if (!pts.length) return '<svg class="spark" viewBox="0 0 100 34" aria-hidden="true"></svg>';
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const step = pts.length > 1 ? 98 / (pts.length - 1) : 0;
  const d = pts.map((v, i) => `${(1 + i * step).toFixed(2)},${(32 - ((v - min) / span) * 28).toFixed(2)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${d}" fill="none" stroke="${entry?.status === 'running' ? '#6ee7a8' : '#7fb4ff'}" stroke-width="1.4" opacity=".9"/>
  </svg>`;
}

async function render() {
  const rows = merged();
  const cards = await Promise.all(rows.map(async (row) => {
    const e = row.entry || {};
    const m = row.meta;
    const st = statusOf(e);
    const stageLabel = m.stageLabel || 'stage';
    const stage = e.stage ?? e.generation ?? e.season ?? '—';
    const never = !row.entry;
    const spark = await sparkline(m.name, e);
    const statusClass = st === 'running' ? 'running' : st === 'paused' ? 'paused' : st === 'error' ? 'error' : 'stopped';
    const canTrain = m.trained !== false;
    return `
    <article class="card ${st === 'running' ? '' : 'idle'}" data-module="${esc(m.name)}">
      <div class="card-head">
        <div>
          <h3>${esc(m.title || m.name)}</h3>
          <div class="stack">${esc(m.stack || '')}</div>
        </div>
        <span class="badge ${statusClass}" data-testid="status-${esc(m.name)}">${never ? 'never saved' : esc(st)}</span>
      </div>
      ${spark}
      <div class="card-main">
        <div class="kv"><label>${esc(stageLabel)}</label><b>${esc(stage)}</b></div>
        <div class="kv"><label>Best</label><b>${e.bestScore == null ? '—' : fmtNum(e.bestScore)}</b></div>
        <div class="kv"><label>Last score</label><b>${e.latestScore == null ? '—' : fmtNum(e.latestScore)}</b></div>
        <div class="kv"><label>Steps</label><b>${fmtNum(e.totalSteps)}</b></div>
        <div class="kv"><label>Training time</label><b>${fmtTime(e.totalTrainingMs)}</b></div>
        <div class="kv"><label>Last saved</label><b>${fmtWhen(e.lastSaved)}</b></div>
      </div>
      <div class="note">${esc(m.notes || '')}${e.lastSaveMs ? ` · save ${e.lastSaveMs} ms` : ''}${e.supervisor ? ` · supervisor ${esc(e.supervisor.status)}` : ''}</div>
      <div class="card-actions">
        <button data-act="open" data-module="${esc(m.name)}">Open</button>
        ${canTrain ? `<button data-act="continuous" data-module="${esc(m.name)}" class="primary">Keep training</button>` : ''}
        ${canTrain ? `<button data-act="pause" data-module="${esc(m.name)}">Pause</button>` : ''}
        ${canTrain ? `<button data-act="stop" data-module="${esc(m.name)}" class="danger">Stop</button>` : ''}
        ${canTrain ? `<button data-act="save" data-module="${esc(m.name)}">Save now</button>` : ''}
        ${canTrain ? `<button data-act="load" data-module="${esc(m.name)}">Checkpoints</button>` : ''}
        ${canTrain ? `<button data-act="fresh" data-module="${esc(m.name)}" class="danger">Start fresh</button>` : ''}
        <button data-act="export" data-module="${esc(m.name)}">Export</button>
      </div>
    </article>`;
  }));
  $('modules').innerHTML = cards.join('');

  // Summary strip
  const seen = new Set();
  let time = 0, steps = 0, last = 0;
  for (const row of rows) {
    const e = row.entry;
    if (!e) continue;
    seen.add(row.meta.name);
    time += Number(e.totalTrainingMs) || 0;
    steps += Number(e.totalSteps) || 0;
    const t = Date.parse(e.lastSaved || 0) || 0;
    if (t > last) last = t;
  }
  $('stat-modules').textContent = `${seen.size} / ${rows.filter((r) => r.meta.trained !== false).length}`;
  $('stat-time').textContent = fmtTime(time);
  $('stat-steps').textContent = fmtNum(steps);
  $('stat-last').textContent = last ? fmtWhen(new Date(last).toISOString()) : '—';

  let storage = { usage: 0, quota: 0, ratio: 0 };
  try { storage = await store.storage(); } catch {}
  const diskBytes = Number(diskStorage?.usage || 0);
  const totalUsage = (storage.usage || 0) + diskBytes;
  $('stat-storage').textContent = storage.quota
    ? `${fmtBytes(totalUsage)} / ${fmtBytes(storage.quota)}`
    : fmtBytes(totalUsage);
  const warning = $('storage-warning');
  if (storage.ratio > 0.9) {
    warning.className = 'warning bad';
    warning.textContent = `Storage is ${Math.round(storage.ratio * 100)}% full. Old autosaves are pruned automatically; download a backup and clear old checkpoints.`;
  } else if (storage.ratio > 0.75) {
    warning.className = 'warning';
    warning.textContent = `Storage is ${Math.round(storage.ratio * 100)}% full. The Hub will prune the rolling autosaves first.`;
  } else {
    warning.className = 'warning hidden';
  }

  await renderFiles();
}

// -------------------------------------------------------------------- files ---

async function renderFiles() {
  const el = $('files');
  if (view === 'logs') {
    if (!lastLogs.length) {
      try { lastLogs = await store.logs(null, 120); } catch {}
    }
    const merged = [...lastLogs, ...diskLogs]
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 250);
    el.innerHTML = merged.length
      ? `<table><thead><tr><th>Time</th><th>Module</th><th>Event</th><th>Detail</th></tr></thead><tbody>
        ${merged.map((l) => `<tr><td>${esc(fmtWhen(l.at))}</td><td>${esc(l.module)}</td><td>${esc(l.event)}</td><td>${esc(JSON.stringify(l.detail || {}).slice(0, 140))}</td></tr>`).join('')}
      </tbody></table>`
      : '<div class="empty">No events yet. Save/load/restore/prune events appear here.</div>';
    return;
  }

  if (view === 'artifacts') {
    const idbArtifacts = (await store.files().catch(() => ({ artifacts: [] }))).artifacts || [];
    const all = [...idbArtifacts, ...(diskFiles.artifacts || [])];
    el.innerHTML = all.length
      ? `<table><thead><tr><th>Module</th><th>Path</th><th>Size</th><th>Date</th><th></th></tr></thead><tbody>
        ${all.map((a, i) => `<tr>
          <td>${esc(a.module)}</td><td>${esc(a.path)}</td><td class="num">${fmtBytes(a.size)}</td>
          <td>${esc(fmtWhen(a.mtime))}</td>
          <td class="actions">
            ${a.file ? `<a href="/${esc(a.file)}" download>Download</a>` : `<button data-act="get-artifact" data-module="${esc(a.module)}" data-path="${esc(a.path)}">Download</button>`}
            ${a.file ? `<button data-act="delete-file" data-module="${esc(a.module)}" data-file="${esc(a.file)}" class="danger">Delete</button>` : ''}
          </td>
        </tr>`).join('')}
      </tbody></table>`
      : '<div class="empty">No artifacts yet. Galleries, replays and audio are stored separately from checkpoints.</div>';
    return;
  }

  let idbCheckpoints = [];
  try { idbCheckpoints = (await store.files()).checkpoints || []; } catch {}
  const all = [...idbCheckpoints, ...(diskFiles.checkpoints || [])];
  el.innerHTML = all.length
    ? `<table><thead><tr><th>Module</th><th>Kind</th><th>Id</th><th>Stage</th><th>Score</th><th>Size</th><th>Saved</th><th></th></tr></thead><tbody>
      ${all.map((c) => `<tr>
        <td>${esc(c.module)}</td>
        <td>${esc(c.kind)}</td>
        <td>${esc(c.id)}</td>
        <td>${esc(c.meta?.stage ?? c.stage ?? '—')}</td>
        <td class="num">${c.meta?.score ?? c.score ?? '—'}</td>
        <td class="num">${fmtBytes(c.size)}</td>
        <td>${esc(fmtWhen(c.savedAt))}</td>
        <td class="actions">
          ${c.file ? `<a href="/flypersist/${esc(c.file)}" download>Download</a>` : `<button data-act="download-ckpt" data-module="${esc(c.module)}" data-kind="${esc(c.kind)}" data-id="${esc(c.id)}">Download</button>`}
          ${c.file ? `<button data-act="delete-file" data-module="${esc(c.module)}" data-file="flypersist/${esc(c.file)}" class="danger">Delete</button>` : `<button data-act="delete-ckpt" data-module="${esc(c.module)}" data-kind="${esc(c.kind)}" data-id="${esc(c.id)}" class="danger">Delete</button>`}
        </td>
      </tr>`).join('')}
    </tbody></table>`
    : '<div class="empty">No checkpoints yet. Open a module and let it run for a few seconds.</div>';
}

// ------------------------------------------------------------------ controls ---

function send(target, action, extra = {}) {
  if (channel) channel.postMessage({ target, action, ...extra, from: 'hub' });
  fetch('/api/control', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target, action, ...extra }),
  }).catch(() => {});
}

function moduleUrl(m, query = '') {
  const u = new URL(m.url, location.href);
  return u.pathname + (query ? `?${query}` : '');
}

async function control(act, name) {
  const m = modulesMeta.find((x) => x.name === name) || { name, url: `../${name}/` };
  if (act === 'open') window.open(moduleUrl(m), '_blank', 'noopener');
  else if (act === 'continuous') {
    send(name, 'start');
    send(name, 'resume');
    window.open(moduleUrl(m, 'continuous=1'), '_blank', 'noopener');
  } else if (act === 'pause') send(name, 'pause');
  else if (act === 'stop') send(name, 'stop');
  else if (act === 'save') send(name, 'save', { reason: 'hub-save' });
  else if (act === 'fresh') {
    if (!confirm(`Start ${name} fresh? Old checkpoints stay.`)) return;
    send(name, 'fresh');
    window.open(moduleUrl(m, 'fresh=1'), '_blank', 'noopener');
  } else if (act === 'load') openCheckpoints(name);
  else if (act === 'export') exportModule(name);
  else if (act === 'download-ckpt') downloadCheckpoint(name, act);
}

async function openCheckpoints(name) {
  const rows = await store.listCheckpoints(name).catch(() => []);
  const disk = (diskFiles.checkpoints || []).filter((c) => c.module === name);
  const all = [...rows, ...disk];
  $('modal-title').textContent = `${name} · checkpoints`;
  $('modal-body').innerHTML = all.length
    ? `<table><thead><tr><th>Kind</th><th>Id</th><th>Stage</th><th>Score</th><th>Saved</th><th></th></tr></thead><tbody>
      ${all.map((c) => `<tr>
        <td>${esc(c.kind)}</td><td>${esc(c.id)}</td>
        <td>${esc(c.meta?.stage ?? '—')}</td><td>${c.meta?.score ?? '—'}</td>
        <td>${esc(fmtWhen(c.savedAt))}</td>
        <td class="actions">${c.file ? '' : `<button data-act="restore" data-module="${esc(name)}" data-id="${esc(c.id)}" data-kind="${esc(c.kind)}">Load</button>`}</td>
      </tr>`).join('')}
    </tbody></table>
    <p class="empty">“Load” asks the open module tab to restore that checkpoint. If it is not open, the module opens and resumes the latest.</p>`
    : '<div class="empty">No checkpoints for this module yet.</div>';
  $('modal').classList.remove('hidden');
}

async function downloadCheckpoint(name, kind, id) {
  const res = await store.load(name, { kind, id, includeFallback: false });
  if (!res?.ok) return alert('That checkpoint is not readable.');
  downloadBlob(`${name}-${kind}-${id}.json`, JSON.stringify(res.env, null, 2));
}

function downloadBlob(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportModule(name) {
  const bundle = await store.exportBundle([name]);
  downloadBlob(`flypersist-${name}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle));
}

async function backupAll() {
  const merged = await buildBackup();
  downloadBlob(`flypersist-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(merged));
  // If the user chose a backup folder, write a copy there automatically.
  try {
    const row = await idb.get('meta', 'backupDir');
    const dir = row?.value;
    if (dir) {
      const perm = await dir.queryPermission?.({ mode: 'readwrite' });
      if (perm === 'granted' || (await dir.requestPermission?.({ mode: 'readwrite' })) === 'granted') {
        await writeFolderBackup(dir, merged);
      }
    }
  } catch (e) { console.warn('[flypersist] folder backup failed', e); }
}

async function buildBackup() {
  const local = await store.exportBundle(null);
  let disk = null;
  try {
    const r = await fetch('/api/export');
    if (r.ok) disk = await r.json();
  } catch {}
  return {
    format: local.format,
    apiVersion: local.apiVersion,
    exportedAt: new Date().toISOString(),
    modules: [...new Set([...(local.modules || []), ...((disk?.modules) || [])])],
    checkpoints: [...(local.checkpoints || []), ...((disk?.checkpoints) || [])],
    meta: [...(local.meta || []), ...((disk?.meta) || [])],
    artifacts: [...(local.artifacts || []), ...((disk?.artifacts) || [])],
  };
}

async function writeFolderBackup(dir, bundle) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fh = await dir.getFileHandle(`flypersist-backup-${stamp}.json`, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(bundle));
  await w.close();
  await store.log('hub', 'folder-backup', { file: fh.name, bytes: JSON.stringify(bundle).length });
}

async function chooseBackupFolder() {
  if (!window.showDirectoryPicker) {
    alert('This browser has no File System Access API. Use "Download backup" instead.');
    return;
  }
  try {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    await idb.put('meta', { key: 'backupDir', value: dir });
    const bundle = await buildBackup();
    await writeFolderBackup(dir, bundle);
    alert(`Backups will also be written to “${dir.name}” whenever you press Save everything now or Download backup.`);
  } catch (e) {
    if (e.name !== 'AbortError') alert(`Folder selection failed: ${e.message || e}`);
  }
}

async function importFile(file) {
  if (!file) return;
  try {
    const bundle = JSON.parse(await file.text());
    const local = await store.importBundle(bundle, { overwrite: false });
    let disk = null;
    try {
      const r = await fetch('/api/import', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bundle),
      });
      if (r.ok) disk = await r.json();
    } catch {}
    alert(`Imported ${local.restored} browser checkpoint(s)${disk ? ` and ${disk.restored} disk checkpoint(s)` : ''}. Existing checkpoints were kept.`);
    await refresh();
  } catch (err) {
    alert(`Import failed: ${err.message || err}`);
  }
}

// -------------------------------------------------------------------- events ---

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const name = btn.dataset.module;
  if (act === 'restore') {
    send(name, 'restore', { id: btn.dataset.id, kind: btn.dataset.kind });
    send(name, 'resume');
    const m = modulesMeta.find((x) => x.name === name);
    if (m) window.open(moduleUrl(m, 'continuous=1'), '_blank', 'noopener');
    $('modal').classList.add('hidden');
  } else if (act === 'download-ckpt') {
    await downloadCheckpoint(name, btn.dataset.kind, btn.dataset.id);
  } else if (act === 'delete-ckpt') {
    if (!confirm(`Delete ${btn.dataset.kind}/${btn.dataset.id} for ${name}? Latest and best are never deleted by this button.`)) return;
    await store.deleteCheckpoint(name, btn.dataset.id, btn.dataset.kind);
    $('modal').classList.add('hidden');
    await refresh();
  } else if (act === 'delete-file') {
    const file = btn.dataset.file;
    if (!confirm(`Delete ${file} from disk? This cannot be undone.`)) return;
    const r = await fetch('/api/delete', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ file, module: name }),
    }).catch(() => null);
    if (!r?.ok) alert('Delete failed (is the flypersist server running?)');
    await refresh();
  } else if (act === 'get-artifact') {
    const row = await store.getArtifact(name, btn.dataset.path);
    if (!row?.blob) return alert('That artifact only exists on disk; open it from the module.');
    const url = URL.createObjectURL(row.blob);
    const a = document.createElement('a'); a.href = url; a.download = btn.dataset.path.split('/').pop();
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } else {
    await control(act, name);
  }
});

$('btn-save-all').onclick = async () => {
  send('*', 'save', { reason: 'save-everything' });
  flash($('btn-save-all'), 'Saving…');
  try {
    const row = await idb.get('meta', 'backupDir');
    if (row?.value) {
      const dir = row.value;
      const perm = await dir.queryPermission?.({ mode: 'readwrite' });
      if (perm === 'granted' || (await dir.requestPermission?.({ mode: 'readwrite' })) === 'granted') {
        await writeFolderBackup(dir, await buildBackup());
      }
    }
  } catch (e) { console.warn('[flypersist] folder backup failed', e); }
};
$('btn-pause-all').onclick = () => {
  send('*', 'pause');
  flash($('btn-pause-all'), 'Paused');
};
$('btn-backup').onclick = () => backupAll();
$('btn-folder').onclick = () => chooseBackupFolder();
$('file-import').onchange = (e) => importFile(e.target.files?.[0]);
$('modal-close').onclick = () => $('modal').classList.add('hidden');
$('modal').onclick = (e) => { if (e.target === $('modal')) $('modal').classList.add('hidden'); };
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    view = b.dataset.view;
    lastLogs = [];
    renderFiles();
  };
});

function flash(btn, text) {
  const old = btn.textContent;
  btn.textContent = text;
  btn.disabled = true;
  setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 1100);
}

// ---------------------------------------------------------------------- boot ---

async function refresh() {
  await loadOnce();
  await render();
  $('backend').textContent = `${idbAvailable() ? 'IndexedDB' : 'no IndexedDB'}${diskRegistry.length ? ' + disk registry' : ''}`;
}
function idbAvailable() { return typeof indexedDB !== 'undefined'; }

await refresh();
setInterval(refresh, 4000);

// Tell the disk server a browser is present. This is what makes
// --stop-with-browser able to stop training when the last tab closes.
async function ping() {
  try {
    await fetch('/api/client/ping', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: clientId }),
      keepalive: true,
    });
  } catch {}
}
ping();
setInterval(ping, 10000);
window.addEventListener('pagehide', () => {
  try {
    navigator.sendBeacon('/api/client/bye', JSON.stringify({ id: clientId }));
  } catch {}
});

if (channel) {
  channel.onmessage = (e) => {
    if (e.data?.type === 'save' || e.data?.action === 'pong') refresh();
  };
}
