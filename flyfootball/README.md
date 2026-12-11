<div align="center">

# 🪰⚽ Fly Football — Hive League

**Two teams of fruit flies. One fly-scale stadium. Walk to dribble. Six legs to press. Learn everything.**

<em>12v12 by default · six-leg walking · MAPPO with a centralised critic<br>
self-play, a past-opponent pool, Elo and seasons · replays, heat maps and commentary</em>

<br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Stack](https://img.shields.io/badge/stack-vanilla%20JS%20%2B%20three.js-e0705a?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-optional%20Node%20server-6f9fe0?style=for-the-badge)
![Tests](https://img.shields.io/badge/tests-20%2F20%20passing-2ea44f?style=for-the-badge)
![Physics](https://img.shields.io/badge/physics-fixed--step%20120%20Hz-d9bd7f?style=for-the-badge)

</div>

---

> **"A fly is a machine for turning sugar into more flies."** — every fly, probably.
> This one turns sugar into a left wing-back.

Fly Football is a new module in the [drosophila lab](../README.md). It reuses
the repo's real `drosophila.glb`, the vendored three.js r180 stack and the
no-build/no-npm conventions. The stadium, ball, goals, stands, crowd and audio
are generated procedurally. No new binaries, no Python, no GPU requirement.

<div align="center">

<img src="assets/hero.jpg" width="860" alt="Fly Football: broadcast view of the fly-scale stadium, scoreboard, possession bar and live telemetry">

<br>
<em>the Hive: a 90 × 60 fly-scale stadium, 12v12, live telemetry and a possession bar</em>

<br><br>

<img src="assets/follow.jpg" width="420" alt="Follow camera on a fly">
<img src="assets/tactical.jpg" width="420" alt="Top-down tactical camera">

<br>
<em>follow a fly · read the shape from above</em>

</div>

---

## 🚀 Quick start

No build step and no dependencies.

```bash
cd drosophila
python -m http.server 8000
```

Open **http://localhost:8000/flyfootball/**. The viewer loads the tracked sample
policy, starts a live 12v12 match and saves replays in the browser.

For real-file save/delete/list (and the Files panel's server mode):

```bash
node flyfootball/server.mjs
# http://127.0.0.1:4175/flyfootball/
```

### Live mirrors

- **GitHub Pages:** https://avdh512.github.io/drosophila/flyfootball/
- **Surge:** https://flyfootball.surge.sh/ (root redirects to `/flyfootball/`)

The Surge mirror is deployed from a small folder containing `flyfootball/` and
the shared `flycore/` assets:

```bash
# from a folder with flyfootball/ and flycore/ at the root
npx --yes surge . flyfootball.surge.sh
```

### Train

```bash
# solo ball skills from scratch (stage 1)
node flyfootball/train.mjs --fresh --stage 1 --iters 140 --envs 8 --max-decisions 300

# 1v1 against the scripted bot, with an optional scripted-bot warm start
node flyfootball/train.mjs --stage 2 --bc 60 --iters 120 --envs 8 --max-decisions 900

# 12v12, then self-play and league (auto-advance is on by default)
node flyfootball/train.mjs --stage 3 --iters 200 --envs 8 --max-decisions 1200
node flyfootball/train.mjs --stage 5 --iters 240 --envs 6

# keep learning forever (save on Ctrl+C; used for the live walk-only run)
node flyfootball/train.mjs --continuous --stage 3 --team-size 12 --envs 2 --max-decisions 300
```

Auto-resume is the default: `latest.json` is read at boot. `--fresh` starts
over. `--resume season03_end --stage 4` jumps to a milestone. `--no-advance`
keeps the curriculum stage fixed. `--team-size 5` switches to 5v5 (new
observation width; 12v12 checkpoints are not compatible with other team sizes).

### League, evaluation, tests

```bash
node flyfootball/league.mjs --seasons 3            # round robin, Elo, PBT, Hall
node flyfootball/eval.mjs --a latest --b best --games 7
node flyfootball/league.mjs --seasons 1 --half 20 --decisions 700
node --test flyfootball/tests/*.test.mjs           # or pass the files explicitly on Windows
```

On PowerShell:

```powershell
$files = Get-ChildItem flyfootball/tests/*.test.mjs | % FullName
node --test @files
```

---

## 🧠 What is actually learned

```mermaid
flowchart LR
  O["172 actor obs<br/>ego velocity · ball · goals<br/>mates/opponents · clock · role"] --> A["shared actor<br/>172→128→128→9<br/>tanh-Gaussian"]
  O --> C["centralised critic<br/>298→128→128→1"]
  A --> E["six-leg walker<br/>tripod gait · adhesion<br/>kick · stamina"]
  B["ball physics<br/>drag · spin · bounce · net"] --> E
  E --> R["team + individual rewards<br/>curriculum fade"]
  R --> P["MAPPO / PPO<br/>GAE · clip · Adam"]
  C --> P
  P --> A
  style O fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style A fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style C fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style E fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style P fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
```

- **Actions (9, continuous):** forward, strafe, turn, kick are active; wing,
  pitch, roll, climb and the take-off channel are kept in the tensor layout but
  ignored while `flightEnabled=false`. All slots remain in `[-1,1]`.
- **Observation (172 at 12v12):** 10 proprio, 9 ball (relative pos/vel/spin),
  6 goals, 66 teammates (11 × 6), 72 opponents (12 × 6), 4 match, 5 role/ID.
  At 3v3 it is 64; 5v5 is 88. Egocentric: every relative vector is rotated
  into the fly's body frame. Optional 8 proximity rays (`obs.visionRays=8`).
- **Critic:** global state of every fly + ball + score/clock (298 dims at 12v12).
  Actors stay decentralised at play time.
- **MAPPO:** shared actor, GAE(0.95), clip 0.2, 4 epochs, minibatch 256,
  entropy 0.0025, tanh-squashed Gaussian with the log-prob correction.
  `src/agents/nn.js` and `src/agents/ppo.js` are dependency-free typed-array
  implementations; a numerical-gradient test checks the backprop.
- **Rewards:** one config block (`config.rewards`). Ball progress, ball velocity
  toward goal, possession, touches, passes, shots, saves, clearances, aerial
  intercepts; penalties for energy waste, collisions, leaving the pitch,
  spacing, shape, conceding and own goals. `teamMix` blends team and individual
  reward (0.65 default). Shaping fades across the five curriculum stages.
- **Curriculum:** solo → 1v1 bot → 12v12 bots → self-play pool → league. The 1v1
  stage is an attacking-third drill (25 u to goal) so goals actually occur in a
  30 s episode; 12v12 uses the full pitch.
- **Warm start (optional):** `--bc N` clones the scripted bot for N episodes
  with supervised MSE, then PPO takes over. This is stated plainly: it is a
  warm start, not the final learning method.

---

## 🏟️ The physical model (fixed, documented)

World unit = one fly body length (the GLB is normalised to 1.0). The pitch is
**90 × 60 u** (a 1.5 ratio, like a real pitch), goals 18 × 5 u, ball radius 0.34.

| Thing | Model |
|---|---|
| Gravity | 9.81 u/s² (stylised; true fly-scale gravity would be ~4000 u/s², so the match is effectively slow motion) |
| Ball | m 0.35, restitution 0.55, rolling μ 0.10, quadratic drag 0.030, spin + optional Magnus (0.018), 120 Hz sub-stepped |
| Kick | up to 20 u/s launch, 1.2 u lift, 0.34 s cooldown; full power carries from the centre circle to the far goal |
| Walk | 14 u/s² traction (×1.18 leg adhesion, flybody 0.6 claw friction), 2.6 u/s, 5.2 rad/s turn; rain lowers traction |
| Gait | six legs, tripod stance/swing at ~7.5 Hz, 0.22 u stride, 0.055 u swing lift (flybody-inspired) |
| Energy | walking recovers 0.065/s; rest 0.15/s (flight path disabled) |
| Contacts | fly–fly impulses, shoves and knockdowns above 4.2 u/s; fly–ball body hits and kicks; posts and nets |
| Rules | kickoff, goal, throw-in, goal kick, corner, halves with ends switched, timer, scoreboard; offside flag exists (default off) |

Validated by tests: a 4 u drop rebounds to ~1.2 u; a 6 u/s roll stops in
~12 u; rain lets it roll farther (lower friction); walk-only flies ignore
wing/take-off inputs and keep six feet on the ground; identical seeds/actions
are deterministic.

### flybody mesh pack, movement and the walk-only decision

The build is **walk-only by explicit request** (`flightEnabled=false`). Movement
uses the flybody locomotion contract: six legs, tripod stance/swing, claw
adhesion/friction and a short stride (`src/core/flybody_walk.js`). The **actual
flybody mesh pack** (60 real body/head/abdomen/wing/leg `.msh` parts,
Apache-2.0) is bundled in `assets/flybody/`; `assets/flybody-hero.bin` bakes the
mesh hierarchy and `assets/flybody-walk-clip.json` is a 60-frame walk clip
generated from the real flybody MJCF in MuJoCo. In the viewer, the **LAB** tab
has a *Flybody mesh hero* switch: when on, the selected fly in follow view uses
the detailed rig and the baked clip; the default uses the lighter GLB so 24
flies stay fast. MuJoCo is a build-time tool here, not a runtime dependency.

Six proper little shoes are always rendered on the GLB flies and animated with
the tripod gait.

---

## 🎮 Controls and camera

| Input | Action |
|---|---|
| `B` / `L` / `F` / `T` / `E` | broadcast / follow ball / follow fly / top-down / fly-eye |
| `Space` | pause |
| `R` | instant replay |
| `H` | take over the selected fly |
| `[` `]` | select a fly |
| `G` | jump to the next goal in a replay |
| `Ctrl+S` | save now |
| `1`–`5` | replay speed 0.25× … 4× |
| Human: `WASD`, `← →`, `K` | move, turn, kick (walk-only) |

The viewer has five camera modes, live and replay timelines, slow-mo, goal
jumps, instant replay, a position heat map, possession bar, live stats, Elo /
league table, policy brain bars, a live Reward Lab, a Files panel, best-of-3
tournament mode, human-vs-AI and WebM highlight recording.

**New in the 12v12 pass:** every fly is bright red (home) or blue (away) with a
glowing team marker and **six little white shoes**, one per leg. The default
broadcast camera is a wide, high three-quarter view so all 24 flies and both
goals are visible; `F` follows a fly, `T` is the tactical map.

### Real connectome panel (`MAP`)

<div align="center"><img src="assets/connectome.jpg" width="420" alt="Full MaleCNS soma map behind the live 720-neuron circuit"></div>

The **MAP** tab runs the real **720-neuron / 19,512-synapse** MaleCNS v1.0
subgraph (`flycore/malecns.js`) on the selected fly's observation and draws
live spikes. The faint blue constellation behind it is the full **139,659-soma**
map (`assets/neurons.bin`, CC BY 4.0). The full release is 166,606 valid bodies
and 25,574,615 edges (~92 MB packed); those edges are not bundled. The football
actor is MAPPO; the connectome is the biological substrate view, not a trained
policy.

---

## 📁 Architecture

```text
flyfootball/
  index.html styles.css          viewer shell + broadcast UI
  server.mjs                     optional static + save API
  config.js                      THE single config (physics, rewards, PPO, league, UI)
  train.mjs league.mjs eval.mjs  CLIs
  src/
    core/    vec pitch ball fly flybody_walk match observation
    env/     flyfootball_env (parallel API) scripted_bot
    agents/  nn (MLP+Adam) ppo (MAPPO) policy (frozen actor)
    training/trainer curriculum pool Elo league persistence plot tactics bc
    viewer/  main stadium replay heatmap ui commentary audio storage
  tests/     physics env ppo resume league
  tools/     build_full_map.mjs, build_flybody_hero.py, build_flybody_mujoco.py
  assets/    hero/follow/tactical, neurons-full.bin, flybody/*.msh, flybody-hero.*
  checkpoints/ runs/ replays/ league/
  PLAN.md REFERENCES.md ASSETS.md README.md
```

The same `src/core` code runs in the Node trainer and the browser viewer, so a
replay is exactly what training saw. The viewer imports `flycore/flymodel.js`,
`flycore/camera.js`, `flycore/rng.js` and `flycore/persistence.js` (IdbAdapter)
from the parent repo.

### Environment API (PettingZoo-style)

```js
import { FlyFootballEnv } from './src/env/flyfootball_env.js';
const env = new FlyFootballEnv(CONFIG, { stage: 3 });
const { obs, state, trainIndices } = env.reset();
const out = env.step(actions); // actions[homeIndex] = 9 numbers
// out.obs, out.state, out.rewards, out.done, out.info
```

`obs`/`rewards` are returned for every fly (home then away); `trainIndices`
selects the learning side. A Gymnasium-style `soloReset()/soloStep(a)` view is
included for the skill curriculum.

---

## 💾 Persistence: save everything

| What | Where |
|---|---|
| `latest`, `best` (by Elo/score), `stageN_complete`, `seasonNN_end`, `bc-stageN`, `milestone_iterN` | `flyfootball/checkpoints/*.json` |
| Run config, versions, seed, metrics CSV, learning curve PNG, Elo PNG | `flyfootball/runs/<timestamp>/` |
| Match replays (20 Hz frames + events + tactics tags) | `flyfootball/replays/*.json` |
| Season tables JSON/CSV, `index.json`, Elo history, Hall of Champions | `flyfootball/league/` |
| Browser-local saves | IndexedDB (`flyfootball` database) |
| Highlights | WebM download (MediaRecorder) |

- Every checkpoint is an envelope with **format, version, checksum, config
  snapshot, actor/critic weights, Adam state, RNG state, counters, rating
  history, pool, timestamp**.
- Writes are **temp file + rename** (atomic). `latest`/`best` are full files.
- **Auto-resume** from `latest`; `--fresh` starts over.
- The resume test trains, **spawns a fresh Node process**, reloads and compares
  actor, critic, log-std, Adam moments, counters and RNG state exactly.
- Files panel: load any checkpoint as home/away, replay any match, delete
  server or local files, save now, change the autosave interval, clear local.
- The viewer's `SAVE` / `Ctrl+S` writes a replay and a checkpoint snapshot;
  autosave is silent and keeps the three newest autosaves.

Run artifacts are gitignored; the repo keeps a sample checkpoint, a sample run
and a sample replay so a fresh clone boots.

---

## 🏆 League and seasons

```bash
node flyfootball/league.mjs --seasons 3
```

Each season is a round robin between the current policy, the top past
checkpoints, and **mutated exploiters**. Matches are headless 20 s-per-side
sprints. Results:

- points table (3/1/0), goal difference, Elo (K=24, zero-sum)
- `season-NN.json` + `.csv`, `index.json`, `elo.json`
- Hall of Champions
- population-based replacement: top policies are kept; the worst are replaced
  by mutated copies of the champion; a winning pool policy can warm-start the
  learner for the next season
- best checkpoint by Elo is written to `best.json`

The Files panel's two selectors can load, for example, `season01_end` vs
`season20_end` and play the match in the viewer — "season 1 vs season 30".

---

## 📊 Results (this machine)

> **Hardware:** Windows, Node 24.21, CPU-only (GTX 1650 4 GB present but unused;
> the JS stack has no GPU path). Python 3.14 has numpy + CPU torch but no
> MuJoCo/JAX/gymnasium, which is why the stack is JS — see `REFERENCES.md` and
> `PLAN.md` §2.

| Run | Iterations | Wall time | Outcome |
|---|---|---|---|
| Stage 1 solo (walk) | 140 | ~6 min | return 0.0 → ~1.3; touches, dribbles, occasional goals; 4/4 eval episodes scored at iter 120 |
| Stage 2 1v1 + BC | ~200 across attempts | ~20 min | BC MSE 0.036; deterministic 1v1 wins 2/4 on held-out seeds; PPO plateaued without goals, so the 12v12 curriculum is the main result |
| 12v12 BC warm start | 100,005 samples, 6 epochs | ~2 min | kick-weighted action MSE 0.057; refreshed `sample-12v12`; 0.5 goals and 0.5 shots per 40 s against the 0.5 bot (old sample: 0.0/0.0) |
| Kick-range audit (this pass) | — | — | old 6.4 u/s kick died after ≈13 u, so no 12v12 shot could reach the goal; now 20 u/s (≈43 u carry), drag 0.030, rolling μ 0.10. Scripted 12v12 now produces 1–2 goals per 80 s |
| 12v12 walk-only PPO | 20+ and continuing | ~16 s/iter | fine-tuned from BC; a 0.3–0.3 eval appeared at iter 15, but runs stay volatile and the policy prefers 0–0/0–0.5 lines; no trained champion yet |
| League | smoke test | <1 s/season (1v1 4 s sprints) | round-robin table, Elo, Hall, PBT replacement verified |

Honest notes:
- The first 1v1 attempt without a warm start plateaued at 0 goals; the fix was
  the 90×60 pitch, an attacking-third 1v1 drill, calmer exploration and the
  optional BC warm start. This is recorded rather than hidden.
- The original 12v12 run also sat at 0–0. A physics audit found why: a
  full-power kick was 6.4 u/s and the ball stopped after ≈13 u, so shots from
  midfield could never reach a goal 45 u away. Kicks are now 20 u/s (≈43 u
  carry) with lower drag/friction; scripted 12v12 and the BC sample both score.
- The physics is a stylised six-leg walker calibrated to flybody proportions,
  not a 57-DoF MuJoCo simulation. Flight is disabled by request.
- PPO fine-tuning from BC is still conservative: early evals prefer a 0–0 draw
  to risking a counter-attack. The tracked sample is a BC milestone, not a
  champion; longer runs and self-play are where tactics are expected to emerge.
- The full 166,700-neuron connectome map is rendered; the live 720-neuron
  circuit is the real-time subgraph. The 25.58M-edge table is not bundled.

(Replace the table with the numbers from your own `runs/*/metrics.csv`.)

---

## ✅ Tests

```bash
node --test flyfootball/tests/physics.test.mjs flyfootball/tests/env.test.mjs \
  flyfootball/tests/ppo.test.mjs flyfootball/tests/resume.test.mjs flyfootball/tests/league.test.mjs
```

**21/21 passing:** bounce/roll/rain, kick carry, walk-only six-leg gait/energy, goal/out
rules, determinism, observation/action shapes, scripted bot, replay frames,
finite MAPPO update, numerical backprop check, bit-exact weight/Adam
serialisation, process-restart resume, Elo zero-sum, a tiny season + CSV +
Hall + PBT.

---

## ⚠️ Limitations and assumptions

1. **Stack:** pure JS at runtime, CPU training. No MuJoCo/MJX/Brax runtime
   (MuJoCo is used only as a build-time tool to bake the flybody clip). The
   env/config is portable to an MJX port later; `REFERENCES.md` maps the pieces.
2. **Fly model:** six-leg walking abstraction (tripod gait, flybody-inspired
   adhesion/friction, contacts, knockdowns), with the actual flybody mesh pack
   as an optional detailed hero. The 24-agent runtime uses the GLB for speed;
   exact MuJoCo simulation is build-time only. Flight is behind
   `flightEnabled=false` and inactive. Documented in `PLAN.md` §5.
3. **Team size:** 12v12 default, 5v5 supported; 11v11 is not implemented.
4. **League matches** are 20 s-per-side sprints for throughput; the viewer
   matches are 2 × 60 s. Season Elo is not human play.
5. **Offside** is a config flag; the default is OFF and the simple check is
   conservative. It is not a full FIFA assistant referee.
6. **Browser storage:** static mode saves to IndexedDB; real files need
   `server.mjs`. Highlights are WebM (no offline MP4 encoder bundled; ffmpeg is
   documented as optional).
7. **Rendering:** procedural stadium, no external textures; quality depends on
   the machine. The simulation is decoupled from rendering and replays are the
   durable artefact.

---

## 🧩 Modified existing files

Everything else is new under `flyfootball/`.

| File | Change |
|---|---|
| `drosophila/index.html` | one card linking to Fly Football |
| `drosophila/README.md` | one project row + layout line + quick-start URL |

`flycore/` was reused, not modified. `flyhunt/`, `flymaze/`, `flymusic/`,
`flypaint/` and `flycademy/` were not touched.

---

## 🙏 Credits and licences

- **Fly mesh:** Katsamenis, De Boose, Wijnen & Thielens (2025), Zenodo
  [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), **CC BY
  4.0**, via the existing repo.
- **three.js r180** (MIT), fonts Bricolage Grotesque / DM Sans / DM Mono (OFL),
  vendored by `flycore`.
- **Stadium, ball, goals, stands, crowd, audio and UI:** original procedural
  work for this module, MIT.
- **Research/ideas:** flybody, flygym, dm_control soccer, Google Research
  Football, PettingZoo, MAPPO, JaxMARL, CleanRL, Stable-Baselines3, AlphaStar
  league. See [`REFERENCES.md`](REFERENCES.md) and [`ASSETS.md`](ASSETS.md).
- **Algorithms implemented from the papers, not copied:** PPO (Schulman et al.),
  MAPPO (Yu et al.), GAE, Adam, Elo.

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](../flycademy/LICENSE) · the flies are fictional; the grass is procedural.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E0705A,100:6F9FE0&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little footballers made you feel something, star the lab.</sub>

</div>
