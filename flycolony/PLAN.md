# Flycolony — build plan and findings

> Status: living document. Phase results and honest limitations are appended at the
> bottom as they are measured.

## 1. What the existing repo is

`drosophila/` is a **no-build, browser-first lab** for fruit-fly experiments:

- static ES modules + vendored **three.js r180** (`flycore/vendor/three.module.min.js`),
- no npm install, no bundler; served with `python -m http.server` (or a tiny Node
  server, as in `flypaint/server.mjs`),
- a shared `flycore/` with the realistic `drosophila.glb` body, wing rigs,
  `FlyBody` flight physics, `CameraRig`, seeded RNG, a 720-neuron connectome
  circuit and a persistence layer (IndexedDB / OPFS / Node files),
- two prior RL experiments worth copying patterns from: `flymaze` (REINFORCE +
  evolution, checkpoints, headless smoke test) and `flypaint` (zero-dependency
  Node save server, runs/, gallery, resume test).

**Consequence:** this project must be **JavaScript**, not Python. MuJoCo, MJX,
Brax, PettingZoo, MAPPO and JaxMARL cannot run in this repo's runtime. They are
read as design references only (see `REFERENCES.md`); their *ideas* are
re-implemented in dependency-free JS. This is recorded as an explicit trade-off.

## 2. Reference-repo decisions (short version)

| Reference | Verdict | What we take |
|---|---|---|
| `TuragaLab/flybody` | Apache-2.0, active. Python/MuJoCo only. | morphology proportions for the hero fly, actuated-wing idea, energy cost of flight |
| `NeLy-EPFL/flygym` | Apache-2.0, active. Python/MuJoCo. | leg/adhesion concept (walking is cheaper), NeuroMechFly v2 layout, sensory modality list |
| `google-deepmind/mujoco`, `google/brax` | Apache-2.0, active. Native/GPU. | physics-LOD idea; not runnable here |
| `Farama-Foundation/MAgent2` | MIT, active. Python/C++. | grid crowd simulation and extremely large agent counts |
| `neuralmmo/environment` | MIT, active. Python. | survival loop, foraging/combat/resource pressure, emergent specialisation |
| `google-deepmind/meltingpot` | Apache-2.0, active. Python. | cooperation/resource-sharing substrates, social dilemmas |
| `FLAIROx/JaxMARL` | Apache-2.0, active. JAX. | parameter sharing + centralized training / decentralized execution |
| `Farama-Foundation/PettingZoo` | MIT, active. Python. | multi-agent API shape; our headless env mirrors its reset/step/observe contract |
| `projectmesa/mesa` | Apache-2.0, active. Python. | agent-based-model bookkeeping, data collectors |
| `vwxyzjn/cleanrl` | MIT, active. Python. | PPO loss / GAE / minibatch recipe, single-file clarity |
| `marlbenchmark/on-policy` | MIT, active. Python. | MAPPO: shared actor, centralized critic features, reward normalisation |
| `DLR-RM/stable-baselines3` | MIT, active. Python. | vectorised rollout + checkpoint ergonomics |
| `MichaelTMatthews/Craftax` | MIT, active. JAX. | tech-tree / crafting progression as an RL environment |

Nothing is vendored from these repos, so no license obligations beyond
attribution of ideas (recorded in `REFERENCES.md`).

## 3. Chosen stack

```
Browser (viewer + live training)          Node (headless training / CI)
┌───────────────────────────────┐         ┌──────────────────────────────┐
│ three.js r180 (flycore)       │         │ same sim modules, no three   │
│ flycore DetailedFly + FlyBody │         │ PPO + coordinator + PBT      │
│ CameraRig (god/zone/follow/   │         │ FileAdapter (atomic writes)  │
│ eye/ant-farm)                 │         │ runs/<ts>/ + checkpoints/    │
│ InstancedMesh crowd (LOD)     │         │ PNG/SVG learning curves      │
│ PPO live updates in-page      │         │ report.md + CSV/JSON         │
└───────────────┬───────────────┘         └──────────────┬───────────────┘
                │  same modules                             │
                └───────────────►  flycolony/sim/*  ◄──────┘
```

- **Crowd simulation:** continuous 72×72 grid-world with 3.5D surfaces
  (ground, compost mound, elevated kitchen shelf, branch perches) and a fast
  kinematic agent loop. 4 Hz decisions, 20 Hz physics, LOD by distance/selection.
- **Hero fly:** `flycore/fly.js` GLB + `flycore/flight.js` (continuous forces,
  collisions) for the selected/played fly. Not MuJoCo: that is impossible in a
  no-build browser repo. Documented as "physics LOD", not hidden.
- **RL:** multi-discrete PPO (shared low-level actor), MAPPO-style centralized
  colony features at training time, hierarchical colony coordinator trained with
  REINFORCE + baseline, PBT/evolution layer on top.
- **Persistence:** `flycore/persistence.js` adapters reused; own envelope format
  (`flycolony.ckpt`) so Flymaze checkpoints cannot be mis-loaded.

## 4. Phase plan (build order from the brief)

| Phase | Deliverable | Verification |
|---|---|---|
| 0 | docs, study, config | files exist, no code changes outside `flycolony/` |
| 1 | world, zones, food/rot, pheromones, climate, hero fly | `node tools/test-sim.mjs` world tests |
| 2 | persistence early | save → restart → resume hash test |
| 3 | single-fly RL: survive/forage/walk-fly | PPO bandit test + foraging curve rises |
| 4 | life cycle, brood, inheritance | life-cycle test, egg→adult in sim time |
| 5 | multi-agent colony, roles, communication | role clustering output, population graph |
| 6 | farming, building, tech, coordinator | structures + tech unlock in run |
| 7 | predators, wasps, disasters, rival colony, PBT | defence metrics, champion hall |
| 8 | viewer, UI, reports, LOD pass | browser smoke test + screenshots |
| 9 | final README with gen-1 vs gen-N results | numbers from `runs/` |

## 5. Assumptions made (no questions asked)

1. The repo's runtime is the contract: browser ES modules + Node 20+, no npm.
2. 1 sim day = 120 s at 1×; adults live 9–15 days. Fast-forward exists because
   a generation would otherwise take ~10 real minutes.
3. The world is a stylised cutaway (orchard floor, compost heap, kitchen shelf,
   garden wall, open hazard) — real Drosophila are **not** eusocial; the README
   says this in the first screen.
4. "MuJoCo-level physics for hero flies" is implemented with flycore's
   continuous flight model instead. MuJoCo/MJX cannot run in this repo.
5. Roles are **detected**, not assigned: k-means over each fly's action history.
   A role embedding (the same histogram) is fed back to the policy, which is a
   learned identity signal rather than a scripted caste.
6. Colonies share one PPO-trained base policy. Each colony adds an evolved
   delta genome; offspring inherit mutated traits and the colony delta. This is
   "population-based evolution layered on RL" without training N full policies.
7. Assets are procedural or reused from `flycore` (CC BY 4.0 fly mesh). No
   network downloads at runtime.
8. If a target system cannot be made to work well (e.g. fully learned diplomacy
   from scratch in a browser budget), the fallback is a learned scalar posture
   plus rule-based resolution, and it is labelled as such here and in README.

## 6. Risk register

| Risk | Mitigation |
|---|---|
| PPO too slow in JS for large colonies | 40–64 agents in training, 4 Hz decisions, 64-wide trunk, minibatch 4096, LOD in viewer |
| Reward hacking (spin in place, farm one fruit) | energy drain, spoilage, colony-level sparse reward, shaping fade |
| Population explosion kills frame rate | hard cap, egg laying gated by stored food, LOD update rates |
| Checkpoint size | fields quantised to 8-bit in JSON, fruit/brood capped |
| Browser save without server | IndexedDB + JSON download fallback |
| Role labels look scripted | publish the clustering code and the raw histograms in runs/ |

## 7. Results log

### Built and verified

All nine phases are present and run. The project is **JavaScript**, not Python:
`flycore` (three.js r180, GLB fly, `FlyBody`, `CameraRig`, RNG, persistence) is
reused unchanged; the RL, world, biology and colony systems are new in
`flycolony/sim`, `flycolony/rl`, `flycolony/viewer`, `flycolony/ui`.

- **World**: 72×72 grid, five micro-climate zones, compost dome, elevated shelf,
  branch perches, fruit rot/yeast/mould, three diffusing pheromone fields with
  wind, day/night and four seasons, material depletion/regrowth.
- **Biology**: egg → larva → pupa → adult, larval food and yeast, inherited traits
  with mutation, ageing, disease, injury, parasitoid wasps, predation.
- **Colony**: shared stores, spoilage, nurseries/storage/walls/farms, six-node
  tech tree, communal larder, nest refuge, two colonies, raids/trade implemented.
- **RL**: multi-discrete PPO (hand-written forward/backward + Adam), MAPPO-style
  parameter sharing, colony coordinator (REINFORCE), PBT with hall of champions,
  role-conditioned observations, live in-tab training.
- **Persistence**: atomic checkpoints, latest/best/generation/stage milestones,
  auto-resume, runs/<timestamp> with PNG/SVG curves and reports, IndexedDB
  fallback, real restart test in a child process.
- **Viewer/UI**: five cameras including ant-farm cross-section, instanced crowd,
  hero GLB with flybody-derived wingbeat/pitch, pheromone/role/heat overlays,
  timeline, files panel, Reward Lab, god mode, manual flight, screenshots.

### flybody is the movement layer

The request to use `TuragaLab/flybody` as the moving logic is implemented as a
**port**, not an import: MuJoCo/dm_control cannot run in this runtime.

- vendored `fruitfly.xml` + wing membrane OBJ + Apache-2.0 licence,
- `tools/extract-flybody.py` → `data/flybody-model.json` / `sim/flybody-model.js`,
- `sim/flybody.js` derives body/leg/wing dimensions, walk speed from stride
  geometry, 218 Hz wingbeat, 47.5° flight pitch, 3.4× flight speed and 7× flight
  energy. The six-leg tripod, duty factor, adhesion, swing lift and
  take-off/land state come from the repo's shared `flycore/flybody/motion.js`.
  Every agent (and manual hero flight) goes through `FlyMover`; the viewer reads
  its gait/wing/pitch/bob phases.

Skipped: MuJoCo contact solver, muscles, tarsal adhesion forces, the 59-D
walking action space and hydrodynamics. Absolute speeds are calibrated to the
32-unit cutaway. Full provenance is in `REFERENCES.md` and the flybody README.

### Measured results

See `README.md` and `runs/sample-run/report.md`. Headline:

- stage 1, gen 1 → gen 30: harvest **9.4 → 67.8** mass (+621%), population
  **25 → 32**, score **99 → 115**; mean energy fell 21.6 → 13.0;
- trained policy at 600 s: stage 2 pop **49.5**, stage 3 pop **49** with 4
  structures and 3.5 techs, stage 5 pop **59** with 4 techs, stage 6 colony A
  pop **65** with 86 adults across both colonies;
- 1,200 s run plateaus around 40–50 flies; no explosion to hundreds;
- roles: foragers/carriers/scouts/builders detected in several runs, but late
  runs collapse to one dominant cluster; no nurse caste; **trade and war did not
  trigger** in seeded evals.

### Deviations from the brief (explicit)

| Brief | What shipped | Why |
|---|---|---|
| MuJoCo/MJX hero physics | flybody-derived kinematic `FlyMover` | no Python/MuJoCo in a no-build browser repo |
| thousands of flies | 1,200-agent instanced renderer + LOD, ecology plateaus at ~50–70 | time/CPU; honest cap |
| fully learned roles/castes | emergent clustering + role-history embedding; partial | policy behaviour not diverse enough |
| learned diplomacy/trade/war | systems implemented, not observed in evals | needs border scarcity pressure / more training |
| multi-colony PBT | implemented (delta genomes, hall, weakest replacement) | training runs mostly single colony; stage 6 evaluated |
| `--fresh` resume, load menu | yes | — |
| PNG learning curves | yes (own zlib PNG encoder) | no npm |
| one config file | `config.js` (plus resolve presets/stages) | — |

### Bugs that mattered

1. Reward farming: free signal reward, then material deposit loops, then larder
   commons. Fixed by paying only for informative signals, capping deposits by
   actual stored amount, and letting only hungry flies use the larder.
2. Mould damage 50× too high and disease risk 100× too high killed colonies in
   minutes. Both retuned; disease is now rare and survivable.
3. `loadJSON` forgot `stage: 'adult'`, disabling mating after every resume. Fixed;
   the persistence test now covers the full state hash.
4. Neighbour buckets were stale after load (nearest mate/brood differed). Buckets
   now rebuild every tick, making resume exact.
5. `episodeDone` from a training checkpoint froze the browser at the saved tick.
   Play mode clears it and sets infinite episode length.

### Performance pass (post-deploy)

The live page was lagging on weak GPUs. Changes:

- removed every `backdrop-filter` blur over the WebGL canvas (cards/topbar/legend),
  which forced the compositor to re-blur the animated scene each frame;
- shadows off by default, max pixel ratio 1.25, at most one detailed GLB hero;
- fewer draw calls (119 → ~78) and lower-poly props/fruit/compost;
- world-object instancing synced at 10 Hz instead of every frame;
- pheromone texture at 3 Hz; heat map only when visible;
- HUD lists/selected card at 2–4 Hz instead of 8 Hz; stats/roles on wall-clock
  time (a 100× colony no longer runs k-means 100× more often);
- high-speed step sizes 0.1 s (20×) / 0.2 s (50×+) and a hard step budget;
- generation checkpoints throttled to one per 20 s real time;
- progressive GLB load (scene appears first);
- automatic **Canvas2D map** when WebGL is software (SwiftShader/llvmpipe) or
  quality 0 still cannot hold ~30 fps; a manual `2D map` button and FPS chip.

Boot on the dev machine: ~2.2 s; 2D map: 60 fps under software WebGL; 3D: 78
draw calls / ~130 k triangles at 1.25× DPR.

### Next steps

- Native MuJoCo/MJX hero sidecar; keep the same observation/action interface.
- Role-conditioned advantages or a diversity bonus to make castes stable.
- Border scarcity events to force trade/raid behaviour in stage 6.
- Longer episodes for energy management (the weak metric).
- Direct GPU instancing / WebGPU for 5k+ flies.

