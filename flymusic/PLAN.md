# FLYMUSIC — The Fly Band Studio · build plan

_Last updated: 2026-12-10 (phase 0–1)_

## 1. What I found (study notes)

**The real project repository is `drosophila/`.** The workspace root (`Default Project/`) is a
different, unrelated school-analysis site. Everything for this task therefore lives in:

```
drosophila/flycore/     shared core (partly present: rng.js, math.js, collision.js)
drosophila/flymusic/    this project (new)
```

`flymaze/` exists as a parallel module and is the reason `flycore/` is being extracted. `flypaint/`
does not exist. I reuse `flycore/rng.js`, `flycore/math.js` and `flycore/collision.js` unchanged and
add only generic, studio-safe core modules that both modules can use. I do not modify `flymaze/`.

| Folder | Stack | What it gives us |
|---|---|---|
| `flycademy/` | ES modules, **vendored three.js r180**, no npm, no build, no backend | House style, player/AI loops, camera work, procedural props, seedable RNG, localStorage saves |
| `fly-lab/projects/fly-academy/drosophila.glb` | three.js GLTF | The repo's realistic Drosophila mesh: `exoskeleton`, `wing_left`, `wing_right`, `halteres` (22.5k verts) |
| `flyhunt/src/fly.js` | three.js + GLTFLoader | Proven GLB rig: wing hinges, wing ghosts, faceted compound eyes, halteres, cartoon fallback |
| `flyhunt/config.js` | plain JS | Flight tuning language and world-unit convention (1 unit ≈ 10 cm) |
| `flycademy/vendor/three.module.min.js` | three r180 | Copied into `flycore/vendor/` |
| `flyhunt/vendor/loaders/GLTFLoader.js` | three r180 addon | Copied into `flycore/vendor/loaders/` |
| `.github/workflows/pages.yml` | GitHub Pages | Uploads the whole repo; root-level folders deploy automatically |

There was **no flycore** when I started; `flymaze` and I are extracting it concurrently. Existing
`flycore/{rng,math,collision}.js` are kept byte-for-byte. New core files are additive.

## 2. What I will build

A static, install-free 3D music school: **The Fly Band Studio**. Five fruit flies learn to play a
ukulele, keyboard, drum pads and xylophone through seven curriculum stages, then perform songs as a
band. Everything is audible, saved and resumable.

### Folder layout

```
flycore/                        generic, reusable
  rng.js math.js collision.js   existing (untouched)
  config.js                     defaults: fly, flight, camera, palette
  assets.js                     cached GLB/JSON loader + canvas textures + fallbacks
  fly.js                        GLB fly rig + accessories + fallback cartoon fly
  flight.js                     player/AI flight body, landing, perching, arrival
  camera.js                     wide / close-up / top-down / follow / fly-eye / tour rigs
  index.js                      re-exports
  vendor/ assets/ fonts/        three r180, GLTFLoader, fly GLB, fonts

flymusic/
  index.html  styles.css        app shell + cozy studio UI
  config.js                     THE one config file (music, band, learning, saves, cameras)
  main.js                       boot, loop, input, wiring
  audio/       theory.js clock.js synth.js recorder.js midi.js
  instruments/ ukulele.js stations.js
  studio/      studio.js monitors.js particles.js
  band/        musician.js band.js
  ai/          agents.js curriculum.js composer.js
  persistence/ checkpointSchema.js checkpointManager.js adapters.js files.js
  ui/          hud.js graph.js pianoroll.js
  songs/       index.json twinkle.json four-chord.json lofi.json
  recordings/ checkpoints/ logs/ runs/   (samples tracked, live files ignored)
  tests/       persistence.test.mjs, theory.test.mjs, composer.test.mjs
  tools/       node test runner helpers
  server.mjs                    optional zero-dependency static server + save API
  PLAN.md ASSETS.md README.md
```

### World and instruments

- Cozy 20×16 unit room, warm practicals, stage corner, couch, plants, posters, mixing desk, mic
  stands, speakers, cables, lamps, chalkboard, wall-mounted Hall of Songs.
- Ukulele: procedurally modelled body (lathe), sound hole, bridge, neck, headstock, 4 tuning pegs,
  12 frets, 4 strings (G4 C4 E4 A4). 48 contact points; each maps to a real MIDI note. Pluck =
  Karplus-Strong string model with per-string vibration; landing/tapping position sets pitch.
- Keyboard (13 keys), 4 drum pads, 8-bar xylophone, 3 DAW monitors with real live canvases.
- Five flies with roles: lead, strummer, bass, drummer, singer/hummer. Tiny headphones, beanie,
  bandana, bow-tie, cap. Personalities: rhythm, creativity, nervousness, focus.
- Cameras: wide, ukulele close-up, top-down, follow-selected, first-person fly-eye, scripted tour.

### Music logic

- Key + scale selector, quantizer, tempo clock with lookahead scheduling and metronome.
- Chords C, G, Am, F, Dm, Em, G7 with real ukulele shapes.
- Preset songs as JSON (`songs/index.json` manifest) plus a loader that accepts any added song.
- Free-play, generative improvisation, imitation, rhythm game, duet, choir, reference MIDI,
  concert mode.

### Curriculum and learning

Seven stages, each with lessons, attempts, an exam, threshold, report card and celebration:

1. **Touching the string** — contact, strength, no mute/bounce. CEM over motor parameters.
2. **Single notes** — target note on the right string/fret. Tabular Q-learning over 48 actions.
3. **Rhythm** — metronome at slow/fast tempo; score = mean |timing error| ms. (1+1)-ES over timing
   bias/jitter.
4. **Chords** — C/G/Am/F strum cleanliness. CEM over strum angle/speed/pressure.
5. **Melodies** — note sheet playback; behaviour cloning from the sheet, then Q-learning polish.
6. **Band play** — five flies in sync; cooperative ES over latency/gain per fly.
7. **Original compositions** — seeded rule-guided generator + evolved preference genes; scored by
   scale/chord/rhythm/motif rules and saved as audio + MIDI + sheet + metadata.

Learning is honest but lightweight: each fly has serialisable parameters/Q-tables, a reward history,
a live accuracy-vs-attempt graph, and before/after audio (first attempt vs latest). A "train fast"
mode simulates attempts at up to 8× for the graph while regular practice is audible.

### Persistence (the important part)

The app is static, so the browser cannot write into `flymusic/checkpoints/` on its own. Two layers:

1. **`node flymusic/server.mjs`** — zero-dependency static server + save API that atomically writes
   real files into `flymusic/checkpoints/`, `recordings/`, `logs/` and `runs/`.
2. **Browser fallback** — IndexedDB + downloads when opened with a plain static server or `file://`.
   The same checkpoint manager API drives both adapters.

Saved state:

- `latest.ckpt` (overwritten), `best.ckpt` (only on improvement), `stage_N.ckpt` and `song_N.ckpt`
  (never overwritten). Atomic temp-file + rename, checksum, schema version.
- Payload per fly: weights/Q-table, optimizer state, stage, episode counters, RNG state, reward
  history, personality, scores, config snapshot, timestamp, run id.
- Auto-resume from `latest.ckpt` on boot; `?fresh=1` or **Reset to beginner**; checkpoint menu;
  clear console/toast showing exactly what was loaded.
- Autosave: after stage passes, every N episodes (default 50), every 45 s, on clean exit/pagehide,
  Ctrl+S and **Save now**.
- Outputs: session WAV, per-performance MIDI, note-log JSON, learning-curve PNG, composition
  `song_0007_<seed>.wav/.mid/.json`, `runs/<timestamp>/config.json + env.json`.
- Files panel: list, load, play, download, delete.
- Node test: save → new manager ("restart") → resume → deep compare; run before finishing.

### Audio and recording

- Web Audio only, no downloads: Karplus-Strong ukulele, FM/electric-piano keyboard, synthesized
  drums, struck xylophone, wing-hum oscillators, generated reverb impulse.
- Master chain → recorder tap → compressor → destination. WAV writer (44.1 kHz/16-bit) via a
  ScriptProcessor tap; MIDI writer (SMF type 1); JSON note log; canvas → PNG.
- Audio starts only after the **Click to start** overlay (autoplay policy).

## 3. Assumptions (sensible, recorded)

1. Repo root = `drosophila/`. Static ES modules, no build step, no npm runtime dependencies.
2. One world unit ≈ 10 cm (repo convention); flies are ~0.9 units, the ukulele is ~6 units so the
   scene reads like a giant instrument a fly can land on. This is a deliberate cartoon scale.
3. "Save everything" means real files when the bundled Node server is used; IndexedDB + download
   when served statically. No silent loss: the UI states which backend is active.
4. A checkpoint is a portable JSON state (weights, optimizer, counters, seeds, config, history),
   not a PyTorch binary. This is the browser equivalent and is what auto-resume restores.
5. Five flies by default (3–6 supported). Each fly learns all stages; exam score is the band average.
6. The GLB is shared by reference from `flycore/assets/`; no external CC0 packs are downloaded
   (offline-safe). All studio props, the ukulele and posters are procedural. Licences in ASSETS.md.
7. Stage 7's generator is rule-guided + evolved preferences, not a neural language model; it is
   seeded and reproducible.
8. Ctrl+C has no browser event; `pagehide`, autosave and Ctrl+S are the equivalents. The Node server
   also flushes on SIGINT.
9. If WebGL or the GLB fails, a procedural cartoon fly keeps the app alive; the app never dead-ends.

## 4. Build order / progress

- [x] **Phase 0** ? repo study, shared core extraction, vendored assets, PLAN.
- [x] **Phase 1** ? warm studio room, cameras, lights, props, click-to-start.
- [x] **Phase 2** ? audio engine, tempo clock, quantizer, Karplus-Strong ukulele.
- [x] **Phase 3** ? detailed 3D ukulele + player fly landing/plucking.
- [x] **Phase 4** ? persistence layer, auto-resume, Files panel, replay/load.
- [x] **Phase 5** ? 7-stage curriculum, chalkboard, report cards, exams.
- [x] **Phase 6** ? stages 1?4 with CEM/ES/Q loops, graphs, before/after audio.
- [x] **Phase 7** ? stages 5?7, composer, Hall of Songs, song packages.
- [x] **Phase 8** ? mixer, DAW monitors, reactive lights, advanced modes.
- [~] **Phase 9** ? tests pass; browser tested end-to-end; performance is
  interactive on the Intel Iris Xe test machine but not a locked 60 fps there.
  A static-batching pass and shadow/quality toggles are in place; real-hardware
  60 fps remains a tuning item, not a missing feature.

### What changed in the last pass

- The fly is the repo's real `drosophila.glb`; studio sizing is our own (0.40).
- Every fly now runs the **actual MaleCNS v1.0 720-neuron / 19,512-synapse
  connectome** (copied from `flycademy`), with music features as its 16 sensory
  inputs, a live brain map and brain state in checkpoints.
- Stage exams use the learned parameters (preview/best) rather than new random
  samples, so passing an exam reflects the attempt history.
- Original songs are saved once, on a stage-7 exam pass (or Compose + save), as
  WAV + MIDI + full sheet JSON + metadata + `song_N.ckpt`.

## 5. Known limitations / explicit fallbacks

- Browser-only static hosting cannot write the repo folder. The Node save server is the real-file
  path; IndexedDB is the fallback (documented in README and the Files panel).
- WAV is recorded from the live master; MP3 is not encoded in-browser (no encoder dependency), so
  WAV is the guaranteed format. MIDI + sheet JSON are always saved for every performance.
- Fly-eye view is a real camera at the fly's eye anchor, not a compound-eye shader; the faceted eyes
  are visual only. The target is 60 fps; the test machine (Intel Iris Xe, 693?697 canvas) ran
  interactively but below that, so quality/shadow toggles and a static-batch helper remain tuning items.
- The learning agents are small and interpretable (CEM/ES/Q-learning/imitation), not deep RL. They
  learn the stage metrics and converge quickly; this is intentional for a browser classroom. The
  brain panel is the real 720-neuron / 19,512-synapse subgraph, not the full 166k-neuron connectome.
- Reference MIDI supports format 0/1 note-on/off parsing (no tempo-map editing, no CC automation).
- The "audience" in concert mode is instanced tiny flies with simple bobbing, not individually
  simulated agents.

## 6. Existing files touched (minimal wiring, listed in README too)

| File | Change |
|---|---|
| `drosophila/flycore/{rng,math,collision}.js` | **reused unchanged** (parallel flymaze extraction) |
| `drosophila/flycore/{fly,connectomeBrain}.js`, `malecns.js`, `assets.js`, `camera.js`, `flight.js` | new/extended shared core; `rng/math/collision` reused, `brain.js` is the parallel flymaze policy |
| `drosophila/index.html` | one card linking to Flymusic |
| `drosophila/README.md` | one project row + quick-start line |
| `drosophila/.gitignore` | ignore live checkpoints/recordings, keep samples |
| `flymusic/**` | everything else is new |

No existing fly/app code is restructured. `flyhunt/` and `flymaze/` are left untouched.
