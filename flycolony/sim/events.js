// flycolony/sim/events.js — the readable history of a run. Events are cheap,
// serialisable, de-duplicated and rendered as a captioned timeline.

export class Events {
  constructor(max = 400) {
    this.items = [];
    this.max = max;
    this.seen = new Set();
  }

  push(type, text, meta = {}) {
    const line = {
      t: meta.t ?? 0,
      day: meta.day ?? 0,
      season: meta.season ?? '',
      type,
      text,
      colony: meta.colony ?? null,
    };
    this.items.push(line);
    if (this.items.length > this.max) this.items.shift();
    return line;
  }

  /** Push only the first time `key` happens (e.g. first nursery). */
  first(key, type, text, meta = {}) {
    if (this.seen.has(key)) return null;
    this.seen.add(key);
    return this.push(type, text, meta);
  }

  recent(n = 30) {
    return this.items.slice(-n).reverse();
  }

  count(type) {
    return this.items.filter((e) => e.type === type).length;
  }

  toJSON() {
    return { items: this.items, seen: Array.from(this.seen) };
  }

  loadJSON(j) {
    if (!j) return;
    this.items = (j.items || []).slice(-this.max);
    this.seen = new Set(j.seen || []);
  }
}

export const EVENT_ICONS = {
  birth: '·',
  death: '†',
  brood: '◦',
  structure: '▣',
  tech: '✦',
  famine: '!',
  disaster: '☂',
  predator: '✦',
  war: '⚔',
  trade: '⇄',
  season: '☀',
  generation: '✧',
  milestone: '★',
  role: '◈',
};
