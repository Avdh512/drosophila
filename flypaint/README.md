# Fly Bob Ross — Happy Little Flies

A cozy 3D painting classroom where a cartoon fruit fly starts with no skill, learns to hold a brush, mix colours, compose a landscape, and finally paints seeded Bob Ross-style worlds. Every finished painting is saved with its strokes, metadata and a timelapse replay.

> **Screenshot:** `gallery/samples/stage6_0040_2705423050.png` — a prompt-mode “snowy mountain with a cabin” painting, scored 90/100 after the fly auto-painted and improved it on its own.

## Run

Requires **Node 20+** (no npm packages, no build step, no bundler).

```bash
cd flypaint
node server.mjs
# open http://localhost:4174/flypaint/
```

The server exists so checkpoints, gallery PNGs and run logs land in real folders and are written atomically. If you open the app as a static page or from `file://`, it falls back to IndexedDB automatically.

Run the save → restart → resume test:

```bash
node tools/test-resume.mjs
# or: npm test
```

Expected: `RESULT: 15 passed, 0 failed`.

## What is inside

- **Real paintable canvas** — a 1024×768 2D buffer is the source of truth and is used as the 3D easel texture. Brush size, pressure, opacity, bristle spread, smoothing, paint load, re-dip and wet-on-wet pigment mixing.
- **Five tools** — round, flat, fan, palette knife, sponge.
- **Six-stage curriculum** — holding the brush → strokes → colour theory → shapes → composition → masterpieces. Each stage has targets, a pass mark and a report card.
- **Learned policy** — a tiny 16→20→10 MLP trained by Evolution Strategies in a worker. Stage 5–6 is a learned style-knob policy over a rule-guided layered landscape planner.
- **Prompt auto-paint** — type a scene once and the fly keeps painting, saving, scoring and mutating its style until it improves. Prompt + best style are remembered across sessions.
- **Fly POV + thoughts** — a live fly-eye camera in the corner (and the “Fly POV” camera), plus a thought bubble/panel showing what the fly is attempting and how confident it is.
- **Classroom cameras** — wide, easel, canvas, top, follow, fly POV, gallery wall, teacher desk, window light. No numbered buttons; named camera chips.
- **Gallery** — 3D frames + 2D gallery, viewer with title/date/stats, timelapse replay, WebM export where `MediaRecorder` exists, poster export, year-in-art collage, growth timeline.
- **Teacher** — original calm Bob Ross-style captions, optional generic browser TTS (off by default), nervous/joy/proud fly animation.
- **Extras** — reference-image mode, style packs (oil / impressionist / watercolour / pixel), class critique with three classmates, prompt history, autosave, Files panel, reset to beginner.

## Controls

| Input | Action |
|---|---|
| Drag on the 3D canvas or Studio canvas | Paint |
| Palette / brush buttons | Pick paint / tool |
| `D` | Re-dip the brush |
| `C` | Cycle camera angles |
| Camera chips | Pick a named angle |
| `Ctrl`/`Cmd` + `S` | Save now |
| `Ctrl`/`Cmd` + `Z` / `Shift` + `Z` | Undo / redo |
| `Tab` | Enter/leave Studio view |
| `Esc` | Close a modal / Studio |
| **Auto-paint** | Type a prompt, then keep drawing until it improves |
| **Stop** | Stop prompt auto-paint or auto-improve |
| **Auto improve** | Train + attempt the current lesson until it passes |

## Where everything is saved

```
flypaint/
├── checkpoints/
│   ├── latest.ckpt          # overwritten atomically every save / N episodes / pass
│   ├── best.ckpt            # best score so far
│   └── stage_N.ckpt         # permanent first-pass milestone; never overwritten
├── gallery/
│   ├── stage6_0042_<seed>.png
│   ├── stage6_0042_<seed>.json          # title, stage, seed, score, strokes, colours…
│   ├── stage6_0042_<seed>_strokes.json  # timelapse replay
│   ├── stage6_0042_<seed>_beforeafter.png
│   ├── stage6_0042_<seed>_target.png
│   ├── growth_timeline_<stamp>.png
│   ├── poster_<id>_<stamp>.png
│   └── samples/                         # tracked demo outputs
└── runs/<timestamp>/
    ├── config.json
    ├── env.json                           # browser, server, seed, package list
    ├── train-log.csv
    └── report-card-stageN.json
```

Each checkpoint stores model weights, ES optimizer state (mean/sigma/generation/elite/best), stage, episode, attempt, RNG seeds, config, reward history, prompt memory, gallery ids and a timestamp.

### Resume, reset, milestones

- **Resume:** startup reads `latest.ckpt` automatically and prints what was loaded. `?fresh=1` starts a clean fly.
- **Reset to beginner:** Files → Reset to beginner. Old checkpoints/paintings stay on disk.
- **Load a milestone:** Files → any checkpoint → **load**. Use **replay** to watch its saved painting.
- **Watch stage 1 vs stage 6:** load `stage_1.ckpt`, replay, then load a later milestone. All snapshots are permanent.

## Architecture

```
flypaint/
├── index.html, styles.css, theme.css
├── config.js                 all tunables (canvas, brushes, stages, training, seeds)
├── server.mjs                static server + atomic file API
├── src/
│   ├── main.js               boot, state, loops, prompt auto-paint, saving
│   ├── classroom.js          procedural classroom, easel, lights, cameras, fly POV
│   ├── fly-glb.js            Drosophila GLB + brush/grip/expression rig
│   ├── paint/
│   │   ├── engine.js         real canvas, brush physics, wet mixing, fast AI mode
│   │   ├── fastpaint.js      low-res training / target renderer
│   │   ├── strokes.js        stroke recipes, mountains, trees, cabins, clouds
│   │   └── color.js          RYB-style mixing + CIELAB distance
│   ├── curriculum/
│   │   ├── targets.js        specs, reference plans, scoring
│   │   └── planner.js        Stage 5–6 layered landscape planner
│   ├── ai/
│   │   ├── policy.js         16→20→10 MLP + ES helpers
│   │   └── trainer.worker.js Evolution Strategies trainer
│   ├── persist.js            server/IndexedDB persistence
│   ├── persist-core.js       checkpoint serialization + milestone naming
│   ├── ui.js                 cards, charts, gallery, files, report, prompt history
│   └── audio.js              synthesised ambience / brush / chimes
├── tools/test-resume.mjs     save → restart → resume test
└── vendor/                   three.js r180, GLTFLoader, fonts
```

### Fly asset

The painting fly uses the repo’s realistic `drosophila.glb` from the vision session (`flyhunt`), with the same size convention: `FLY.scale = 0.46`, body length ≈ 1.0 world unit. The brush, grip, expression and POV rig are layered on top. `flycore/` is shared with the rest of the lab; `flypaint/src/fly-glb.js` is the painting-specific wrapper.

### Learning honesty

- **Stages 1–4:** real Evolution Strategies over a tiny stroke policy, scored against generated targets.
- **Stage 6:** the planner owns the Bob Ross layer order; the policy learns 10 style knobs (warmth, horizon, mountain, snow, lake, trees, clouds, cabin, etc.).
- **Prompt mode:** the fly searches a 10-knob style vector against a reference painting generated from the prompt, while keeping the learned planner. It stops at 0.90, 18 attempts, or when it plateaus.
- It is a painterly stroke engine, **not** a diffusion model. The landscapes are stylised and seeded.

## Test result

`node tools/test-resume.mjs` currently passes **15/15**:

- atomic writes leave no `.tmp` files
- latest/best/stage checkpoints survive a server restart
- weights, ES optimizer, RNG, config, rewards, prompt memory and timestamp match
- a loaded policy replays the identical stroke plan for the same seed
- milestone naming never overwrites an existing `stage_N.ckpt`

## Modified existing files

- Added `flypaint/` (new module) and `flycore/` (shared extraction).
- Added a **Fly Bob Ross** card to `drosophila/index.html`.
- Added `clamp`, `lerp`, `wrapPi` exports to `drosophila/flycore/rng.js` and a `fly-model.js` bridge for the painting brush rig.
- Nothing was moved, deleted or restructured.

## Remaining plan / limits

- The landscape is intentionally stylised; mountain/cloud texture could be pushed further toward a hand-painted look.
- Class critique is a three-canvas comparison, not three fully simulated flies.
- TTS is the browser’s generic voice, off by default; no real-person imitation.
- GIF export is not hand-rolled; timelapse exports WebM where `MediaRecorder` is available and always keeps the stroke JSON/PNG.
- Some gallery outputs from earlier buggy planner iterations remain in `gallery/` locally; `gallery/samples/` contains the curated 90/100 prompt sample.

See `PLAN.md` for the full build notes and feature map. See `ASSETS.md` for licences.
