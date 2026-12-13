<div align="center">

# 🪰 Flycolony — Hive of Flies

**A cutaway orchard where fruit-fly colonies learn a civilization.**<br>
Forage, farm, build, nurse a brood, unlock a tech tree, trade or raid — all
learned with multi-agent PPO, evolution and a colony-level coordinator.<br>
Movement is ported from **TuragaLab/flybody**.

<br>

<img src="assets/hero.png" width="860" alt="Flycolony: the cutaway orchard, compost heap, kitchen shelf and a colony of flies with the dashboard, role list, coordinator priorities and chronicle">

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Runtime](https://img.shields.io/badge/browser%20%2B%20node-0%20deps-6b91cf?style=for-the-badge)
![RL](https://img.shields.io/badge/RL-multi--discrete%20PPO-e0a34a?style=for-the-badge)
![Movement](https://img.shields.io/badge/movement-flybody%20port-c2543f?style=for-the-badge)
![Tests](https://img.shields.io/badge/tests-43%2B17%2B1%20passing-2ea44f?style=for-the-badge)

<br>

> **Real fruit flies are not eusocial.** *Drosophila* do not have castes, nurseries,
> granaries, wars or diplomacy. This is a stylised civilization built on real fly
> biology — the life cycle, fermenting fruit, yeast, pheromones, parasitoid wasps,
> desiccation and the high cost of flight are real; the society is fiction.

</div>

---

## What you are watching

A 32 × 32-unit cutaway of a rotting-fruit orchard, a compost heap, an elevated
kitchen shelf, a garden wall and a dangerous open floor. A founder group starts as
a handful of adults. They walk (slow, cheap, precise) and fly (fast, expensive),
lay eggs on fermenting fruit, feed maggots, carry pulp home, dig nurseries,
unlock yeast farming, and — if the run goes well — meet a rival colony at the
border.

Everything that matters is learned by a shared neural policy. Nothing is a
scripted caste. The UI detects roles by clustering each fly's behaviour history
and feeds that same histogram back to the policy as a learned identity signal.

The world is a **2.5D grid with real vertical structure**: ground, compost dome,
branch perches and the shelf. Pheromones (food trail, alarm, recruitment) diffuse,
decay and drift with the wind. Fruit rots; yeast blooms; mould spreads; seasons
change the food supply and the temperature; a day lasts 120 s at 1×.

---

## Quick start

No install, no bundler, no npm dependencies. Node 20+ is enough.

```bash
# from the repository root (the folder that contains flycore/ and flycolony/)
node flycolony/server.mjs
# open http://127.0.0.1:8077/flycolony/
```

The Node server adds real-file checkpoints in `flycolony/checkpoints/` and run
outputs in `flycolony/runs/`. Static hosting also works:

```bash
python -m http.server 8000
# open http://localhost:8000/flycolony/
```

Without the Node server the page saves to IndexedDB and can download a checkpoint
file. The sample colony (`checkpoints/sample-colony.json`) is auto-loaded on a
fresh clone.

Useful URL parameters: `?fresh=1` (ignore checkpoints), `?checkpoint=best`,
`?stage=5` (curriculum), `?camera=ant|god|follow|eye|zone`, `?zone=kitchen`,
`?fly=12`, `?speed=20`.

---

## Controls

| | |
|---|---|
| `Space` | pause / resume |
| `1` `2` `3` `4` | 1× · 5× · 20× · 100× |
| `C` / `F` / `E` / `A` | cycle camera · follow · fly eye · ant-farm cross-section |
| `P` / `R` / `H` | scent overlay · role colours · traffic heat map |
| `G` | drop-fruit tool (then click the world) |
| `M` | take control of the selected fly |
| `Ctrl`+`S` | save now · `O` files · `?` help |
| drag / wheel | orbit / zoom |
| manual flight | `W`/`S` thrust, `A`/`D` yaw, `↑`/`↓` pitch |

The right panel also exposes the Reward Lab (live reward weights), god mode
(drop fruit, place wall, summon wasp, rain, drought), the curriculum stage,
live-learning toggle, snapshot, checkpoint files, the coordinator priorities,
the tech tree, role counts and the chronicle.

### Performance / low-end machines

- **2D map fallback:** when the browser reports software WebGL (SwiftShader /
  llvmpipe) or 3D cannot hold ~30 fps, the page switches to a Canvas2D cutaway.
  The `2D map` button switches manually; any other camera returns to 3D.
- 3D defaults: **shadows off**, **1.25× max pixel ratio**, 1 detailed hero fly,
  instanced crowd/fruit/brood/structures, 10 Hz world-object sync, 3 Hz pheromone
  texture, wall-clock HUD/role updates, and reduced high-speed time steps
  (`0.1 s` at 20×, `0.2 s` at 50×+).
- The top-right chip shows **FPS**; `Quality 2/1/0` cycles resolution and hides
  overlays. Quality drops automatically after sustained <32 fps.
- The GLB hero loads progressively, so the cutaway appears before the detailed
  fly; boot is ~2.2 s locally.
- Checkpoint generation saves are throttled (≥20 s apart) so 100× playback does
  not write a 1.4 MB file every few seconds.

---

## Training and evaluation

```bash
# fresh stage-1 run, 30 iterations, 32 founders, 400 decisions/episode
node flycolony/tools/train.mjs --fresh --stage 1 --iterations 30 \
  --agents 32 --steps 400 --eval-every 10 --eval-runs 3 --eval-seconds 150

# continue into brood care, farming and building
node flycolony/tools/train.mjs --resume latest --stage 2 --iterations 20
node flycolony/tools/train.mjs --resume latest --stage 3 --iterations 15

# deterministic multi-stage benchmark
node flycolony/tools/evaluate.mjs --checkpoint latest \
  --stages 2,3,5,6 --runs 2 --seconds 600
```

The trainer:

- auto-resumes `checkpoints/latest` unless `--fresh` (or `--resume <name>`),
- runs episodes **headless** (no renderer) with the same simulation code,
- updates the shared PPO policy + coordinator every episode,
- records `runs/<timestamp>/` with config, env, metrics, evals, CSV, events,
  hall of champions, `report.md`, `learning-curve.png` and `.svg`,
- writes `latest`, `best`, `gen_XXXX` and stage milestones atomically,
- supports `--entropy`, `--lr`, `--hidden`, `--eval-*`, `--auto-advance`,
  `--quiet`, `--no-persist`, `--eval-only`.

Runtime on the development laptop (AMD Ryzen 5 5500U, 6 cores / 12 threads,
15 GB, Node 24): ~53 s for 30 iterations of stage 1; ~2 s per training episode
and ~1–2 s per PPO update at 32–40 agents.

Tests:

```bash
node flycolony/tools/test-sim.mjs         # 43 checks: world, life cycle, roles, PBT, flybody
node flycolony/tools/test-ppo.mjs         # hand-written PPO learns a bandit
node flycolony/tools/test-persistence.mjs # save → child process → resume → same hash
```

---

## Architecture

```mermaid
flowchart TB
  subgraph Browser["Browser (no build step)"]
    three["three.js r180 + flycore GLB<br/>instanced crowd · CameraRig"]
    ui["HUD · charts · timeline · files · Reward Lab"]
    live["live PPO updates every 900 decisions"]
  end
  subgraph Node["Node (headless)"]
    train["tools/train.mjs<br/>PPO · PBT · curriculum"]
    eval["tools/evaluate.mjs"]
    server["server.mjs<br/>static + checkpoint API"]
  end
  subgraph Shared["flycolony/sim — shared by both"]
    world["World: 72×72 fields, zones,<br/>fruit rot, seasons, wind"]
    bio["Biology: egg→larva→pupa→adult,<br/>traits, metabolism, disease"]
    mover["FlyMover: flybody morphology,<br/>tripod gait, 218 Hz wings,<br/>stride→speed, 7× flight cost"]
    agents["Agents: 76-float ego obs,<br/>5 action heads, rewards"]
    colony["Colonies: stock, structures,<br/>tech, coordinator, diplomacy"]
    roles["Role clustering (k-means on behaviour)"]
    persist["Checkpoints + runs (atomic)"]
  end
  three --> world
  ui --> agents
  agents --> mover
  agents --> world
  agents --> bio
  colony --> agents
  roles --> agents
  live --> agents
  train --> agents
  eval --> agents
  server --> persist
  agents --> persist
```

### Observation (76 floats)

3×3 local grid × (food scent, own trail, alarm) · bearing and distance to the
nest · energy, hunger, health, age · carried item and type · walk/fly · height ·
on fruit · nearby larva · nearby mate · threat · sex · generation · at nest ·
on pulp · six coordinator priorities · colony population/food/material/threat/
research/relation · season one-hot · time-of-day sin/cos · eight role-history
channels · wind. All decentralised at play time.

### Actions (multi-discrete)

`move` 9 (stay + 8 directions) · `vertical` 3 · `mode` 2 (walk/fly) ·
`interact` 6 (none, eat, grab/drop, feed/mate, build/farm, attack) ·
`signal` 4 (none, food trail, alarm, recruit).

### RL

- **Shared low-level PPO** actor (76 → 48 → 48 → 24 logits + value), hand-written
  forward/backward in typed arrays, GAE(λ), clipped objective, entropy bonus,
  Adam. Roles and colony statistics are inputs, so one set of weights covers the
  whole colony (parameter sharing / MAPPO-style).
- **Colony coordinator**: a second small policy reads macro-state (population
  mix, stores, structures, research, threat, season) and broadcasts six
  priorities; trained with REINFORCE + a moving baseline on colony-score growth.
- **PBT / evolution**: each colony carries an evolved delta genome on top of the
  shared base; every generation the weakest colony is rebuilt from a mutated
  champion and a **Hall of Champions** is saved. Offspring inherit mutated traits
  and the colony policy.
- **Rewards**: eating (scaled by hunger), storing, feeding brood, building,
  mating, fighting, surviving, a 1 Hz shared colony-growth bonus, hunger and
  death penalties. The Reward Lab edits the weights live. Shaping fades with the
  curriculum stage.
- **Curriculum**: 1 survive/forage → 2 brood → 3 farm/build/tech → 4 predators
  → 5 seasons → 6 rival colony. Stages change flags and food supply, not the
  network; `--auto-advance` is opt-in and requires repeated evaluation above a
  stage threshold.

### flybody as the movement logic

`flybody` is a MuJoCo model: Python, dm_control, a 59-D contact-rich action space
and millions of physics steps. **That cannot run in a no-build browser repo.**
Instead, the movement layer is a direct port of flybody's morphology and control
constants:

- `vendor/flybody/fruitfly.xml` and `wing_left_membrane.obj` are vendored
  unchanged (Apache-2.0, license included).
- `tools/extract-flybody.py` extracts body length, head/abdomen offsets, all six
  legs' coxa/femur/tibia/tarsus lengths (leg ≈ **1.215 × body**), wing span/area,
  joint ranges, the tripod gait grouping and the MuJoCo option block.
- `sim/flybody.js` drives every fly: stride geometry → walking speed; the
  six-leg tripod gait, duty factor, stance adhesion, swing lift and
  take-off/land phases come from the repo's shared `flycore/flybody/motion.js`;
  **218 Hz** wingbeat and **47.5°** flight pitch are added from flybody's
  constants; flight is **3.4×** walking speed and costs **7×** the energy.
- The viewer animates the crowd and the detailed hero fly from `wingPhase`,
  `gait`, `pitch` and `bob`, and manual control uses the same `FlyMover`.

What is skipped: MuJoCo contacts, muscle actuators, tarsal adhesion forces, the
learned flybody walking policy and its hydrodynamics. Absolute speeds are
calibrated to the 32-unit cutaway. This is stated again in `PLAN.md` and
`REFERENCES.md`; it is not hidden behind the word "physics".

---

## World, biology and civilization systems

### World
Five zones with distinct temperature/humidity/light: orchard floor, compost heap
(a walkable dome with an interior), kitchen shelf (elevated cabinet top), garden
wall, open ground. Three-dimensional surfaces, branch perches, ceiling. Day/night
and four seasons with food multipliers and temperature effects. Fruit has mass,
sugar, yeast, rot and mould; it shrinks, ferments and dies. Pheromone/odor fields
diffuse, decay, advect with a gusting wind and render as an additive overlay.
Spatial material (pulp/soil) depletes where it is harvested and regrows.

### Biology
Egg → larva → pupa → adult with stage durations scaled to sim days (0.12 / 0.7 /
0.6 / 9–15 days); larvae need yeast-rich fruit and stored food; adults mate, lay
eggs on fruit or in the nursery, age and die. Traits (speed, efficiency, size,
aggression, sociability, longevity, metabolism) are inherited with mutation.
Disease risk rises with humid warmth; mould damages flies that eat it; wasps
parasitise larvae and emerge from pupae. Flight costs ~7× walking.

### Colony
Shared stores (fruit, yeast, water, material) with spoilage; nurseries, storage
chambers, walls and yeast farms that give real bonuses; research points and a
six-node tech tree (farming, masonry, scouting, broodcare, fermentation,
diplomacy); a communal larder that only hungry flies may draw on; a refuge at the
nest that caps starvation at 20 energy (prevents total extinction, pays no
reward); mating has an innate drive floor plus a learned social action.

### Multi-colony
Stage 6 founds a rival colony at the orchard edge. Relationship drifts with
resource pressure; raids steal carried fruit, trade moves fruit and raises
relation, the coordinator can prioritise guards or research, and each colony has
its own evolved policy delta and champion history.

---

## Persistence — save everything

```
flycolony/
├── checkpoints/
│   ├── latest.json          auto-resumed
│   ├── best.json            best colony score
│   ├── gen_0007.json        permanent generation milestones
│   ├── stage_3_final.json   curriculum milestones
│   └── sample-colony.json   committed sample (loaded on a clean clone)
└── runs/<timestamp>/
    ├── config.json  env.json  seed.txt
    ├── metrics.jsonl  evals.json  history.json
    ├── stats.csv  roles.csv  events.json  hall.json
    ├── report.md
    ├── graphs/learning-curve.png + .svg
    └── checkpoints/         copies for offline replay
```

Checkpoints include policy weights **and Adam state**, coordinator weights and
Adam state, the full world (fields, material, fruit), every fly (including its
pending decision), brood, predators, colonies, structures, tech, events, stats,
hall of champions, all RNG states, the seed and the config. Writes are
`tmp → rename`; loading verifies an FNV-1a checksum.

The required restart test is real: a **child Node process** loads the checkpoint,
continues 40 ticks and must match the parent's state hash exactly. It does.

---

## Results (honest)

All numbers are from this checkout, on the hardware above, with fixed seeds.
Raw data: `runs/sample-run/` and the `runs/eval-*` folders.

### Learning to forage (stage 1, generation 1 vs 30)

3 evaluation episodes per point, 150 s each, deterministic policy.

| metric | gen 1 (random) | gen 30 (trained) | change |
|---|---:|---:|---:|
| food harvested (mass) | 9.4 | **67.8** | **+621%** |
| population | 25 | **32** | +28% |
| mean energy | 21.6 | 13.0 | −40% |
| colony score | 99.1 | 114.8 | +16% |
| deaths | 7 | 0 | −7 |

Training episodes peaked at **89.1 mass** harvested. The policy clearly learns
to find and eat fruit; it also spends a lot of energy flying, so mean energy is
the weak spot. This is reported as-is.

<img src="runs/sample-run/graphs/learning-curve.png" width="720" alt="Learning curves: harvest, population, colony score and mean energy over 30 iterations">

### Colony across the curriculum (trained policy, 600 s = 5 sim days, 2 seeds)

| stage | colony pop | adults | brood | harvest | energy | score | structures | tech |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 · brood | 49.5 | 40.5 | 9.0 | 50.0 | 31.8 | 196 | 0 | 0/6 |
| 3 · farm/build | 49.0 | 38.0 | 11.0 | 30.2 | 31.9 | 204 | 4.0 | 3.5/6 |
| 5 · seasons | **59.0** | 49.5 | 9.5 | 31.4 | 39.4 | 244 | 6.0 | 4/6 |
| 6 · two colonies | 65.0 | 86* | 10.0 | 29.7 | 36.9 | 271 | 9.5 | 4/6 |

\* stage 6 adults count both colonies (colony A pop 65 + rival ~21). A 1,200 s
run plateaus around 40–50 flies rather than exploding; food, brood mortality and
the 120 s day cap it. The LOD supports 1,200 agents, but the ecology does not
reach it.

**What emerged:** reliable foraging; reproduction and brood pipelines; a
stationary colony that keeps 30–60 flies alive through spring/winter transitions;
nursery/storage/wall/farm construction; 3–4 tech unlocks; alarm/trail fields;
predator deaths and avoidance; role clusters for foragers, carriers, scouts and
builders in several runs.

**What did not emerge:** stable castes (late runs often collapse into a
carrier-dominated cluster); learned trade or war in stage 6 (relation stayed
neutral, no raids); a nurse caste (larvae eat from the larder, so the feed action
is rarely needed); targeted predator defence; colony sizes in the hundreds.

**Bugs found and fixed during the build** (worth recording because they shaped
the results): scent-spam reward farming, material/deposit loops, mould damage 50×
too high, disease risk 100× too high, a larder tragedy-of-the-commons, and a
checkpoint loader that forgot `stage: 'adult'` and silently disabled mating after
resume.

### 2026-12-13 stability pass — the "stuck at the same point" colony

The live page could resume a checkpoint whose policy had collapsed onto nest
chores: every fly hovered in the same tight cluster, the larder read empty, and
the colony starved beside an orchard full of fruit. The fixes:

- **Near-nest respawn actually happens.** `spawnFruit` only used the near-nest
  branch when the random point landed in `open` or `kitchen`; the real nests sit
  on compost and orchard, so the promised local respawn never fired. The branch
  now runs for every ground zone (kitchen shelf excluded).
- **Starving flies forage.** A fly below the hunger threshold walks toward the
  nearest smellable fruit and takes a reflexive bite; a carrier eats from its own
  load before collapsing. This is a local survival reflex, not a replacement for
  the learned policy.
- **Breeding does not stop at an empty larder.** A well-fed female standing on
  fruit can lay there, and a soft population cap (64) slows breeding before the
  colony strips the map.
- **Famine means famine.** Both the chronicle event and the HUD banner now
  require that there is also little fruit left in the world.
- **Old checkpoints are rejected.** `VERSION` is now `1.1.1`; a checkpoint from a
  previous sim is ignored and the healthy committed sample is loaded instead. A
  save with ten adults or fewer and no brood is also treated as dead, so a
  starvation tail cannot override the sample on the next visit.
- The committed `checkpoints/sample-colony.json` was regenerated from the fixed
  sim (day 3.3, 64 flies incl. brood, spread over the cutaway, 65 fruit in the
  world). If a live colony nevertheless goes extinct, the page seeds a new
  founder colony after four seconds instead of freezing on an empty map.

---

## Biology vs stylization

| Real | Stylised |
|---|---|
| egg → larva → pupa → adult; larvae need yeast | brood times compressed to ~1.4 sim days |
| fermenting fruit, yeast, rot, mould | fruit is a single "mass/sugar/yeast" resource |
| aggregation/alarm pheromones, wind | three 2D fields, no chemistry |
| flight is much more expensive than walking | 7× energy, no aerodynamics |
| parasitoid wasps attack larvae | wasps are simple chasing agents |
| adults live weeks, lay many eggs | 9–15 sim days, one egg per mating |
| *Drosophila* are solitary | castes, nurseries, granaries, diplomacy, war are fiction |

---

## Screenshots

| | |
|---|---|
| <img src="assets/hero.png" width="420"> | <img src="assets/ant.png" width="420"> |
| god view: zones, fruit, structures, pheromone overlay | ant-farm cross-section: compost dome, branch, shelf |
| <img src="assets/kitchen.png" width="420"> | *(add your own from the Files panel)* |
| zone view: kitchen shelf, jars, fruit | press **Snapshot** to write `runs/screenshots/` |

A GIF is intentionally not checked in (size). Record one with the browser
toolbar or `Snapshot` + your favourite GIF tool.

---

## Files and modified files

New (everything under `flycolony/`):

```
flycolony/
├── index.html  styles.css  main.js  config.js  server.mjs  package.json
├── sim/        world, sim, biology, observation, roles, events, persist, flybody (+ model)
├── rl/         nn, ppo, coordinator
├── viewer/     scene (three.js cutaway, instanced crowd, overlays, cameras)
├── ui/         hud
├── tools/      train, evaluate, test-sim, test-ppo, test-persistence, verify-load,
│               png, extract-flybody.py
├── data/       flybody-model.json (+ README)
├── vendor/flybody/  fruitfly.xml, wing OBJ, LICENSE (+ README)
├── checkpoints/ sample-colony.json (+ README)
├── runs/sample-run/ report, evals, metrics, curves, CSV, hall
├── assets/     hero.png, ant.png, kitchen.png
├── README.md  PLAN.md  REFERENCES.md  ASSETS.md
└── .gitignore
```

Existing files touched (minimal wiring):

- `README.md` (repo root) — one Flycolony entry + credit.
- `index.html` (repo root) — one Flycolony card + footer link.
- `.gitignore` (repo root) — flycolony checkpoint/run rules and sample exceptions.

`flycore/` was **not modified**; it is imported as-is (`fly.js`, `camera.js`,
`math.js`, `rng.js`, `persistence.js`, `collision.js`).

---

## Assets and licences

All world geometry is procedural (three.js). The only third-party visual assets
are the existing fly mesh (CC BY 4.0) and fonts (OFL) in `flycore/`, plus the
vendored **flybody** XML/OBJ (Apache-2.0). See `ASSETS.md` for every file and
source.

Movement data: **TuragaLab/flybody**, Apache-2.0, © the flybody authors (Google
DeepMind / HHMI Janelia). Vendored XML and wing OBJ are unmodified; the port is in
`sim/flybody.js`. Clean-room references for the RL design are listed in
`REFERENCES.md`.

---

## Limitations and next steps

- **No MuJoCo.** The hero fly uses a flybody-derived kinematic controller, not
  contact physics. A native MuJoCo/MJX hero mode would need a Python sidecar;
  the browser cannot host it.
- **Role emergence is partial.** The clustering is genuine, but the policy's
  behaviour is not diverse enough late in training. A role-conditioned
  counterfactual reward or per-role advantage normalisation would be the next
  experiment.
- **Diplomacy/war needs pressure.** Trade and raids exist but never triggered in
  the seeded evals. Scarcity events at borders, or an explicit relation reward,
  would test them.
- **Colony size plateaus at ~50–70.** Food, brood mortality and day length are
  the levers; the LOD can render 1,200.
- **Energy is the weak metric.** Eating is learned; energy management is not.
  Longer episodes, a stronger rest behaviour, or a per-tick comfort reward are
  the obvious follow-ups.
- **No GIF** is committed; use Snapshot.

<div align="center">
<br>
<b>Built in the drosophila lab.</b> MIT code. The flies are meshes; the wasp had it coming.
</div>
