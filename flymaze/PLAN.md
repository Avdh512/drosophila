# FLYMAZE — build plan & status

_Last updated: 2026-12-10, end of build session. Current code is complete enough to run and is committed; the remaining polish is listed at the bottom._

## 1. What the repo gave us

The real fly project is the `drosophila/` git repo (the workspace root is an unrelated school-analysis repo). New code lives in:

```
drosophila/flycore/     shared core (new)
drosophila/flymaze/     the Escape the Maze module (new)
```

- `flycademy/` — ES modules, vendored **three.js r180**, no npm, no build step, fixed-step loop, localStorage best-only saves.
- `fly-lab/projects/fly-academy/drosophila.glb` — the repo's realistic fly mesh (22,547-vertex exoskeleton + wing_left, wing_right, halteres).
- `flyhunt/` — an earlier untracked experiment in this workspace; we copied only three r180's **GLTFLoader** / **BufferGeometryUtils** and the flyhunt scale/material recipe, and left the folder untouched.
- Run: any static server, e.g. `python -m http.server 8000` from `drosophila/`; open `/flymaze/`.

## 2. What is built

### Shared core (`flycore/`)

`rng` (seedable + serialisable state), `math`/`collision` (AABB, spatial hash, sphere slide/bounce), `brain` (tanh MLP, linear policy, mutation/crossover, REINFORCE + Adam), `flight`, `vision` (12 depth rays, looming, retina summary), `assets`, `flymodel`, `camera`, `persistence`, `decimate`, vendored three.js r180.

### Maze (`flymaze/world/maze.js`)

Seed-based DFS maze, thin walls, **6–14 floors** (the generator accepts up to 40), vertical shafts in every floor gap, wide/narrow/vent/drop shafts, atriums, low tunnels, ceiling vents with bars, 0.55 m slits, one-way drop winds, props (crates, barrels, shelves, pipes, lamps), fans, flypaper, swatting hand, spider web, wind tunnels, timed doors and switch-opened doors. Start and exit are far apart and on different floors. **Four start cells** on the bottom floor, one at each side. **A central hub** on the starting floor with its own BFS odour field. AABB collision/spatial hash, BFS exit and hub distance fields, dead-end detection.

### Simulation (`flymaze/sim.js`)

- Four flies by default (config/slider up to 100), individual genes, GLB model.
- **Hub-first objective**: all four start from different sides; each fly that reaches the middle gets a one-time reward (+260 fitness, +8 RL step reward); the exit odour unlocks per fly. The exit is still the top-floor window.
- Senses: 12 depth rays, hub/exit odour (world gradient projected into the fly frame), six pheromone directions, looming, speed/height.
- **Reinforcement learning is the default**: one shared 25→8→4 policy, Gaussian exploration, shaped progress rewards, REINFORCE + Adam, trust-region rollback to the best policy so a bad generation cannot erase a better one. Evolution remains a switch (linear per-fly policies + mutation/crossover).
- Pheromone danger map, shared memory, dead-end marks, crash marks, decay.
- Fitness: hub progress + exit progress + hub reward + escape bonus + time − crashes − stuck.
- Player takeover, fast-forward, pause, replays, experiments (blind eye, weak wings, smell/pheromone off, wind).

### Rendering / camera

- One full GLB fly for the followed individual; the instanced swarm uses a **vertex-clustered copy of the same mesh** (873 vertices) with per-fly colour and a baked red-eye pair. This keeps four flies cheap and preserves the repo model.
- **One floor rendered at a time**; the level immediately follows the followed fly (or the chosen level in top view). Shafts/rings are level-scoped.
- Default **top-down highlighted map**, with the selected fly's path drawn in 3D, plus follow / free / first-person fly-eye.
- 32×32-per-eye compound-eye render for the followed fly only, with a hex overlay. Walls are translucent in follow mode so the camera never fills with a wall; no clip recording.

### UI

Acornnest request was superseded by the **Impeccable/Otterly** direction: sky-yellow paper, 2px ink rules, hard offset shadows, display serif, bold red/blue accents. Dashboard includes minimap with per-floor tabs and heat map, live learning curve, inspector with genes/decision, brain panel, compound eye, controls, saved files, leaderboard, daily seed, experiment toggles, memory toggle.

### Persistence (mandatory)

- Checkpoints in **IndexedDB** (`latest`, `best`, `gen_N`), atomic transactions, checksummed envelopes. Auto-save after every generation, every 50 episodes, on new records, on autosave interval, on `pagehide`/visibility change, and Ctrl+S.
- Auto-resume from `latest.ckpt`; `?fresh=1` and “Reset to beginner” start over; Files panel loads/deletes/downloads milestones. A Node `FileAdapter` uses real files with temp+rename and is covered by tests.
- Outputs in OPFS: per-run `config.json`, `env.json`, `maze-<seed>.json`, `stats.csv`, `fitness-gen_N.png`, `best-brain.json`, `best-escape-gen_N.json`, and **multi-floor path maps** `paths/seed…png` + JSON. Saved pheromone memory in `memory/seed-N.json`.
- **No video recording** — the path map is the saved artefact, as requested.

## 3. Assumptions

1. “Repo root” = `drosophila/`, the actual git repo.
2. Static no-build ES modules, vendored three r180; no new dependencies.
3. “Infinite levels” is implemented as an **open tower** with a configurable floor count (presets 6/10/12/14, generator cap 40) and **only one floor rendered at a time**. True streaming generation of an unbounded tower is not implemented; the maze is generated up-front. This is the main known limitation.
4. The hub is a first objective, not a replacement for the exit: each fly gets its reward and then follows exit odour.
5. Path maps are browser files (OPFS) + downloads; a static page cannot write into the repo directory. The Node persistence test proves the same checkpoint envelope/resume code on real files.
6. Four flies is the default; 100 remains supported by config.

## 4. Verification done

- `node --test flymaze/tests/smoke.test.mjs` — **5/5 pass**: four flies + RL + hub, deterministic connected mazes for all presets, all starts on one floor with hub/exit reachable, hub gathering/fitness reward, snapshot restore (generation, RNG, danger, positions), atomic checkpoint save/restart/resume with checksum.
- Browser smoke test: page boots, GLB loads (not the fallback), no console errors, four flies, hub reached, path file saved.
- Headless learning check: 6-floor training preset, four flies, RL reaches the hub and escapes; best policy preserved across generations.

## 5. Remaining work (time ran out)

- **Performance**: current automated browser run is ~30 fps top view / ~15 fps follow on an Intel Iris Xe (1.1 pixel ratio, no shadows, 92k triangles). Target is stable 60 with 4 and 100 flies. Next steps: reduce/remove point lights, use Lambert for the hero fly, batch UI canvas redraws, make the eye pass optional when off-screen (observer already planned), and test on a foreground 60 Hz display.
- **Screenshots** for the README are placeholders; capture hero/top, follow, eye view and a saved path map.
- **True endless tower streaming** (on-demand floor generation) is not implemented; the generator cap is 40 floors and the exit is at the top of the generated tower.
- Follow/first-person are functional but deserve a final art pass (fly orientation, wing hinge, camera occlusion).
- Optional: export the saved path map preview in the Files panel.

## 6. Modified existing files

| File | Change |
|---|---|
| `drosophila/index.html` | one card linking to Flymaze. |
| `drosophila/README.md` | one row/link for Flymaze. |
| `flymaze/.gitignore` | ignore live checkpoints/output copies; keep the sample. |

Everything else is new. `flyhunt/` and `flymusic/` were not touched.
