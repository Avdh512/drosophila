# flypersist — PLAN and findings

_Last updated: 2026-12-10. This is the study that preceded the code; the
implementation is described in `README.md` and every touched file is listed in
`CHANGES.md`._

## 0. What was in the repo before this layer

The repo is a **browser-first, no-build lab** with a small shared core. It is
not one uniform stack:

- every playable module is static ES modules + vendored three.js r180, served by
  any static server;
- **Flymusic** and **Flypaint** ship optional zero-dependency Node servers for
  real `checkpoints/`, `recordings/`, `gallery/` folders;
- **Flyfootball** is a Node headless trainer (MAPPO) plus a browser viewer;
- **Flycolony** is a browser viewer + Node headless simulation; it had no
  continuous runner before this layer;
- every trainer is JavaScript. There are **no Python training loops** in this
  repo. The shared layer still ships a generic Node supervisor that can
  supervise a Python command, because the brief asks for that stack.

Existing persistence was real but siloed: `flycore/persistence.js` (envelopes,
IndexedDB/OPFS/File adapters), Flymaze's own IndexedDB checkpoints,
Flymusic's `CheckpointManager + adapters`, Flypaint's `Persist` client/server,
Flyfootball's `CheckpointStore`, and `localStorage` best-only saves in
Flycademy / Fly Learn to Fly / FlyAlgebra. There was no repo-wide registry, no common
metrics store and no single Hub.

## 1. Module table (every folder that trains or simulates)

| Folder | Stack | Training loop / entry point | Existing state | Existing save behavior | What flypersist wires |
|---|---|---|---|---|---|
| `fly-lab/projects/fly-algebra/` | browser, single HTML + inline ES module | `generation()` in `requestAnimationFrame` loop; ES-style population | `mu`, `sig`, best reward, level, memory, semester, passed, history, RECORD, book marks | `localStorage` record only (best/passed/gens); policy was **not** saved | full policy + progress + record; resume in place; native continuous toggle; reward curve |
| `flycademy/` | browser + Web Worker | `flycademy/src/worker.js` continuous generations for 4 algorithms | per-fly ES/REINFORCE/CEM/ARS weights, level, gen, cohort, curves, match/points/escapes/wins | `localStorage` best-only (`flycademy.v4`) | full four-family state + match counters + seed; Worker re-init; pause/speed |
| `flyhunt/` | browser + Web Worker | `flyhunt/src/trainer.js` ES on a 63-param policy | policy params, generation, best, catch rate, curve, seed, live score/catches/escapes | `localStorage` curve + best policy (`flyhunt.training.v1`) | full policy/curve/counters; Worker re-init; pause |
| `flymaze/` | browser + IndexedDB/OPFS | `sim.step()` + generation end in `main.js` | full snapshot: policy + REINFORCE optimizer, RNG, generation, episode, danger map, flies, maze switches, hub state | own checkpoints `latest/best/gen_N`, OPFS outputs, atomic | mirror snapshot into the shared store + registry/metrics; restore via `sim.restore`; Hub controls |
| `flymusic/` | browser + optional Node server | `curriculum.practice()` in the frame loop, 7 stages | per-fly weights/Q-tables/optimizer, brain state, stage, episodes, histories, songs | own `CheckpointManager` latest/best/stage_N/song_N + server files | mirror the same learning state; registry/metrics; resume; continuous practice |
| `flypaint/` | browser + optional Node server | `trainBatch()` ES worker loop, 6 stages | policy weights + ES optimizer per stage, stage/episode/attempt, seed/RNG, rewards/scores, passed, gallery/prompt memory | own latest/best/stage_N + gallery + runs, atomic server | mirror checkpoint payload; registry/metrics; continuous training loop; resume |
| `flyfootball/` | Node trainer + browser viewer | `flyfootball/train.mjs` → `Trainer.train()` MAPPO, stages 1–5, self-play, Elo, seasons | actor/critic/Adam, RNG, iteration/episode/stage/season, Elo/pool/curves/reward weights | own `CheckpointStore` latest/best/milestones + runs/replays | NodeStore latest/best/milestone of the same payload; registry/metrics; `--continuous`; PID lock; supervisor |
| `flycolony/` | browser viewer + Node headless | `Simulation.step()` + `trainUpdate()`; live viewer frame loop; headless `run.mjs` | full `toJSON`: world, agents, brood, colonies, PPO policy/coordinator, RNG, generations, stats | browser store + auto-resume; headless runner had no caller | browser adapter mirrors full state/curves; new `flycolony/run.mjs` (glue only) trains continuously through episodes/stages with NodeStore + lock |
| `fruit-fly-torture/` | docs only | none | docs/assets | none | dashboard card only (no training loop to persist) |
| `flycore/` | shared library | none | adapters/helpers | `persistence.js` | **not modified**; left as the lower-level module persistence |

## 2. Design decisions

1. **One origin-wide IndexedDB database** (`flypersist`) is the key that lets the
   Hub see every browser module. Module pages are all same-origin when served
   from the repo root. Large payloads live in a separate `payloads` store from
   the small `checkpoints` summaries, so listing the dashboard is cheap.
2. **Checkpoint envelope** is JSON with `format`, `module`, `schemaVersion`,
   `kind`, `id`, `savedAt`, `meta`, `checksum` and `payload`. Kinds:
   `latest`, `best`, `rollback`, `auto` (rolling), and `milestone|stage|season`
   (never overwritten; a repeated id gets a numeric suffix).
3. **Atomic writes**: IndexedDB writes the temp payload, reads it back, verifies
   the checksum, then writes the real payload + summary and deletes the temp in
   one transaction. Node writes temp + fsync + rename. The previous good
   `latest` is copied to `rollback` first. This is why a crash mid-save cannot
   corrupt the last good checkpoint.
4. **Autosave cadence**: time (default 30 s), steps (configurable), stage/season
   completion, hidden/pagehide/beforeunload, and a first save shortly after
   boot so the Hub is populated. `beforeunload` is best-effort; frequent
   autosaves are the real safety net.
5. **Continuous vs run-once**: browser modules keep their own native loops and
   flypersist only gates pause/stop, locks, heartbeat and autosave. The same
   `ContinuousRunner` supports a `tick` mode for modules (and tests) that want
   the layer to drive the step. Node modules use a PID lock and the supervisor.
6. **Single instance**: Web Locks (`flypersist:run:<module>`) with a
   `localStorage` lease fallback in browsers; PID lock files in Node. A second
   tab shows `locked-elsewhere` and does not train.
7. **No training-logic changes**: adapters only read/write the state the module
   already exposes. Flycolony's runner is new glue around existing
   `Simulation.step/trainUpdate/reset/toJSON/loadJSON`; it does not change the
   simulator.
8. **Metrics** are a small append-only series per module (`metrics:<module>:<name>`),
   capped at 2,000 points in the browser and 5,000 on disk, and downsampled for
   the Hub. The registry stores best/latest score, stage/season/generation,
   steps, accumulated training time, last save reason/time/size and status.
9. **Backups** are one JSON bundle (checkpoints + payloads + metrics + registry
   + artifacts under a size cap). The Hub merges the browser bundle with the
   disk bundle from `/api/export`.
10. **Artifacts** (galleries, replays, audio, run logs) are stored separately
    from checkpoints with a path/manifest link. The Hub's Files view merges
    IndexedDB artifacts with a server scan of the known output folders.

## 3. Assumptions (no questions asked)

1. Repo root is `C:\Users\avdh\drosophila`; the workspace root is not the repo.
2. Adding a `<script type="module">` adapter after each module's existing entry
   script is an acceptable minimal integration. No build step is introduced.
3. "RNG seeds" means the seed and the serialisable RNG state where the module
   already has one. FlyAlgebra uses `Math.random` by default and exposes a
   separate seeded trainer RNG only for fixed-seed tests; its adapter records
   that limitation instead of pretending otherwise.
4. Browser modules cannot write the repository folder when served statically;
   they write IndexedDB. The Node server is the disk path for the Hub and the
   Node trainers.
5. Flyfootball and Flycolony were untracked working-tree modules. They are
   treated as part of the repo for wiring and documented as such.
6. A Node trainer is allowed to keep its own native checkpoints; flypersist
   additionally stores the same payload (or a mirror) as the unified
   latest/best/milestone so backups and the Hub are complete.
7. The Hub is a static page (`flypersist/index.html`) plus a small Node server
   for the disk registry and control queue. No framework was added.
8. Playwright is a test-only optional dependency. The browser test skips
   cleanly if Playwright/Chromium is not installed.

## 4. What cannot be wired (honest, not silent)

- **`fruit-fly-torture/`** has no trainer or simulation; it is documentation and
  assets. It appears on the Hub as a module with "no training loop". There is
  nothing to save.
- **`flycolony/`** is wired twice: its browser viewer through
  `flycolony/flypersist-adapter.js`, and its headless trainer through
  `flycolony/run.mjs`. Both save the same `sim.toJSON()` payload.
- **FlyAlgebra uses `Math.random` by default**, so exact RNG-state continuation
  is not claimed. Policy, level and counters do resume, and the next generation
  continues from the restored `mu`/`sigma`. A separate seeded trainer RNG exists
  for reproducible tests without changing normal play.
- **A browser-side loop cannot survive the browser being closed.** The layer
  documents this everywhere. Use the Node trainers for 24/7.

## 5. Build order / status

- [x] **1. Study** — every module README/PLAN/folder, loops and save paths; this file.
- [x] **2. Shared API + storage** — envelope/checksum/migrations, IndexedDB
  payload+summary stores, NodeStore with atomic fsync+rename, metrics, registry,
  pruning, export/import; unit tests.
- [x] **3. Reference integration** — FlyAlgebra end to end (autosave, resume,
  final flush, visible banner) + browser close/reopen test.
- [x] **4. Continuous runner** — tick/native modes, Web Locks, lease fallback,
  hidden-tab slowdown, wake lock option, pause/resume/stop/speed, Node PID lock
  and supervisor.
- [x] **5. Remaining modules** — Flycademy, Fly Learn to Fly, Flymaze, Flymusic, Flypaint,
  Flyfootball, Flycolony adapters and per-module round-trip tests.
- [x] **6. Hub + registry** — cards, status, stage, best/latest, time, steps,
  mini curves, controls, files, logs.
- [x] **7. Backups, quota, pruning** — bundle export/import, rolling autosave
  window, storage warnings, stale-temp cleanup.
- [x] **8. Full test suite** — 34 tests including the Playwright close/reopen and
  single-instance lock.
- [x] **9. Docs** — `flypersist/README.md`, this plan, `CHANGES.md`, top-level
  README Hub section.
- [x] **10. Moving logic** — adopted TuragaLab/flybody as the locomotion
  reference: `flycore/flybody/motion.js` (six-leg tripod gait/adhesion/take-off),
  `trace.js` + `bridge.py` for real MuJoCo recordings where flybody is
  installed, and a runnable demo. MuJoCo itself cannot run in this browser repo;
  that limit is documented rather than hidden.
