// flycolony/sim/sim.js — the simulation. One class drives the world, the fly
// agents, the brood, two colonies, predators, the coordinator signal and the
// PPO rollout. No renderer, no DOM: it runs in a browser tab and in Node.
//
// Time: one sim day = cfg.climate.dayLength seconds. Decisions happen at 4 Hz
// (crowd flies at 1 Hz when LOD is on); physics runs at 20–60 Hz.

import { clamp, lerp } from '../../flycore/math.js';
import { mulberry32, hashSeed } from '../../flycore/rng.js';
import { World } from './world.js';
import { Events } from './events.js';
import { detectRoles, ROLE_NAMES } from './roles.js';
import { observe, coordinatorObs, OBS_DIM, COORD_OBS_DIM } from './observation.js';
import {
  randomTraits, traitsFromParents, traitEffects, lifespanDays, stageDayLengths,
  broodSurvival, energyDrain, diseaseRisk, eggEnergy, mutateDelta, combineDelta,
} from './biology.js';
import { LowPolicy } from '../rl/ppo.js';
import { Coordinator } from '../rl/coordinator.js';
import { ACTION_HEADS, ACTION_NAMES, stageByKey } from '../config.js';
import { FlyMover, FLYBODY } from './flybody.js';

const DIRS = [
  [0, 0], [0, -1], [0.7071, -0.7071], [1, 0], [0.7071, 0.7071],
  [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071],
];

const STRUCTURE_LABEL = { nursery: 'nursery', storage: 'storage chamber', wall: 'defensive wall', farm: 'yeast farm' };
const TECH_PRIORITY = {
  farming: 'forage', masonry: 'build', scouting: 'scout',
  broodcare: 'nurse', fermentation: 'research', diplomacy: 'guard',
};

const DEFAULT_TRAITS = () => ({ speed: 0.5, efficiency: 0.5, size: 0.5, aggression: 0.3, sociability: 0.55, longevity: 0.5, metabolism: 0.5 });

export class Simulation {
  constructor(cfg, opts = {}) {
    this.cfg = cfg;
    this.opts = opts;
    this.seed = cfg.seed >>> 0;
    this.training = !!opts.training;
    this.record = opts.record ?? true;
    this.rng = mulberry32(this.seed);
    this.policyRng = mulberry32(hashSeed(`policy-${this.seed}`));
    this.roleRng = mulberry32(hashSeed(`roles-${this.seed}`));
    this.world = new World(cfg, mulberry32(this.seed ^ 0x9e3779b9));
    this.mover = new FlyMover(cfg);
    // flybody-derived movement: stride geometry sets walking speed, flight is
    // 3.4× faster and costs 7× the energy.
    cfg.agents.walkSpeed = FLYBODY.walkSpeed;
    cfg.agents.flySpeed = FLYBODY.flySpeed;
    cfg.life.flyDrain = cfg.life.walkDrain * FLYBODY.flightPowerMul;
    this.policy = new LowPolicy(cfg, OBS_DIM, ACTION_HEADS, this.policyRng);
    this.coordinator = new Coordinator(cfg, COORD_OBS_DIM, this.policyRng);
    this.useBasePolicy = true;
    this.deterministic = false;
    this.events = new Events();
    this.agents = [];
    this.predators = [];
    this.colonies = {};
    this.rollout = [];
    this.coordTransitions = [];
    this.stats = [];
    this.hall = [];
    this.roleState = { labels: ROLE_NAMES, counts: ROLE_NAMES.map(() => 0), at: 0 };
    this.nextAgentId = 1;
    this.nextBroodId = 1;
    this.decisions = 0;
    this.generation = 1;
    this.buckets = new Map();
    this.bucketClock = 0;
    this.statsClock = 0;
    this.roleClock = 0;
    this.disaster = null;
    this.nextDisasterAt = 0;
    this.episodeDone = false;
    this.extinct = false;
    this.time = 0;
    this.day = 0;
    this.climate = this.world.climateState();
    this.flags = { ...cfg.flags };
    this.episodeSeconds = this.training ? cfg.rl.trainingSteps / cfg.agents.decisionHz : Infinity;
    this.heroIds = new Set();
    this.lastUpdateInfo = { policy: null, coordinator: null };
    this.onSeasonChange = (name) => {
      this.events.push('season', `${name[0].toUpperCase() + name.slice(1)} arrives over the orchard.`, {
        t: this.time, day: this.day, colony: 'A',
      });
    };
    this.reset({ first: true });
  }

  // -------------------------------------------------------------- lifecycle --

  reset(opts = {}) {
    const cfg = this.cfg;
    if (opts.seed != null) {
      this.seed = opts.seed >>> 0;
      this.rng = mulberry32(this.seed);
      this.policyRng = mulberry32(hashSeed(`policy-${this.seed}`));
      this.roleRng = mulberry32(hashSeed(`roles-${this.seed}`));
      this.world = new World(cfg, mulberry32(this.seed ^ 0x9e3779b9));
    }
    if (opts.stage != null) this.setStage(opts.stage, { silent: true });
    this.flags = { ...cfg.flags };
    this.time = 0;
    this.day = 0;
    this.decisions = 0;
    this.episodeDone = false;
    this.extinct = false;
    this.agents = [];
    this.predators = [];
    this.colonies = {};
    this.rollout = [];
    this.coordTransitions = [];
    this.stats = [];
    this.nextAgentId = 1;
    this.nextBroodId = 1;
    this.roleState = { labels: ROLE_NAMES, counts: ROLE_NAMES.map(() => 0), at: 0 };
    this.bucketClock = 0;
    this.statsClock = 0;
    this.roleClock = 0;
    this.disaster = null;
    this.nextDisasterAt = 25 + this.rng() * 40;
    this.world = new World(cfg, mulberry32((this.seed ^ (opts.seed ?? 0)) ^ 0x51ed270b));
    this.world.time = cfg.climate.dayLength * 0.34; // start mid-morning
    this.world.dayFloat = 0.34;
    if (!opts.keepEvents) this.events = new Events();
    if (!this.training || opts.first) this.generation = 1;
    this.heroIds.clear();
    this._makeColony('A', cfg.colonyName, cfg.world.nest.start, cfg.theme.honey, { founder: true });
    if (this.flags.rival) this._makeColony('B', cfg.rivalName, cfg.world.nest.rival, cfg.theme.cool, { founder: true });

    const startFruit = Math.max(18, Math.round(cfg.world.fruitCount * (cfg.foodMul ?? 1)));
    for (let i = 0; i < startFruit; i++) this.world.spawnFruit(cfg.foodMul ?? 1);
    // starter fruit close to each nest so generation 0 can find food at all
    for (const key of Object.keys(this.colonies)) {
      const c = this.colonies[key];
      for (let i = 0; i < 8; i++) {
        const ang = this.rng() * Math.PI * 2;
        const r = 1.5 + this.rng() * 3;
        this.world.spawnFruitAt(c.nest.x + Math.cos(ang) * r, c.nest.z + Math.sin(ang) * r, {
          mass: 1.6 + this.rng() * 0.8, rot: 0.2, yeast: 0.3,
        });
      }
    }

    this._spawnFounders();
    if (this.flags.predators) this._spawnPredators();
    this._updateColonyCountsAll();
    this._syncColonyPolicies();
    this._rebuildBuckets();
    this.climate = this.world.climateState();
    this._snapshot();
    if (!opts.first) {
      this.events.push('milestone', `Generation ${this.generation} begins — ${this.cfg.stageLabel}.`, {
        t: 0, day: 0, colony: 'A',
      });
    }
    return this;
  }

  setStage(stage, opts = {}) {
    const s = typeof stage === 'object' ? stage : stageByKey(stage);
    this.cfg.stage = s;
    this.cfg.stageKey = s.key;
    this.cfg.stageLabel = s.label;
    this.cfg.flags = { ...s.flags };
    this.cfg.foodMul = s.foodMul ?? 1;
    this.cfg.rewardShaping = s.shaping ?? 1;
    this.flags = { ...s.flags };
    this.stage = s;
    if (!opts.silent) {
      this.events.push('milestone', `Curriculum: ${s.label}.`, { t: this.time, day: this.day, colony: 'A' });
    }
  }

  _makeColony(key, name, nestCell, color, opts = {}) {
    const cell = this.world.cell;
    const nest = opts.founder ? { x: nestCell.x * cell, z: nestCell.z * cell } : nestCell;
    const c = {
      key, name, color,
      nest,
      stock: { ...this.cfg.colony.stockStart },
      structures: [],
      structureCount: { nursery: 0, storage: 0, wall: 0, farm: 0 },
      tech: {},
      rp: 0,
      priorities: new Float32Array([0.5, 0.5, 0.5, 0.5, 0.42, 0.35]),
      relation: 0.15,
      threat: 0,
      pop: 0, adults: 0, larvae: 0, eggs: 0, pupae: 0,
      broods: [],
      delta: new Float32Array(this.policy.nParams),
      policy: new LowPolicy(this.cfg, OBS_DIM, ACTION_HEADS, mulberry32(hashSeed(`colony-${key}-${this.seed}`))),
      coordClock: this.cfg.coordinator.intervalSeconds * (0.4 + this.rng() * 0.4),
      coordPrev: null,
      score: 0, prevScore: 0, teamClock: 0, teamScore: 0,
      births: 0, deaths: 0, foodGathered: 0, foodConsumed: 0, foodDelivered: 0, kills: 0,
      generation: 1,
      flags: new Set(),
      foundedAt: this.time,
    };
    c.policy.setGenome(this.policy.getGenome());
    this.colonies[key] = c;
    return c;
  }

  _spawnFounders() {
    const cfg = this.cfg;
    for (const key of Object.keys(this.colonies)) {
      const c = this.colonies[key];
      const n = Math.max(12, Math.round((cfg.agents.founders || cfg.colony.founders) * (key === 'A' ? 1 : 0.8)));
      for (let i = 0; i < n; i++) {
        const ang = this.rng() * Math.PI * 2;
        const r = this.rng() * 1.8;
        const traits = randomTraits(this.rng, 0.52, 0.14);
        this._spawnAdult(c, c.nest.x + Math.cos(ang) * r, c.nest.z + Math.sin(ang) * r, {
          traits,
          gen: 0,
          energy: 45 + this.rng() * 20,
          sex: i % 2 === 0 ? 'female' : 'male',
        });
      }
    }
  }

  _spawnAdult(colony, x, z, opts = {}) {
    const cfg = this.cfg;
    if (this.agents.length >= cfg.agents.maxAgents) return null;
    const traits = opts.traits || randomTraits(this.rng);
    const id = this.nextAgentId++;
    const surface = this.world.surfaceHeight(x, z);
    const agent = {
      id,
      colony: colony.key,
      sex: opts.sex || (this.rng() < cfg.life.sexRatio ? 'female' : 'male'),
      stage: 'adult',
      x: clamp(x, 0.6, this.world.size - 0.6),
      z: clamp(z, 0.6, this.world.size - 0.6),
      y: surface + 0.08,
      yaw: this.rng() * Math.PI * 2,
      mode: 'walk',
      intent: { x: 0, z: 0, up: 0 },
      gait: this.rng() * Math.PI * 2,
      wingPhase: this.rng() * Math.PI * 2,
      pitch: 0,
      bob: 0,
      legPhase: 0,
      energy: opts.energy ?? cfg.life.maturityEnergy,
      health: 100,
      age: opts.age ?? 0,
      lifespan: lifespanDays(cfg, traits) * (opts.lifespanMul ?? 1),
      traits,
      generation: opts.gen ?? 0,
      parents: opts.parents || null,
      carrying: null,
      action: new Uint8Array(ACTION_HEADS.length),
      decClock: this.rng() * 0.25,
      interval: 1 / cfg.agents.decisionHz,
      obs: null,
      pending: null,
      logp: 0,
      value: 0,
      reward: 0,
      alive: true,
      role: 'Wanderer',
      beh: new Float32Array(8),
      flightShare: 0,
      nestDist: 0,
      injury: 0,
      disease: 0,
      mateCd: 2 + this.rng() * 6,
      lastEat: 0,
      stats: { food: 0, fed: 0, built: 0, kills: 0, eggs: 0, dist: 0, flyTime: 0, damage: 0 },
      born: this.time,
      lite: false,
      manual: false,
      deadAt: null,
      causeOfDeath: null,
    };
    this.agents.push(agent);
    return agent;
  }

  // ------------------------------------------------------------------ stage ---

  /** Sim tick. dt is real sim seconds (clamped for stability). */
  step(dt, opts = {}) {
    if (this.episodeDone) return this.summary();
    dt = clamp(dt, 0.002, 0.2);
    this.time += dt;
    this.climate = this.world.step(dt, this);
    this.day = Math.floor(this.world.dayFloat);
    // Buckets are a pure function of current positions: rebuild every tick so
    // a resumed run sees exactly the same neighbours as the original run.
    this._rebuildBuckets();
    this._updateAgents(dt);
    this._updateBrood(dt);
    this._updateColonies(dt);
    this._updatePredators(dt);
    this._updateDisasters(dt);
    if (this.autoStats !== false) {
      this.statsClock += dt;
      if (this.statsClock >= 0.5) {
        this.statsClock = 0;
        this._snapshot();
      }
    }
    if (this.autoRoles !== false) {
      this.roleClock += dt;
      if (this.roleClock >= 9) {
        this.roleClock = 0;
        this.detectRoles();
      }
    }
    this._checkGeneration();
    this._checkEnd();
    if (this.training && this.time >= this.episodeSeconds) {
      this.episodeDone = true;
      this._flushTransitions(true);
    }
    return this.summary();
  }

  // ---------------------------------------------------------------- decisions --

  _decide(agent) {
    const colony = this.colonies[agent.colony];
    const obs = observe(this, agent, new Float32Array(OBS_DIM));
    const policy = this.useBasePolicy ? this.policy : colony.policy;
    const out = policy.act(obs, this.policyRng, this.deterministic);
    agent.obs = obs;
    agent.action = out.action;
    agent.logp = out.logp;
    agent.value = out.value;
    agent.nestDist = Math.hypot(agent.x - colony.nest.x, agent.z - colony.nest.z);
    this._applyAction(agent, out.action);
    return out;
  }

  _finalizePending(agent, pending, nextValue, done = false, reward = agent.reward) {
    if (!pending || !this.record) return;
    this.rollout.push({
      agentId: agent.id,
      colony: agent.colony,
      obs: pending.obs,
      action: pending.action,
      logp: pending.logp,
      value: pending.value,
      reward: clamp(reward, -this.cfg.rl.rewardClip, this.cfg.rl.rewardClip),
      nextValue: done ? 0 : nextValue,
      done,
      t: this.time,
    });
  }

  _flushTransitions(done) {
    for (const a of this.agents) {
      if (a.pending) {
        this._finalizePending(a, a.pending, 0, done || !a.alive);
        a.pending = null;
      }
    }
  }

  _applyAction(agent, action) {
    const cfg = this.cfg;
    const sh = cfg.rewardShaping ?? 1;
    const rw = cfg.rewards;
    const move = action[0];
    const vert = action[1];
    const mode = action[2];
    const inter = action[3];
    const signal = action[4];
    const colony = this.colonies[agent.colony];
    const [dx, dz] = DIRS[move] || DIRS[0];

    // Walk / fly switch. Flying costs energy but is 4.6× faster.
    if (mode === 1) {
      if (agent.mode === 'walk' && agent.energy > 2) {
        agent.mode = 'fly';
        agent.y = Math.max(this.world.surfaceHeight(agent.x, agent.z), agent.y) + 0.12;
      }
      agent.intent.up = vert === 2 ? 1 : vert === 0 ? -1 : 0;
      agent.reward += rw.fly;
      agent.stats.flyTime += 1;
    } else {
      agent.intent.up = 0;
      if (agent.mode === 'fly' && agent.y <= this.world.surfaceForFlight(agent.x, agent.z) + 0.35) {
        agent.mode = 'walk';
        agent.y = this.world.surfaceHeight(agent.x, agent.z);
      }
    }
    agent.intent.x = dx;
    agent.intent.z = dz;

    this._behaviour(agent, 8, 0); // decay all weights
    let category = -1;

    // Contextual interaction: the environment decides what "use" means here.
    const fruit = this.world.fruitNear(agent.x, agent.z, cfg.agents.interactRange * 1.5);
    const atNest = Math.hypot(agent.x - colony.nest.x, agent.z - colony.nest.z) <= cfg.colony.territoryRadius;

    // Pheromone signals. Broadcasting costs energy; the reward is only paid
    // when the signal is informative (food nearby, danger nearby, or a recruit
    // call from the nest). Spamming scent is therefore a losing strategy.
    const nearFood = !!fruit;
    const signalCost = cfg.life.signalCost ?? 0.06;
    if (signal === 1) {
      this.world.deposit('trail', agent.x, agent.z, cfg.fields.trailDeposit, agent.colony);
      if (nearFood) agent.reward += rw.signal * sh;
      agent.energy -= signalCost;
    } else if (signal === 2) {
      this.world.deposit('alarm', agent.x, agent.z, cfg.fields.alarmDeposit);
      if (this.threatNear(agent, 2.2)) agent.reward += rw.signal * 1.5 * sh;
      agent.energy -= signalCost;
    } else if (signal === 3) {
      this.world.deposit('trail', agent.x, agent.z, cfg.fields.recruitDeposit, agent.colony);
      if (atNest) agent.reward += 0; // recruit calls are communication, not a payout
      agent.energy -= signalCost;
    }

    // Contextual interaction: the environment decides what "use" means here.
    if (inter === 1) {
      category = 0;
      this._eat(agent, fruit, sh, atNest);
    } else if (inter === 2) {
      category = 1;
      this._pick(agent, fruit, atNest, sh);
    } else if (inter === 3) {
      category = this._social(agent, fruit, atNest, sh);
    } else if (inter === 4) {
      category = this._construct(agent, fruit, atNest, sh);
    } else if (inter === 5) {
      category = 5;
      this._fight(agent, sh);
    }
    if (category >= 0) this._behaviour(agent, category, 0.045);
    if (agent.mode === 'fly' && agent.nestDist > 2.5) this._behaviour(agent, 4, 0.02);
  }

  _behaviour(agent, index, amount) {
    const b = agent.beh;
    for (let i = 0; i < 8; i++) b[i] *= 0.985;
    if (amount > 0) b[index] += amount;
  }

  _eat(agent, fruit, sh, atNest = false) {
    const cfg = this.cfg;
    const maxE = cfg.life.energyMax;
    if (agent.energy >= maxE - 0.5) return;
    let mass = 0;
    let quality = 1;
    let fromStock = false;
    const colony = this.colonies[agent.colony];
    if (fruit && fruit.mass > 0.03) {
      const take = Math.min(0.24, fruit.mass);
      const res = this.world.eatFruit(fruit, take);
      mass = res.mass;
      quality = res.quality;
      if (fruit.mold > 0.7) agent.health -= 0.3;
    } else if (agent.carrying?.type === 'fruit') {
      mass = Math.min(0.2, agent.carrying.amount);
      agent.carrying.amount -= mass;
      if (agent.carrying.amount <= 0.02) agent.carrying = null;
      quality = 0.9;
    } else if (atNest && agent.energy < 55 && colony.stock.fruit > 0.15) {
      // communal larder: only hungry flies draw on it. Fed flies must forage,
      // which prevents a tragedy-of-the-commons collapse.
      mass = Math.min(0.22, colony.stock.fruit);
      colony.stock.fruit -= mass;
      quality = 0.8;
      fromStock = true;
    } else {
      return;
    }
    const potential = mass * cfg.life.eatRate * quality * traitEffects(agent.traits).eat;
    const before = agent.energy;
    agent.energy = Math.min(maxE, before + potential);
    const gain = agent.energy - before;
    if (gain <= 0) return;
    const hungryMul = 1 + 1.8 * (1 - before / maxE);
    agent.reward += gain * cfg.rewards.eat * hungryMul * sh;
    agent.stats.food += mass;
    if (!fromStock) this.colonies[agent.colony].foodGathered += mass;
  }

  _pick(agent, fruit, atNest, sh) {
    const cfg = this.cfg;
    const colony = this.colonies[agent.colony];
    if (agent.carrying) {
      if (atNest) {
        const type = agent.carrying.type;
        const amount = agent.carrying.amount;
        const source = agent.carrying.source || 'world';
        const cap = cfg.colony.storageCap;
        const before = colony.stock[type] ?? 0;
        const after = Math.min(cap, before + amount);
        const added = after - before;
        colony.stock[type] = after;
        agent.carrying = null;
        let r = cfg.rewards.deposit * sh * (amount > 0 ? added / amount : 0);
        if (source === 'stock') r *= 0.08; // do not farm the larder
        if (type === 'fruit') {
          if (!this.flags.brood) r *= 0.4;
          colony.foodDelivered = (colony.foodDelivered || 0) + added;
        }
        if (type === 'material' && !this.flags.building) r *= 0.3;
        agent.reward += r;
        return 1;
      }
      if (agent.carrying.type === 'yeast' && fruit) {
        const applied = this.world.plantYeast(fruit, 0.4 * agent.carrying.amount);
        agent.carrying = null;
        agent.reward += cfg.rewards.build * 0.5 * sh * (applied > 0 ? 1 : 0.1);
        return 6;
      }
      // drop it where we stand — no pay, but it frees the mouthparts
      agent.carrying = null;
      return -1;
    }
    if (fruit && fruit.mass > 0.1) {
      const amount = Math.min(cfg.life.pickAmount, fruit.mass);
      this.world.eatFruit(fruit, amount);
      agent.carrying = { type: 'fruit', amount, source: 'world' };
      agent.reward += cfg.rewards.pick * sh;
    } else if (atNest && this.flags.farming && colony.stock.yeast >= 1.2 && this.world.fruitNear(agent.x, agent.z, 4.0)) {
      colony.stock.yeast -= 0.6;
      agent.carrying = { type: 'yeast', amount: 0.6, source: 'stock' };
      agent.reward += cfg.rewards.pick * 0.4 * sh;
    } else if (this.world.materialAt(agent.x, agent.z) > 0.15) {
      const got = this.world.takeMaterial(agent.x, agent.z, 1.0);
      if (got > 0.1) {
        agent.carrying = { type: 'material', amount: got, source: 'world' };
        agent.reward += cfg.rewards.pick * (this.flags.building ? 0.55 : 0.12) * sh;
      }
    } else if (atNest && colony.stock.water >= 2) {
      colony.stock.water -= 1;
      agent.carrying = { type: 'water', amount: 1, source: 'stock' };
    }
  }

  _social(agent, fruit, atNest, sh) {
    const cfg = this.cfg;
    const colony = this.colonies[agent.colony];
    // 1) mate
    if (agent.sex === 'female' && agent.energy > cfg.life.maturityEnergy && agent.mateCd <= 0) {
      const broodLoad = colony.eggs + colony.larvae;
      const onFruit = fruit || this.world.fruitNear(agent.x, agent.z, 2.5);
      const canBreed = colony.pop < (cfg.colony.softCap ?? 64) && (
        colony.stock.fruit >= 2 + broodLoad * 0.25
        || (onFruit && onFruit.mass > 0.8 && broodLoad < cfg.life.maxBrood * 0.3));
      if (canBreed) {
        const mate = this.nearestMate(agent, 1.6);
        if (mate) {
          const cost = eggEnergy(cfg, agent.traits) + cfg.life.mateCost;
          if (agent.energy > cost + 8) {
            agent.energy -= cost;
            mate.energy -= cfg.life.mateCost;
            mate.mateCd = 14;
            agent.mateCd = 18;
            this._layEgg(colony, agent, mate);
            agent.reward += (cfg.rewards.mate + cfg.rewards.egg) * sh;
            mate.reward += cfg.rewards.mate * 0.5 * sh;
            agent.stats.eggs++;
            return 2;
          }
        }
      }
    }
    // 2) feed brood
    if (agent.carrying?.type === 'fruit') {
      const larva = this.nearestBrood(agent, 2.0);
      if (larva) {
        const give = Math.min(0.55, agent.carrying.amount);
        agent.carrying.amount -= give;
        larva.food = (larva.food || 0) + give;
        larva.starve = 0;
        if (agent.carrying.amount <= 0.03) agent.carrying = null;
        agent.reward += cfg.rewards.feed * sh;
        agent.stats.fed += give;
        return 2;
      }
    }
    // 3) nurse: deposit near the nursery / brood pile
    if (atNest && agent.carrying?.type === 'fruit') {
      colony.stock.fruit = Math.min(cfg.colony.storageCap, colony.stock.fruit + agent.carrying.amount);
      agent.carrying = null;
      agent.reward += cfg.rewards.deposit * sh;
      return 3;
    }
    return -1;
  }

  _construct(agent, fruit, atNest, sh) {
    const cfg = this.cfg;
    const colony = this.colonies[agent.colony];
    if (agent.carrying?.type === 'fruit') {
      colony.stock.fruit = Math.min(cfg.colony.storageCap, colony.stock.fruit + agent.carrying.amount);
      agent.carrying = null;
      agent.reward += cfg.rewards.deposit * sh;
      return 1;
    }
    if (agent.carrying?.type === 'yeast') {
      if (fruit) {
        const applied = this.world.plantYeast(fruit, 0.4 * agent.carrying.amount);
        agent.carrying = null;
        agent.reward += cfg.rewards.build * 0.8 * sh * (applied > 0 ? 1 : 0.2);
        return 6;
      }
      // no fruit here: put it back
      colony.stock.yeast += agent.carrying.amount;
      agent.carrying = null;
      return -1;
    }
    if (agent.carrying?.type === 'water') {
      colony.stock.water = Math.min(cfg.colony.storageCap, colony.stock.water + agent.carrying.amount);
      agent.carrying = null;
      agent.reward += cfg.rewards.deposit * sh;
      return 3;
    }
    if (agent.carrying?.type === 'material') {
      if (atNest && this.flags.building) {
        const built = this._buildStructure(colony, agent);
        if (built) {
          agent.carrying = null;
          agent.reward += cfg.rewards.build * sh;
          agent.stats.built++;
          return 3;
        }
      }
      const amount = agent.carrying.amount;
      const before = colony.stock.material;
      const after = Math.min(cfg.colony.storageCap, before + amount);
      colony.stock.material = after;
      agent.carrying = null;
      agent.reward += cfg.rewards.deposit * 0.5 * sh * (amount ? (after - before) / amount : 0);
      return 1;
    }
    // no cargo: research when the colony has food to spare
    if (atNest && this.flags.tech && colony.stock.fruit >= cfg.colony.researchFruitCost) {
      colony.stock.fruit -= cfg.colony.researchFruitCost;
      colony.rp += cfg.colony.researchActionRP * (0.7 + agent.traits.efficiency * 0.6);
      agent.reward += 0.08 * sh;
      return 7;
    }
    return -1;
  }

  _fight(agent, sh) {
    const cfg = this.cfg;
    const pred = this.nearestPredator(agent.x, agent.z, 1.4);
    if (pred) {
      const dmg = 6 * traitEffects(agent.traits).attack;
      pred.hp -= dmg;
      agent.reward += cfg.rewards.attack * sh;
      this.world.deposit('alarm', agent.x, agent.z, cfg.fields.alarmDeposit);
      if (pred.hp <= 0) {
        pred.dead = true;
        agent.reward += cfg.rewards.kill * sh;
        agent.stats.kills++;
        this.colonies[agent.colony].kills++;
        this.events.push('predator', `A ${pred.kind} was killed by ${agent.colony === 'A' ? 'the Hive' : 'the Ember Comb'}.`, {
          t: this.time, day: this.day, colony: agent.colony,
        });
      }
      return;
    }
    const enemy = this.nearestEnemy(agent, 1.3);
    if (enemy) {
      enemy.health -= 9 * traitEffects(agent.traits).attack;
      enemy.injury = Math.min(100, enemy.injury + 4);
      agent.reward += cfg.rewards.attack * sh;
      this.colonies[agent.colony].relation = clamp(this.colonies[agent.colony].relation - 0.012, -1, 1);
      this.colonies[enemy.colony].relation = clamp(this.colonies[enemy.colony].relation - 0.02, -1, 1);
      this.events.first('war', 'war', 'First blood: a raid between the colonies.', { t: this.time, day: this.day, colony: agent.colony });
      if (enemy.carrying?.type === 'fruit') {
        this.world.deposit('trail', enemy.x, enemy.z, 1.0, agent.colony);
        enemy.carrying = null;
      }
      if (enemy.health <= 0) this._killAgent(enemy, 'raid');
    }
  }

  _layEgg(colony, mother, father) {
    if (!this.flags.brood) return null;
    if (colony.broods.length >= this.cfg.life.maxBrood) return null;
    let fx = mother.x;
    let fz = mother.z;
    const fruit = this.world.fruitNear(mother.x, mother.z, 3.2);
    if (fruit) { fx = fruit.x + (this.rng() - 0.5) * 0.4; fz = fruit.z + (this.rng() - 0.5) * 0.4; }
    else { fx = colony.nest.x + (this.rng() - 0.5) * 2; fz = colony.nest.z + (this.rng() - 0.5) * 2; }
    const egg = {
      id: this.nextBroodId++,
      colony: colony.key,
      stage: 'egg',
      x: fx, z: fz, y: this.world.surfaceHeight(fx, fz) + 0.05,
      timer: 0,
      stageLengths: stageDayLengths(this.cfg, this.world.temp),
      traits: traitsFromParents(mother.traits, father.traits, this.rng, 0.35, 0.12),
      gen: Math.max(mother.generation, father.generation) + 1,
      parents: [mother.id, father.id],
      sex: this.rng() < this.cfg.life.sexRatio ? 'female' : 'male',
      starve: 0,
      food: 0,
      parasitized: false,
      alive: true,
    };
    colony.broods.push(egg);
    colony.births++;
    this.events.first('firstEgg', 'brood', 'The first egg is laid on a fermenting fruit.', { t: this.time, day: this.day, colony: colony.key });
    return egg;
  }

  // ------------------------------------------------------------------- agents --

  _updateAgents(dt) {
    const cfg = this.cfg;
    const dayFrac = dt / cfg.climate.dayLength;
    const dead = [];
    for (const a of this.agents) {
      if (!a.alive) continue;
      a.age += dayFrac;
      a.mateCd = Math.max(0, a.mateCd - dt);
      // Innate mating drive: a well-fed female near a male will mate on her own.
      // The learned action raises the attempt radius and is rewarded, but the
      // colony would never bootstrap if reproduction needed a 1-in-6 random
      // action in the first generation. Documented in PLAN.md as a fallback.
      const softCap = cfg.colony.softCap ?? 64;
      const breedRoom = Math.max(0, 1 - this.colonies[a.colony].pop / softCap);
      if (this.flags.brood && a.sex === 'female' && a.mateCd <= 0 && a.energy > 45 && this.rng() < dt * 0.03 * breedRoom) {
        const colony = this.colonies[a.colony];
        const broodLoad = colony.eggs + colony.larvae;
        // A well-fed female standing on a piece of fruit can lay on it even
        // when the communal larder is momentarily empty. Without this the
        // colony stops breeding the moment stores dip below the (rather
        // arbitrary) larder threshold, and every founder cohort ages out
        // together.
        const onFruit = this.world.fruitNear(a.x, a.z, 2.5);
        const canBreed = colony.stock.fruit >= 2 + broodLoad * 0.25
          || (onFruit && onFruit.mass > 0.8 && broodLoad < cfg.life.maxBrood * 0.3);
        if (!canBreed) continue;
        const mate = this.nearestMate(a, 1.3);
        if (mate && mate.energy > 28) {
          const cost = eggEnergy(cfg, a.traits) + cfg.life.mateCost * 0.5;
          if (a.energy > cost + 6) {
            a.energy -= cost;
            mate.energy -= cfg.life.mateCost * 0.5;
            a.mateCd = 22;
            mate.mateCd = 16;
            this._layEgg(this.colonies[a.colony], a, mate);
            a.reward += (cfg.rewards.mate + cfg.rewards.egg) * 0.35 * (cfg.rewardShaping ?? 1);
            mate.reward += cfg.rewards.mate * 0.2;
          }
        }
      }
      const zone = this.world.zoneClimate(a.x, a.z);
      const drain = energyDrain(cfg, a, { temp: zone.temp, humidity: zone.humidity });
      a.energy -= drain * dt;
      if (a.energy <= 0) {
        a.energy = 0;
        a.health -= 3.2 * dt;
        a.reward += cfg.rewards.starving * dt;
      } else {
        a.reward += cfg.rewards.alive * dt;
      }
      if (a.energy < 65) a.reward -= cfg.rewards.hunger * (65 - a.energy) * dt;
      const eff = traitEffects(a.traits);
      // Refuge: at the nest, a starving fly can always find a trace of fermenting
      // juice. It caps at 20 energy and pays no reward, so it prevents extinction
      // without making "do nothing" a winning strategy.
      const cNest = this.colonies[a.colony];
      if (a.energy < 20 && Math.hypot(a.x - cNest.nest.x, a.z - cNest.nest.z) < cfg.colony.territoryRadius) {
        a.energy = Math.min(20, a.energy + 0.2 * dt);
      }      if (a.energy > 55 && a.health < 100) a.health = Math.min(100, a.health + 0.45 * dt);
      if (a.disease > 0) {
        a.disease = Math.max(0, a.disease - dt * 0.02);
        a.health -= 0.3 * dt;
      } else if (this.rng() < diseaseRisk(cfg, zone, 0.2) * dt * 60) {
        a.disease = 30 + this.rng() * 40;
        this.events.first(`disease-${a.colony}`, 'disaster', 'A fungal infection appears in the colony.', { t: this.time, day: this.day, colony: a.colony });
      }
      if (a.injury > 0) a.injury = Math.max(0, a.injury - dt * 0.6);
      if (a.y < 0.02) a.y = this.world.surfaceHeight(a.x, a.z);

      // decision clock
      a.decClock += dt;
      a.interval = a.lite ? 1 / cfg.agents.liteDecisionHz : 1 / cfg.agents.decisionHz;
      let guard = 0;
      if (!a.manual) {
        while (a.decClock >= a.interval && a.alive && guard++ < 6) {
          a.decClock -= a.interval;
          const prev = a.pending;
          const prevReward = a.reward;
          a.reward = 0;
          const out = this._decide(a);
          if (prev) this._finalizePending(a, prev, out.value, false, prevReward);
          a.pending = { obs: a.obs, action: Uint8Array.from(a.action), logp: out.logp, value: out.value };
          this.decisions++;
        }
        this._hungerReflex(a);
        this._move(a, dt);
      } else {
        a.decClock = Math.min(a.decClock, a.interval);
      }
      a.flightShare = a.flightShare * 0.985 + (a.mode === 'fly' ? 0.015 : 0);
      if (a.age >= a.lifespan || a.health <= 0) dead.push(a);
      else if (a.mode === 'fly' && a.energy <= 12) {
        a.mode = 'walk';
        a.y = this.world.surfaceHeight(a.x, a.z);
      }
      // hard world bounds
      a.x = clamp(a.x, 0.6, this.world.size - 0.6);
      a.z = clamp(a.z, 0.6, this.world.size - 0.6);
      a.y = clamp(a.y, 0, cfg.world.ceiling);
      // keep injuries / health consistent
      a.health = clamp(a.health, 0, 100);
    }
    for (const a of dead) this._killAgent(a, a.age >= a.lifespan ? 'old age' : a.health <= 0 ? 'sickness' : 'starvation');
    if (dead.length) this.agents = this.agents.filter((a) => a.alive);
  }

  /**
   * Innate survival reflex. A fly below the hunger threshold ignores the
   * learned policy just long enough to walk toward the nearest smellable
   * fruit; if it reaches one it takes a reflexive bite. Deliberately local and
   * only active when the fly is already starving, so it does not replace the
   * learned foraging policy. It prevents the failure mode where a colony
   * huddles at the nest and starves beside an orchard full of fruit.
   */
  _hungerReflex(agent) {
    const cfg = this.cfg;
    if (agent.manual) return;
    const threshold = cfg.agents.forageReflexEnergy ?? 34;
    if (agent.energy >= threshold) return;
    // A starving carrier eats from its own load before it collapses on the
    // way home. This is a reflex, not a rewarded action, so it does not teach
    // the policy to farm its cargo.
    if (agent.carrying?.type === 'fruit' && agent.carrying.amount > 0.02) {
      const take = Math.min(0.16, agent.carrying.amount);
      agent.carrying.amount -= take;
      if (agent.carrying.amount <= 0.02) agent.carrying = null;
      agent.energy = Math.min(cfg.life.energyMax, agent.energy + take * cfg.life.eatRate * 0.9);
      return;
    }
    if (agent.carrying) return;
    const range = cfg.agents.forageReflexRange ?? 13;
    const fruit = this.world.fruitNear(agent.x, agent.z, range);
    if (!fruit) return;
    const dx = fruit.x - agent.x;
    const dz = fruit.z - agent.z;
    const d = Math.hypot(dx, dz) + 1e-6;
    if (d <= cfg.agents.interactRange) {
      this._eat(agent, fruit, cfg.rewardShaping ?? 1, false);
      agent.intent.x = 0;
      agent.intent.z = 0;
      return;
    }
    agent.intent.x = dx / d;
    agent.intent.z = dz / d;
    // Running on fumes: walking is the only way to arrive alive.
    if (agent.mode === 'fly' && agent.energy < threshold * 0.35) {
      agent.mode = 'walk';
      agent.y = this.world.surfaceHeight(agent.x, agent.z);
    }
  }

  _move(agent, dt) {
    const cfg = this.cfg;
    const colony = this.colonies[agent.colony];
    const prevDist = Math.hypot(agent.x - colony.nest.x, agent.z - colony.nest.z);
    const speedMul = agent.injury > 0 ? 0.7 : 1;
    const airborne = agent.mode === 'fly';
    const speed = this.mover.speedFor(agent, traitEffects(agent.traits)) * speedMul;
    const ix = agent.intent.x;
    const iz = agent.intent.z;
    if (ix || iz) {
      const nx = agent.x + ix * speed * dt;
      const nz = agent.z + iz * speed * dt;
      if (!this._blockedByWall(agent, nx, nz)) {
        agent.x = nx;
        agent.z = nz;
      }
      this.mover.turnToward(agent, ix, iz, dt);
      agent.stats.dist += speed * dt;
    }
    // Shaping: carrying something toward the nest is worth a little, so the
    // pick → carry → store loop is discoverable. It fades with the curriculum.
    if (agent.carrying && (ix !== 0 || iz !== 0)) {
      const nd = Math.hypot(agent.x - colony.nest.x, agent.z - colony.nest.z);
      const closed = prevDist - nd;
      if (closed > 0) agent.reward += closed * (this.flags.brood ? 1.5 : 0.35) * (cfg.rewardShaping ?? 1);
    }
    const surf = this.world.surfaceForFlight(agent.x, agent.z);
    if (airborne) {
      agent.y += (agent.intent.up || 0) * cfg.agents.climbSpeed * dt;
      if (agent.intent.up < 0 && agent.y <= surf + 0.06) {
        agent.mode = 'walk';
        agent.y = this.world.surfaceHeight(agent.x, agent.z);
      }
      if (agent.y < surf + 0.02) agent.y = surf + 0.02;
      if (agent.y > cfg.world.ceiling) agent.y = cfg.world.ceiling;
    } else {
      agent.y = this.world.surfaceHeight(agent.x, agent.z);
    }
    this.mover.updatePhases(agent, dt);
  }

  _blockedByWall(agent, x, z) {
    for (const key of Object.keys(this.colonies)) {
      if (key === agent.colony) continue;
      for (const s of this.colonies[key].structures) {
        if (s.type !== 'wall') continue;
        if (Math.hypot(s.x - x, s.z - z) < 0.45) return true;
      }
    }
    return false;
  }

  _killAgent(agent, cause) {
    if (!agent.alive) return;
    agent.alive = false;
    agent.deadAt = this.time;
    agent.causeOfDeath = cause;
    if (agent.pending) {
      const r = agent.reward + this.cfg.rewards.death;
      this._finalizePending(agent, agent.pending, 0, true, r);
      agent.pending = null;
      agent.reward = 0;
    }
    const colony = this.colonies[agent.colony];
    if (colony) {
      colony.deaths++;
      if (cause === 'raid' || cause === 'predator' || cause === 'wasp') {
        this.world.deposit('alarm', agent.x, agent.z, this.cfg.fields.alarmDeposit);
        colony.threat = 1;
      }
    }
    if (agent.carrying) {
      this.world.deposit('food', agent.x, agent.z, 0.5);
      agent.carrying = null;
    }
    if (this.agents.length <= 40) {
      this.events.push('death', `A fly died of ${cause}.`, { t: this.time, day: this.day, colony: agent.colony });
    }
  }

  // -------------------------------------------------------------------- brood --

  _updateBrood(dt) {
    const cfg = this.cfg;
    const dayFrac = dt / cfg.climate.dayLength;
    for (const key of Object.keys(this.colonies)) {
      const colony = this.colonies[key];
      const lengths = stageDayLengths(cfg, this.world.temp);
      const nursery = colony.structureCount.nursery;
      const broodAlive = [];
      for (const b of colony.broods) {
        if (!b.alive) continue;
        b.stageLengths = lengths;
        b.timer += dayFrac;
        if (b.stage === 'egg') {
          if (b.timer >= lengths.egg) {
            const p = broodSurvival('egg', cfg, { nursery, humidity: this.world.humidity, temp: this.world.temp });
            if (this.rng() < p) {
              b.stage = 'larva';
              b.timer = 0;
              this.events.first('firstLarva', 'brood', 'The first maggot hatches.', { t: this.time, day: this.day, colony: key });
            } else {
              b.alive = false;
              colony.deaths++;
            }
          }
        } else if (b.stage === 'larva') {
          // wasp parasitism plays out at pupation
          if (b.parasitized) {
            b.parasiteTimer = (b.parasiteTimer || 0) + dt;
            if (b.parasiteTimer > 18) {
              b.alive = false;
              colony.deaths++;
              this._spawnWasp(b.x, b.z);
              this.events.first('waspBirth', 'predator', 'A parasitoid wasp emerged from a larva.', { t: this.time, day: this.day, colony: key });
              continue;
            }
          }
          // eat: carried food first, then stored fruit, then any fruit nearby
          let need = cfg.life.larvaFoodRate * dt;
          if (b.food > 0) {
            const take = Math.min(b.food, need);
            b.food -= take;
            need -= take;
          }
          if (need > 0.0001 && colony.stock.fruit > 0) {
            const take = Math.min(colony.stock.fruit, need * 2.2);
            colony.stock.fruit -= take;
            colony.foodConsumed += take;
            need -= take / 2.2;
          }
          if (need > 0.0001) {
            const fruit = this.world.fruitNear(b.x, b.z, 0.8);
            if (fruit) {
              const res = this.world.eatFruit(fruit, need * 1.6, true);
              need -= res.mass / 1.6;
            }
          }
          if (need > 0.0001) b.starve += dt;
          else b.starve = Math.max(0, b.starve - dt * 2);
          if (b.starve > cfg.life.larvaStarveSeconds) {
            b.alive = false;
            colony.deaths++;
            continue;
          }
          if (b.timer >= lengths.larva) {
            const p = broodSurvival('larva', cfg, {
              nursery,
              humidity: this.world.humidity,
              temp: this.world.temp,
              techBrood: !!colony.tech.broodcare,
            });
            if (this.rng() < p) {
              b.stage = 'pupa';
              b.timer = 0;
            } else {
              b.alive = false;
              colony.deaths++;
            }
          }
        } else if (b.stage === 'pupa') {
          if (b.timer >= lengths.pupa) {
            const p = broodSurvival('pupa', cfg, { nursery, humidity: this.world.humidity, temp: this.world.temp });
            if (this.rng() < p) {
              b.alive = false;
              this._emergeAdult(colony, b);
            } else {
              b.alive = false;
              colony.deaths++;
            }
          }
        }
        if (b.alive) broodAlive.push(b);
      }
      colony.broods = broodAlive;
    }
  }

  _emergeAdult(colony, b) {
    if (this.agents.length >= this.cfg.agents.maxAgents) return;
    const a = this._spawnAdult(colony, b.x, b.z, {
      traits: b.traits,
      gen: b.gen,
      energy: 55 + this.rng() * 20,
      sex: b.sex,
      parents: b.parents,
    });
    if (a) {
      a.age = 0;
      this.events.first('firstAdult', 'milestone', 'The first fly of the next generation emerges.', { t: this.time, day: this.day, colony: colony.key });
    }
  }

  // ----------------------------------------------------------------- colonies --

  _updateColonies(dt) {
    const cfg = this.cfg;
    const dayFrac = dt / cfg.climate.dayLength;
    for (const key of Object.keys(this.colonies)) {
      const c = this.colonies[key];
      const techFerment = c.tech.fermentation ? 0.55 : 1;
      const storageBonus = 1 - Math.min(0.35, c.structureCount.storage * 0.08);
      const spoil = cfg.colony.spoilagePerDay * dayFrac * techFerment * storageBonus;
      c.stock.fruit = Math.max(0, c.stock.fruit * (1 - spoil));
      c.stock.yeast = Math.max(0, c.stock.yeast * (1 - spoil * 0.6));
      c.stock.water = Math.max(0, c.stock.water * (1 - spoil * 0.4));
      c.threat = Math.max(0, c.threat - dt * 0.05);
      // passive research: every fed adult contributes a little learning
      if (this.flags.tech) {
        c.rp += cfg.colony.researchPassive * c.adults * dt * (c.tech.fermentation ? 1.15 : 1);
      }
      // farm structures seed nearby fruit with yeast
      if (this.flags.farming) {
        for (const s of c.structures) {
          if (s.type !== 'farm') continue;
          const fruit = this.world.fruitNear(s.x, s.z, 3.2);
          if (fruit) this.world.plantYeast(fruit, (c.tech.farming ? 0.006 : 0.0035) * dt);
        }
      }
      // relationship drifts back to wary neutrality
      const target = this.flags.rival ? 0.12 : 0;
      c.relation += (target - c.relation) * Math.min(1, dt * 0.01);
      // trade when two colonies meet and both are carrying food
      if (this.flags.trade) this._tryTrade(c);
      // coordinator
      c.coordClock += dt;
      if (c.coordClock >= cfg.coordinator.intervalSeconds) {
        c.coordClock -= cfg.coordinator.intervalSeconds;
        if (c.coordPrev) {
          const growth = (c.score - c.coordPrev.score) / 12 + (c.pop - c.coordPrev.pop) * 0.12 + (c.rp - c.coordPrev.rp) * 0.02;
          this.coordTransitions.push({
            obs: c.coordPrev.obs,
            mu: c.coordPrev.mu,
            sampled: c.coordPrev.sampled,
            reward: clamp(growth, -5, 5),
          });
        }
        const obs = coordinatorObs(this, c, new Float32Array(COORD_OBS_DIM));
        const out = this.coordinator.act(obs, this.deterministic);
        c.priorities = out.priorities;
        c.coordPrev = { obs, mu: out.mu, sampled: Float32Array.from(out.priorities), score: c.score, pop: c.pop, rp: c.rp };
      }
      if (this.flags.tech) this._checkTech(c);
      this._updateColonyCounts(c);
      c.prevScore = c.score;
      c.score = this._score(c);
      // shared colony reward at 1 Hz: everybody feels the colony's growth
      c.teamClock = (c.teamClock || 0) + dt;
      if (c.teamClock >= 1) {
        c.teamClock = 0;
        const delta = c.score - (c.teamScore ?? c.score);
        c.teamScore = c.score;
        if (delta > 0 && c.adults > 0) {
          const share = Math.min(0.2, cfg.rewards.team * delta * 0.5 * (cfg.rewardShaping ?? 1));
          for (const a of this.agents) if (a.alive && a.colony === c.key) a.reward += share;
        }
      }
      // Famine is a real shortage: no stores *and* nothing left to forage.
      // Reporting "the stores are empty" while the orchard is full sent the
      // player chasing a problem that did not exist.
      if (c.stock.fruit <= 0.05 && c.pop > 8 && this.world.fruit.length < 4) {
        this.events.first(`famine-${c.key}-${this.generation}`, 'famine', 'The stores are empty — famine in the colony.', {
          t: this.time, day: this.day, colony: c.key,
        });
      }
    }
  }

  _tryTrade(a) {
    if (!this.flags.rival) return;
    if (this.time < (this.tradeClock || 0)) return;
    this.tradeClock = this.time + 2;
    const b = this.colonies[a.key === 'A' ? 'B' : 'A'];
    if (!b) return;
    if (a.relation < 0.25) return;
    if (Math.abs(a.stock.fruit - b.stock.fruit) < 4) return;
    for (const fly of this.agents) {
      if (fly.colony !== a.key || fly.carrying?.type !== 'fruit') continue;
      const mate = this.agents.find((x) => x.colony === b.key && x.carrying?.type === 'fruit' && Math.hypot(x.x - fly.x, x.z - fly.z) < 1.0);
      if (!mate) continue;
      const value = (fly.carrying.amount + mate.carrying.amount) * (a.tech.diplomacy ? 0.6 : 0.35);
      a.stock.fruit = Math.min(this.cfg.colony.storageCap, a.stock.fruit + value);
      b.stock.fruit = Math.min(this.cfg.colony.storageCap, b.stock.fruit + value);
      a.relation = clamp(a.relation + 0.02, -1, 1);
      b.relation = clamp(b.relation + 0.02, -1, 1);
      fly.carrying = null;
      mate.carrying = null;
      for (const f of [fly, mate]) f.reward += this.cfg.rewards.mate * 0.6;
      this.events.first('firstTrade', 'trade', 'First trade: fruit crosses the border between colonies.', { t: this.time, day: this.day, colony: a.key });
      return;
    }
  }

  _checkTech(c) {
    if (!this.flags.tech) return;
    const tech = this.cfg.colony.tech;
    const pr = this.cfg.coordinator.priorities;
    let bestKey = null;
    let bestScore = -1;
    for (const [k, def] of Object.entries(tech)) {
      if (c.tech[k]) continue;
      if (c.rp < def.cost) continue;
      const pi = pr.indexOf(TECH_PRIORITY[k]);
      const s = (pi >= 0 ? c.priorities[pi] : 0.2) + c.rp / (def.cost * 4);
      if (s > bestScore) { bestScore = s; bestKey = k; }
    }
    if (!bestKey) return;
    c.rp -= tech[bestKey].cost;
    c.tech[bestKey] = true;
    this.events.first(`tech-${c.key}-${bestKey}`, 'tech', `${tech[bestKey].label} unlocked — ${tech[bestKey].effect}.`, {
      t: this.time, day: this.day, colony: c.key,
    });
  }

  _buildStructure(c, agent) {
    const cfg = this.cfg;
    const cost = cfg.colony.structureMaterial;
    if (c.stock.material + 0.99 < cost && agent.carrying) {
      // fold the carried material into the local pile first
      c.stock.material += agent.carrying.amount;
    }
    if (c.stock.material < cost) return false;
    const types = ['nursery', 'storage', 'wall', 'farm'];
    let type = 'nursery';
    if (c.structureCount.nursery < 3 && c.larvae >= 4) type = 'nursery';
    else if (c.structureCount.storage < 3 && c.stock.fruit > 30) type = 'storage';
    else if (this.flags.farming && c.structureCount.farm < 3 && c.tech.farming) type = 'farm';
    else if (c.structureCount.wall < 6 && c.threat > 0.15) type = 'wall';
    else type = types[(this.rng() * 3) | 0];
    if (c.structureCount[type] >= cfg.colony.maxStructuresPerType) type = 'wall';
    if (c.structureCount[type] >= cfg.colony.maxStructuresPerType) return false;
    // find a free spot inside the territory
    let x = c.nest.x;
    let z = c.nest.z;
    for (let tries = 0; tries < 12; tries++) {
      const ang = this.rng() * Math.PI * 2;
      const r = 1.4 + this.rng() * 2.6;
      const tx = c.nest.x + Math.cos(ang) * r;
      const tz = c.nest.z + Math.sin(ang) * r;
      if (this.world.zoneAt(tx, tz).id === 'open') continue;
      if (c.structures.some((s) => Math.hypot(s.x - tx, s.z - tz) < 0.7)) continue;
      x = tx; z = tz;
      break;
    }
    c.stock.material -= cost;
    const s = { type, x, z, y: this.world.surfaceHeight(x, z), built: this.time, by: agent.id, colony: c.key };
    c.structures.push(s);
    c.structureCount[type]++;
    const firstKey = `first-${type}-${c.key}`;
    this.events.first(firstKey, 'structure', `${STRUCTURE_LABEL[type][0].toUpperCase() + STRUCTURE_LABEL[type].slice(1)} built by the colony.`, {
      t: this.time, day: this.day, colony: c.key,
    });
    return true;
  }

  _updateColonyCounts(c) {
    let adults = 0;
    for (const a of this.agents) if (a.alive && a.colony === c.key) adults++;
    let eggs = 0, larvae = 0, pupae = 0;
    for (const b of c.broods) {
      if (!b.alive) continue;
      if (b.stage === 'egg') eggs++;
      else if (b.stage === 'larva') larvae++;
      else pupae++;
    }
    c.adults = adults;
    c.eggs = eggs;
    c.larvae = larvae;
    c.pupae = pupae;
    c.pop = adults + eggs + larvae + pupae;
    c.generation = Math.max(c.generation, this.generation);
  }

  _updateColonyCountsAll() {
    for (const key of Object.keys(this.colonies)) this._updateColonyCounts(this.colonies[key]);
  }

  _score(c) {
    const techs = Object.keys(c.tech).length;
    return Math.round(
      (c.pop * 2.2 + c.adults * 1.2 + c.stock.fruit * 0.16 + c.stock.material * 0.1 +
        c.structures.length * 2.2 + techs * 4 + c.rp * 0.06 + (c.foodGathered + c.foodDelivered) * 0.06 +
        c.births * 0.35 + c.kills * 2) * 10,
    ) / 10;
  }

  _syncColonyPolicies() {
    const base = this.policy.getGenome();
    for (const key of Object.keys(this.colonies)) {
      const c = this.colonies[key];
      const g = Float32Array.from(base);
      if (c.delta) for (let i = 0; i < g.length; i++) g[i] += c.delta[i];
      c.policy.setGenome(g);
    }
  }

  // ---------------------------------------------------------------- predators --

  _spawnPredators() {
    if (!this.flags.predators) return;
    const pc = this.cfg.predators;
    this._spawnPredator('spider', this.world.size * 0.7, this.world.size * 0.68);
    if (this.flags.rival) this._spawnPredator('frog', this.world.size * 0.2, this.world.size * 0.68);
    if (this.flags.wasps) this._spawnWasp(this.colonies.A.nest.x + 3, this.colonies.A.nest.z + 3);
  }

  _spawnPredator(kind, x, z) {
    const def = this.cfg.predators[kind];
    if (!def) return null;
    const p = {
      id: `p${this.predators.length + 1}`,
      kind, x, z, y: this.world.surfaceHeight(x, z) + 0.1,
      hp: def.hp, cooldown: 0, dead: false, respawnAt: 0,
      speed: def.speed, sight: def.sight, damage: def.damage,
    };
    this.predators.push(p);
    return p;
  }

  _spawnWasp(x, z) {
    if (!this.flags.wasps) return null;
    const p = this._spawnPredator('wasp', clamp(x, 1, this.world.size - 1), clamp(z, 1, this.world.size - 1));
    return p;
  }

  _updatePredators(dt) {
    if (!this.flags.predators) return;
    for (const p of this.predators) {
      if (p.dead) {
        if (!p.respawnAt) p.respawnAt = this.time + 45;
        if (this.time > p.respawnAt && this.predators.length < 6) {
          const zone = this.world.zoneAt(p.x, p.z);
          p.dead = false;
          p.hp = this.cfg.predators[p.kind]?.hp ?? 40;
          p.x = clamp(p.x + (this.rng() - 0.5) * 6, 1, this.world.size - 1);
          p.z = clamp(p.z + (this.rng() - 0.5) * 6, 1, this.world.size - 1);
          p.respawnAt = 0;
        }
        continue;
      }
      p.cooldown = Math.max(0, p.cooldown - dt);
      let target = null;
      if (p.kind === 'wasp') {
        target = this._nearestLarvaGlobal(p.x, p.z, p.sight);
      } else {
        target = this._nearestAdultTo(p.x, p.z, p.sight);
      }
      if (target) {
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const d = Math.hypot(dx, dz) || 1;
        let speed = p.speed;
        // masonry walls slow predators near a colony
        for (const key of Object.keys(this.colonies)) {
          const c = this.colonies[key];
          if (!c.structureCount.wall) continue;
          if (Math.hypot(target.x - c.nest.x, target.z - c.nest.z) < this.cfg.colony.territoryRadius) {
            speed *= c.tech.masonry ? 0.2 : 0.38;
            break;
          }
        }
        const reach = p.kind === 'wasp' ? 0.35 : 0.6;
        if (d > reach) {
          p.x += (dx / d) * speed * dt;
          p.z += (dz / d) * speed * dt;
          p.y = this.world.surfaceHeight(p.x, p.z) + 0.1;
        } else if (p.cooldown <= 0) {
          p.cooldown = this.cfg.predators[p.kind].cooldown;
          if (p.kind === 'wasp' && target.stage === 'larva') {
            target.parasitized = true;
            target.parasiteTimer = 0;
            this.colonies[target.colony].threat = 1;
            this.world.deposit('alarm', target.x, target.z, this.cfg.fields.alarmDeposit);
            this.events.first('firstWasp', 'predator', 'A parasitoid wasp found the nursery.', { t: this.time, day: this.day, colony: target.colony });
          } else if (target.stage === 'adult') {
            target.health -= p.damage;
            target.injury = Math.min(100, target.injury + 8);
            target.reward += this.cfg.rewards.injury;
            this.colonies[target.colony].threat = 1;
            this.world.deposit('alarm', target.x, target.z, this.cfg.fields.alarmDeposit);
            this.events.first(`pred-${p.kind}`, 'predator', `A ${p.kind} struck a fly.`, { t: this.time, day: this.day, colony: target.colony });
            if (target.health <= 0) this._killAgent(target, 'predator');
            // predators do not chase flies that fly away
            if (target.mode === 'fly' && target.y > 0.8) target = null;
          }
        }
      } else {
        // wander
        p.wander = (p.wander || 0) + dt;
        p.x = clamp(p.x + Math.cos(p.wander * 0.7) * p.speed * 0.3 * dt, 1, this.world.size - 1);
        p.z = clamp(p.z + Math.sin(p.wander * 0.5) * p.speed * 0.3 * dt, 1, this.world.size - 1);
        p.y = this.world.surfaceHeight(p.x, p.z) + 0.1;
      }
    }
  }

  _nearestLarvaGlobal(x, z, r) {
    let best = null;
    let bd = r;
    for (const key of Object.keys(this.colonies)) {
      for (const b of this.colonies[key].broods) {
        if (b.stage !== 'larva' || !b.alive) continue;
        const d = Math.hypot(b.x - x, b.z - z);
        if (d < bd) { bd = d; best = b; }
      }
    }
    return best;
  }

  _nearestAdultTo(x, z, r) {
    let best = null;
    let bd = r;
    for (const a of this.agents) {
      if (!a.alive || a.mode === 'fly' && a.y > 0.9) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  // ---------------------------------------------------------------- disasters --

  _updateDisasters(dt) {
    if (!this.flags.predators) return;
    if (this.time < this.nextDisasterAt) return;
    this.nextDisasterAt = this.time + 90 + this.rng() * 160;
    const roll = this.rng();
    if (roll < 0.22) {
      this.disaster = { type: 'drought', until: this.time + 35 };
      this.world.fruit.splice(0, Math.floor(this.world.fruit.length * 0.35));
      this.events.push('disaster', 'Drought: a third of the fruit shrivels.', { t: this.time, day: this.day, colony: 'A' });
    } else if (roll < 0.45) {
      this.disaster = { type: 'rain', until: this.time + 40 };
      this.world.humidity = 0.95;
      for (const f of this.world.fruit) f.mold = Math.min(1, f.mold + 0.25);
      this.events.push('disaster', 'Rain: humidity spikes, mould blooms.', { t: this.time, day: this.day, colony: 'A' });
    } else if (roll < 0.65) {
      const c = this.colonies.A;
      const ang = this.rng() * Math.PI * 2;
      const x = c.nest.x + Math.cos(ang) * this.cfg.colony.territoryRadius;
      const z = c.nest.z + Math.sin(ang) * this.cfg.colony.territoryRadius;
      let killed = 0;
      for (const a of this.agents) {
        if (a.alive && Math.hypot(a.x - x, a.z - z) < 1.4) { a.health -= 70; killed++; }
      }
      this.events.push('disaster', `A human swats the colony — ${killed} flies hit.`, { t: this.time, day: this.day, colony: 'A' });
    } else if (roll < 0.82) {
      this.disaster = { type: 'insecticide', until: this.time + 25 };
      let killed = 0;
      for (const a of this.agents) {
        if (a.alive && this.rng() < 0.18) { a.health -= 60; killed++; }
      }
      this.events.push('disaster', `Insecticide spray — ${killed} flies caught in the mist.`, { t: this.time, day: this.day, colony: 'A' });
    } else {
      this.disaster = { type: 'wasp', until: this.time + 40 };
      this._spawnWasp(this.colonies.A.nest.x + 2, this.colonies.A.nest.z + 2);
      this.events.push('disaster', 'A parasitoid wasp patrols the compost.', { t: this.time, day: this.day, colony: 'A' });
    }
  }

  // ------------------------------------------------------------------- roles --

  /** Battle mode: give colony A a saved champion's evolved genome delta. */
  applyChampion(index = 0) {
    const h = this.hall[index];
    if (!h || !h.delta) return null;
    this.colonies.A.delta = Float32Array.from(h.delta);
    this._syncColonyPolicies();
    this.events.push('milestone', `Champion genome from generation ${h.generation} takes the field.`, {
      t: this.time, day: this.day, colony: 'A',
    });
    return h;
  }

  detectRoles() {
    const res = detectRoles(this.agents, this.roleRng, 6, 8, this.world.size);
    this.roleState = res;
    const labels = res.labels.slice(0, res.k);
    const total = res.counts.reduce((a, b) => a + b, 0);
    if (total > 12) {
      const summary = ROLE_NAMES.map((n, i) => [n, res.counts[i]]).filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, k]) => `${n} ${Math.round((100 * k) / total)}%`).join(', ');
      this.events.first(`roles-${Math.floor(this.day)}`, 'role', `Emerging roles: ${summary}.`, { t: this.time, day: this.day, colony: 'A' });
    }
    return res;
  }

  // ------------------------------------------------------------------ stats ---

  _checkEnd() {
    if (this.episodeDone || this.extinct) return;
    let adults = 0;
    let brood = 0;
    for (const a of this.agents) if (a.alive) adults++;
    for (const key of Object.keys(this.colonies)) {
      for (const b of this.colonies[key].broods) if (b.alive) brood++;
    }
    if (adults === 0 && brood === 0) {
      this.extinct = true;
      this.episodeDone = true;
      this._flushTransitions(true);
      this.events.push('milestone', 'The last fly is gone. The colony is extinct.', {
        t: this.time, day: this.day, colony: 'A',
      });
      this.onExtinction?.(this);
    }
  }

  _snapshot() {
    this._updateColonyCountsAll();
    const c = this.colonies.A;
    const b = this.colonies.B;
    const snap = {
      t: this.time,
      day: this.world.dayFloat,
      season: this.world.seasonName,
      pop: c.pop,
      adults: c.adults,
      brood: c.eggs + c.larvae + c.pupae,
      larvae: c.larvae,
      eggs: c.eggs,
      food: c.stock.fruit,
      yeast: c.stock.yeast,
      material: c.stock.material,
      water: c.stock.water,
      rp: c.rp,
      structures: c.structures.length,
      tech: Object.keys(c.tech).length,
      score: c.score,
      deaths: c.deaths,
      births: c.births,
      roles: this.roleState.counts.slice(),
      rivalPop: b ? b.pop : 0,
      rivalFood: b ? b.stock.fruit : 0,
      relation: c.relation,
      threat: c.threat,
      generation: this.generation,
      temp: this.world.temp,
    };
    this.stats.push(snap);
    if (this.stats.length > 700) this.stats.shift();
    return snap;
  }

  _checkGeneration() {
    const g = Math.floor(this.world.dayFloat / this.cfg.evolution.generationDays) + 1;
    if (g <= this.generation) return;
    this.generation = g;
    this._evolutionStep();
    this.events.push('generation', `Generation ${g}. The colony is ${Math.round(this.colonies.A.score)} points strong.`, {
      t: this.time, day: this.day, colony: 'A',
    });
    this.onGeneration?.({ generation: this.generation, sim: this });
  }

  _evolutionStep() {
    const ev = this.cfg.evolution;
    const entries = Object.keys(this.colonies).map((k) => {
      const c = this.colonies[k];
      return { key: k, colony: c, fitness: c.score + c.births * 2 + c.foodGathered * 0.4 };
    }).sort((a, b) => b.fitness - a.fitness);
    const best = entries[0];
    if (!best) return;
    // hall of champions
    const champion = {
      generation: this.generation,
      stage: this.cfg.stageKey,
      score: Math.round(best.fitness * 10) / 10,
      delta: Array.from(best.colony.delta),
      traits: best.colony.avgTraits || DEFAULT_TRAITS(),
      colony: best.key,
      at: new Date().toISOString(),
    };
    this.hall.push(champion);
    this.hall.sort((a, b) => b.score - a.score);
    this.hall = this.hall.slice(0, ev.hallSize);
    // PBT: replace a weak colony with a mutated champion, then drift everyone
    if (ev.replaceWeakest && entries.length > 1) {
      const worst = entries[entries.length - 1];
      if (worst.fitness < best.fitness * 0.92) {
        worst.colony.delta = mutateDelta(best.colony.delta, this.rng, 0.35, ev.colonyMutateSigma * 2);
        this.events.push('milestone', `${worst.colony.name} was rebuilt from the champion colony's genome.`, {
          t: this.time, day: this.day, colony: worst.key,
        });
      }
    }
    for (const e of entries) {
      e.colony.delta = mutateDelta(e.colony.delta, this.rng, 0.2, ev.colonyMutateSigma);
    }
    this._syncColonyPolicies();
  }

  // --------------------------------------------------------------- training ---

  /** Force a generation boundary (headless training runs short episodes). */
  advanceGeneration() {
    this.generation += 1;
    this._evolutionStep();
    this.events.push('generation', `Generation ${this.generation}. Champion score ${this.hall[0]?.score ?? '—'}.`, {
      t: this.time, day: this.day, colony: 'A',
    });
    this.onGeneration?.({ generation: this.generation, sim: this });
    return this.generation;
  }

  /** Pack the rollout, run GAE + PPO + coordinator REINFORCE, clear buffers. */
  trainUpdate() {
    const rl = this.cfg.rl;
    let policyStats = null;
    let coordStats = null;
    if (this.rollout.length >= 64) {
      const { meanAdv } = computeGAEInPlace(this.rollout, this.cfg);
      const batch = packBatchInPlace(this.rollout, OBS_DIM, ACTION_HEADS, this.cfg);
      policyStats = this.policy.update(batch, this.cfg, this.policyRng);
      policyStats.meanAdv = meanAdv;
      this.lastPolicyUpdate = this.time;
    }
    if (this.coordTransitions.length >= 4) {
      coordStats = this.coordinator.update(this.coordTransitions, this.cfg);
    }
    this.rollout = [];
    this.coordTransitions = [];
    this._syncColonyPolicies();
    this.lastUpdateInfo = { policy: policyStats, coordinator: coordStats, at: this.time };
    return this.lastUpdateInfo;
  }

  summary() {
    const c = this.colonies.A;
    const b = this.colonies.B;
    let alive = 0;
    let energy = 0;
    let carriers = 0;
    for (const a of this.agents) {
      if (!a.alive) continue;
      alive++;
      energy += a.energy;
      if (a.carrying) carriers++;
    }
    return {
      time: this.time,
      day: this.world.dayFloat,
      season: this.world.seasonName,
      stage: this.cfg.stageKey,
      generation: this.generation,
      pop: c.pop,
      adults: alive,
      brood: c.eggs + c.larvae + c.pupae,
      food: c.stock.fruit,
      foodGathered: c.foodGathered,
      foodDelivered: c.foodDelivered || 0,
      material: c.stock.material,
      rp: c.rp,
      structures: c.structures.length,
      tech: Object.keys(c.tech).length,
      score: c.score,
      avgEnergy: alive ? energy / alive : 0,
      carriers,
      births: c.births,
      deaths: c.deaths,
      rivalPop: b ? b.pop : 0,
      relation: c.relation,
      alive,
      enemies: this.predators.filter((p) => !p.dead).length,
      roles: this.roleState.counts.slice(),
      episodeDone: this.episodeDone,
      rollout: this.rollout.length,
    };
  }

  // ------------------------------------------------------------------ queries --

  _rebuildBuckets() {
    const cell = 2.0;
    const map = new Map();
    const key = (x, z) => `${(x / cell) | 0},${(z / cell) | 0}`;
    const add = (x, z, e) => {
      const k = key(x, z);
      let arr = map.get(k);
      if (!arr) { arr = []; map.set(k, arr); }
      arr.push(e);
    };
    for (const a of this.agents) if (a.alive) add(a.x, a.z, a);
    for (const k of Object.keys(this.colonies)) {
      for (const b of this.colonies[k].broods) if (b.alive) add(b.x, b.z, b);
    }
    for (const p of this.predators) if (!p.dead) add(p.x, p.z, p);
    this.buckets = map;
  }

  _query(x, z, r) {
    const cell = 2.0;
    const out = [];
    const x0 = Math.floor((x - r) / cell);
    const x1 = Math.floor((x + r) / cell);
    const z0 = Math.floor((z - r) / cell);
    const z1 = Math.floor((z + r) / cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.buckets.get(`${cx},${cz}`);
        if (arr) for (const e of arr) out.push(e);
      }
    }
    return out;
  }

  nearestBrood(agent, r) {
    let best = null;
    let bd = r;
    for (const e of this._query(agent.x, agent.z, r)) {
      if (!e.stage || e.stage === 'adult' || e.colony !== agent.colony || !e.alive) continue;
      if (e.stage !== 'larva') continue;
      const d = Math.hypot(e.x - agent.x, e.z - agent.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  nearestMate(agent, r) {
    let best = null;
    let bd = r;
    for (const e of this._query(agent.x, agent.z, r)) {
      if (!e.alive || e.stage !== 'adult' || e.sex === agent.sex || e.colony !== agent.colony) continue;
      if (e.mateCd > 0) continue;
      const d = Math.hypot(e.x - agent.x, e.z - agent.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  nearestEnemy(agent, r) {
    let best = null;
    let bd = r;
    for (const e of this._query(agent.x, agent.z, r)) {
      if (!e.alive || e.stage !== 'adult' || e.colony === agent.colony) continue;
      if (!this.flags.rival) continue;
      const d = Math.hypot(e.x - agent.x, e.z - agent.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  nearestPredator(x, z, r) {
    let best = null;
    let bd = r;
    for (const p of this.predators) {
      if (p.dead) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  threatNear(agent, r) {
    if (this.nearestPredator(agent.x, agent.z, r)) return true;
    if (!this.flags.rival) return false;
    return !!this.nearestEnemy(agent, r);
  }

  sightMul(agent) {
    return this.colonies[agent.colony]?.tech.scouting ? 1.45 : 1;
  }

  layout() {
    return {
      cells: this.world.n,
      cell: this.world.cell,
      size: this.world.size,
      zones: this.world.zoneRects,
      shelf: this.cfg.world.shelf,
      heap: this.cfg.world.heap,
      wall: this.cfg.world.gardenWall,
      branch: this.cfg.world.branch,
      nest: this.cfg.world.nest,
    };
  }

  // ------------------------------------------------------------- persistence --

  toJSON(opts = {}) {
    const round = (v) => v;
    const agents = this.agents.filter((a) => a.alive).map((a) => ({
      id: a.id, colony: a.colony, sex: a.sex, x: round(a.x), z: round(a.z), y: round(a.y),
      yaw: round(a.yaw), mode: a.mode, energy: round(a.energy), health: round(a.health),
      age: round(a.age), lifespan: round(a.lifespan), traits: a.traits, generation: a.generation,
      parents: a.parents, carrying: a.carrying, role: a.role, injury: round(a.injury),
      disease: round(a.disease), mateCd: round(a.mateCd), stats: a.stats, born: round(a.born),
      decClock: round(a.decClock), lite: !!a.lite, manual: !!a.manual,
      gait: a.gait, wingPhase: a.wingPhase, pitch: a.pitch, bob: a.bob, legPhase: a.legPhase,
      intent: { ...a.intent },
      beh: Array.from(a.beh, (v) => round(v)),
      action: Array.from(a.action),
      pending: a.pending ? {
        obs: Array.from(a.pending.obs, (v) => round(v)),
        action: Array.from(a.pending.action),
        logp: a.pending.logp,
        value: a.pending.value,
      } : null,
      reward: a.reward,
      obs: a.obs ? Array.from(a.obs, (v) => round(v)) : null,
      logp: a.logp, value: a.value,
    }));
    const colonies = {};
    for (const [k, c] of Object.entries(this.colonies)) {
      colonies[k] = {
        key: c.key, name: c.name, color: c.color, nest: c.nest, stock: c.stock,
        structures: c.structures, structureCount: c.structureCount, tech: c.tech, rp: c.rp,
        priorities: Array.from(c.priorities), relation: c.relation, threat: c.threat,
        pop: c.pop, adults: c.adults, larvae: c.larvae, eggs: c.eggs, pupae: c.pupae,
        broods: c.broods.filter((b) => b.alive), delta: Array.from(c.delta),
        coordClock: c.coordClock,
        coordPrev: c.coordPrev ? {
          obs: Array.from(c.coordPrev.obs), mu: Array.from(c.coordPrev.mu),
          sampled: Array.from(c.coordPrev.sampled), score: c.coordPrev.score,
          pop: c.coordPrev.pop, rp: c.coordPrev.rp,
        } : null,
        score: c.score, births: c.births, deaths: c.deaths, foodGathered: c.foodGathered,
        foodConsumed: c.foodConsumed, foodDelivered: c.foodDelivered || 0, kills: c.kills, generation: c.generation, foundedAt: c.foundedAt,
        avgTraits: this._avgTraits(k),
      };
    }
    return {
      version: this.cfg.version,
      seed: this.seed,
      stage: this.cfg.stageKey,
      time: round(this.time),
      day: this.world.dayFloat,
      generation: this.generation,
      decisions: this.decisions,
      episodeDone: this.episodeDone,
      nextAgentId: this.nextAgentId,
      nextBroodId: this.nextBroodId,
      bucketClock: this.bucketClock,
      statsClock: this.statsClock,
      roleClock: this.roleClock,
      tradeClock: this.tradeClock || 0,
      flags: this.flags,
      rng: this.rng.state,
      policyRng: this.policyRng.state,
      roleRng: this.roleRng.state,
      world: this.world.toJSON(),
      agents,
      colonies,
      predators: this.predators.map((p) => ({ ...p })),
      events: this.events.toJSON(),
      stats: this.stats.slice(-800),
      hall: this.hall,
      roleState: { labels: this.roleState.labels, counts: this.roleState.counts, at: this.roleState.at },
      disaster: this.disaster,
      nextDisasterAt: this.nextDisasterAt,
      policy: opts.includePolicy === false ? undefined : this.policy.toJSON(),
      coordinator: opts.includePolicy === false ? undefined : this.coordinator.toJSON(),
    };
  }

  _avgTraits(key) {
    const list = this.agents.filter((a) => a.alive && a.colony === key).map((a) => a.traits);
    if (!list.length) return null;
    const t = {};
    for (const k2 of Object.keys(list[0])) {
      t[k2] = list.reduce((s, tr) => s + (tr[k2] || 0), 0) / list.length;
    }
    return t;
  }

  loadJSON(j, opts = {}) {
    if (!j) return false;
    this.seed = j.seed >>> 0;
    this.cfg.stageKey = j.stage || this.cfg.stageKey;
    if (j.stage) this.setStage(j.stage, { silent: true });
    this.flags = j.flags || this.flags;
    this.time = j.time || 0;
    this.decisions = j.decisions || 0;
    this.episodeDone = !!j.episodeDone;
    this.nextAgentId = j.nextAgentId || 1;
    this.nextBroodId = j.nextBroodId || 1;
    this.bucketClock = j.bucketClock || 0;
    this.statsClock = j.statsClock || 0;
    this.roleClock = j.roleClock || 0;
    this.tradeClock = j.tradeClock || 0;
    this.generation = j.generation || 1;
    this.rng.state = j.rng ?? this.rng.state;
    this.policyRng.state = j.policyRng ?? this.policyRng.state;
    this.roleRng.state = j.roleRng ?? this.roleRng.state;
    this.world.loadJSON(j.world);
    this.events.loadJSON(j.events);
    this.stats = j.stats || [];
    this.hall = j.hall || [];
    this.roleState = j.roleState || this.roleState;
    this.disaster = j.disaster || null;
    this.nextDisasterAt = j.nextDisasterAt || 0;
    this.predators = (j.predators || []).map((p) => ({ ...p }));
    this.agents = [];
    for (const a of j.agents || []) {
      const agent = {
        ...a,
        stage: 'adult',
        traits: { ...a.traits },
        beh: Float32Array.from(a.beh || new Array(8).fill(0)),
        action: Uint8Array.from(a.action || [0, 1, 0, 0, 0]),
        pending: a.pending ? {
          obs: Float32Array.from(a.pending.obs),
          action: Uint8Array.from(a.pending.action),
          logp: a.pending.logp,
          value: a.pending.value,
        } : null,
        obs: a.obs ? Float32Array.from(a.obs) : null,
        intent: a.intent ? { ...a.intent } : { x: 0, z: 0, up: 0 },
        gait: a.gait || 0, wingPhase: a.wingPhase || 0, pitch: a.pitch || 0,
        bob: a.bob || 0, legPhase: a.legPhase || 0,
        interval: 1 / (a.lite ? this.cfg.agents.liteDecisionHz : this.cfg.agents.decisionHz),
        alive: true,
        reward: a.reward || 0,
      };
      this.agents.push(agent);
    }
    this.colonies = {};
    for (const [k, c] of Object.entries(j.colonies || {})) {
      const colony = {
        ...c,
        nest: { ...c.nest },
        stock: { ...c.stock },
        structures: (c.structures || []).map((s) => ({ ...s })),
        structureCount: { ...c.structureCount },
        tech: { ...c.tech },
        priorities: Float32Array.from(c.priorities || [0.5, 0.5, 0.5, 0.5, 0.4, 0.3]),
        broods: (c.broods || []).map((b) => ({ ...b, alive: true })),
        delta: Float32Array.from(c.delta || new Array(this.policy.nParams).fill(0)),
        policy: new LowPolicy(this.cfg, OBS_DIM, ACTION_HEADS, mulberry32(hashSeed(`colony-${k}-${this.seed}`))),
        coordPrev: c.coordPrev ? {
          obs: Float32Array.from(c.coordPrev.obs),
          mu: Float32Array.from(c.coordPrev.mu),
          sampled: Float32Array.from(c.coordPrev.sampled),
          score: c.coordPrev.score,
          pop: c.coordPrev.pop,
          rp: c.coordPrev.rp,
        } : null,
        flags: c.flags instanceof Set ? c.flags : new Set(c.flags || []),
      };
      this.colonies[k] = colony;
    }
    if (j.policy) this.policy.loadJSON(j.policy);
    if (j.coordinator) this.coordinator.loadJSON(j.coordinator);
    this._syncColonyPolicies();
    this.rollout = [];
    this.coordTransitions = [];
    this._rebuildBuckets();
    this.climate = this.world.climateState();
    this.day = Math.floor(this.world.dayFloat);
    return true;
  }

  /** Stable hash used by the persistence restart test. */
  stateHash() {
    const h = (v) => {
      let x = 2166136261;
      const s = JSON.stringify(v);
      for (let i = 0; i < s.length; i++) {
        x ^= s.charCodeAt(i);
        x = Math.imul(x, 16777619);
      }
      return (x >>> 0).toString(16).padStart(8, '0');
    };
    // positions are rounded to 1e-4 so a float32 round-trip cannot fake a pass
    const agents = this.agents.filter((a) => a.alive).map((a) => [
      a.id, a.colony, Math.round(a.x * 1e4), Math.round(a.z * 1e4), Math.round(a.y * 1e4),
      Math.round(a.energy * 100), Math.round(a.health * 100), Math.round(a.age * 1e5),
      a.mode, a.role, Math.round(a.decClock * 1e5), a.pending ? a.pending.logp : null,
    ]);
    const colonies = Object.values(this.colonies).map((c) => [
      c.key, Math.round(c.stock.fruit * 100), Math.round(c.rp * 100), c.structures.length,
      Object.keys(c.tech).sort().join(','), c.broods.filter((b) => b.alive).map((b) => [b.id, b.stage, Math.round(b.timer * 1e5)]),
      Array.from(c.priorities).map((v) => Math.round(v * 1e4)),
    ]);
    return h({
      time: Math.round(this.time * 1e5),
      decisions: this.decisions,
      gen: this.generation,
      day: Math.round(this.world.dayFloat * 1e5),
      agents,
      colonies,
      policy: this.policy.getGenome().length ? Array.from(this.policy.getGenome().subarray(0, 12)).map((v) => Math.round(v * 1e5)) : [],
      coord: Array.from(this.coordinator.genome.subarray(0, 8)).map((v) => Math.round(v * 1e5)),
    });
  }
}

// --------------------------------------------------------------- GAE / batch --
// Kept here (not in ppo.js) so the sim owns its rollout format.

function computeGAEInPlace(transitions, cfg) {
  const byAgent = new Map();
  for (const t of transitions) {
    let arr = byAgent.get(t.agentId);
    if (!arr) { arr = []; byAgent.set(t.agentId, arr); }
    arr.push(t);
  }
  let sumAdv = 0;
  let count = 0;
  const gamma = cfg.rl.gamma;
  const lambda = cfg.rl.lambda;
  for (const arr of byAgent.values()) {
    let gae = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      const t = arr[i];
      const nextV = t.done ? 0 : t.nextValue;
      const delta = t.reward + gamma * nextV - t.value;
      gae = delta + gamma * lambda * (t.done ? 0 : gae);
      t.adv = gae;
      t.ret = gae + t.value;
      sumAdv += gae;
      count++;
    }
  }
  return { meanAdv: sumAdv / (count || 1) };
}

function packBatchInPlace(transitions, obsDim, heads, cfg) {
  const n = transitions.length;
  const obs = new Float32Array(n * obsDim);
  const actions = new Uint8Array(n * heads.length);
  const logp = new Float32Array(n);
  const adv = new Float32Array(n);
  const ret = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const t = transitions[i];
    obs.set(t.obs, i * obsDim);
    actions.set(t.action, i * heads.length);
    logp[i] = t.logp;
    adv[i] = t.adv;
    ret[i] = t.ret;
    mean += t.adv;
  }
  mean /= n || 1;
  let varA = 0;
  for (let i = 0; i < n; i++) varA += (adv[i] - mean) ** 2;
  const std = Math.sqrt(varA / (n || 1)) + 1e-6;
  for (let i = 0; i < n; i++) adv[i] = clamp((adv[i] - mean) / std, -5, 5);
  return { obs, actions, logp, adv, ret, n };
}
