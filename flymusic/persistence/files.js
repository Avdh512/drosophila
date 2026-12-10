// flymusic/persistence/files.js — recordings, MIDI, note logs, PNGs, runs and
// Hall-of-Songs metadata. Real files via the node server; IDB + download
// fallback when the app is served statically.

import { makeAdapter } from './adapters.js';
import { blobToBase64 } from '../audio/recorder.js';

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function safeBase(name) {
  return String(name).replace(/[^a-zA-Z0-9_.-]+/g, '_').replace(/_+/g, '_').slice(0, 120);
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1500);
}

export class StudioFiles {
  constructor(opts = {}) {
    this.backend = opts.backend || 'memory';
    this.apiBase = opts.apiBase || 'api';
    this.config = opts.config;
    this.onSave = opts.onSave || (() => {});
    this.onLog = opts.onLog || ((...a) => console.log('[files]', ...a));
    this.downloadFallback = opts.downloadFallback !== false;
    this.adapters = {};
    for (const dir of ['recordings', 'recordings/songs', 'logs', 'runs', 'checkpoints']) {
      this.adapters[dir] = makeAdapter(this.backend, {
        apiBase: this.apiBase,
        dir,
        prefix: `${dir}/`,
      });
    }
  }

  async _put(dir, name, data) {
    const a = this.adapters[dir] || this.adapters.recordings;
    await a.put(name, data);
    this.onLog(`saved ${dir}/${name}`);
    return `${dir}/${name}`;
  }

  _fallback(name, data, mime) {
    if (!this.downloadFallback || typeof document === 'undefined') return;
    if (this.backend === 'server') return;
    if (data instanceof Blob) downloadBlob(data, name);
    else downloadBlob(new Blob([data], { type: mime || 'application/octet-stream' }), name);
  }

  async saveBlob(dir, name, blob, opts = {}) {
    await this._put(dir, name, blob);
    if (opts.download) this._fallback(name, blob, blob.type);
    this.onSave({ kind: opts.kind || 'file', name: `${dir}/${name}`, size: blob.size, backend: this.backend });
    return `${dir}/${name}`;
  }

  async saveJson(dir, name, value, opts = {}) {
    const text = JSON.stringify(value, null, 2);
    await this._put(dir, name, text);
    if (opts.download) this._fallback(name, text, 'application/json');
    this.onSave({ kind: opts.kind || 'json', name: `${dir}/${name}`, size: text.length, backend: this.backend });
    return `${dir}/${name}`;
  }

  async saveWav(name, blob) {
    return this.saveBlob('recordings', name, blob, { kind: 'wav' });
  }

  async saveMidi(name, blob) {
    return this.saveBlob('recordings', name, blob, { kind: 'midi' });
  }

  async saveNoteLog(name, log) {
    return this.saveJson('logs', name, log, { kind: 'notes' });
  }

  async savePngFromCanvas(name, canvas) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return this.saveBlob('logs', name, blob, { kind: 'png' });
  }

  async saveSession({ audioBlob, midiBlob, noteLog, runId }) {
    const t = stamp();
    const out = {};
    if (audioBlob) out.wav = await this.saveWav(`session_${t}_${runId}.wav`, audioBlob);
    if (midiBlob) out.midi = await this.saveMidi(`session_${t}_${runId}.mid`, midiBlob);
    if (noteLog) out.log = await this.saveNoteLog(`notes_${t}_${runId}.json`, noteLog);
    return out;
  }

  /**
   * Every original composition: audio + MIDI + sheet JSON + metadata + PNG.
   * `song.index` produces song_0007_<seed>.wav and matching siblings.
   */
  async saveSong(song) {
    const base = `song_${String(song.index).padStart(4, '0')}_${song.seed}`;
    const out = { base };
    if (song.audioBlob) out.wav = await this.saveBlob('recordings/songs', `${base}.wav`, song.audioBlob, { kind: 'song-wav' });
    if (song.midiBlob) out.midi = await this.saveBlob('recordings/songs', `${base}.mid`, song.midiBlob, { kind: 'song-midi' });
    const meta = {
      ...song.metadata,
      base,
      audio: out.wav || null,
      midi: out.midi || null,
      sheet: `${base}.json`,
      savedAt: new Date().toISOString(),
      backend: this.backend,
    };
    out.json = await this.saveJson('recordings/songs', `${base}.json`, {
      ...meta,
      sheet: song.sheet,
      tracks: song.tracks,
      chords: song.chords,
      sections: song.sections,
      totalBeats: song.totalBeats,
      plan: song.plan,
      genes: song.genes,
    }, { kind: 'song-sheet' });
    out.metadata = meta;
    this.onSave({ kind: 'song', name: base, backend: this.backend });
    return out;
  }

  async saveRunInfo({ runId, config, env, extra }) {
    const dir = `runs/${runId}`;
    // ServerAdapter writes nested paths because the adapter dir is runs and
    // name contains the runId folder. For IDB the prefix is runs/.
    const a = this.adapters.runs;
    await a.put(`${runId}/config.json`, JSON.stringify(config, null, 2));
    await a.put(`${runId}/env.json`, JSON.stringify({ ...env, ...extra }, null, 2));
    return dir;
  }

  async list(dir = 'recordings') {
    const a = this.adapters[dir] || this.adapters.recordings;
    return a.list();
  }

  async listSongs() {
    const files = await this.list('recordings/songs');
    const metas = files.filter((f) => f.name.endsWith('.json') && !f.name.endsWith('.sheet.json'));
    const songs = [];
    for (const f of metas) {
      try {
        const a = this.adapters['recordings/songs'];
        let text = null;
        if (typeof a.get === 'function') text = await a.get(f.name);
        if (typeof text === 'string' && text) {
          const j = JSON.parse(text);
          if (j && (j.title || j.base)) songs.push({ ...j, name: f.name, size: f.size, mtime: f.mtime });
        } else if (text && typeof text === 'object') {
          songs.push({ ...text, name: f.name });
        }
      } catch {}
    }
    songs.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
    return songs;
  }

  /** Object URL / server URL for the audio player. */
  async audioUrl(name, dir = 'recordings') {
    const a = this.adapters[dir] || this.adapters.recordings;
    if (this.backend === 'server' && typeof a.url === 'function') return a.url(name);
    const data = await a.get(name);
    if (!data) return null;
    if (data instanceof Blob) return URL.createObjectURL(data);
    if (typeof data === 'string') return `data:audio/wav;base64,${btoa(unescape(encodeURIComponent(data)))}`;
    return null;
  }

  async remove(name, dir = 'recordings') {
    const a = this.adapters[dir] || this.adapters.recordings;
    await a.delete(name);
    this.onLog(`deleted ${dir}/${name}`);
  }

  async exportEverything() {
    const list = await this.list('recordings');
    return list;
  }
}

export async function collectEnvironment() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  return {
    userAgent: nav.userAgent || 'node',
    platform: nav.platform || process.platform,
    language: nav.language || 'en',
    hardwareConcurrency: nav.hardwareConcurrency || null,
    deviceMemory: nav.deviceMemory || null,
    screen: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}` : null,
    webgl: (() => {
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return 'unavailable';
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'webgl';
      } catch {
        return 'error';
      }
    })(),
    time: new Date().toISOString(),
    notes: 'Static ES modules; no build step. Audio and learning are client-side.',
  };
}

export async function blobToDataUrl(blob) {
  return new Promise((resolve, rej) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

export { blobToBase64 };
