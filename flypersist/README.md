# flypersist

One persistence and continuous-run layer for every Drosophila experiment.

It answers three questions once, for the whole repo:

1. **Where does state go?** IndexedDB (browser) or `flypersist/data/` (Node).
2. **When does it save?** Every 30 s, every N steps, after each
   stage/season/generation, when the tab is hidden, on pagehide/beforeunload,
   and on SIGINT for Node trainers.
3. **How does it resume?** Automatically, from the latest good checkpoint, with
   a visible banner and a `?fresh=1` escape hatch.

---

## Quick start

```bash
# the Hub + the lab + the disk registry
node flypersist/server.mjs
# → http://localhost:8000/flypersist/
```

Browser modules save to IndexedDB under the same origin, so the Hub sees them
without any extra wiring. Node trainers save to disk and update
`flypersist/registry.json`.

```bash
# supervised, auto-restarting Node trainers (one instance each)
node flypersist/node/supervisor.mjs --name flyfootball -- \
     node flyfootball/train.mjs --continuous

node flypersist/node/supervisor.mjs --name flycolony -- \
     node flycolony/run.mjs --continuous

# stop training when the last browser client disconnects
node flypersist/server.mjs --stop-with-browser --idle-seconds 25
```

Tests:

```bash
cd flypersist
node --test tests/*.test.mjs     # 34 tests
node tests/browser-smoke.mjs     # optional, requires the server on :8123
```

The browser test needs Playwright. It skips cleanly if Playwright/Chromium is
not installed.

---

## The API

```js
import {
  register_module, save, load, list_checkpoints, restore, prune,
  start_continuous, stop, status, log_metric,
} from './flypersist/src/api.js';
```

### `register_module(name, schema_version, get_state, set_state, get_metrics, opts)`

- `get_state()` returns a JSON-serialisable snapshot. Keep it fast and free of
  side effects.
- `set_state(state, meta)` restores it. It is called once on resume and when a
  checkpoint is restored from the Hub.
- `get_metrics()` returns the small performance summary:

```js
{
  score, best, stage, step, episode, season, generation,
  metric: 'catchRate',          // name used for the main curve
  totalSteps, totalTrainingMs,
  config: { ... },              // small config snapshot
  curves: { reward: [{ step, value }, ...], elo: [...] }
}
```

`opts`:

| option | default | meaning |
|---|---|---|
| `mode` | `'native'` | module owns its loop; or `'tick'` and the layer calls `step` |
| `step` | — | tick function, returns `{ steps, episode, stage, milestone }` |
| `control` | `{}` | `{ start, pause, resume, stop, speed }` for native loops |
| `autosaveMs` | `30000` | time-based autosave |
| `saveEverySteps` | `0` | step-based autosave |
| `rollingEverySaves` | `6` | every Nth autosave is also kept in the rolling window |
| `keepAutosaves` | `5` | rolling window size |
| `keepMilestones` | `300` | permanent milestone cap |
| `milestoneOnStage` | `true` | write a permanent milestone when `stage` changes |
| `requestWakeLock` | `false` | keep the screen awake while running (browser) |
| `nativeSavedAt` | — | timestamp of the module's own last save, so a newer native checkpoint is not overwritten by an older shared one |
| `shouldApply` | — | custom predicate before a loaded checkpoint is applied |
| `metric` | `'score'` | main metric name |
| `url` | `location.href` | link shown/opened by the Hub |

The returned handle has `save(reason)`, `load()`, `list_checkpoints()`,
`restore(id)`, `prune()`, `log_metric()`, `start_continuous()`, `stop()`,
`pause()`, `resume()`, `set_speed()`, `status()`.

Top-level `save()/load()/start_continuous()/status()` operate on every
registered module.

### `save(reason)`

The layer chooses the checkpoint kind. You do not write `latest.json` yourself.

- `latest` — always overwritten, atomic, previous value copied to `rollback`.
- `best` — written when the main metric improves.
- `auto` — rolling snapshot; only the newest N are kept.
- `milestone` / `stage` / `season` — permanent, never overwritten.

### `load()`

Tries, in order: the requested checkpoint → `latest` → `rollback` → `best` →
newest milestone. It verifies the checksum and migrates the schema. A corrupt
latest falls back silently in the data path and loudly in the UI/banner.

### `log_metric(name, step, values)`

Appends `{ step, values, at }` to a capped series. Used for learning curves,
scores, Elo, population, loss and so on.

---

## Integrate a new module in 10 lines

Create `<module>/flypersist-adapter.js`:

```js
import { mount } from '../flypersist/src/bridge.js';

mount({
  name: 'mymodule',
  schemaVersion: 1,
  ready: () => !!window.__mymodule?.snapshot,
  getState: () => window.__mymodule.snapshot(),
  setState: (state) => window.__mymodule.restore(state),
  getMetrics: () => window.__mymodule.metrics(),
  mode: 'native',
  control: {
    pause: () => window.__mymodule.pause(),
    resume: () => window.__mymodule.resume(),
    stop: () => window.__mymodule.pause(),
  },
  autosaveMs: 30000,
});
```

Add one line to the module's HTML, after its own entry script:

```html
<script type="module" src="./flypersist-adapter.js"></script>
```

Then expose `snapshot/restore/metrics/pause/resume` on the module's debug handle.
That is the whole integration. `mount()` does resume, the banner, autosave,
visibility/pagehide saves, the status pill, Web Locks, the Hub control channel
and `window.__flypersist` for tests.

For a Node trainer, use `NodeStore` + `register_module` (see
`flyfootball/flypersist-adapter.mjs`) or the `tick` mode (see
`flycolony/run.mjs`). Acquire `node/lock.mjs` before training.

---

## Where everything is saved

### Browser (IndexedDB database `flypersist`)

| Store | Contents |
|---|---|
| `checkpoints` | small summaries: key, module, kind, id, savedAt, size, checksum, schema, meta |
| `payloads` | the full checksummed envelope (kept separate so listing is cheap) |
| `meta` | registry entries, manifests, metric series, presence heartbeats |
| `artifacts` | blobs: gallery images, replays, audio, exported logs |
| `logs` | save/load/restore/prune/import events |

IndexedDB is used instead of `localStorage` because it is orders of magnitude
larger. The layer calls `navigator.storage.persist()` on mount to reduce the
chance of eviction and shows quota warnings in the Hub.

### Node (`flypersist/`)

```text
flypersist/
  registry.json                       repo-wide performance registry
  data/<module>/
    checkpoints/{latest,best,rollback,auto,milestone,stage,season}/<id>.json
    metrics/<name>.json
    artifacts/<path>
    manifest.json
    presence.json
  logs/<module>.log
  locks/<module>.pid
  control/<module>.json
```

Native module folders are untouched: Flymaze keeps its IndexedDB/OPFS files,
Flymusic keeps `flymusic/checkpoints|recordings|songs`, Flypaint keeps
`flypaint/checkpoints|gallery|runs`, Flyfootball keeps
`flyfootball/checkpoints|runs|replays`. flypersist stores a shared copy (or, for
the browser modules, the same state) so the Hub and backups are repo-wide.

### Artifacts and the manifest

Large files are never put inside a checkpoint. `putArtifact(module, path, blob)`
writes them to the `artifacts` store (browser) or `data/<module>/artifacts/`
(disk). The checkpoint meta carries the artifact names. The Hub Files view lists
checkpoints, artifacts and logs with size/date, and can download or delete them.

---

## Autosave and the final flush

- default: every **30 s** and every **N steps**, plus after each
  stage/season/generation;
- `visibilitychange` (hidden) and `pagehide` trigger a save;
- `beforeunload` is a best-effort last chance, never the only safety net;
- Node trainers save on `SIGINT`/`SIGTERM` and the supervisor waits for the
  child to exit before releasing the PID lock;
- each save reports its duration (`lastSaveMs`) in the pill and the Hub.

Writes are atomic. Browser: one IndexedDB transaction writes the temp payload,
reads it back, verifies the checksum, writes the real payload + summary and
deletes the temp. Node: temp file → `fsync` → rename. The previous latest is kept
as `rollback`. A crash mid-save leaves the previous checkpoint loadable.

### versions and migrations

Every checkpoint carries `schemaVersion`. Adapters can register upgrades:

```js
handle.migrate(1, (payload, meta) => ({ payload: { ...payload, newField: 0 } }));
```

Old checkpoints load through the chain. A checkpoint with no path fails with a
clear message and the loader falls back to a previous good one; the UI shows it.

---

## Continuous run

Browser modules keep running in their own loop. The layer adds:

- a **Keep training / Run once** switch per module;
- **Pause / Resume / Stop** and a speed cycle;
- **Web Locks** (`flypersist:run:<module>`) so a second tab never double-trains;
  a `localStorage` lease is the fallback where Web Locks are missing;
- **adaptive timing**: when the tab is hidden the runner explicitly slows down
  instead of queueing catch-up work, and it still saves;
- optional **Screen Wake Lock** (`requestWakeLock: true`);
- a heartbeat (`presence`) so the Hub knows running/paused/stopped and can show
  stage/step even for native loops.

Node modules use:

- the **PID lock** (`node/lock.mjs`) — a second process exits with code 3;
- `node/supervisor.mjs` — auto-restart with backoff, control file, status file,
  SIGINT/SIGTERM forwarding and final-save wait;
- `--continuous` in `flyfootball/train.mjs` (episodes → stages → seasons keep
  going) and in `flycolony/run.mjs` (episodes and curriculum stages advance
  automatically).

---

## Resume, reset, backup

- **Resume** is automatic on every open. The banner says what was loaded and
  when. `?fresh=1` or **Start fresh** starts a clean run; old checkpoints and
  the best run are kept.
- **Hub → Checkpoints** lists latest/best/milestones/autosaves. Load sends a
  restore command to the open module (or opens it).
- **Download backup** produces one JSON bundle: checkpoints + payloads +
  metrics + registry + small artifacts. **Import backup** merges it back
  (existing checkpoints are kept unless you choose overwrite in code).
- If the File System Access API is available in the user's browser, the browser
  can additionally choose a folder; this layer always offers the download path
  so it works everywhere.
- **Files** shows sizes/dates and supports delete. Latest/best/rollback are
  protected; milestones and autosaves can be deleted.
- Storage usage is shown in the Hub; over 75% it warns, over 90% it warns
  strongly. Old autosaves are pruned first.

---

## Limits, stated plainly

- **Browser training stops when the browser closes.** A page cannot run after
  its tab is gone. Use the Node trainers for 24/7.
- **Hidden tabs are throttled** (often to 1 timer/second, sometimes 1/minute).
  The runner stays alive, slows explicitly and keeps saving, but it is not
  full-speed compute. Keep the tab visible for full speed.
- **`beforeunload` is not guaranteed.** Frequent autosaves are the real net; the
  final flush is best-effort.
- **Clearing site data deletes IndexedDB.** Download a backup.
- **A browser page cannot write the repo folder** when served statically. The
  Node server is the disk path.
- **FlyAlgebra uses `Math.random` by default**; its policy and counters resume,
  but the exact RNG stream does not. A separate seeded trainer RNG is available
  for fixed-seed regression tests.
- **Save cost grows with state size.** The layer stores JSON and does not
  compress; save time is reported per module. A multi-MB policy save can take
  tens of milliseconds, which is why autosaves are off the hot path where the
  module allows it.
- **Flycolony is wired twice** (browser viewer + headless runner). Its browser
  canvas is heavier than the other modules on weak GPUs; that is the module's
  rendering, not the save layer.

---

## Tests included

| Test | What it proves |
|---|---|
| `core.test.mjs` | envelope/checksum, latest/best/milestones, rolling autosaves, registry, metrics, files, export/import |
| `corruption.test.mjs` | corrupt latest → previous good rollback; crash during save leaves latest intact |
| `migration.test.mjs` | old schema migrates; no path fails clearly |
| `continuous.test.mjs` | episodes/stages advance with no manual restart; pause/resume; resumed counters + curve continue |
| `curve.test.mjs` | an uninterrupted 10-step run and a 5+5 resumed run produce the identical learning curve |
| `lock.test.mjs` | second process refused; stale PID reclaimed |
| `adapters.test.mjs` | every browser module's real get/set codec round-trips; colony sim round-trips policy/RNG/counters |
| `football-adapter.test.mjs` | football payload saved and restored through the shared store |
| `browser-close.test.mjs` | Playwright: train → save → **close browser** → reopen → resumed counters; second tab is locked out |
| `flybody.test.mjs` | six-leg tripod gait, take-off/land, serialisation, trace interpolation |

The browser test is the one that matches the requirement literally. The
per-module tests use the exact adapter functions the pages use.

---

## Troubleshooting

- **"locked-elsewhere"** — another tab owns the module's training lock. Close it
  or pause it there; this tab only reads/saves.
- **"no usable checkpoint"** — the latest was corrupt/newer schema and no
  rollback existed. The module starts fresh; check `flypersist/logs/` or the
  Hub's Logs tab.
- **Hub shows "never saved"** — the module has not finished its first autosave
  (1.8 s after mount) or it is served from a different origin. Browser data is
  per-origin: `localhost` and `127.0.0.1` are different origins.
- **Node registry is empty** — start trainers through `train.mjs`/`run.mjs` (they
  attach to flypersist) or through the supervisor, and serve the Hub with
  `node flypersist/server.mjs`, not a bare static server.
- **Playwright test skips** — `npm i -g playwright && npx playwright install
  chromium`, then rerun.
