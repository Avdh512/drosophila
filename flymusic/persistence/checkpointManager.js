// flymusic/persistence/checkpointManager.js — latest / best / permanent
// milestones, atomic writes, verification, auto-resume and a Files menu.

import { makeCheckpoint, verifyCheckpoint, summarizeCheckpoint } from './checkpointSchema.js';

const CKPT = '.ckpt';

export class CheckpointManager {
  /**
   * @param {object} adapter  put/get/list/delete/has
   * @param {{dir?:string,onLog?:Function,backend?:string}} opts
   */
  constructor(adapter, opts = {}) {
    this.adapter = adapter;
    this.dir = opts.dir || 'checkpoints';
    this.onLog = opts.onLog || ((...a) => console.log('[save]', ...a));
    this.backend = opts.backend || 'unknown';
    this.bestScore = -Infinity;
    this.loadedFrom = null;
    this._primed = false;
  }

  _name(name) {
    if (!name) return 'latest.ckpt';
    return name.endsWith(CKPT) ? name : `${name}${CKPT}`;
  }

  async prime() {
    if (this._primed) return this;
    this._primed = true;
    try {
      if (!(await this.adapter.has('best.ckpt'))) return this;
      const env = await this._read('best.ckpt');
      if (env) {
        this.bestScore = Number(env.meta?.score ?? env.state?.bestScore ?? -Infinity);
        this.onLog(`best checkpoint found: score ${this.bestScore.toFixed(3)} (${env.savedAt})`);
      }
    } catch (err) {
      this.onLog(`best checkpoint ignored: ${err.message}`);
    }
    return this;
  }

  async _read(name) {
    const text = await this.adapter.get(this._name(name));
    if (!text) return null;
    let env;
    try {
      env = typeof text === 'string' ? JSON.parse(text) : text;
    } catch (err) {
      throw new Error(`${name} is not valid JSON: ${err.message}`);
    }
    const v = verifyCheckpoint(env);
    if (!v.ok) throw new Error(`${name}: ${v.error}`);
    return { ...env, state: v.state, meta: v.meta, savedAt: v.savedAt };
  }

  async _write(name, state, meta = {}) {
    const env = makeCheckpoint(state, { name, ...meta });
    const text = JSON.stringify(env);
    await this.adapter.put(this._name(name), text);
    return { name: this._name(name), bytes: text.length, env };
  }

  /**
   * Main entry point. Always writes latest.ckpt, conditionally best.ckpt and
   * a permanent milestone. Returns a small report for the toast/log.
   */
  async save(state, opts = {}) {
    await this.prime();
    const name = this._name(opts.name || 'latest.ckpt');
    const score = opts.score ?? state.bestScore ?? 0;
    const stage = opts.stage ?? state.stage ?? 1;
    const episode = opts.episode ?? state.globalEpisode ?? 0;
    const milestone = opts.milestone || null; // e.g. "stage_4", "song_0007_<seed>"
    const kind = opts.kind || 'auto';
    const meta = {
      kind,
      score,
      stage,
      episode,
      songs: state.songsWritten ?? 0,
      seed: state.seed ?? null,
      backend: this.backend,
    };
    const report = { name, best: false, milestone: null, bytes: 0, backend: this.backend };

    const w = await this._write(name, state, meta);
    report.bytes = w.bytes;

    if (score > this.bestScore || !Number.isFinite(this.bestScore)) {
      await this._write('best.ckpt', state, { ...meta, kind: 'best' });
      this.bestScore = score;
      report.best = true;
    }

    if (milestone) {
      const mname = this._name(milestone);
      const exists = await this.adapter.has(mname);
      if (!exists) {
        await this._write(mname, state, { ...meta, kind: 'milestone' });
        report.milestone = mname;
      } else {
        report.milestoneSkipped = mname;
      }
    }

    this.onLog(
      `saved ${report.name}${report.best ? ' + best' : ''}${report.milestone ? ' + ' + report.milestone : ''} ` +
      `(${(report.bytes / 1024).toFixed(1)} KB, ${this.backend})`,
    );
    return report;
  }

  async load(name = 'latest.ckpt') {
    await this.prime();
    const env = await this._read(name);
    if (!env) throw new Error(`checkpoint not found: ${name}`);
    this.loadedFrom = name;
    this.onLog(`loaded ${name} · stage ${env.state.stage} · episode ${env.state.globalEpisode}`);
    return env;
  }

  async loadLatest() {
    return this.load('latest.ckpt');
  }

  async loadBest() {
    return this.load('best.ckpt');
  }

  async exists(name) {
    return this.adapter.has(this._name(name));
  }

  async remove(name) {
    await this.adapter.delete(this._name(name));
    this.onLog(`deleted ${this._name(name)}`);
  }

  /** List checkpoint summaries without throwing on one corrupt file. */
  async list() {
    const files = (await this.adapter.list()).filter((f) => f.name.endsWith(CKPT));
    const out = [];
    for (const f of files) {
      try {
        const env = await this._read(f.name);
        out.push({ ...summarizeCheckpoint(env), size: f.size, mtime: f.mtime, name: f.name });
      } catch (err) {
        out.push({ name: f.name, error: err.message, size: f.size, mtime: f.mtime });
      }
    }
    const order = (n) => (n === 'latest.ckpt' ? 0 : n === 'best.ckpt' ? 1 : n.startsWith('stage_') ? 2 : 3);
    out.sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name));
    return out;
  }

  /** Checkpoint menu: milestones grouped for the "hear stage 1 vs stage 7" idea. */
  async milestones() {
    const list = await this.list();
    return list.filter((c) => c.name.startsWith('stage_') || c.name.startsWith('song_'));
  }

  /** True if a permanent milestone with this prefix exists. */
  async hasMilestone(prefix) {
    const files = await this.adapter.list();
    return files.some((f) => f.name.startsWith(prefix) && f.name.endsWith(CKPT));
  }
}

export function checkpointFilenameForStage(stage) {
  return `stage_${Math.max(1, Math.round(stage))}.ckpt`;
}

export function checkpointFilenameForSong(index, seed) {
  return `song_${String(index).padStart(4, '0')}_${seed}.ckpt`;
}
