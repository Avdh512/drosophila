// flycolony/sim/observation.js — egocentric observations for the low-level fly
// policy and macro-state for the colony coordinator. Decentralised at play
// time: a fly only sees its local patch, its own body, and the colony's
// broadcast priorities/statistics.
//
// Layout (75 floats):
//   0..26   3×3 local grid × (food scent, own trail, alarm)
//   27..29  bearing to nest (sin, cos), normalised distance
//   30..47  body & context (energy, health, age, carry, mode, neighbours…)
//   48..53  colony priorities
//   54..59  colony statistics
//   60..63  season one-hot
//   64..65  time-of-day sin/cos
//   66..73  role histogram (learned behavioural identity)
//   74..75  wind (x, z)

export const OBS_DIM = 76;
export const COORD_OBS_DIM = 22;

const clamp1 = (v) => (v < -4 ? -4 : v > 4 ? 4 : v);
const norm = (v, a, b) => (b === a ? 0 : (v - a) / (b - a));

export function observe(sim, agent, out = new Float32Array(OBS_DIM)) {
  const w = sim.world;
  const cfg = sim.cfg;
  const colony = sim.colonies[agent.colony];
  let o = 0;
  const stepCells = cfg.agents.visionCells * 0.5 * (sim.sightMul ? sim.sightMul(agent) : 1);
  const stride = stepCells * w.cell;
  const cap = cfg.fields.cap;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = agent.x + dx * stride;
      const z = agent.z + dz * stride;
      out[o++] = clamp1(w.sampleField('food', x, z) / 3.4);
      out[o++] = clamp1(w.sampleField('trail', x, z, agent.colony) / cap);
      out[o++] = clamp1(w.sampleField('alarm', x, z) / cap);
    }
  }
  const nest = colony.nest;
  const dnx = nest.x - agent.x;
  const dnz = nest.z - agent.z;
  const dn = Math.hypot(dnx, dnz) + 1e-6;
  out[o++] = clamp1(dnz / dn); // sin of bearing (x is sin, z is cos in our frame)
  out[o++] = clamp1(dnx / dn);
  out[o++] = clamp1(dn / w.size);
  out[o++] = clamp1(agent.energy / cfg.life.energyMax);
  out[o++] = clamp1(1 - agent.energy / cfg.life.energyMax);
  out[o++] = clamp1(agent.health / 100);
  out[o++] = clamp1(agent.age / Math.max(1, agent.lifespan));
  out[o++] = agent.carrying ? clamp1(agent.carrying.amount) : 0;
  out[o++] = agent.carrying?.type === 'fruit' ? 1 : 0;
  out[o++] = agent.carrying?.type === 'yeast' ? 1 : 0;
  out[o++] = agent.carrying?.type === 'material' ? 1 : 0;
  out[o++] = agent.mode === 'fly' ? 1 : 0;
  out[o++] = clamp1(agent.y / cfg.world.ceiling);
  const fruit = w.fruitNear(agent.x, agent.z, cfg.agents.interactRange * 1.6);
  out[o++] = fruit ? 1 : 0;
  out[o++] = sim.nearestBrood(agent, 2.2) ? 1 : 0;
  out[o++] = sim.threatNear(agent, 2.5) ? 1 : 0;
  out[o++] = sim.nearestMate(agent, 2.0) ? 1 : 0;
  out[o++] = agent.sex === 'male' ? 1 : 0;
  out[o++] = clamp1(agent.generation / 50);
  out[o++] = Math.hypot(agent.x - nest.x, agent.z - nest.z) <= cfg.colony.territoryRadius ? 1 : 0; // at nest
  out[o++] = sim.world.heapHeight(agent.x, agent.z) > 0.12 || sim.world.zoneAt(agent.x, agent.z).id === 'compost' ? 1 : 0; // on pulp
  const pr = colony.priorities;
  for (let i = 0; i < 6; i++) out[o++] = clamp1(pr[i]);
  out[o++] = clamp1(colony.pop / 120);
  out[o++] = clamp1(colony.stock.fruit / cfg.colony.storageCap);
  out[o++] = clamp1(colony.stock.material / cfg.colony.storageCap);
  out[o++] = clamp1(colony.threat);
  out[o++] = clamp1(colony.rp / 100);
  out[o++] = clamp1((colony.relation + 1) / 2);
  for (let s = 0; s < 4; s++) out[o++] = sim.flags.seasons && w.seasonIndex === s ? 1 : 0;
  const df = w.dayFloat - Math.floor(w.dayFloat);
  out[o++] = Math.sin(df * Math.PI * 2);
  out[o++] = Math.cos(df * Math.PI * 2);
  const beh = agent.beh;
  for (let i = 0; i < 8; i++) out[o++] = clamp1(beh[i]);
  out[o++] = clamp1(w.wind.x);
  out[o++] = clamp1(w.wind.z);
  return out;
}

export function coordinatorObs(sim, colony, out = new Float32Array(COORD_OBS_DIM)) {
  const cfg = sim.cfg;
  const w = sim.world;
  let o = 0;
  const pop = colony.pop || 0;
  out[o++] = clamp1(pop / 150);
  out[o++] = clamp1(colony.adults / 80);
  out[o++] = clamp1(colony.larvae / 80);
  out[o++] = clamp1((colony.eggs + colony.pupae) / 80);
  out[o++] = clamp1(colony.stock.fruit / cfg.colony.storageCap);
  out[o++] = clamp1(colony.stock.yeast / cfg.colony.storageCap);
  out[o++] = clamp1(colony.stock.material / cfg.colony.storageCap);
  out[o++] = clamp1(colony.stock.water / cfg.colony.storageCap);
  out[o++] = clamp1(colony.structures.length / 12);
  out[o++] = clamp1(colony.structureCount.nursery / 4);
  out[o++] = clamp1(colony.structureCount.storage / 3);
  out[o++] = clamp1(colony.structureCount.wall / 6);
  out[o++] = clamp1(colony.rp / 100);
  out[o++] = clamp1(Object.keys(colony.tech).length / 6);
  out[o++] = clamp1(colony.threat);
  out[o++] = clamp1((colony.relation + 1) / 2);
  out[o++] = sim.flags.seasons ? 1 : 0;
  out[o++] = clamp1(w.temp / 40);
  out[o++] = clamp1(w.humidity);
  out[o++] = clamp1(colony.deaths / 20);
  out[o++] = clamp1(colony.foodGathered / 200);
  out[o++] = 1; // bias
  return out;
}
