// flymaze/sim.js — the whole living maze: N flies, senses, policies, hazards,
// pheromones, evolution, RL, player takeover and serialisable state.
//
// The renderer reads `sim.flies[i].body` only. Everything here is headless and
// deterministic given the seed + RNG state, which is what checkpoints rely on.

import {
  FlyBody,
  randomGenes,
  mutateGenes,
} from '../flycore/flight.js';
import { DepthSensor, avoidance } from '../flycore/vision.js';
import {
  Policy,
  RLTrainer,
} from '../flycore/brain.js';
import { mulberry32, hashSeed } from '../flycore/rng.js';
import { clamp, forwardFrom, rightFrom } from '../flycore/math.js';
import { fitnessOf, rankFlies, generationStats, breedPopulation } from './evolution.js';

export const SENSOR_COUNT = 12 + 4 + 6 + 1 + 1 + 1; // rays, smell, pheromone, looming, speed, height
export const N_ACTIONS = 4;

const SENSOR_DT = 1 / 60;

function makePolicy(cfg, weights = null, linear = false) {
  const p = new Policy(SENSOR_COUNT, linear ? 0 : cfg.rl.hidden, N_ACTIONS, weights);
  return p;
}

/** A sensible innate prior: follow odour, climb shafts, avoid walls.
 *  Evolution starts from this + noise and still has to learn the maze. */
function seedEvolutionGenome(cfg, rng, noise = 0.22) {  const p = makePolicy(cfg, null, true);
  p.randomize(rng, noise);
  const set = (out, input, value) => {
    p.w[out * SENSOR_COUNT + input] = value;
  };
  // odour: forward -> thrust, right -> yaw, up -> pitch
  set(0, 12, 1.45);
  set(0, 15, 0.55);
  set(1, 13, 1.55);
  set(1, 15, 0.25);
  set(2, 14, 1.65);
  // walls: steer away, pitch away
  for (let i = 0; i < 4; i++) set(1, i, 0.16);
  for (let i = 4; i < 8; i++) set(1, i, -0.16);
  set(2, 8, -0.28);
  set(2, 9, -0.28);
  set(2, 10, 0.32);
  set(2, 11, 0.32);
  set(0, 22, -0.8);
  // pheromone forward / right / left
  set(0, 16, -0.9);
  set(1, 18, -0.8);
  set(1, 19, 0.8);
  return Float32Array.from(p.w);
}

/** Seed the shared RL policy with the same innate prior, so REINFORCE starts
 *  from a fly that can already follow odour instead of a random walker. */
function seedRLPolicy(cfg, rng) {
  const p = makePolicy(cfg);
  const { o1, o2, o3, o4 } = p.offsets();
  p.w.fill(0);
  const nI = SENSOR_COUNT;
  const nH = cfg.rl.hidden;
  const H = (unit, input, strength = 3.2) => {
    p.w[o1 + unit * nI + input] = strength;
    p.w[o2 + unit] = 0;
  };
  // hidden 0..3 carry the four odour channels
  H(0, 12, 3.0); // smell forward
  H(1, 13, 3.0); // smell right
  H(2, 14, 3.0); // smell up
  H(3, 15, 2.0); // smell strength
  H(4, 3, 2.0); // front wall
  H(5, 22, 2.0); // looming
  H(6, 16, 2.0); // pheromone forward
  H(7, 18, 2.0); // pheromone right
  const O = (out, unit, value) => {
    p.w[o3 + out * nH + unit] = value;
  };
  O(0, 0, 1.55);
  O(0, 3, 0.55);
  O(0, 4, -0.85);
  O(0, 5, -1.1);
  O(0, 6, -0.8);
  O(1, 1, 1.9);
  O(1, 7, -0.9);
  O(2, 2, 1.8);
  O(2, 5, -0.35);
  // small random jitter so the population is not identical
  for (let i = 0; i < p.w.length; i++) if (rng() < 0.35) p.w[i] += (rng() * 2 - 1) * 0.06;
  return p;
}

export class Simulation {
  /**
   * @param {object} maze
   * @param {object} cfg
   * @param {object} [opts] { resume, mode, population, generation, episodeCounter, history, best }
   */
  constructor(maze, cfg, opts = {}) {
    this.maze = maze;
    this.cfg = cfg;
    this.mode = opts.mode || cfg.mode || 'evolution';
    this.events = [];
    this.onGenerationEnd = opts.onGenerationEnd || null;
    this.onEscape = opts.onEscape || null;
    this.rng = mulberry32(hashSeed(`${maze.seed}:sim:${this.mode}`));
    this.time = 0;
    this.genTime = 0;
    this.generation = 0;
    this.episodeCounter = 0;
    this.history = [];
    this.best = null;
    this.bestEscape = null;
    this.lastGenStats = null;
    this.generationOver = false;
    this._endedNotified = false;
    this.danger = new Float32Array(maze.levels * maze.width * maze.depth);
    this.flies = [];
    this.escapedCount = 0;
    this.player = {
      enabled: false,
      index: 0,
      keys: new Set(),
      mouseYaw: 0,
      mousePitch: 0,
      boost: false,
    };
    this.lastRL = null;
    this.paused = false;
    this._doorFilter = (e) =>
      !(e.payload && e.payload.kind === 'door') || e.payload.enabled !== false;

    this.policy = null;
    this.trainer = null;
    if (this.mode === 'rl') {
      this.policy = seedRLPolicy(cfg, this.rng);
      this.trainer = new RLTrainer(this.policy, cfg.rl);
    }

    const resume = opts.resume || null;
    if (resume) {
      this.restore(resume);
    } else {
      const population = opts.population || this.makeRandomPopulation();
      this.generation = opts.generation ?? 0;
      this.episodeCounter = opts.episodeCounter ?? 0;
      this.history = opts.history ? opts.history.slice() : [];
      this.best = opts.best || null;
      this.resetGeneration(population, this.generation);
    }

    this.markDeadEnds();
    this._doorTimer = 0;
  }

  // ----------------------------------------------------------- population ---
  makeRandomPopulation() {
    const out = [];
    for (let i = 0; i < this.cfg.fly.count; i++) {
      const genes = randomGenes(this.rng);
      let genome = null;
      if (this.mode === 'evolution') {
        genome = seedEvolutionGenome(this.cfg, this.rng, 0.18 + this.rng() * 0.18);
      }
      out.push({ genome, genes });
    }
    return out;
  }

  resetGeneration(population, generation) {
    this.generation = generation;
    this.genTime = 0;
    this.escapedCount = 0;
    this.generationOver = false;
    this._endedNotified = false;
    this.lastGenStats = null;
    this.lastEntry = null;
    this.bestGenEscape = null;
    this.hubState = { reached: false, count: 0, firstFly: -1 };
    this.player.enabled = false;
    this.paused = false;

    // pheromone memory decays between generations but never fully vanishes
    const decay = this.cfg.maze.pheromoneDecay;
    for (let i = 0; i < this.danger.length; i++) this.danger[i] *= decay;
    this.markDeadEnds();
    this.deadEndSet = new Set(this.maze.deadEnds.map((d) => d.idx));

    // reset doors/switches for a new run
    for (const d of this.maze.doors) {
      d.open = false;
      if (d.entry) d.entry.payload.enabled = true;
      if (d.mode === 'timed') {
        d.open = false;
        d.entry.payload.enabled = true;
      }
    }
    for (const s of this.maze.switches) s.pressed = false;

    const maze = this.maze;
    const startDist = maze.exitDistanceAt(
      maze.start.pos.x,
      maze.start.pos.y,
      maze.start.pos.z,
    );
    // Four entrances: each fly starts from one side of the bottom floor.
    const zones = (maze.starts && maze.starts.length ? maze.starts : [maze.start]).map((s) => {
      const sc = s.cell;
      const cells = [[sc[0], sc[1], sc[2]]];
      const seen = new Set([`${sc[0]},${sc[1]}`]);
      const frontier = [[sc[0], sc[1]]];
      for (let depth = 0; depth < 1; depth++) {
        const next = [];
        for (const [x, z] of frontier) {
          for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const nx = x + dx;
            const nz = z + dz;
            if (seen.has(`${nx},${nz}`)) continue;
            if (!maze.openBoundary(sc[2], x, z, nx, nz)) continue;
            seen.add(`${nx},${nz}`);
            cells.push([nx, nz, sc[2]]);
            next.push([nx, nz]);
          }
        }
        frontier.length = 0;
        frontier.push(...next);
      }
      const idx = maze.idx(sc[2], sc[0], sc[1]);
      const d = maze.dist[idx];
      return { cells, startDist: Math.max(1, d >= 0 ? d : startDist), floorY: s.floorY };
    });
    this.flies = population.map((p, i) => {
      const genes = p.genes ? { ...p.genes } : randomGenes(this.rng);
      const genome = this.mode === 'evolution'
        ? (p.genome ? Float32Array.from(p.genome) : seedEvolutionGenome(this.cfg, this.rng, 0.2))
        : null;
      const zone = zones[i % zones.length];
      const cellPick = zone.cells[(this.rng() * zone.cells.length) | 0] || [maze.start.cell[0], maze.start.cell[1], maze.start.cell[2]];
      const cellIdx = maze.idx(cellPick[2], cellPick[0], cellPick[1]);
      const cellDist = maze.dist[cellIdx];
      const flyStartDist = Math.max(1, cellDist >= 0 ? cellDist : zone.startDist);
      const hubCellIdx = maze.idx(maze.hub.cell[2], maze.hub.cell[0], maze.hub.cell[1]);
      const hubD = maze.hubDist[hubCellIdx] >= 0 ? maze.hubDist[cellIdx] : -1;
      const hubStart = Math.max(1, hubD >= 0 ? hubD : 1);
      const pos = {
        x: (cellPick[0] + 0.5) * maze.cell + (this.rng() - 0.5) * maze.cell * 0.4,
        y: zone.floorY + 0.55 + this.rng() * 0.85,
        z: (cellPick[1] + 0.5) * maze.cell + (this.rng() - 0.5) * maze.cell * 0.4,
      };
      const body = new FlyBody({
        genes,
        radius: this.cfg.fly.radius,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        yaw: this.rng() * Math.PI * 2,
      });
      const sensor = new DepthSensor(genes.visionRange, 12);
      const policy = this.mode === 'evolution' ? makePolicy(this.cfg, genome, true) : this.policy;
      const fly = {
        id: i,
        genes,
        genome,
        policy,
        body,
        sensor,
        input: new Float32Array(SENSOR_COUNT),
        action: new Float32Array(N_ACTIONS),
        hidden: new Float32Array(this.mode === 'evolution' ? 0 : this.cfg.rl.hidden),
        startDist: hubStart,
        lastDist: hubStart,
        exitStartDist: flyStartDist,
        exitProgress: 0,
        lastExitDist: flyStartDist,
        hubReached: false,
        hubProgress: 0,
        lastHubDist: hubStart,
        hubBonus: 0,
        progress: 0,
        fitness: 0,
        escaped: false,
        escapeTime: null,
        crashes: 0,
        stuckTime: 0,
        held: 0,
        visited: new Uint8Array(maze.levels * maze.width * maze.depth),
        visitedCount: 0,
        lastCell: -1,
        lastCheckPos: { x: body.pos.x, y: body.pos.y, z: body.pos.z },
        checkTimer: 0,
        sensorTimer: this.rng() * 0.06,
        sensorDt: 0,
        decisionTimer: this.rng() * 0.08,
        status: 'flying',
        trail: [],
        trailTimer: 0,
        rlSteps: [],
        handCooldown: 0,
        lastDecision: { thrust: 0, yaw: 0, pitch: 0, roll: 0 },
        nearby: [],
        force: { x: 0, y: 0, z: 0 },
      };
      this.updateCell(fly, true);
      this.sense(fly, 0);
      this.think(fly);
      return fly;
    });

    // restore-snapshot positions (called by restore after reset)
    this._restored = false;
    this.emit('generationStart', { generation });
  }

  // --------------------------------------------------------------- sensing ---
  sense(fly, dt) {
    const genes = fly.genes;
    fly.sensor.range = genes.visionRange;
    fly.sensor.read(
      this.maze.hash,
      fly.body,
      dt,
      genes.visionRange,
      this.cfg.experiments.blindLeftEye,
      this._doorFilter,
    );
  }

  /** Local basis (forward, right, up) as plain objects. */
  basis(fly) {
    const f = forwardFrom(fly.body.yaw, fly.body.pitch);
    const r = rightFrom(fly.body.yaw);
    const u = {
      x: f.y * r.z - f.z * r.y,
      y: f.z * r.x - f.x * r.z,
      z: f.x * r.y - f.y * r.x,
    };
    return { f, r, u };
  }

  buildInput(fly) {
    const inp = fly.input;
    const { f, r, u } = this.basis(fly);
    const vals = fly.sensor.values;
    for (let i = 0; i < 12; i++) inp[i] = vals[i];

    const pos = fly.body.pos;
    let smellStrength = 0;
    if (this.cfg.experiments.smell) {
      const g = !fly.hubReached
        ? this.maze.hubGradientAt(pos.x, pos.y, pos.z)
        : this.maze.gradientAt(
            pos.x,
            pos.y,
            pos.z,
            this.genTime,
            this.cfg.experiments.windScale,
          );
      inp[12] = g.x * f.x + g.y * f.y + g.z * f.z;
      inp[13] = g.x * r.x + g.y * r.y + g.z * r.z;
      inp[14] = g.x * u.x + g.y * u.y + g.z * u.z;
      smellStrength = g.strength;
    } else {
      inp[12] = inp[13] = inp[14] = 0;
    }
    inp[15] = smellStrength;

    // pheromone danger: sample 6 local directions
    const dirs = [
      [f.x, f.y, f.z],
      [-f.x, -f.y, -f.z],
      [r.x, r.y, r.z],
      [-r.x, -r.y, -r.z],
      [u.x, u.y, u.z],
      [-u.x, -u.y, -u.z],
    ];
    for (let k = 0; k < 6; k++) {
      let v = 0;
      if (this.cfg.experiments.pheromone) {
        const d = dirs[k];
        const c = this.maze.cellAt(
          pos.x + d[0] * this.maze.cell * 0.8,
          pos.y + d[1] * this.maze.levelHeight * 0.4,
          pos.z + d[2] * this.maze.cell * 0.8,
        );
        v = Math.min(1, (this.danger[c.idx] || 0) / this.cfg.maze.pheromoneCap);
      }
      inp[16 + k] = v;
    }

    inp[22] = clamp(fly.sensor.looming / 1.4, 0, 1.2);
    inp[23] = clamp((fly.body.speed || 0) / 9, 0, 1.2);
    inp[24] = clamp(pos.y / this.maze.worldSize.h, 0, 1);
    return inp;
  }

  think(fly) {
    if (this.player.enabled && fly.id === this.player.index) return;
    const input = this.buildInput(fly);
    let actions;
    if (this.mode === 'rl') {
      const eps = new Float64Array(N_ACTIONS);
      const res = fly.policy.act(input, this.rng, this.trainer.sigma, eps);
      actions = res.action;
      if (fly.rlSteps.length < this.cfg.rl.maxStepsPerFly) {
        fly.rlSteps.push({
          x: Float32Array.from(input),
          eps: Float64Array.from(eps),
          reward: 0,
        });
      }
    } else {
      actions = fly.policy.forward(input);
    }
    fly.action[0] = actions[0];
    fly.action[1] = actions[1];
    fly.action[2] = actions[2];
    fly.action[3] = actions[3];
    fly.hidden.set(fly.policy.hidden);
    this.applyReflex(fly);
  }

  /** Looming + wall-proximity reflex. Keeps generation 0 from being a statue. */
  applyReflex(fly) {
    const v = fly.sensor.values;
    const g = fly.genes;
    const av = avoidance(fly.sensor.looming, fly.sensor.minDist, g.visionRange, g.caution);
    let left = 0;
    let right = 0;
    for (let i = 0; i < 4; i++) left += v[i];
    for (let i = 4; i < 8; i++) right += v[i];
    left /= 4;
    right /= 4;
    const up = (v[8] + v[9]) * 0.5;
    const down = (v[10] + v[11]) * 0.5;
    fly.action[1] = clamp(fly.action[1] + (left - right) * av * 1.15, -1, 1);
    fly.action[2] = clamp(fly.action[2] + (down - up) * av * 0.7, -1, 1);
    fly.action[0] = clamp(fly.action[0] * (1 - av * 0.3), -1, 1);
    fly.reflex = av;
  }

  // ---------------------------------------------------------------- control --
  chooseControl(fly, dt) {
    if (this.player.enabled && fly.id === this.player.index) {
      const k = this.player.keys;
      const thrust = k.has('KeyW')
        ? 1
        : k.has('KeyS')
          ? 0.05
          : 0.42;
      const yawKey = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
      const pitchKey =
        (k.has('ArrowUp') || k.has('Space') ? 1 : 0) -
        (k.has('ArrowDown') ? 1 : 0);
      const c = {
        thrust,
        yaw: clamp(yawKey + this.player.mouseYaw, -1, 1),
        pitch: clamp(pitchKey + this.player.mousePitch, -1, 1),
        roll: 0,
      };
      this.player.mouseYaw *= 0.7;
      this.player.mousePitch *= 0.7;
      fly.lastDecision = c;
      return c;
    }
    const a = fly.action;
    fly.flying = true;
    const c = {
      thrust: clamp(0.5 + 0.5 * a[0] + this.cfg.fly.innateThrust * 0.25, 0, 1),
      yaw: a[1],
      pitch: a[2] * 0.85,
      roll: a[3],
    };
    fly.lastDecision = c;
    return c;
  }

  // --------------------------------------------------------------- physics ---
  windAt(x, y, z) {
    const s = this.cfg.maze.windStrength * this.cfg.experiments.windScale;
    const t = this.genTime;
    return {
      x: (Math.sin(z * 0.21 + t * 0.5) + Math.cos(y * 0.4 + t * 0.2)) * s * 0.7,
      y: Math.sin(x * 0.18 + t * 0.33) * s * 0.28,
      z: (Math.cos(x * 0.17 - t * 0.4) + Math.sin(y * 0.3)) * s * 0.7,
    };
  }

  hazardForce(fly, dt) {
    const f = fly.force;
    f.x = 0;
    f.y = 0;
    f.z = 0;
    let dragMul = 1;
    let boost = false;
    let sticky = false;
    const pos = fly.body.pos;
    const level = this.maze.cellAt(pos.x, pos.y, pos.z).l;
    const w = this.windAt(pos.x, pos.y, pos.z);
    f.x += w.x;
    f.y += w.y;
    f.z += w.z;

    const hz = this.maze.hazards;
    for (let i = 0; i < hz.length; i++) {
      const h = hz[i];
      if (Math.abs(h.level - level) > 1) continue;
      const dx = pos.x - h.pos[0];
      const dy = pos.y - h.pos[1];
      const dz = pos.z - h.pos[2];
      if (h.type === 'wind') {
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < h.radius * h.radius) {
          const k = 1 - Math.sqrt(d2) / h.radius;
          f.x += h.dir[0] * h.force * k;
          f.z += h.dir[2] * h.force * k;
          f.y += 0.6 * k;
        }
      } else if (h.type === 'fan') {
        const cx = h.center[0];
        const cy = h.center[1];
        const cz = h.center[2];
        const ddx = pos.x - cx;
        const ddy = pos.y - cy;
        const ddz = pos.z - cz;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d2 < h.radius * h.radius && pos.y > h.floorY) {
          const k = 1 - Math.sqrt(d2) / h.radius;
          // tangential swirl + downwash
          f.x += -ddz * h.force * 0.55 * k;
          f.z += ddx * h.force * 0.55 * k;
          f.y -= h.force * 0.65 * k;
          if (d2 < 0.32 * 0.32 && fly.handCooldown <= 0) {
            fly.crashes++;
            fly.body.crashes = fly.crashes;
            fly.body.stun = 0.4;
            fly.handCooldown = 1.2;
            this.depositDanger(pos, this.cfg.maze.crashPheromone);
            this.emit('hazard', { type: 'fan', fly: fly.id });
          }
        }
      } else if (h.type === 'paper') {
        const sx = h.size[0] / 2 + 0.18;
        const sy = h.size[1] / 2 + 0.18;
        const sz = h.size[2] / 2 + 0.18;
        if (Math.abs(dx) < sx && Math.abs(dy) < sy && Math.abs(dz) < sz) {
          dragMul = Math.min(dragMul, h.drag);
          const k = 1 - clamp(dy / sy, 0, 1);
          f.x += (h.pos[0] - pos.x) * 1.5 * k;
          f.z += (h.pos[2] - pos.z) * 1.5 * k;
          f.y -= 1.2 * k;
          sticky = true;
          fly.held += dt;
          if (fly.held > h.hold && fly.handCooldown <= 0) {
            fly.stuckTime += 0.7;
            fly.handCooldown = 1.5;
            this.depositDanger(pos, 0.6);
            this.emit('hazard', { type: 'sticky', fly: fly.id });
          }
        }
      } else if (h.type === 'web') {
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < h.radius * h.radius) {
          dragMul = Math.min(dragMul, h.drag);
          f.x += (h.pos[0] - pos.x) * 0.9;
          f.z += (h.pos[2] - pos.z) * 0.9;
          sticky = true;
          fly.held += dt * 0.7;
        }
      } else if (h.type === 'hand') {
        const st = this.maze.hazardAtTime(h, this.genTime);
        if (st.active && Math.abs(dx) < h.radius && Math.abs(dz) < h.radius) {
          if (pos.y < h.floorY + 1.6 && pos.y > h.floorY && fly.handCooldown <= 0) {
            fly.crashes++;
            fly.body.crashes = fly.crashes;
            fly.body.stun = 0.55;
            f.y -= 14;
            fly.handCooldown = 1.3;
            this.depositDanger(pos, this.cfg.maze.crashPheromone);
            this.emit('hazard', { type: 'swat', fly: fly.id });
          }
        }
      }
    }

    // vents suck upward
    const cell = this.maze.cellAt(pos.x, pos.y, pos.z);
    for (const v of this.maze.vents) {
      if (v.level !== cell.l || v.x !== cell.x || v.z !== cell.z) continue;
      const dy = pos.y - (v.level * this.maze.levelHeight + 0.3);
      if (dy < this.maze.wallHeight) f.y += 4.2;
    }
    // one-way drop chutes
    for (const d of this.maze.drops) {
      const ddx = pos.x - d.pos[0];
      const ddz = pos.z - d.pos[2];
      if (ddx * ddx + ddz * ddz < d.radius * d.radius) {
        f.y += d.force.y;
      }
    }

    fly.body.held = Math.max(0, fly.held);
    if (fly.held > 2.5) fly.held = 2.5;
    if (!sticky) fly.held = Math.max(0, fly.held - dt * 0.9);
    boost = this.player.enabled && fly.id === this.player.index && this.player.boost;
    fly.forceDragged = dragMul < 0.99;
    return { force: f, dragMul, boost };
  }

  depositDanger(pos, amount) {
    const c = this.maze.cellAt(pos.x, pos.y, pos.z);
    this.danger[c.idx] = Math.min(
      this.cfg.maze.pheromoneCap,
      (this.danger[c.idx] || 0) + amount,
    );
  }

  markDeadEnds() {
    for (const d of this.maze.deadEnds) {
      this.danger[d.idx] = Math.max(
        this.danger[d.idx] || 0,
        this.cfg.maze.deadEndPheromone,
      );
    }
  }

  updateCell(fly, initial = false) {
    const body = fly.body;
    const c = this.maze.cellAt(body.pos.x, body.pos.y, body.pos.z);
    if (c.idx === fly.lastCell) return false;
    fly.lastCell = c.idx;
    if (initial) {
      fly.visited[c.idx] = 1;
      fly.visitedCount = 1;
      return true;
    }
    const novel = !fly.visited[c.idx];
    if (novel) {
      fly.visited[c.idx] = 1;
      fly.visitedCount++;
      if (fly.rlSteps.length) fly.rlSteps[fly.rlSteps.length - 1].reward += 0.035;
    }
    const hd = this.maze.hubDist[c.idx];
    if (hd >= 0 && !fly.hubReached) {
      const delta = fly.lastHubDist - hd;
      fly.hubProgress = Math.max(fly.hubProgress, fly.startDist - hd);
      fly.lastHubDist = hd;
      if (fly.rlSteps.length) {
        fly.rlSteps[fly.rlSteps.length - 1].reward += delta * 0.3 - 0.002;
      }
    }
    if (fly.hubReached) {
      const d = this.maze.dist[c.idx];
      if (d >= 0) {
        const delta = fly.lastExitDist - d;
        fly.exitProgress = Math.max(fly.exitProgress, fly.exitStartDist - d);
        fly.lastExitDist = d;
        fly.lastDist = d;
        if (fly.rlSteps.length) {
          fly.rlSteps[fly.rlSteps.length - 1].reward += delta * 0.3 - 0.002;
        }
      }
    }
    fly.progress = fly.hubProgress + (fly.hubReached ? fly.exitProgress : 0);
    return novel;
  }

  updateDoorsAndSwitches(dt) {
    const t = this.genTime;
    for (const d of this.maze.doors) {
      if (!d.entry) continue;
      if (d.mode === 'timed') {
        const phase = (t + d.phase) % d.period;
        d.open = phase > d.period * d.closedFraction;
      }
      d.entry.payload.enabled = !d.open;
    }
    // switches are triggers; touching once latches the door open
    for (const s of this.maze.switches) {
      if (s.pressed) continue;
      for (const fly of this.flies) {
        if (fly.escaped) continue;
        const dx = fly.body.pos.x - s.pos[0];
        const dy = fly.body.pos.y - s.pos[1];
        const dz = fly.body.pos.z - s.pos[2];
        if (dx * dx + dy * dy + dz * dz < s.radius * s.radius) {
          s.pressed = true;
          const door = this.maze.doors.find((d) => d.id === s.doorId);
          if (door) {
            door.open = true;
            door.entry.payload.enabled = false;
          }
          this.emit('switch', { switch: s.id, fly: fly.id });
          break;
        }
      }
    }
  }

  // ------------------------------------------------------------------ step ---
  step(dt = 1 / 60) {
    if (this.generationOver || this.paused) return;
    this.time += dt;
    this.genTime += dt;
    this.updateDoorsAndSwitches(dt);

    const flies = this.flies;
    for (let i = 0; i < flies.length; i++) {
      const fly = flies[i];
      if (fly.escaped) continue;
      const body = fly.body;
      fly.handCooldown = Math.max(0, fly.handCooldown - dt);
      fly.sensorDt += dt;
      fly.sensorTimer += dt;
      fly.decisionTimer += dt;

      const senseEvery = 1 / this.cfg.fly.sensorHz;
      if (fly.sensorTimer >= senseEvery) {
        this.sense(fly, fly.sensorDt);
        fly.sensorTimer = 0;
        fly.sensorDt = 0;
      }
      const thinkEvery = 1 / this.cfg.fly.decisionHz;
      if (fly.decisionTimer >= thinkEvery) {
        fly.decisionTimer = 0;
        this.think(fly);
      }

      const control = this.chooseControl(fly, dt);
      const hz = this.hazardForce(fly, dt);
      const env = {
        entries: this.maze.hash.querySphere(body.pos.x, body.pos.y, body.pos.z, 0.9, fly.nearby),
        filter: this._doorFilter,
        force: hz.force,
        dragMul: hz.dragMul,
        boost: hz.boost,
        wind: null,
        speedMul: this.cfg.experiments.weakWings ? 0.62 : 1,
      };
      body.step(dt, control, env);

      this.updateCell(fly);
      if (!fly.hubReached) {
        const hdx = body.pos.x - this.maze.hub.pos.x;
        const hdy = body.pos.y - this.maze.hub.pos.y;
        const hdz = body.pos.z - this.maze.hub.pos.z;
        const hubCellNow = this.maze.cellAt(body.pos.x, body.pos.y, body.pos.z);
        const inHubCell =
          hubCellNow.l === this.maze.hub.cell[2] &&
          hubCellNow.x === this.maze.hub.cell[0] &&
          hubCellNow.z === this.maze.hub.cell[1];
        if (inHubCell || hdx * hdx + hdy * hdy + hdz * hdz < this.maze.hub.radius ** 2) {
          fly.hubReached = true;
          fly.hubBonus = this.cfg.evolution.hubReward || 260;
          const cellNow = this.maze.cellAt(body.pos.x, body.pos.y, body.pos.z);
          const ed = this.maze.dist[cellNow.idx];
          fly.exitStartDist = Math.max(1, ed >= 0 ? ed : fly.exitStartDist);
          fly.lastExitDist = fly.exitStartDist;
          fly.exitProgress = 0;
          this.hubState.count++;
          if (!this.hubState.reached) {
            this.hubState.reached = true;
            this.hubState.firstFly = fly.id;
          }
          if (fly.rlSteps.length) fly.rlSteps[fly.rlSteps.length - 1].reward += 8;
          this.emit('hub', { fly: fly.id, count: this.hubState.count });
        }
      }
      fly.fitness = fitnessOf(fly, this.cfg);
      fly.crashes = body.crashes;
      if (body.lastImpact > 3.4) {
        this.depositDanger(body.pos, this.cfg.maze.crashPheromone);
        this.emit('crash', { fly: fly.id, impact: body.lastImpact });
      }

      // visit a dead end → leave a shared warning
      const cell = this.maze.cellAt(body.pos.x, body.pos.y, body.pos.z);
      if (
        this.cfg.experiments.pheromone &&
        this.deadEndSet &&
        this.deadEndSet.has(cell.idx) &&
        this.danger[cell.idx] < this.cfg.maze.deadEndPheromone
      ) {
        this.depositDanger(body.pos, 0.5);
      }

      // stuck detection
      fly.checkTimer += dt;
      if (fly.checkTimer > 1.4) {
        const dx = body.pos.x - fly.lastCheckPos.x;
        const dy = body.pos.y - fly.lastCheckPos.y;
        const dz = body.pos.z - fly.lastCheckPos.z;
        const moved = Math.hypot(dx, dy, dz);
        if (moved < 0.5) {
          fly.stuckTime += 1.4;
          this.depositDanger(body.pos, 0.25);
          fly.status = fly.stuckTime > 4 ? 'stuck' : 'flying';
        } else if (fly.stuckTime > 0) {
          fly.stuckTime = Math.max(0, fly.stuckTime - 0.6);
          if (fly.stuckTime < 4) fly.status = 'flying';
        }
        fly.lastCheckPos.x = body.pos.x;
        fly.lastCheckPos.y = body.pos.y;
        fly.lastCheckPos.z = body.pos.z;
        fly.checkTimer = 0;
      }

      // trail for the replay
      fly.trailTimer += dt;
      if (fly.trailTimer > 0.09 && fly.trail.length < 1200) {
        fly.trailTimer = 0;
        fly.trail.push({
          t: +this.genTime.toFixed(2),
          x: +body.pos.x.toFixed(2),
          y: +body.pos.y.toFixed(2),
          z: +body.pos.z.toFixed(2),
        });
      }

      // exit trigger
      const e = this.maze.exit.pos;
      const edx = body.pos.x - e.x;
      const edy = body.pos.y - e.y;
      const edz = body.pos.z - e.z;
      if (edx * edx + edy * edy + edz * edz < this.maze.exit.radius ** 2) {
        fly.escaped = true;
        fly.escapeTime = this.genTime;
        fly.status = 'escaped';
        fly.fitness = fitnessOf(fly, this.cfg);
        this.escapedCount++;
        this.episodeCounter++;
        this.bestGenEscape =
          !this.bestGenEscape || fly.escapeTime < this.bestGenEscape.time
            ? { fly: fly.id, time: fly.escapeTime, trail: fly.trail.slice() }
            : this.bestGenEscape;
        this.emit('escape', {
          fly: fly.id,
          time: fly.escapeTime,
          generation: this.generation,
        });
        if (this.onEscape) this.onEscape(fly, this);
      }
    }

    // generation completion
    const allEscaped = this.escapedCount >= flies.length;
    const timeUp = this.genTime >= this.cfg.evolution.maxGenerationSeconds;
    if (allEscaped || timeUp) this.finishGeneration(allEscaped ? 'escaped' : 'timeout');
  }

  finishGeneration(reason = 'timeout') {
    if (this.generationOver) return;
    const flies = this.flies;
    for (const f of flies) {
      f.fitness = fitnessOf(f, this.cfg);
      if (!f.escaped) this.episodeCounter++;
    }
    const stats = generationStats(flies, this.generation, this.cfg);
    stats.reason = reason;
    stats.mode = this.mode;
    this.lastGenStats = stats;
    this.history.push(stats);
    if (this.history.length > 1200) this.history.shift();

    const ranked = rankFlies(flies);
    const champion = ranked[0];
    if (champion) {
      const brain = this.mode === 'rl'
        ? Array.from(this.policy.w)
        : Array.from(champion.genome);
      if (!this.best || champion.fitness > this.best.fitness) {
        this.best = {
          genome: brain,
          genes: { ...champion.genes },
          fitness: champion.fitness,
          progress: champion.progress,
          escaped: champion.escaped,
          escapeTime: champion.escapeTime,
          generation: this.generation,
          mode: this.mode,
          savedAt: new Date().toISOString(),
        };
      }
    }
    if (this.bestGenEscape) {
      const be = this.bestGenEscape;
      if (!this.bestEscape || be.time < this.bestEscape.time) {
        this.bestEscape = {
          generation: this.generation,
          time: be.time,
          fly: be.fly,
          frames: be.trail,
          genes: { ...flies[be.fly].genes },
          at: new Date().toISOString(),
        };
        this.emit('record', { time: be.time, generation: this.generation });
      }
    }

    // RL update on the whole generation
    if (this.mode === 'rl' && this.trainer && this.cfg.rl.updateEachGeneration) {
      const score = this.hubState.count * 10 + this.escapedCount * 20 + stats.avgProgress * 0.05;
      const currentPolicy = Float32Array.from(this.policy.w);
      if (!this.bestRL || score >= this.bestRL.score) {
        this.bestRL = {
          score,
          w: currentPolicy,
          opt: this.trainer.state(),
          generation: this.generation,
          hubReached: this.hubState.count,
          escaped: this.escapedCount,
        };
        const episodes = flies.map((f) => ({
          steps: f.rlSteps,
          terminal: f.escaped
            ? this.cfg.rl.terminalReward + Math.max(0, 30 - (f.escapeTime || 0))
            : Math.max(0, f.progress) * 0.5 + (f.hubReached ? 25 : 0),
        }));
        const res = this.trainer.update(episodes);
        this.lastRL = { ...res, update: this.trainer.updates, kept: true };
      } else {
        // trust region: a bad generation never erases a policy that gathered more flies
        this.policy.load(this.bestRL.w);
        this.trainer.restore(this.bestRL.opt);
        this.lastRL = { kept: false, bestScore: this.bestRL.score, score };
      }
      for (const f of flies) f.rlSteps = [];
    }

    this.generationOver = true;
    this.running = false;
    this.emit('generationEnd', stats);
    if (!this._endedNotified) {
      this._endedNotified = true;
      if (this.onGenerationEnd) this.onGenerationEnd(stats, this);
    }
  }

  /** Build and start generation+1 (call after saving the finished checkpoint). */
  advanceGeneration() {
    let population;
    if (this.mode === 'evolution') {
      population = breedPopulation(this.flies, this.cfg, this.rng, this.best);
    } else {
      population = this.flies.map((f) => ({
        genome: null,
        genes: { ...f.genes },
      }));
    }
    this.generation++;
    this.resetGeneration(population, this.generation);
  }

  forceEnd(reason = 'manual') {
    this.finishGeneration(reason);
  }

  // ----------------------------------------------------------------- player --
  setPlayer(index, on = true) {
    this.player.index = clamp(index | 0, 0, this.flies.length - 1);
    this.player.enabled = on;
    if (on) {
      this.player.keys.clear();
      this.player.mouseYaw = 0;
      this.player.mousePitch = 0;
    }
  }

  setPlayerKey(code, down) {
    if (down) this.player.keys.add(code);
    else this.player.keys.delete(code);
    this.player.boost = this.player.keys.has('ShiftLeft') || this.player.keys.has('ShiftRight');
  }

  steerPlayer(dx, dy) {
    if (!this.player.enabled) return;
    this.player.mouseYaw = clamp(this.player.mouseYaw + dx * 0.004, -1, 1);
    this.player.mousePitch = clamp(this.player.mousePitch - dy * 0.0035, -1, 1);
  }

  // -------------------------------------------------------------- snapshot ---
  snapshot() {
    return {
      format: 'flymaze.state/1',
      version: 1,
      mode: this.mode,
      generation: this.generation,
      episodeCounter: this.episodeCounter,
      simTime: this.time,
      genTime: this.genTime,
      rngState: this.rng.state,
      danger: Array.from(this.danger),
      history: this.history.slice(-400),
      best: this.best,
      bestEscape: this.bestEscape,
      generationOver: this.generationOver,
      lastGenStats: this.lastGenStats,
      escapedIndexes: this.flies.filter((f) => f.escaped).map((f) => f.id),
      policy: this.mode === 'rl' ? Array.from(this.policy.w) : null,
      optimizer: this.mode === 'rl' && this.trainer ? this.trainer.state() : null,
      flies: this.flies.map((f) => ({
        genes: { ...f.genes },
        genome: f.genome ? Array.from(f.genome) : null,
        pos: { ...f.body.pos },
        vel: { ...f.body.vel },
        yaw: f.body.yaw,
        pitch: f.body.pitch,
        roll: f.body.roll,
        wingPhase: f.body.wingPhase,
        stun: f.body.stun,
        escaped: f.escaped,
        escapeTime: f.escapeTime,
        fitness: f.fitness,
        progress: f.progress,
        startDist: f.startDist,
        lastDist: f.lastDist,
        exitStartDist: f.exitStartDist,
        exitProgress: f.exitProgress,
        lastExitDist: f.lastExitDist,
        hubReached: f.hubReached,
        hubProgress: f.hubProgress,
        lastHubDist: f.lastHubDist,
        hubBonus: f.hubBonus,
        crashes: f.crashes,
        stuckTime: f.stuckTime,
        visitedCount: f.visitedCount,
        status: f.status,
      })),
      switches: this.maze.switches.map((s) => s.pressed),
      doorOpen: this.maze.doors.map((d) => d.open),
      hubState: this.hubState,
      savedAt: new Date().toISOString(),
    };
  }

  restore(snapshot) {
    this.mode = snapshot.mode || this.mode;
    this.generation = snapshot.generation || 0;
    this.episodeCounter = snapshot.episodeCounter || 0;
    this.time = snapshot.simTime || 0;
    this.genTime = snapshot.genTime || 0;
    this.history = Array.isArray(snapshot.history) ? snapshot.history.slice() : [];
    this.best = snapshot.best || null;
    this.bestEscape = snapshot.bestEscape || null;
    this.lastGenStats = snapshot.lastGenStats || null;
    if (snapshot.rngState) this.rng.state = snapshot.rngState;
    if (Array.isArray(snapshot.danger) && snapshot.danger.length === this.danger.length) {
      this.danger.set(snapshot.danger);
    }
    if (this.mode === 'rl') {
      this.policy = snapshot.policy ? makePolicy(this.cfg).load(snapshot.policy) : seedRLPolicy(this.cfg, this.rng);
      this.trainer = new RLTrainer(this.policy, this.cfg.rl);
      if (snapshot.policy) this.policy.load(snapshot.policy);
      if (snapshot.optimizer) this.trainer.restore(snapshot.optimizer);
    }
    const population = (snapshot.flies || []).map((f) => ({
      genes: f.genes,
      genome: f.genome ? Float32Array.from(f.genome) : null,
    }));
    this.resetGeneration(population, this.generation);
    if (Array.isArray(snapshot.danger) && snapshot.danger.length === this.danger.length) {
      this.danger.set(snapshot.danger);
      this.markDeadEnds();
    }
    this.time = snapshot.simTime || this.time;
    this.genTime = snapshot.genTime || 0;
    this.escapedCount = 0;
    for (let i = 0; i < this.flies.length; i++) {
      const f = this.flies[i];
      const s = snapshot.flies[i];
      if (!s) continue;
      f.body.pos.x = s.pos.x;
      f.body.pos.y = s.pos.y;
      f.body.pos.z = s.pos.z;
      f.body.vel.x = s.vel.x;
      f.body.vel.y = s.vel.y;
      f.body.vel.z = s.vel.z;
      f.body.yaw = s.yaw;
      f.body.pitch = s.pitch;
      f.body.roll = s.roll;
      f.body.wingPhase = s.wingPhase || 0;
      f.body.stun = s.stun || 0;
      f.escaped = !!s.escaped;
      f.escapeTime = s.escapeTime;
      f.fitness = s.fitness || 0;
      f.progress = s.progress || 0;
      f.startDist = s.startDist || f.startDist;
      f.lastDist = s.lastDist ?? f.lastDist;
      f.exitStartDist = s.exitStartDist ?? f.exitStartDist;
      f.exitProgress = s.exitProgress || 0;
      f.lastExitDist = s.lastExitDist ?? f.lastExitDist;
      f.hubReached = !!s.hubReached;
      f.hubProgress = s.hubProgress || 0;
      f.lastHubDist = s.lastHubDist ?? f.lastHubDist;
      f.hubBonus = s.hubBonus || 0;
      f.crashes = s.crashes || 0;
      f.stuckTime = s.stuckTime || 0;
      f.visitedCount = s.visitedCount || 1;
      f.status = s.status || 'flying';
      f.lastCheckPos = { ...s.pos };
      if (f.escaped) this.escapedCount++;
      this.sense(f, 0);
      this.think(f);
    }
    if (snapshot.switches) {
      for (let i = 0; i < this.maze.switches.length; i++) {
        if (snapshot.switches[i]) {
          this.maze.switches[i].pressed = true;
          const door = this.maze.doors.find((d) => d.id === this.maze.switches[i].doorId);
          if (door) {
            door.open = true;
            door.entry.payload.enabled = false;
          }
        }
      }
    }
    this.generationOver = false;
    this._endedNotified = false;
    this.hubState = snapshot.hubState || this.hubState;
    if (snapshot.rngState) this.rng.state = snapshot.rngState;
  }

  // ------------------------------------------------------------------ info ---
  getCurve() {
    return this.history.map((h) => ({
      gen: h.generation,
      best: h.bestFitness,
      avg: h.avgFitness,
      success: h.successRate,
    }));
  }

  inspector(index) {
    const f = this.flies[index];
    if (!f) return null;
    return {
      id: f.id,
      genes: f.genes,
      fitness: f.fitness,
      progress: f.progress,
      escaped: f.escaped,
      escapeTime: f.escapeTime,
      crashes: f.crashes,
      stuckTime: f.stuckTime,
      status: f.status,
      speed: f.body.speed,
      pos: f.body.pos,
      decision: f.lastDecision,
      action: Array.from(f.action),
      input: f.input,
      hidden: f.policy ? f.policy.hidden : null,
      sensor: {
        looming: f.sensor.looming,
        minDist: f.sensor.minDist,
        values: f.sensor.values,
      },
      visited: f.visitedCount,
      trail: f.trail,
    };
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data, at: Date.now() });
    if (this.events.length > 120) this.events.shift();
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
