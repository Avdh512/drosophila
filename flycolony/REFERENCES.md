# References

Checked on **2026-12-10** against each project's GitHub repository and README.
License and activity were read from the GitHub API / repository files where the
API allowed it; the rest are marked "not re-verified today" rather than guessed.

**Nothing from these projects is copied into flycolony.** They are design
references. flycolony is dependency-free JavaScript, so no Python package,
MuJoCo model file or JAX module is vendored.

| # | Repository | License | Last activity seen | Runtime | Verdict |
|---|---|---|---|---|---|
| 1 | [TuragaLab/flybody](https://github.com/TuragaLab/flybody) | Apache-2.0 (API + LICENSE) | pushed 2026-02-07 | Python + MuJoCo | **Used.** XML + wing OBJ vendored; morphology/gait/wing constants ported to JS (`sim/flybody.js`). MuJoCo solver not run. |
| 2 | [NeLy-EPFL/flygym](https://github.com/NeLy-EPFL/flygym) | Apache-2.0 (API) | pushed 2026-11-30 | Python + MuJoCo / MJWarp | **Studied.** Walk-vs-fly cost split, sensory list. Not runnable here. |
| 3 | [google-deepmind/mujoco](https://github.com/google-deepmind/mujoco) | Apache-2.0 (API) | pushed 2026-12-10 | C++/Python | **Idea only.** Physics-LOD. Cannot ship. |
| 4 | [google/brax](https://github.com/google/brax) | Apache-2.0 (API) | pushed 2026-12-05 | JAX | **Idea only.** GPU-parallel training. Cannot ship. |
| 5 | [Farama-Foundation/MAgent2](https://github.com/Farama-Foundation/MAgent2) | MIT (API) | pushed 2026-12-08 | Python/C++ | **Studied.** Grid crowd at scale; led to our LOD design. |
| 6 | [neuralmmo/environment](https://github.com/neuralmmo/environment) | MIT (README badge / repo) | checked 2026-12-10 | Python | **Studied.** Survival loop, foraging/combat/resource pressure. |
| 7 | [google-deepmind/meltingpot](https://github.com/google-deepmind/meltingpot) | Apache-2.0 (LICENSE) | checked 2026-12-10 | Python | **Studied.** Cooperation / resource-sharing framing. |
| 8 | [FLAIROx/JaxMARL](https://github.com/FLAIROx/JaxMARL) | Apache-2.0 (LICENSE) | checked 2026-12-10 | JAX | **Studied.** Parameter sharing + CTDE, IPPO/MAPPO recipes. |
| 9 | [Farama-Foundation/PettingZoo](https://github.com/Farama-Foundation/PettingZoo) | MIT (project license) | checked 2026-12-10 | Python | **API shape.** Our headless env mirrors reset/step/observe. |
| 10 | [projectmesa/mesa](https://github.com/projectmesa/mesa) | Apache-2.0 (LICENSE) | checked 2026-12-10 | Python | **Studied.** Agent-based data collectors. |
| 11 | [vwxyzjn/cleanrl](https://github.com/vwxyzjn/cleanrl) | MIT (README badge) | checked 2026-12-10 | Python | **Studied.** PPO clip / GAE / minibatch recipe. |
| 12 | [marlbenchmark/on-policy](https://github.com/marlbenchmark/on-policy) | MIT (project license) | not re-verified today | Python | **Studied.** MAPPO reward normalisation and actor sharing. |
| 13 | [DLR-RM/stable-baselines3](https://github.com/DLR-RM/stable-baselines3) | MIT (project license) | not re-verified today | Python | **Studied.** Rollout/checkpoint ergonomics. |
| 14 | [MichaelTMatthews/Craftax](https://github.com/MichaelTMatthews/Craftax) | MIT (README badge) | checked 2026-12-10 | JAX | **Studied.** Tech-tree progression as an RL environment. |

## What was reused, exactly

### flybody (TuragaLab) — actually vendored and ported
- **Reused:** `flybody/fruitfly/assets/fruitfly.xml` (body, head, abdomen, six
  legs with coxa/femur/tibia/tarsus segments, wings, joints, ranges) and
  `wing_left_membrane.obj` (wing span/area). Both unchanged, Apache-2.0 licence
  included in `vendor/flybody/`. `tools/extract-flybody.py` produces the JS model.
- **Ported:** body length (0.232 model units), leg/body ratio **1.215**, tripod
  gait grouping, stride angle 0.9 rad, 218 Hz wingbeat, 47.5° flight body pitch,
  and a 7× flight-to-walk energy ratio. `sim/flybody.js` is the movement layer for
  every fly and for manual hero flight.
- **Skipped:** MuJoCo solver, muscle actuators, the 59-D walking action space,
  tarsal adhesion forces, the learned flybody policies, and hydrodynamic forces.
- **Fallback:** a kinematic controller with the same morphology/timing and speeds
  calibrated to the 32-unit cutaway. Documented as a port, not physics.

### flygym / NeuroMechFly v2 (NeLy-EPFL)
- **Ideas reused:** walking is precise but slow; flying is fast but costly;
  sensory bundle = local odour, contact, vision, proprioception. Our observation
  vector follows that list in a simplified form.
- **Skipped:** leg adhesion physics, MJWarp GPU path, real leg kinematics.
- **Fallback:** kinematic legs (procedural), walk speed ×0.2 and 1/10 energy cost
  vs. flight.

### MAgent2 + Neural MMO
- **Ideas reused:** thousands of agents on a cheap grid, local observations,
  survival/foraging/combat loop, resource pressure driving specialisation.
- **Skipped:** their C++/Python engines and training stacks.
- **Fallback:** 72×72 grid world, instanced rendering, LOD decision rates.

### JaxMARL + MAPPO (marlbenchmark/on-policy)
- **Ideas reused:** shared low-level actor across agents, agent ID / role
  embedding, centralized colony statistics in the critic during training,
  decentralised execution at play time.
- **Skipped:** JAX, true CTDE with a global state tensor (we append colony
  aggregates to the actor too, which is legitimate at play time because colonies
  broadcast their own statistics).

### Meltingpot / Mesa
- **Ideas reused:** cooperation substrate (shared food store), data-collector
  style stat snapshots, social-dilemma pressure between two colonies.
- **Skipped:** their scenario framework.

### CleanRL
- **Ideas reused:** PPO clipped objective, GAE(λ), advantage standardisation,
  entropy bonus, minibatch epochs, value clipping. Implemented from the paper
  and the recipe, in `flycolony/rl/ppo.js`.
- **Skipped:** PyTorch; we hand-write the forward/backward pass in typed arrays.
### Craftax
- **Ideas reused:** tech tree as an unlock graph with escalating costs, colony
  research points as a shared resource.
- **Skipped:** JAX environment; our tree has 6 nodes, not a full crafting game.

## Licenses we do ship

- **three.js r180** — MIT, vendored in `flycore/vendor/`.
- **drosophila.glb** — CC BY 4.0, Katsamenis et al. (2025), already in `flycore/`.
- **flybody XML + wing OBJ** — Apache-2.0, © TuragaLab/flybody authors; vendored
  unchanged with the upstream LICENSE in `flycolony/vendor/flybody/`.
- **Fonts** — Bricolage Grotesque / DM Sans / DM Mono, SIL OFL, in `flycore/fonts/`.
- Everything else in `flycolony/` is original MIT code or procedural geometry.

Attribution for the above is repeated in `ASSETS.md` and the README.
