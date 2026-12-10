# CHANGES — every file touched by the persistence wiring

The rule was: one shared layer, minimal module diffs. No training algorithm was
changed. New files are under `flypersist/` plus one adapter per module.

## New: `flypersist/`

| File | What it does |
|---|---|
| `src/envelope.js` | checkpoint envelope, stable FNV-1a checksum, schema migrations |
| `src/idb.js` | IndexedDB schema (`checkpoints`, `payloads`, `meta`, `artifacts`, `logs`) and atomic temp→verify→swap writes |
| `src/store.js` | BrowserStore: latest/best/rollback/autosave/milestone kinds, fallback load order, pruning, metrics, registry, presence, files, export/import |
| `src/node-store.mjs` | NodeStore: the same API on disk with temp+fsync+rename, rollback, registry.json, logs, artifacts, stale-temp cleanup |
| `src/runner.js` | continuous runner (tick/native), Web Locks, lease fallback, adaptive hidden-tab timing, autosave, pause/resume/stop/speed, wake lock |
| `src/api.js` | `register_module`, `save`, `load`, `list_checkpoints`, `restore`, `prune`, `start_continuous`, `stop`, `status`, `log_metric` |
| `src/bridge.js` | 10-line browser mount: resume banner, autosave, status pill, Hub control channel, `?fresh=1` |
| `src/bridge-ui.js` | shadow-DOM status pill + resume banner (Saved ✓ / red failure state) |
| `index.html`, `hub.css`, `hub.js` | the repo-wide Hub dashboard |
| `modules.json` | module catalogue used by the Hub |
| `server.mjs` | one-command static server + disk registry/files/logs/control/export API, optional `--supervise`, `--stop-with-browser` |
| `node/supervisor.mjs` | auto-restarting supervisor, PID lock, control-file stop/save/restart, status file |
| `node/lock.mjs` | PID lock with stale-lock reclaim |
| `tests/*` | 34 tests: core, crash, corruption, migration, continuous, curve equality, lock, per-module adapters, football adapter, flybody gait/trace, real Playwright close/reopen |
| `PLAN.md`, `README.md`, `CHANGES.md` | study, usage, this list |

## Module wiring

| File | Change (minimal) |
|---|---|
| `fly-lab/projects/fly-academy/index.html` | expose `__dbg.getPolicy/setPolicy/getRecord/setRecord/setRunning/reset/refresh`; add the adapter script tag. No training change. |
| `fly-lab/projects/fly-academy/flypersist-adapter.js` | **new** — save/restore `mu`/`sig`, level, memory, semester, history, RECORD; reward metric |
| `flycademy/src/app.js` | keep `cohort`, keep a stable `bootSeed`, expose `__fc.saveState/applyState/setPaused/setSpeed/metrics` |
| `flycademy/src/worker.js` | loop token so a resume re-init cannot leave two training loops running |
| `flycademy/index.html` | add the adapter script tag |
| `flycademy/flypersist-adapter.js` | **new** — four families, match counters, seed, catch-rate curve |
| `flyhunt/src/main.js` | assign `savedTraining` on each worker progress, expose `getTraining/applyTraining/setPaused/metrics` |
| `flyhunt/src/trainer.js` | loop token for safe re-init |
| `flyhunt/index.html` | add the adapter script tag |
| `flyhunt/flypersist-adapter.js` | **new** — 63-param policy, generation, catch rate, curve |
| `flymaze/main.js` | expose `applyState`, `setPausedFlag`, `metrics`, `lastSavedAt` on `__flymaze` |
| `flymaze/index.html` | add the adapter script tag |
| `flymaze/flypersist-adapter.js` | **new** — mirror the existing full snapshot + fitness/success curves |
| `flymusic/src/main.js` | expose `getState/applyState/saveNow/setTraining/metrics` on `__flymusic` |
| `flymusic/index.html` | add the adapter script tag |
| `flymusic/flypersist-adapter.js` | **new** — mirror the learning state + score curve; continuous practice on start |
| `flypaint/src/main.js` | import `checkpointPayload`; add a continuous `trainBatch` loop; expose `snapshot/applyState/setTraining/trainOnce/metrics` |
| `flypaint/src/persist.js` | only trust `/api/health` as the paint server when it reports `dataDir`/`service:'flypaint'` (so the repo-wide flypersist server is not mistaken for it) |
| `flypaint/index.html` | add the adapter script tag (it was dropped by a concurrent commit, then restored) |
| `flypaint/flypersist-adapter.js` | **new** — mirror the checkpoint payload; continuous training |
| `flyfootball/src/training/trainer.js` | extract `checkpointPayload()` so the same weights/optimizer/RNG payload can be saved by flypersist |
| `flyfootball/train.mjs` | attach flypersist, PID lock, `--continuous` / `--chunk`, save on SIGINT/SIGTERM, registry/metrics |
| `flyfootball/flypersist-adapter.mjs` | **new** — NodeStore registration, lock, payload sync, winRate/Elo curves |
| `flyfootball/src/viewer/stadium.js` | animate the six leg shoes with the flybody tripod gait (visual only; training physics unchanged) |
| `flycolony/run.mjs` | **new glue only** — continuous episodes/stages around the existing `Simulation`, NodeStore save/resume, metrics, PID lock, SIGINT save |
| `flycolony/flypersist-adapter.js` | **new** — mirror the browser viewer's full simulation state + score/population curves; pause/resume/speed |
| `flycolony/main.js` | expose `paused`, `lastSavedAt` and `setPaused` on `window.flycolony` |
| `flycolony/index.html` | add the adapter script tag |
| `README.md` | Hub section, one-command start, supervisor commands, honest limits; layout updated |
| `.gitignore` | ignore `flypersist/data/`, `locks/`, `control/`, runtime logs and temp files; keep the layer, tests and registry seed |

| `flycore/flybody/motion.js` | six-leg tripod gait, adhesion, swing lift, wing beat, take-off/land, serialisable state; derived from TuragaLab/flybody's movement contract |
| `flycore/flybody/trace.js` | `flybody.trace/1` validator, interpolator and pose conversion |
| `flycore/flybody/bridge.py` | optional real-flybody MuJoCo recorder (Python 3.10) |
| `flycore/flybody/demo.html` | runnable gait demo |
| `flycore/flybody/README.md` | attribution, usage and honest limits |

## Not modified

- `flycore/persistence.js`, `flycore/*` — left as the lower-level adapters.
- Training algorithms, rewards, curricula, physics, rendering.
- Every module's existing checkpoint format and its own Files panel. flypersist
  adds a shared copy/registry; it does not replace the module's native save path.
