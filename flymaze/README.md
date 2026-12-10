# Flymaze — Escape the tower

Four fruit flies start on one floor, one at each side. Learn to reach the glowing middle, then climb a real multi-height maze toward the exit window.

The game is a **new module** in the drosophila lab. It reuses the repo's realistic `drosophila.glb`, the vendored three.js r180 stack, the no-build/no-npm conventions, and the Acornnest-inspired dashboard brief was replaced by the bolder Impeccable/Otterly art direction.

![Flymaze hero](docs/hero-placeholder.png)

> Screenshot placeholders: `docs/hero-placeholder.png`, `docs/follow-placeholder.png`, `docs/eye-placeholder.png`, `docs/path-map-placeholder.png`. Replace them with captures from the running page; the files are intentionally not tracked yet.

## Run it

From the repository root (`drosophila/`):

```bash
python -m http.server 8000
```

Open:

- `http://localhost:8000/flymaze/` — the game
- `http://localhost:8000/flymaze/?fresh=1` — ignore `latest.ckpt`, start a fresh colony
- `http://localhost:8000/flymaze/?preset=warehouse&flies=4&mode=rl` — choose a preset, fly count and learning mode
- `http://localhost:8000/flymaze/?seed=1207&daily=2026-12-10` — reproduced or daily tower

No build step and no install. The only 3D dependency is the repo's vendored three.js r180.

## What happens

1. **Gather.** Four flies spawn on the bottom floor from four different sides. The center has a beacon. Reaching it pays a one-time reward (+260 fitness, +8 RL step reward) and unlocks the exit odour for that fly.
2. **Climb.** The tower has shafts, vents, low tunnels, atriums, narrow slits, one-way drops and a top-floor exit window. Only one floor is rendered at a time; the camera follows the selected fly's floor.
3. **Learn.** Reinforcement learning is the default: one shared 25 → 8 → 4 REINFORCE policy. The best policy is preserved across generations, so a bad generation cannot erase it. Switch to evolution for per-fly linear genomes.
4. **Remember.** Dead ends and crashes leave a pheromone danger map. It decays, is stored in checkpoints, and can be saved/loaded across runs with the “remember across runs” switch.
5. **Save the path.** No video. Every new record and every generation saves a **multi-floor path map** as PNG + JSON.

## Controls

| Input | Action |
|---|---|
| Mouse drag | Orbit the follow/free camera, or steer in player mode |
| Wheel | Zoom |
| Click a fly | Select / inspect it |
| `Space` | Pause / resume (when not flying by hand) |
| `C` | Cycle follow ↔ free camera |
| `T` / `V` / `F` | Top-down / first-person fly-eye / follow |
| `[` `]` | Previous / next fly |
| `1`–`9` | Select a floor in top view |
| `P` | Take over the selected fly; `Esc` / `P` gives it back |
| `W A S D` | Player thrust / yaw (and free-camera movement) |
| Arrow keys | Player pitch; `Shift` boost |
| `R` | Replay the best escape |
| `Ctrl+S` | Save a checkpoint now |

## Panels

- **Maze map** — per-floor tabs, live fly dots, hub, shafts, selected-fly path highlight, heat map, x-ray.
- **Learning curve** — best/avg fitness and success.
- **Compound eye** — true left/right 32×32 renders for the followed fly, hex overlay, looming and nearest wall.
- **Inspector** — genes, current decision, fitness, progress, crashes, stuck time, play/follow.
- **Tiny brain** — live activations and the strongest weights of the shared policy (or the linear genome).
- **Saved worlds** — checkpoints and path/output files with load/download/delete.
- **Leaderboard** — fastest escapes for the current/daily tower.

## Learning modes

- **Reinforcement (default)** — a shared tanh MLP (25 senses → 8 hidden → 4 actions). Gaussian exploration at 10 Hz, shaped progress rewards, REINFORCE + Adam, trust-region rollback to the best generation. Saved optimizer state.
- **Evolution** — each fly owns a linear genome, selected/crossed/mutated between generations; genes (wing power, turn speed, vision, caution, curiosity) evolve too.

## Senses

12 depth rays (8 horizontal, 2 up, 2 down), hub/exit odour gradient projected into the fly's forward/right/up frame, six pheromone directions, looming/retina proximity, speed and height. The followed fly also gets the real compound-eye render. The policy is never given a world-space exit bearing.

## Persistence — where everything is saved

The app is static, so browser-owned storage is the live store:

| What | Where | Notes |
|---|---|---|
| `latest.ckpt`, `best.ckpt`, `gen_N.ckpt` | IndexedDB `flymaze` / `ckpt/…` | atomic transactions, JSON envelope + checksum |
| Run output | Origin Private File System, `flymaze/runs/<runId>/` | `config.json`, `env.json`, `maze-<seed>.json`, `stats.csv`, `fitness-gen_N.png`, `best-brain.json`, `best-escape-gen_N.json` |
| Path maps | `flymaze/paths/seed-…-gen-…-fly-…png/json` | multi-floor map + frame list; no video |
| Shared memory | `flymaze/memory/seed-<seed>.json` + `localStorage` | pheromone danger map, reused on a matching seed |
| Checkpoint samples | `flymaze/checkpoints/` | tracked sample only; live checkpoints are ignored |

- Auto-save: every generation, every 50 episodes, every autosave interval, on a new record / first hub reach, on `pagehide`/visibility change, and `Ctrl+S`. Every save logs `[flymaze/persistence] saved …` and shows a toast.
- **Auto-resume** on startup from `latest.ckpt` (unless `?fresh=1`). The Files panel loads any `gen_N` milestone and can delete/download it.
- **Reset to beginner** clears only `latest`; milestones and `best` stay in the Files panel.
- Checkpoint atomicity: IndexedDB transaction in the browser; temp-file + rename in the Node adapter. The test `flymaze/tests/smoke.test.mjs` saves, restarts (new manager), resumes and compares generation, RNG state, danger, positions and checksum.

## Architecture

```
flycore/                 reusable core, no maze assumptions
  rng, math, collision, brain, flight, vision, assets,
  flymodel, camera, persistence, decimate, vendor/
flymaze/                 this game
  index.html, styles.css, main.js, config.js, sim.js, ui.js,
  evolution.js, pathmap.js, world/maze.js, world/render.js
  tests/smoke.test.mjs
  README.md, PLAN.md, ASSETS.md, checkpoints/
```

`flycore` is deliberately generic: flight, vision, model, camera and persistence are passed options and can be reused by the later `fly-studio-music` and `fly-studio-paint` modules. `flymaze/config.js` is the single config file for fly count, maze size/levels, learning rates, mutation, wind, hazards, persistence and UI.

## Tests

```bash
cd drosophila
node --test flymaze/tests/smoke.test.mjs
```

Current result: **5/5 passing** (maze determinism/connectivity, four sides + hub, hub reward, snapshot/resume, atomic checkpoint reload).

## Known limitations

- **One floor rendered at a time**, but the tower is generated up-front (6/10/12/14 floors by preset, generator cap 40). True unbounded/streaming “infinite levels” is the main remaining engineering task — see PLAN.md.
- Performance target (60 fps) is not yet met in the automated browser environment; the current pass is roughly 30 fps top view / 15 fps follow on an Intel Iris Xe. No shadows, one-point-light-ish scene, clustered swarm and 1.1 pixel ratio are already in.
- The full-resolution fly is used for the followed fly; the instanced swarm uses a clustered copy of the same GLB. This is intentional for 100-fly scale.
- Browser storage is origin-scoped; clearing site data deletes live checkpoints. Download milestones you care about.
- Curated levels are fixed-seed generator presets with authored anchors, not hand-drawn ASCII grids.

## Modified existing files

- `drosophila/index.html` — one card linking to Flymaze.
- `drosophila/README.md` — one Flymaze row/link.
- `flymaze/.gitignore` — ignore live checkpoints/output copies, keep the sample.

`flyhunt/` (earlier untracked work) and `flymusic/` were left untouched.

## Credits

- Fly mesh: Katsamenis, De Boose, Wijnen & Thielens (2025), Zenodo [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0 — simplified/re-materialled by the repo.
- three.js r180, MIT.
- Fonts: Bricolage Grotesque, DM Sans, DM Mono (OFL), vendored by Flycademy.
- Algorithms implemented from the papers: REINFORCE (Williams), Adam (Kingma & Ba), evolution strategies (Hansen), novelty-shaped fitness.
