// flyfootball/src/training/elo.js — Elo + TrueSkill-lite helpers used by the
// league. Elo is deliberately simple and transparent: K=24, expected score
// from the 400-point logistic curve, draws count as half a win.

export class EloTable {
  constructor(initial = 1200, k = 24) {
    this.initial = initial;
    this.k = k;
    this.ratings = new Map();
    this.history = [];
  }

  get(name) {
    return this.ratings.get(name) ?? this.initial;
  }

  set(name, value) {
    this.ratings.set(name, value);
  }

  expected(a, b) {
    return 1 / (1 + Math.pow(10, (this.get(b) - this.get(a)) / 400));
  }

  /** actual in [0,1]; returns deltas. */
  update(a, b, actual) {
    const ra = this.get(a);
    const rb = this.get(b);
    const ea = this.expected(a, b);
    const delta = this.k * (actual - ea);
    this.ratings.set(a, ra + delta);
    this.ratings.set(b, rb - delta);
    this.history.push({ t: Date.now(), a, b, actual, delta, ra, rb });
    if (this.history.length > 5000) this.history.splice(0, 1000);
    return { delta, ra: ra + delta, rb: rb - delta };
  }

  /** Update from a series of matches (wins/draws/losses). */
  updateSeries(a, b, wins, draws, losses) {
    const n = wins + draws + losses;
    if (!n) return null;
    return this.update(a, b, (wins + draws * 0.5) / n);
  }

  toJSON() {
    return {
      initial: this.initial,
      k: this.k,
      ratings: Object.fromEntries(this.ratings),
      history: this.history.slice(-800),
    };
  }

  static fromJSON(obj) {
    const t = new EloTable(obj?.initial ?? 1200, obj?.k ?? 24);
    for (const [k, v] of Object.entries(obj?.ratings || {})) t.ratings.set(k, v);
    t.history = obj?.history || [];
    return t;
  }
}

export function expectedScore(a, b) {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}
