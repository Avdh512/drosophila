# FLY FOOTBALL — "Hive League" build plan & status

_Last updated: 2026-12-10. This file is kept current as the build progresses._

## 0. TL;DR

Two teams of fruit flies (12v12 by default, 3v3/5v5 configurable) play
football on a fly-scale stadium. Every fly is a six-leg walker (flight is
disabled by request) with a continuous 9-dimensional action layout, a tripod
gait and flybody-inspired adhesion. Everything is learned by multi-agent PPO
with a centralised critic, then self-play, a past-opponent pool, Elo and
seasons. The project is a new module in the existing `drosophila` repo and
reuses `flycore/`.

- **Run the viewer:** `python -m http.server 8000` → `http://localhost:8000/flyfootball/`
- **Train headless:** `node flyfootball/train.mjs --stage 3 --iters 200`
- **Resume:** automatic from `flyfootball/checkpoints/latest.json`; `--fresh` starts over
- **Test:** `node --test flyfootball/tests/*.test.mjs`

## 1. What the existing repo gave us

`C:\Users\avdh\drosophila` is a git repo (branch `main`) containing six
browser experiments and one shared core. It has **no build step, no npm and no
backend**; the only 3D dependency is vendored three.js r180.

| Piece | What we reuse |
|---|---|
| `flycore/rng.js` | seedable mulberry32, serialisable state |
| `flycore/math.js` | clamp/damp/wrap, vector + AABB + spatial hash |
| `flycore/flymodel.js` | the repo's real `drosophila.glb`, instancing, wing rigs, cartoon fallback |
| `flycore/camera.js` | follow / free / top / first-person rigs |
| `flycore/persistence.js` | `FileAdapter`, `NodeOutputStore` (atomic temp+rename) |
| `flycore/brain.js` | reference for the repo's no-dependency MLP conventions |
| `flycademy/LICENSE` | MIT, the repo licence |
| conventions | static ES modules, `config.js` single source, `tests/` with `node --test`, checkpoint folder with a tracked sample |

The fly mesh is the CC BY 4.0 model already credited by the repo:
Katsamenis et al. (2025), Zenodo 10.5281/zenodo.14838021. We do not copy a new
fly asset.

## 2. Reference research and the stack decision

Full notes, licences, last-commit dates and per-repo reuse decisions are in
[`REFERENCES.md`](REFERENCES.md).

**Chosen stack: pure JavaScript (ES modules) + Node 24.**

- Simulation: deterministic fixed-step 3D rigid-body-ish physics written for
  this project (`src/core/`), sharing *the same code* between headless training
  and the browser viewer/replay.
- Multi-agent API: a PettingZoo-style parallel API (`reset()`, `step(actions)`,
  per-agent obs/reward/termination), plus a Gymnasium-style single-agent view
  for the solo curriculum. Depicted in the README.
- Learning: PPO / MAPPO implemented from scratch in typed arrays
  (`src/agents/`): shared actor, centralised critic, GAE, clipping, Adam,
  action squashing. No PyTorch, no npm.
- Renderer: the repo's three.js r180 via `flycore/flymodel.js`, procedural
  stadium. Replays are JSON frame logs; highlights are WebM clips recorded in
  the browser (MediaRecorder) plus replay segments.
- Parallelism: N in-process vectorised envs (CPU), plus optional
  `worker_threads` sampling. GPU note below.

### Why not MuJoCo / MJX / Brax at runtime?

The prompt recommends MuJoCo/MJX, and we studied both fly models carefully.
We did **not** use them, for four concrete reasons:

1. **The host cannot run the recommended training stack.** Python 3.14.8 has
   numpy and CPU-only torch; `mujoco` is now installed for build-time baking,
   but `jax`, `mujoco_mjx`, `brax`, `gymnasium`, `pettingzoo`, `flax` and
   `optax` remain absent. JAX has no Windows wheels for this Python version,
   and MJX/Brax are Linux/JAX-first. The GPU is a GTX 1650 with 4 GB, below
   what a 24-fly contact-rich MJX scene wants.
2. **The repo is browser-first.** Every experiment runs from a static server
   with no build step. A Python training stack would make the viewer unable to
   reproduce or step the simulation, and would add an install the repo
   deliberately avoids.
3. **Training/render parity.** Sharing one deterministic core means a replay
   is exactly what training saw, and the viewer can play live matches without a
   Python bridge.
4. **Scope.** flybody is a 60+ DoF anatomical model trained with DMPO/Ray;
   flygym is a micro-CT walking model with adhesion. Re-targeting either to
   multi-agent football and training it on a 4 GB GPU in one session is not
   honest. We borrow their *ideas* (wing/leg actuation split, take-off/land
   phases, leg adhesion as extra walk traction, energy budget) and document the
   simplification.

**Consequence, stated honestly:** the fly is a stylised six-leg walker with
grounded walking traction, tripod gait, adhesion and body collisions. Flight
is disabled by the latest request. The physics is tuned for legibility at
60 Hz. This is recorded in §5 and in `README.md` limitations.

### GPU / performance fallback

`train.mjs --envs 8` runs 8 vectorised CPU envs. `--workers N` distributes
sampling over worker threads when available. There is no GPU path in this
build (no CUDA JS runtime installed). A future MJX port would keep the same
observation/reward config; `REFERENCES.md` records the mapping.

## 3. Project layout (new code only)

```
flyfootball/
  index.html, styles.css          viewer / UI
  server.mjs                      optional zero-dependency static + save API
  config.js                       THE single config (physics, rewards, league, UI)
  train.mjs                       headless trainer entry point
  league.mjs                      season / Elo / PBT / tournament CLI
  eval.mjs                        head-to-head evaluation CLI
  src/
    core/    rng, vec, pitch, ball, fly, match, rules, observation, reward
    env/     flyfootball_env.js (parallel API), solo_env.js, scripted_bot.js
    agents/  nn.js (MLP + Adam), ppo.js (MAPPO), policy.js (save/load)
    training/ trainer.js, curriculum.js, league.js, elo.js, persistence.js, plot.js
    viewer/  main.js, stadium.js, render.js, replay.js, ui.js, commentary.js, heatmap.js
    ui/      (DOM helpers used by viewer)
  tests/     physics, env, ppo, resume, league
  checkpoints/  index.json + tracked sample(s); live *.json ignored
  runs/         sample-run/ tracked; live runs ignored
  replays/      sample replay tracked; live replays ignored
  assets/       procedural + generated textures only
  PLAN.md REFERENCES.md ASSETS.md README.md
```

## 4. Build phases (commit after each; run tests before moving on)

1. **Study + docs + core extraction.** PLAN/REFERENCES/ASSETS. Reuse flycore.
2. **Pitch + ball + one six-leg walker, manual control.** Physics validation:
   bounce height ratio, rolling deceleration, gait, adhesion, kick.
3. **Multi-agent env** (observations, actions, rewards, resets), rules,
   scripted bot, solo env.
4. **Persistence** (atomic checkpoints, auto-resume, runs, logs) + resume test.
5. **Solo skill PPO** (reach, touch, dribble, shoot, six-leg gait) and curves.
6. **1v1/12v12 MAPPO** vs scripted bots, parameter sharing + role embedding.
7. **Self-play + opponent pool + Elo + league/seasons + PBT.**
8. **Viewer, replays, overlays, heatmap, commentary, highlight recording.**
9. **Advanced:** Reward Lab, brain view, skill staging, human-vs-AI,
   tournament, domain randomisation, ablation (walk-only vs flight-enabled), 5v5.

## 5. Fixed physical model (the contract)

> **Update (latest request): the Hive League is walk-only.** `physics.fly.flightEnabled`
> is `false`; the legacy flight code is kept but inactive. The fly is a six-leg
> tripod walker with flybody gait/adhesion (`src/core/flybody_walk.js`). The
> **actual flybody mesh pack** (`assets/flybody/*.msh`, 60 parts, Apache-2.0) is
> bundled; `tools/build_flybody_mujoco.py` uses MuJoCo at build time to bake the
> 60-frame walk clip (`assets/flybody-walk-clip.json`) and the hero rig. MuJoCo
> is not a runtime dependency. Six shoes per fly are rendered and animated.

World units: **1 unit = one fly body length** (the GLB is normalised to 1.0 in
the repo renderer). The stadium is a tabletop diorama: pitch **90 × 60 u**
(22.5 × 15 cm at real fly scale, the same 1.5 ratio as a real pitch), goals
14 u wide × 5 u high, ball radius 0.34 u.
Gravity is **9.81 u/s²** for legibility, not true 2.5 mm-scale gravity
(≈3924 u/s²); equivalently the match is shown in slow motion. This is the same
choice every giant-monster football game makes and is documented in the
README.

- **Ball** — m = 0.35, r = 0.34, restitution 0.55, rolling μ = 0.42,
  quadratic air drag k = 0.030, angular velocity with ground rolling constraint,
  spin decay 0.35/s, optional Magnus Cm = 0.018. Fixed-step 120 Hz with
  sub-stepping by speed. Validated: drop from 4 u rebounds to ≈1.2 u (±0.1);
  a 6 u/s roll stops in ≈12 u on dry grass; rain multiplies μ by 0.72 (lower
  friction = rolls farther). A full kick adds up to 20 u/s, enough to carry
  from the centre circle to the far goal; earlier 6.4 u/s kicks could not
  cross the pitch, which is why 12v12 stayed 0–0.
- **Fly** — body sphere r = 0.19, m = 1. Walking: traction accel 14 u/s²,
  max 2.6 u/s, turn 5.2 rad/s, leg-adhesion bonus on wet grass; six-leg tripod
  gait drives the visual shoes and traction. Flight code is disabled
  (`flightEnabled=false`). Energy recovers while walking.
- **Take-off / landing** - legacy channel retained in the 9-D layout but
  ignored while `flightEnabled=false`; the walk-only build never leaves the
  ground.
- **Contacts** — fly–fly impulse with restitution 0.3, shove and knockdown if
  relative speed > 4.2 (stun 0.4–1.1 s, recovery); fly–ball impulse from
  relative velocity and kick action; fly–ground friction; goal posts and net
  as damped colliders.
- **Rules** — kickoff, goal, throw-in, goal kick, corner, match timer, halves,
  scoreboard, optional offside (default OFF). Restarts freeze play for 1.2 s.

All constants live in `config.js`; every simplification and its effect is noted
there and in the README's limitations.

## 6. Learning design

- Actions (9 layout): forward, strafe, turn, wing, pitch, roll, climb, kick,
  take-off/land. Wing/pitch/roll/climb/mode are inactive while
  `flightEnabled=false`; the layout is kept for checkpoint compatibility.
- Observation 172 dims at 12v12 (64 at 3v3, 88 at 5v5): egocentric velocity, altitude,
  energy, mode, stun, kick cooldown; ball relative pos/vel/spin; both goals;
  teammates/opponents relative pos+vel; match clock, score, possession,
  nearest-opponent distance; 5 role/ID embedding dims. Optional 12-ray vision
  is behind `config.obs.visionRays` (default 0 for speed).
- Centralised critic sees the global state (all fly + ball states, score,
  clock), 298 dims at 12v12. Actors are decentralised at play time.
- MAPPO: shared actor 172→128→128→9, learned log-std, tanh squashed Gaussian;
  critic global→128→128→1; GAE(0.95), clip 0.2, 3 epochs, entropy 0.002.
- Team reward mix λ = 0.65 team / 0.35 individual, configurable; all terms in
  `config.rewards` with curriculum fade.
- Curriculum: 1 solo → 2 1v1 bot → 3 12v12 bots → 4 self-play pool → 5 league.
- Self-play pool keeps up to 12 past checkpoints; exploiters are fine-tuned
  against the current best. Elo (K=24) and season round-robin.

## 7. Persistence contract

- Every checkpoint is an envelope with `format: "flyfootball.ckpt"`, version,
  checksum, config snapshot, actor/critic weights, Adam state, episode,
  iteration, stage, season, RNG states, rating history, timestamp.
- Written to a temp file and renamed (atomic). `latest.json` and `best.json`
  are pointers/copies; milestones are never overwritten.
- Auto-resume from latest unless `--fresh`; the viewer's Files panel also
  loads any milestone.
- `runs/<timestamp>/` holds config, package/runtime versions, seed, metrics
  CSV, learning curve PNG, reward config, league tables, Elo curves.
- A test saves, exits, restarts the process and verifies weights, optimizer
  state, RNG and counters match bit-for-bit.

## 8. Assumptions

1. "Repo root" is `C:\Users\avdh\drosophila` (the actual git repo).
2. The workspace root `C:\Users\avdh` is not a repo; all new files go in
   `drosophila/flyfootball/`.
3. 12v12 is the default; 3v3 and 5v5 remain configurable. 11v11 is out of
   scope for this pass (observation padding supports 12 per side).
4. No new runtime dependencies. Node's built-in `zlib` writes PNG curves;
   three.js is the repo's vendored r180.
5. The browser cannot write the repo folder when served statically. Live
   browser saves go to IndexedDB/OPFS; `server.mjs` enables real-file
   save/delete/list. The Node trainer always writes real files.
6. Highlights are WebM clips recorded from the viewer plus JSON replay
   segments; no offline MP4 renderer is bundled (ffmpeg is present on this
   machine and the command is documented).
7. Matches are trained at 30 Hz policy / 120 Hz physics, 60 s per half by
   default for training speed; the demo default is 2 × 90 s.

## 9. Honest limits / fallbacks

- The fly is a six-leg walking abstraction calibrated to flybody, not flybody
  itself: no anatomical 57-DoF MuJoCo leg chain and no adhesion actuator. The
  full MJCF is kept for reference; MuJoCo cannot run in this browser stack.
- CPU training only; no MJX/Brax. The config and env are portable.
- 11v11 is not implemented; 12v12 is the supported maximum.
- Elo is computed from headless deterministic matches, not human play.
- Browser file deletion requires `server.mjs`; static mode deletes only
  browser-local copies.
- Real-time viewer quality depends on the machine; the sim is decoupled from
  rendering and replays are the reliable artefact.

## 10. Status log

- [x] Phase 1 — repo studied, reference repos checked, docs written, flycore reuse mapped
- [x] Phase 2 - pitch, ball, six-leg walker, manual control, flybody reference
- [x] Phase 3 — multi-agent env + scripted bot
- [x] Phase 4 — persistence + resume test
- [x] Phase 5 — solo PPO
- [x] Phase 6 — 1v1/12v12 MAPPO + role embeddings
- [x] Phase 7 — self-play pool, Elo, league, seasons, PBT (code + smoke test; long 12v12 season left running)
- [x] Phase 8 — viewer, replays, overlays, commentary, highlights
- [x] Phase 9 — 12v12, red/blue six-shoe walkers, wide camera, full 1.5-lakh MaleCNS map, Reward Lab, human-vs-AI, tournament, ablation, domain randomization
