# REFERENCES — what we studied, what we reused, what we skipped

All metadata checked on **2026-12-10** via the GitHub API and each project's
README. Licences are copied from the repository metadata; where GitHub reports
`NOASSERTION` the project's own licence file is noted. Nothing from a
reference repository is copied into this project unless the table says so.

## Summary

| Repository | Licence | Last push | Install | Verdict |
|---|---|---|---|---|
| [TuragaLab/flybody](https://github.com/TuragaLab/flybody) | Apache-2.0 | 2026-02-07 | `pip install -e .` (Python 3.10, MuJoCo, optional TF/Acme/Ray) | **Ideas + reference MJCF.** Six-leg gait/adhesion/friction; `fruitfly.xml` kept for reference. |
| [NeLy-EPFL/flygym](https://github.com/NeLy-EPFL/flygym) | Apache-2.0 | 2026-11-30 | docs at neuromechfly.org; 2.x uses MuJoCo/MJWarp | **Ideas only.** Leg adhesion, hierarchical control, proprioception. |
| [google-deepmind/mujoco](https://github.com/google-deepmind/mujoco) | Apache-2.0 | 2026-12-10 | `pip install mujoco` | **Not installed.** Reference for contacts/solver; no runtime use. |
| [google-deepmind/mujoco_menagerie](https://github.com/google-deepmind/mujoco_menagerie) | repo metadata NOASSERTION; per-model licences (mostly CC0/BSD/Apache) | 2026-12-03 | clone | **Not used.** Stadium is procedural; no model files copied. |
| [google-deepmind/dm_control](https://github.com/google-deepmind/dm_control) | Apache-2.0 | 2026-12-09 | `pip install dm_control` | **Ideas only.** `locomotion/soccer` obs, team reward, 2v2/4v4 design. |
| [google-research/football](https://github.com/google-research/football) | Apache-2.0 | 2025-06-17 (**archived**) | old C++/Python stack | **Ideas only.** Rules, possession/checkpoint rewards, commentary. |
| [Unity-Technologies/ml-agents](https://github.com/Unity-Technologies/ml-agents) | Unity Companion License (metadata NOASSERTION) | 2026-12-09 | Unity package | **Ideas only.** Soccer self-play curriculum. |
| [Farama-Foundation/PettingZoo](https://github.com/Farama-Foundation/PettingZoo) | MIT | 2026-12-08 | `pip install pettingzoo` | **API shape only.** Parallel env contract reimplemented in JS. |
| [marlbenchmark/on-policy](https://github.com/marlbenchmark/on-policy) | MIT | 2024-07-18 | Python 3.6 + old Torch | **Hyperparameters/ideas.** MAPPO details, not code. |
| [FLAIROx/JaxMARL](https://github.com/FLAIROx/JaxMARL) | Apache-2.0 | 2026-11-30 | `pip install jaxmarl` (JAX) | **Algorithm ideas.** JAX unavailable here. |
| [vwxyzjn/cleanrl](https://github.com/vwxyzjn/cleanrl) | MIT per-file (metadata NOASSERTION) | 2026-04-20 | `pip install`/single file | **PPO recipe.** GAE, clipping, action squashing. |
| [DLR-RM/stable-baselines3](https://github.com/DLR-RM/stable-baselines3) | MIT | 2026-11-28 | `pip install stable-baselines3` | **Conventions only.** PPO hyperparameters. |
| [ray-project/ray](https://github.com/ray-project/ray) | Apache-2.0 | 2026-12-10 | `pip install ray[rllib]` | **Not used.** League ideas only. |

Also read (papers, no code):
- Vinyals et al., *Grandmaster level in StarCraft II using multi-agent
  reinforcement learning* (AlphaStar league, Nature 2019).
- Liu et al., *From motor control to team play in simulated humanoid football*
  (Science Robotics 2022) — the dm_control soccer line of work.
- Baker et al., *Emergent tool use from multi-agent autocurricula*
  (OpenAI hide-and-seek, 2019) — opponent/curriculum ideas.
- Berner et al., *Dota 2 with large scale deep reinforcement learning* (2019) —
  league + exploiter design.
- Juliani et al., *Unity ML-Agents* soccer self-play write-ups.

---

## Per repository

### TuragaLab/flybody — Apache-2.0, active (Feb 2026)

- **What it is:** an anatomically detailed Drosophila MJCF model for MuJoCo,
  developed with Janelia; walking, flight and vision-guided flight RL tasks.
  README example: `walk_imitation()` with a **59-dim walking action**; training
  via DMPO + Ray; optional TensorFlow/Acme extras. Python 3.10 conda env.
- **API surface we checked:** `flybody.fly_envs` (`walk_imitation`, flight and
  vision variants), `env.step(action)`, `env.physics.render(...)`; MJCF at
  `flybody/fruitfly/assets/fruitfly.xml`.
- **Reused (ideas, plus one reference file):**
  - the split between **leg actuation for walking** and wing actuation, with a
    mode transition (the walk-only build keeps the action slots but disables
    flight per the latest request);
  - an **energy budget**, six-leg **tripod gait**, **claw adhesion**, friction
    0.5/0.6, short stride and body bob, adopted in
    `src/core/flybody_walk.js`;
  - the **actual flybody mesh pack is copied** into `flyfootball/assets/
    flybody/` (60 body/head/abdomen/wing/leg `.msh` parts) and the MJCF into
    `flyfootball/assets/flybody-fruitfly.xml` (Apache-2.0). A build-time
    MuJoCo script bakes the 60-frame walk clip and hero rig; MuJoCo is not a
    runtime dependency.
  - body proportions (body ≈ 1, wings ≈ body length) used to sanity-check our
    world scale.
- **Skipped and why:** the MJCF runtime, mesh assets and Python envs. Our host
  has no MuJoCo and Python 3.14; the repo is browser-first. A 60+ DoF
  contact-rich fly × 24 agents is far beyond a 4 GB GTX 1650 in one session.
  The exact flybody simulation is therefore not executed; the walking model is
  a calibrated abstraction, documented in PLAN.md §5 and README.
- **Attribution:** morphology and flight/walk task design inspired by
  TuragaLab/flybody (Apache-2.0); see the flybody paper
  (Nature 2025, doi:10.1038/s41586-025-09029-4).

### NeLy-EPFL/flygym — Apache-2.0, active (Nov 2026)

- **What it is:** NeuroMechFly v2, a digital twin of the adult fly: micro-CT
  biomechanics, compound-eye vision, olfaction, **leg adhesion**, hierarchical
  brain/VNC control. FlyGym 2.x (March 2026) rewrote the API and reports ~10×
  CPU / ~250× GPU (MJWarp) speed-ups.
- **API surface we checked:** docs at neuromechfly.org; 2.x scene composition
  + interactive viewer; 1.x moved to `flygym-gymnasium`.
- **Reused (ideas):**
  - **leg adhesion** as extra walking traction (implemented as a wet-grass
    traction bonus and a no-slip walking clamp);
  - **hierarchical control**: our advanced "skill library" section (take-off,
    hover, land, dribble, shoot primitives + a high-level coordinator) follows
    the brain/VNC split idea;
  - proprioception vocabulary (joint/actuator state, contact, energy).
- **Skipped:** all code and meshes. Same Python/MuJoCo incompatibility; the
  model is a single-fly walking simulation, not a multi-agent ball game.
- **Attribution:** adhesion and hierarchy ideas from NeLy-EPFL/flygym
  (Apache-2.0), NeuroMechFly v2 paper (Nature Methods 2024).

### google-deepmind/mujoco — Apache-2.0, very active

- Reference implementation of constrained dynamics, contacts and actuators.
- **Reused:** conceptual contact model (impulse + restitution + friction),
  sub-stepping for fast bodies, and the idea of a single XML/config source.
- **Skipped:** the runtime. `pip install mujoco` was not attempted because the
  viewer/trainer would then diverge and the repo has no build step.

### google-deepmind/mujoco_menagerie — per-model licences, active

- High-quality reference models. We checked it for stadium/prop inspiration.
- **Skipped:** no model files are copied. The stadium, goals, ball and stands
  are generated procedurally in `src/viewer/stadium.js` (MIT, original).

### google-deepmind/dm_control — Apache-2.0, active

- `dm_control/locomotion/soccer` is the closest multi-agent football design:
  teams of humanoids, ball, goals, egocentric observations, team rewards and
  physics randomisation. Install `pip install dm_control`.
- **Reused (design):**
  - per-agent observation layout: egocentric ball, teammates, opponents,
    goals, proprioception;
  - a **team-spirit reward mix** (our `teamMix`), possession and spacing terms;
  - 2v2/4v4 as the practical team sizes (our 3v3 default, 5v5 cap);
  - randomising physics for robustness (our domain-randomisation flags).
- **Skipped:** code; requires MuJoCo + Python. Our agents are flies, not
  humanoids, and our pitch is fly-scale.

### google-research/football — Apache-2.0, **archived 2025-06-17**

- Google Research Football: 11v11 C++ engine, Python bindings, SMM wrapper.
  It is archived and its install is notoriously platform-sensitive.
- **Reused (rules/design, no code):**
  - restart taxonomy: kickoff, throw-in, goal kick, corner, goal;
  - reward events: goal, checkpoint (ball progressed past a line), ball
    ownership; we add shot/pass/touch shaping;
  - possession and pass metrics for the tactics panel;
  - rule-based commentary captions ("GOAL!", "Great aerial intercept!").
- **Skipped:** the engine (C++/Python, archived, 11v11 too heavy) and its
  assets. Its rule semantics informed `src/core/rules.js`.

### Unity-Technologies/ml-agents — Unity Companion License, active

- Soccer example: 2v2/3v3 self-play with curriculum and ELO.
- **Reused (ideas):** self-play curriculum, checkpoint pool, ELO-style
  evaluation, staged environment difficulty.
- **Skipped:** Unity runtime and code (licence + engine).

### Farama-Foundation/PettingZoo — MIT, active

- Standard multi-agent API: AEC and Parallel; `reset()`, `step(actions)`,
  `agent_iter()`, per-agent spaces.
- **Reused:** the **Parallel API shape** (dict of agent → obs/reward/term) for
  `FlyFootballEnv`, and the agent naming convention (`home_0`, `away_0`).
  Implemented in plain JS; no dependency. A Gymnasium-style `SoloEnv` wraps the
  same core for the skill curriculum.
- **Skipped:** the Python package (no Python runtime in the browser path).

### marlbenchmark/on-policy (MAPPO) — MIT, last push 2024-07

- Official MAPPO implementation. Key flags we adopted: **shared policy by
  default**, centralised critic with global state, value normalisation, PPO
  clip 0.2, 10–15 epochs (we use 4 for speed), GAE 0.95, mini-batches.
- **Skipped:** code (Python 3.6 / Torch 1.5-era, heavy). Our `src/agents/ppo.js`
  is an independent typed-array implementation of the same algorithm.

### FLAIROx/JaxMARL — Apache-2.0, active

- JAX MARL environments + MAPPO/IPPO baselines, GPU-vectorised.
- **Reused (ideas):** vectorised env layout, shared parameters, benchmark
  hygiene (fixed seeds, evaluation vs earlier checkpoints).
- **Skipped:** JAX. No JAX wheel is installed and Windows/CPU-only here.

### vwxyzjn/cleanrl — MIT, active

- Single-file PPO reference.
- **Reused (recipe):** GAE, clipped surrogate, entropy bonus, value clipping,
  orthogonal init, observation/reward normalisation, tanh-squashed Gaussian
  with the log-probability correction. Our implementation follows these
  equations in `src/agents/ppo.js` and `src/agents/nn.js`.

### DLR-RM/stable-baselines3 — MIT, active

- **Reused:** PPO hyperparameter conventions and the practice of saving
  optimizer state with the policy. No code.

### ray-project/ray / RLlib — Apache-2.0, active

- flybody uses Ray for distributed DMPO. RLlib's league/self-play utilities
  informed our league design (main agents, exploiters, past-opponent pool).
- **Skipped:** the runtime; our league is a lightweight JS module, as the
  prompt asks ("implement the idea, not the heavy infra").

---

## Licence and attribution rules used here

1. No code or binary asset from a reference repository is vendored **except**
   `flybody/assets/fruitfly.xml` (Apache-2.0, attribution above), which is a
   reference-only MJCF. Everything else is reimplemented; papers and repos are
   cited in this file and in `README.md`.
2. The fly mesh is the one already in this repository (`flycore/assets/
   drosophila.glb`), CC BY 4.0, credited to Katsamenis et al. (2025).
3. three.js r180 is vendored by the repo under MIT; fonts are OFL.
4. Stadium, ball, goals, stands and textures are original procedural code,
   covered by the repo's MIT licence.
5. If a future contributor ports MJCF/STL assets from flybody or flygym, the
   Apache-2.0 NOTICE and attribution requirements apply; they are **not** part
   of this build.
