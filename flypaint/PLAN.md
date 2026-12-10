# Fly Bob Ross — PLAN

_Last updated: 2026-12-10_

## 1. Study notes

**Repo:** a static, no-build lab. The relevant fly code is under `drosophila/`.

| Found | Stack | Reused |
|---|---|---|
| `drosophila/flycademy/` | vanilla ES modules, vendored three.js r180, Worker trainers, procedural fly mesh, PRNG | fly mesh construction, PRNG helpers, visual language (dark ink + warm paper + mono labels), no-build module style |
| `drosophila/flyhunt/` | static three.js app, GLB loader, config-first design | config-first organisation, camera/fly-eye pattern, `?fresh=1` reset idea |
| `drosophila/README.md`, `flycademy/README.md` | docs style | README structure and credits style |
| root `README.md` | unrelated PA-III analysis site | not touched |

No `flycore/`, `flymaze/` or `flymusic/` existed. So **Phase 0 extracts** the reusable parts:

- `flycore/rng.js` — seedable PRNG, Gaussian sampler, clamps, lerp (copied/adapted from `flycademy/src/rng.js`).
- `flycore/fly-model.js` — a cartoon fly mesh extracted from `flycademy/src/scene.js` (`buildFly`), then extended with:
  - a brush rig held by the front legs,
  - `setGrip(quality)` (good grip vs. nervous/dropped grip),
  - expression/flourish helpers (sparkle, proud pose, nervous wobble).
- `flycore/README.md` — provenance + what was changed.

`flypaint/` is a **new folder**. Existing files are not restructured. The only outside-file change is this new `flycore/` extraction and (optionally) one link added to the lab hub later; `flypaint/server.mjs` serves the repo root so `flycore/` is importable.

## 2. Stack decision

Match the repo: **vanilla ES modules, no bundler, no framework, vendored three.js r180 + fonts**.

Added runtime: **Node 24 built-in `http`/`fs`** for a local persistence server. No npm packages.

Why a local server is needed: the persistence brief requires real `flypaint/checkpoints/`, `flypaint/gallery/` and `flypaint/runs/` folders, atomic file writes, and auto-resume. A browser alone cannot write to those paths. The server:

- serves the app at `http://localhost:4174/flypaint/`,
- exposes `/api/health`, `/api/save`, `/api/list`, `/api/load`, `/api/delete`, `/api/run`,
- writes atomically (`.tmp` + rename),
- can redirect all data folders with `--data` / `FLYPAINT_DATA_DIR` for the resume test,
- has an **IndexedDB fallback** in the client for static/file:// hosting (gallery still works, but folder paths are virtual).

## 3. What is built

### Real painting engine

- 1024×768 offscreen 2D canvas is the source of truth; it is mounted as a `THREE.CanvasTexture` on the 3D easel.
- Brush physics: size, pressure, opacity, bristle spread, smoothing, paint load/flow, re-dip.
- Five tools: round, flat, fan, palette knife, sponge.
- Wet-on-wet pigment mixing in RYB-style HSV, with a low-resolution wetness mask; overlapping strokes shift hue.
- Stroke records (points, tool, color, pressure, load) power timelapse replay and saving.
- Undo/redo snapshot stack; clear; base canvas weave generated procedurally.

### Curriculum (6 stages, real targets and scoring)

| # | Stage | Target | Learned policy |
|---|---|---|---|
| 1 | Holding the brush | contact spot + clean short mark | grip, pressure, angle, wobble |
| 2 | Basic strokes | line, curve, dot row, zigzag sheet | control points, pressure, steadiness |
| 3 | Colour theory | six mixable colour swatches | mixing ratios (pigment pair + ratio) |
| 4 | Basic shapes | sun, cloud, mountain, house, tree | placement, size, shape jitter |
| 5 | Composition | layered landscape with horizon/lake | layer placement, value, light, density |
| 6 | Masterpieces | full Bob Ross-style landscape | style knobs over a layered planner |

- Scoring: downsampled Lab colour distance, luminance SSIM, paint-mask IoU, mess/off-canvas penalty, plus stage-specific metrics (pressure error, colour ΔE, composition balance, color harmony).
- A pass writes a permanent `stage_N.ckpt` and unlocks the next lesson.

### Learning

- `src/ai/policy.js`: tiny MLP (16 → 20 → 10, tanh) mapping stage/feature/seed context to a 10-number style vector.
- `src/ai/trainer.worker.js`: **Evolution Strategies** (antithetic pairs, elite mean update, sigma decay) on low-res (64×48) renders. The worker owns the search; the main thread only renders the live attempt.
- Checkpoints store **policy weights + ES optimizer state** (mean, sigma, elite, generation, best weights), stage, episode, RNG seeds, config, reward history and timestamp.
- Stage 6 is honest: **a learned style-parameter policy over a rule-guided layered stroke planner**. The planner owns composition (sky → clouds → mountains → water → reflections → trees → cabin → details), the policy learns the knobs (warmth, horizon, mountain scale/jaggedness, snow, lake, tree density/height, cloud count, cabin, saturation). This is documented in UI and README.

### Classroom / cameras / personality

- Procedural warm classroom: easel, canvas, paint table, palette, brush jar, teacher desk, shelves, window light, chalkboard, gallery wall, class easels.
- Five cameras: wide, easel close-up, canvas top-down, follow-cam, fly-eye.
- Fly grip animation: brush held by front legs; grip quality changes leg pose, brush angle and wobble. Nervous wobble on fail, sparkle/bounce on pass, proud pose after a finished painting.
- Original calm teacher captions + optional generic TTS (no real-person imitation).
- Synthesised calm ambient music with volume toggle.

### Gallery / files / extras

- Auto-saved PNG + metadata JSON + stroke JSON + before/after PNG + growth timeline PNG.
- 3D gallery frames + 2D gallery browser; title, date, stats, signature, timelapse replay.
- Reference mode (upload image), style packs (oil/watercolour/impressionist/pixel), class critique (3 AI classmates + copy-best), prompt mode (keyword planner), art-critic report card, poster export, year-in-art collage, WebM timelapse export where `MediaRecorder` exists.
- "Save now" button and Ctrl+S, autosave interval, Files panel with open/load/delete, `Saved ✓` toasts + console lines.

## 4. Persistence design

```
flypaint/
  checkpoints/   latest.ckpt, best.ckpt, stage_N.ckpt (permanent milestones)
  gallery/       stage6_0042_seed123.png + .json + _strokes.json + _beforeafter.png
    samples/     a few tracked demo outputs
  runs/<timestamp>/ config.json, env.json, train-log.csv, report-card.json
```

- `latest.ckpt`: overwritten atomically on every stage pass, every N episodes (default 50), autosave interval, Ctrl+S, and pagehide/clean exit.
- `best.ckpt`: only when the best score improves.
- `stage_N.ckpt`: first pass only. If it already exists, a timestamped milestone name is used, so nothing is ever overwritten.
- Auto-resume on boot reads `latest.ckpt`; boot banner/console says exactly what was loaded. `?fresh=1` or **Reset to beginner** starts over.
- Milestones can be loaded from the Files/Load checkpoint menu; "Replay" animates the saved stroke list.
- Config + environment (browser, Node server version, packages = none, seed) are written to `runs/<stamp>/` at boot.
- `.gitignore` ignores checkpoint/gallery bulk but keeps `gallery/samples/`.

## 5. Assumptions

1. 1 world unit ≈ 10 cm; the fly is stylised, not anatomically scaled.
2. The target is a clean reference generated from the same stage spec, not a photograph. Reference mode replaces this with an uploaded image for the planner/score.
3. Training happens in a worker at 64×48 for speed. Exams and saved paintings are full 1024×768 and are scored from the real canvas after the live attempt.
4. "Every finished painting" = every watched exam/practice attempt and every manual finish. Fast auto-train rollouts are practice and are not individually saved (otherwise thousands of near-identical PNGs would be written); the best/first/last of each stage batch is saved, plus all passes. This is noted in the README.
5. Anthropic/OpenAI keys, TTS cloud voices and network assets are not used. Ambient audio is synthesised; TTS uses the browser's generic voice if available.
6. No git repository was present at the start, so phase checkpoints are represented by runnable phases + the plan history; no commits were made in a parent repo that does not exist.

## 6. Build phases (progress)

- [x] **Phase 0** — study, extract `flycore`, plan, config.
- [x] **Phase 1** — classroom scene, easel/canvas, cameras, lighting.
- [x] **Phase 2** — real canvas, brush engine, pigment mixing, tools, manual painting.
- [x] **Phase 3** — fly grip rig + Stage 1 environment/scoring.
- [x] **Phase 4** — curriculum framework, targets, scoring, chalkboard/report cards.
- [x] **Phase 5** — Stages 2–4 + worker learning + live reward graph + before/after.
- [x] **Phase 6** — Stages 5–6, layered planner, masterpieces.
- [x] **Phase 7** — gallery, auto-save, timelapse, checkpoints, resume.
- [x] **Phase 8** — teacher, animations, advanced modes, polish, test, README.

## 7. Limitations / fallbacks (kept honest)

- **Full photoreal Bob Ross painting** is not claimed. Stage 6 produces a layered, seeded, painterly landscape from a real stroke planner; the AI learns style knobs, not a diffusion model. This is the intended scope per the brief.
- **TTS** is the browser's generic `speechSynthesis`, optional and off by default.
- **GIF** export is not hand-rolled; timelapse exports WebM via `MediaRecorder` when available and always exports the replay stroke JSON/PNG poster.
- **Class mode** renders three classmate canvases and a critique board; it is not a full multi-agent physics sim.
- **Mobile** painting is supported with pointer events, but the full 3D classroom is tuned for a desktop viewport.

## 8. Current status / remaining (time-boxed hand-off)

**Working now**
- Classroom, easel, gallery wall, chalkboard, nine named cameras and fly POV PiP.
- Real 1024x768 canvas, brush physics, five tools, load/dip, wet mixing, manual painting.
- Six-stage curriculum, targets, scoring, report cards, ES trainer, live reward graph.
- Prompt auto-paint: keeps painting/training/saving until 0.90, 18 attempts or plateau.
- Prompt + best style memory persisted to localStorage and checkpoints.
- Fly mind panel + stage thought bubble, live fly-eye renderer.
- Gallery, PNG/JSON/strokes/before-after/target, timelapse, poster, year collage, growth timeline.
- Atomic checkpoint server, latest/best/stage_N, auto-resume, reset, milestone loading.
- Resume test: 15/15 passing.

**Remaining polish**
- Mountain/cloud texture is still stylised; improve brush texture and snow-cap blending.
- Class critique renders three canvases but not three fully simulated flies.
- Verify WebM export in Chrome/Edge; fallback is stroke JSON + PNG poster.
- Curate/remove older buggy gallery outputs from local test runs before publishing.
- Add one or two screenshots to the README once the final UI is approved.

**Latest sample**
- gallery/samples/stage6_0040_2705423050.png - prompt 'snowy mountain with a cabin', score 0.904, auto-paint stopped at its happy place.

