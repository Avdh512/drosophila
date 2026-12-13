// flycolony/sim/world.js — the cutaway world: zones, micro-climate, fermenting
// fruit, a compost dome, an elevated kitchen shelf, and three diffusing fields
// (food scent, colony trail, alarm). Pure JS, no renderer. Shared by the browser
// viewer, the headless trainer and the tests.

import { clamp, lerp } from '../../flycore/math.js';
import { mulberry32 } from '../../flycore/rng.js';

export const CHANNELS = Object.freeze({ food: 0, trailA: 1, trailB: 2, alarm: 3 });

export class World {
  constructor(cfg, rng = mulberry32(cfg.seed)) {
    this.cfg = cfg;
    this.rng = rng;
    this.n = cfg.world.cells;
    this.cell = cfg.world.cell;
    this.size = this.n * this.cell;
    this.fields = {
      food: new Float32Array(this.n * this.n),
      trailA: new Float32Array(this.n * this.n),
      trailB: new Float32Array(this.n * this.n),
      alarm: new Float32Array(this.n * this.n),
    };
    this.scratchA = new Float32Array(this.n * this.n);
    this.scratchB = new Float32Array(this.n * this.n);
    this.material = new Float32Array(this.n * this.n);
    this.fruit = [];
    this.nextFruitId = 1;
    this.time = 0;
    this.dayFloat = 0;
    this.seasonIndex = 0;
    this.seasonName = cfg.climate.seasonNames[0];
    this.temp = 24;
    this.humidity = 0.6;
    this.light = 1;
    this.wind = { x: 0.4, z: 0.2 };
    this.fieldClock = 0;
    this.spawnAccum = 0;
    this.zoneRects = cfg.world.zones.map((z) => ({
      ...z,
      wx0: z.x0 * this.cell,
      wz0: z.z0 * this.cell,
      wx1: z.x1 * this.cell,
      wz1: z.z1 * this.cell,
    }));
    this.nests = {
      A: { x: cfg.world.nest.start.x * this.cell, z: cfg.world.nest.start.z * this.cell },
      B: { x: cfg.world.nest.rival.x * this.cell, z: cfg.world.nest.rival.z * this.cell },
    };
    this._initMaterial();
  }

  // ------------------------------------------------------------- geometry ---

  clampXZ(x, z) {
    const m = this.cfg.world.wallMargin;
    return { x: clamp(x, m, this.size - m), z: clamp(z, m, this.size - m) };
  }

  zoneAt(x, z) {
    for (const zr of this.zoneRects) {
      if (x >= zr.wx0 && x <= zr.wx1 && z >= zr.wz0 && z <= zr.wz1) return zr;
    }
    // nearest zone centre, so flies in the gaps still get sensible weather
    let best = this.zoneRects[0];
    let bd = Infinity;
    for (const zr of this.zoneRects) {
      const dx = x - (zr.wx0 + zr.wx1) / 2;
      const dz = z - (zr.wz0 + zr.wz1) / 2;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = zr; }
    }
    return best;
  }

  inShelf(x, z) {
    const s = this.cfg.world.shelf;
    return (
      x >= s.x0 * this.cell && x <= s.x1 * this.cell &&
      z >= s.z0 * this.cell && z <= s.z1 * this.cell
    );
  }

  heapHeight(x, z) {
    const h = this.cfg.world.heap;
    const cx = h.cx * this.cell;
    const cz = h.cz * this.cell;
    const r = h.radius * this.cell;
    const d = Math.hypot(x - cx, z - cz);
    if (d >= r) return 0;
    const t = 1 - (d / r) * (d / r);
    return h.peak * Math.pow(Math.max(0, t), 0.85);
  }

  /** Walkable surface height at (x,z): ground, compost dome, wall top or shelf. */
  surfaceHeight(x, z) {
    let y = this.heapHeight(x, z);
    const w = this.cfg.world.gardenWall;
    if (x >= w.x0 * this.cell && x <= w.x1 * this.cell && z >= w.z0 * this.cell && z <= w.z1 * this.cell) {
      y = Math.max(y, w.height);
    }
    if (this.inShelf(x, z)) y = Math.max(y, this.cfg.world.shelf.height);
    return y;
  }

  /** Flying perch: the orchard branch is landable from above. */
  nearBranch(x, z, pad = 0.5) {
    const b = this.cfg.world.branch;
    const bx = b.x * this.cell;
    const bz = b.z * this.cell;
    return x >= bx - pad && x <= bx + b.length * this.cell + pad && Math.abs(z - bz) <= b.width * this.cell + pad;
  }

  surfaceForFlight(x, z) {
    if (this.nearBranch(x, z, 0.15)) return Math.max(this.surfaceHeight(x, z), this.cfg.world.branch.y);
    return this.surfaceHeight(x, z);
  }

  distanceToNest(x, z, colonyKey = 'A') {
    const n = this.nests[colonyKey] || this.nests.A;
    return Math.hypot(x - n.x, z - n.z);
  }

  // ------------------------------------------------------------- materials ---

  _initMaterial() {
    const n = this.n;
    const c = this.cell;
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const wx = (x + 0.5) * c;
        const wz = (z + 0.5) * c;
        const zone = this.zoneAt(wx, wz);
        let m = 0;
        if (zone.id === 'compost') m = 0.9 + this.rng() * 0.6;
        else if (this.heapHeight(wx, wz) > 0.08) m = 0.7 + this.rng() * 0.5;
        else if (zone.id === 'garden') m = 0.35 + this.rng() * 0.3;
        else if (zone.id === 'orchard') m = 0.22 + this.rng() * 0.25;
        this.material[z * n + x] = m;
      }
    }
  }

  materialAt(x, z) {
    return this.material[this.idx(x, z)];
  }

  /** Harvest building material; returns how much was actually taken. */
  takeMaterial(x, z, amount) {
    const i = this.idx(x, z);
    const take = Math.min(this.material[i], amount);
    this.material[i] -= take;
    return take;
  }

  // ---------------------------------------------------------------- fields ---

  idx(x, z) {
    const cx = clamp(Math.floor(x / this.cell), 0, this.n - 1);
    const cz = clamp(Math.floor(z / this.cell), 0, this.n - 1);
    return cz * this.n + cx;
  }

  sampleField(channel, x, z, colonyKey = 'A') {
    const f =
      channel === 'trail' ? (colonyKey === 'A' ? this.fields.trailA : this.fields.trailB) : this.fields[channel];
    if (!f) return 0;
    const fx = clamp(x / this.cell - 0.5, 0, this.n - 1.001);
    const fz = clamp(z / this.cell - 0.5, 0, this.n - 1.001);
    const x0 = fx | 0;
    const z0 = fz | 0;
    const tx = fx - x0;
    const tz = fz - z0;
    const x1 = Math.min(this.n - 1, x0 + 1);
    const z1 = Math.min(this.n - 1, z0 + 1);
    const i00 = z0 * this.n + x0;
    const i10 = z0 * this.n + x1;
    const i01 = z1 * this.n + x0;
    const i11 = z1 * this.n + x1;
    return lerp(lerp(f[i00], f[i10], tx), lerp(f[i01], f[i11], tx), tz);
  }

  deposit(channel, x, z, amount, colonyKey = 'A') {
    const f =
      channel === 'trail' ? (colonyKey === 'A' ? this.fields.trailA : this.fields.trailB) : this.fields[channel];
    if (!f) return;
    const i = this.idx(x, z);
    f[i] = Math.min(this.cfg.fields.cap, f[i] + amount);
    // soft splash into the 4 neighbours so a single deposit is smellable
    const cx = i % this.n;
    const cz = (i / this.n) | 0;
    const side = amount * 0.35;
    if (cx > 0) f[i - 1] = Math.min(this.cfg.fields.cap, f[i - 1] + side);
    if (cx < this.n - 1) f[i + 1] = Math.min(this.cfg.fields.cap, f[i + 1] + side);
    if (cz > 0) f[i - this.n] = Math.min(this.cfg.fields.cap, f[i - this.n] + side);
    if (cz < this.n - 1) f[i + this.n] = Math.min(this.cfg.fields.cap, f[i + this.n] + side);
  }

  _diffuse(src, dst, diffusion) {
    const n = this.n;
    for (let z = 0; z < n; z++) {
      const zo = z * n;
      const zn = (z > 0 ? z - 1 : z) * n;
      const zp = (z < n - 1 ? z + 1 : z) * n;
      for (let x = 0; x < n; x++) {
        const xm = x > 0 ? x - 1 : x;
        const xp = x < n - 1 ? x + 1 : x;
        const c = src[zo + x];
        const avg = (src[zo + xm] + src[zo + xp] + src[zn + x] + src[zp + x]) * 0.25;
        dst[zo + x] = c + (avg - c) * diffusion;
      }
    }
  }

  _advect(src, dst, dx, dz) {
    const n = this.n;
    for (let z = 0; z < n; z++) {
      const sz = clamp(Math.round(z - dz), 0, n - 1);
      const so = sz * n;
      const zo = z * n;
      for (let x = 0; x < n; x++) {
        const sx = clamp(Math.round(x - dx), 0, n - 1);
        dst[zo + x] = src[so + sx];
      }
    }
  }

  _rebuildFoodField() {
    const f = this.fields.food;
    f.fill(0);
    const n = this.n;
    const R = 4;
    for (const fr of this.fruit) {
      if (fr.mass <= 0.02) continue;
      const cx = Math.floor(fr.x / this.cell);
      const cz = Math.floor(fr.z / this.cell);
      const strength = Math.min(3.4, fr.mass * 0.9 + fr.yeast * 0.7);
      for (let z = Math.max(0, cz - R); z <= Math.min(n - 1, cz + R); z++) {
        for (let x = Math.max(0, cx - R); x <= Math.min(n - 1, cx + R); x++) {
          const d = Math.hypot(x - cx, z - cz) / R;
          if (d > 1) continue;
          const v = strength * (1 - d) * (1 - d);
          const i = z * n + x;
          if (v > f[i]) f[i] = v;
        }
      }
    }
  }

  updateFields(dt) {
    const fd = this.cfg.fields;
    const windCps = this.wind; // cells/second-ish
    const steps = clamp(dt, 0, 0.75) * 60; // keep wind proportional to real time
    const dx = (windCps.x * steps) / 60;
    const dz = (windCps.z * steps) / 60;
    for (const [key, decay] of [
      ['trailA', fd.decay],
      ['trailB', fd.decay],
      ['alarm', fd.alarmDecay],
    ]) {
      const f = this.fields[key];
      this._diffuse(f, this.scratchA, fd.diffusion);
      this._advect(this.scratchA, this.scratchB, dx, dz);
      const k = Math.max(0, 1 - decay * dt);
      for (let i = 0; i < f.length; i++) f[i] = this.scratchB[i] * k;
    }
    this._rebuildFoodField();
  }

  // ----------------------------------------------------------------- fruit ---

  spawnFruitAt(x, z, opts = {}) {
    const zone = this.zoneAt(x, z);
    if (this.fruit.length > 220) return null;
    const mass = opts.mass ?? lerp(this.cfg.world.fruitMass[0], this.cfg.world.fruitMass[1], this.rng());
    const fruit = {
      id: this.nextFruitId++,
      x,
      z,
      y: this.surfaceHeight(x, z) + 0.06,
      mass,
      maxMass: mass,
      rot: opts.rot ?? 0.08 + this.rng() * 0.22,
      yeast: opts.yeast ?? 0.18 + this.rng() * 0.3,
      farmed: !!opts.farmed,
      mold: 0,
      colony: opts.colony || null,
      zone: zone.id,
      born: this.time,
    };
    this.fruit.push(fruit);
    return fruit;
  }

  /** Weighted seasonal fruit spawn, half of it close to a colony. */
  spawnFruit(seasonMul = 1) {
    // Keep a steady supply inside foraging range of each nest. The old test
    // skipped the near-nest branch unless the point happened to land in
    // `open` or `kitchen`, so a colony founded on compost/orchard (the actual
    // nests) never received the promised nearby respawn and slowly starved
    // while fruit piled up across the map. Only the elevated kitchen shelf is
    // excluded here, because ground-dwelling flies cannot reach fruit on top
    // of the cabinet without first flying up.
    if (this.rng() < 0.6) {
      const nest = this.rng() < 0.5 ? this.nests.A : this.nests.B;
      const ang = this.rng() * Math.PI * 2;
      const r = 1.6 + this.rng() * 5.8;
      const x = clamp(nest.x + Math.cos(ang) * r, 1, this.size - 1);
      const z = clamp(nest.z + Math.sin(ang) * r, 1, this.size - 1);
      const zone = this.zoneAt(x, z);
      if (zone.id !== 'kitchen') {
        return this.spawnFruitAt(x, z, { mass: lerp(this.cfg.world.fruitMass[0], this.cfg.world.fruitMass[1], this.rng()) });
      }
    }
    const zones = this.zoneRects.filter((z) => z.food > 0.5);
    let total = 0;
    for (const z of zones) total += z.food * seasonMul;
    let r = this.rng() * total;
    let pick = zones[0];
    for (const z of zones) {
      r -= z.food * seasonMul;
      if (r <= 0) { pick = z; break; }
    }
    const pad = 1.2;
    const x = lerp(pick.wx0 + pad, pick.wx1 - pad, this.rng());
    const z = lerp(pick.wz0 + pad, pick.wz1 - pad, this.rng());
    return this.spawnFruitAt(x, z, { mass: lerp(1.0, 3.0, this.rng()) });
  }

  fruitNear(x, z, radius) {
    let best = null;
    let bd = radius;
    for (const f of this.fruit) {
      if (f.mass <= 0.02) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /**
   * Consume fruit mass. Returns {mass, energyPerMass}. Rot lowers quality but
   * fermenting fruit is also where the yeast is, so it is not simply bad.
   */
  eatFruit(fruit, amount, forLarva = false) {
    if (!fruit || fruit.mass <= 0) return { mass: 0, quality: 0, yeast: 0 };
    const take = Math.min(fruit.mass, Math.max(0, amount));
    fruit.mass -= take;
    const quality = clamp(1 - fruit.rot * 0.55, 0.25, 1);
    const yeast = fruit.yeast;
    if (forLarva) fruit.yeast = Math.max(0, fruit.yeast - take * 0.12);
    if (fruit.mass <= 0.03) fruit.dead = true;
    return { mass: take, quality, yeast };
  }

  plantYeast(fruit, amount) {
    if (!fruit) return 0;
    const before = fruit.yeast;
    fruit.yeast = clamp(fruit.yeast + amount, 0, 1);
    fruit.farmed = true;
    return fruit.yeast - before;
  }

  // ------------------------------------------------------------------ step ---

  step(dt, sim) {
    this.time += dt;
    const cl = this.cfg.climate;
    this.dayFloat = this.time / cl.dayLength;
    const day = Math.floor(this.dayFloat);
    const frac = this.dayFloat - day;
    const seasonIndex = Math.floor(day / cl.daysPerSeason) % 4;
    if (seasonIndex !== this.seasonIndex) {
      this.seasonIndex = seasonIndex;
      this.seasonName = cl.seasonNames[seasonIndex];
      sim?.onSeasonChange?.(cl.seasonNames[seasonIndex]);
    }
    const season = cl.seasons[seasonIndex];
    // diurnal curve: coldest at 04:00, warmest at 16:00
    const diurnal = Math.sin((frac - 0.17) * Math.PI * 2);
    const baseZone = this.zoneAt(this.nests.A.x + 6, this.nests.A.z);
    this.temp = cl.tempBase + 6.5 * season.temp + cl.tempSwing * diurnal + (baseZone.temp - 1) * 6;
    this.humidity = clamp(baseZone.humidity + season.humidity + (0.1 - diurnal * 0.12), 0.15, 0.98);
    this.light = clamp(0.5 + 0.5 * Math.sin((frac - 0.22) * Math.PI * 2), 0.08, 1) * baseZone.light;
    const windAng = this.time * 0.013 + this.rng() * 0.002;
    const gust = this.cfg.fields.wind + Math.sin(this.time * 0.11) * this.cfg.fields.gust;
    this.wind.x = Math.cos(windAng) * gust;
    this.wind.z = Math.sin(windAng * 0.8) * gust;

    // fruit lifecycle: rot, yeast, mould, shrinkage
    const warmth = clamp((this.temp - 10) / 22, 0.25, 1.6);
    const humidityMul = clamp(0.5 + this.humidity, 0.4, 1.5);
    for (const f of this.fruit) {
      f.rot = clamp(f.rot + dt * cl.rotRate * warmth * humidityMul * (1 - f.rot * 0.4), 0, 1);
      if (f.farmed || f.rot > 0.45) {
        f.yeast = clamp(f.yeast + dt * cl.yeastGrowth * warmth * humidityMul * (f.farmed ? 1.6 : 0.7), 0, 1);
      }
      if (this.humidity > 0.72 && f.rot > 0.55) {
        f.mold = clamp(f.mold + dt * cl.moldRate * warmth, 0, 1);
      }
      // rotten fruit shrivels
      f.mass = Math.max(0, f.mass - dt * 0.0009 * f.rot * warmth);
      if (f.mass <= 0.02 || f.mold > 0.95) f.dead = true;
    }
    if (this.fruit.some((f) => f.dead)) this.fruit = this.fruit.filter((f) => !f.dead);

    // seasonal spawn
    this.spawnAccum += dt * (this.cfg.world.fruitRespawnPerDay / cl.dayLength) * season.food * (this.cfg.foodMul ?? 1);
    while (this.spawnAccum >= 1) {
      this.spawnAccum -= 1;
      this.spawnFruit(season.food * (this.cfg.foodMul ?? 1));
    }

    // soil/pulp regrows slowly: sample a few cells per tick instead of the grid
    for (let i = 0; i < 120; i++) {
      const idx = (this.rng() * this.material.length) | 0;
      const wx = ((idx % this.n) + 0.5) * this.cell;
      const wz = (((idx / this.n) | 0) + 0.5) * this.cell;
      const zone = this.zoneAt(wx, wz);
      if (zone.id === 'compost' || zone.id === 'garden') {
        const cap = zone.id === 'compost' ? 1.6 : 0.9;
        if (this.material[idx] < cap) this.material[idx] = Math.min(cap, this.material[idx] + dt * 0.02);
      }
    }

    this.fieldClock += dt;
    if (this.fieldClock >= 1 / this.cfg.fields.updateHz) {
      this.updateFields(this.fieldClock);
      this.fieldClock = 0;
    }
    return this.climateState();
  }

  climateState() {
    const cl = this.cfg.climate;
    const frac = this.dayFloat - Math.floor(this.dayFloat);
    return {
      time: this.time,
      day: Math.floor(this.dayFloat),
      dayFloat: this.dayFloat,
      hour: frac * 24,
      seasonIndex: this.seasonIndex,
      seasonName: cl.seasonNames[this.seasonIndex],
      temp: this.temp,
      humidity: this.humidity,
      light: this.light,
      wind: { ...this.wind },
    };
  }

  zoneClimate(x, z) {
    const zone = this.zoneAt(x, z);
    return {
      zone: zone.id,
      zoneLabel: zone.label,
      temp: this.temp + (zone.temp - 1) * 5,
      humidity: clamp(this.humidity + (zone.humidity - 0.6), 0.1, 0.99),
      light: this.light * zone.light,
    };
  }

  // ------------------------------------------------------------ serialise ----

  toJSON() {
    const q = (f) => Array.from(f);
    return {
      time: this.time,
      seasonIndex: this.seasonIndex,
      spawnAccum: this.spawnAccum,
      fieldClock: this.fieldClock,
      nextFruitId: this.nextFruitId,
      rngState: this.rng.state,
      material: q(this.material),
      fields: {
        food: q(this.fields.food),
        trailA: q(this.fields.trailA),
        trailB: q(this.fields.trailB),
        alarm: q(this.fields.alarm),
      },
      fruit: this.fruit.map((f) => ({ ...f })),
    };
  }

  loadJSON(j) {
    if (!j) return;
    this.time = j.time ?? 0;
    this.dayFloat = this.time / this.cfg.climate.dayLength;
    this.seasonIndex = j.seasonIndex ?? 0;
    this.spawnAccum = j.spawnAccum ?? 0;
    this.fieldClock = j.fieldClock ?? 0;
    this.nextFruitId = j.nextFruitId ?? this.nextFruitId;
    if (j.rngState != null) this.rng.state = j.rngState;
    for (const key of ['food', 'trailA', 'trailB', 'alarm']) {
      const src = j.fields?.[key];
      if (src && src.length === this.fields[key].length) this.fields[key].set(src);
    }
    this.fruit = (j.fruit || []).map((f) => ({ ...f }));
    if (j.material && j.material.length === this.material.length) this.material.set(j.material);
  }
}
