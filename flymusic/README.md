# 🎹 Flymusic — The Fly Band Studio

A cozy 3D music school for fruit flies. Five tiny musicians start by learning to
touch a ukulele string, then work through notes, rhythm, chords, melodies, band
sync and finally write and perform original verse/chorus songs. Everything they
learn, play and compose is saved.

Built inside the existing `drosophila/` static lab. No backend is required.
The optional bundled Node server gives the browser real files in this folder.

```
drosophila/flymusic/      this app
drosophila/flycore/       shared fly model, flight, camera, MaleCNS brain, assets
```

## Run it

**Recommended — real files in `flymusic/`:**

```bash
cd drosophila
node flymusic/server.mjs
# open http://127.0.0.1:8090/flymusic/
```

**Static — no file-writing backend:**

```bash
cd drosophila
python -m http.server 8000
# open http://localhost:8000/flymusic/
```

With the static server, checkpoints/recordings go to IndexedDB and can be
downloaded from the **Files** panel. Everything still runs; only the storage
backend changes.

`?fresh=1` starts a beginner band. The **Reset to beginner** button in the
start screen/Help does the same without deleting permanent milestones.

### Tests

```bash
cd drosophila
node --test flymusic/tests/audio.test.mjs flymusic/tests/learning.test.mjs flymusic/tests/persistence.test.mjs
```

The persistence test writes a real checkpoint, creates a new manager (a
"restart"), loads `latest.ckpt`, deep-compares the restored state, checks
best/milestone semantics and simulates a torn temp file.

## Controls

| Input | Action |
|---|---|
| **Click** | Send the player fly to a point, string/fret or station; click a Hall poster to play it |
| **W A S D / arrows** | Fly relative to the camera |
| **Q / R** | Down / up |
| **Shift** | Boost |
| **Space** | Land on the nearest playable thing; press again to pluck/tap |
| **1–6** | Wide, ukulele close-up, top-down, follow, fly-eye, tour |
| **F** | Cycle camera |
| **T** | Studio tour |
| **Mouse drag** | Orbit the wide/close-up/follow camera |
| **Wheel** | Zoom |
| **Ctrl+S** | Save a checkpoint now |
| **Esc** | Close the drawer |
| **Files panel** | Load, replay, download and delete checkpoints/recordings/songs |

## Curriculum

| Stage | Skill | Learner | Pass |
|---|---|---|---|
| 1 | Touching the string — contact, strength, no mute/bounce | CEM over 6 motor params | 62% |
| 2 | Single notes — target note, right string/fret | tabular Q-learning | 66% |
| 3 | Rhythm — timing error in ms at 70/110 BPM | (1+1)-ES | 68% |
| 4 | Chords — C/G/Am/F, clean strums | CEM over strum params | 70% |
| 5 | Melodies — sheet notes + timing | Q-learning + imitation prior | 72% |
| 6 | Band play — sync, notes, drummer | cooperative CEM | 76% |
| 7 | Original compositions — verse/chorus | CEM genes + musical rules | 77% |

Every fly owns a real **720-neuron / 19,512-synapse MaleCNS v1.0 subgraph**
(`flycore/malecns.js`, `flycore/connectomeBrain.js`). Music features (spectrum,
beat, role) drive its 16 sensory cells; spikes light the accessories and the
live brain map in the Band drawer. The brain state is saved with checkpoints.

## What is where

```
flymusic/
├── index.html, styles.css       cozy studio shell
├── config.js                    THE config: music, band, learning, saves, cameras
├── src/main.js                  boot, input, loop, wiring
├── audio/                       theory, tempo clock, synth, WAV recorder, MIDI
├── instruments/                 procedural ukulele, keyboard, drums, xylophone
├── studio/                      room/props/chalkboard/Hall, monitors, particles, cameras
├── band/                        fly bodies + personalities + scheduling
├── ai/                          CEM/ES/Q/imitation, curriculum, composer
├── persistence/                 schema, atomic checkpoint manager, adapters, files
├── ui/                          HUD, learning graph, piano-roll imitation editor
├── songs/                       preset JSON sheets + manifest
├── tests/                       audio/MIDI, learning, save-resume
├── checkpoints/                 sample checkpoint + live saves
├── recordings/                  WAV, MIDI, song packages, samples
├── logs/                        note logs, learning-curve PNGs
├── runs/<timestamp>/            config.json + env.json (never overwritten)
├── server.mjs                   zero-dependency static server + atomic save API
├── PLAN.md, ASSETS.md, README.md
```

## Saving

With `node server.mjs` every save is a real file:

- `checkpoints/latest.ckpt` — overwritten atomically on every save
- `checkpoints/best.ckpt` — only when the score improves
- `checkpoints/stage_1.ckpt` … `stage_7.ckpt` and
  `checkpoints/song_0007_<seed>.ckpt` — permanent milestones, never overwritten
- `recordings/performance_<timestamp>.wav/.mid` — preset performances
- `recordings/songs/song_0007_<seed>.wav/.mid/.json` — every original: audio,
  MIDI, full sheet/tracks JSON and metadata (seed, tempo, key, chords, stage,
  score, duration, timestamps)
- `logs/notes_*.json`, `logs/performance_*.json`, `logs/learning_stage_N_*.png`
- `runs/<timestamp>/config.json` + `env.json` — reproducible environment, seed,
  versions, storage backend

Atomic writes use temp-file + fsync + rename (Node) or a single IndexedDB
transaction. Each checkpoint has a checksum and schema version.

**Auto-save:** after every 50 episodes, after a stage pass, after a saved song,
every 45 s, on `pagehide`/tab hide, on Ctrl+S and on **Save now**.
**Auto-resume:** startup loads `latest.ckpt` and prints/toasts exactly what it
loaded. Use `?fresh=1`, **Reset to beginner**, or the checkpoint menu to change
that. A milestone load pauses auto-save briefly so "hear stage 1 vs stage 7"
does not immediately overwrite the latest take.

The app can only write the repo folder through `server.mjs`. On a plain static
server it uses IndexedDB + downloads; the Files panel shows which backend is
active. This is a browser platform rule, not a silent fallback.

## Music

- Key/scale selector (major pentatonic default), quantizer, 92 BPM tempo clock
  with lookahead scheduling, metronome.
- Ukulele GCEA, 4 strings × 12 frets; each string/fret is a real note and a
  landing target. Plucks use a Karplus-Strong string model, body EQ and reverb.
- Chords C, G, Am, F, Dm, Em, G7, C7, A, D, E7, Bb, Fmaj7 with real shapes.
- Keyboards, 4 drum pads, 8-bar xylophone, bass, wing hums, choir.
- Preset songs are JSON (`songs/index.json`). Add a file, add it to the manifest,
  reload; no code change.
- Free play, generative improvisation, rhythm game, duet, choir, reference MIDI,
  concert mode, studio tour, speech bubbles.

## Visuals

Warm cream/wood studio, stage corner, desk with three DAW monitors showing live
waveform/spectrum, piano roll, mixer/learning data, chalkboard with the current
lesson and report card, Hall of Songs posters, colored spotlights that react to
the music, note particles, wing trails, fly-eye camera, follow camera.

The UI follows the supplied Acornnest reference: cream paper, rounded cards,
serif display headings, pastel sage/rose/gold, sidebar lesson/band/files cards,
and a framed 3D room.

## Assets & licences

See `ASSETS.md`. Short version: the repo's `drosophila.glb` (CC BY 4.0), the
MaleCNS v1.0 subgraph (CC BY 4.0), three.js r180 (MIT), the three repo fonts
(OFL), and a large amount of procedural art/audio. No external asset pack is
downloaded.

The fly is the real GLB at the studio's own scale (not a copied session size).
The brain is the actual repo connectome, not a stand-in MLP.

## Screenshots

Placeholders — drop real captures into `screenshots/` and replace these paths:

| | |
|---|---|
| `screenshots/studio.png` | wide studio, band at their stations |
| `screenshots/school.png` | chalkboard + learning graph + exam |
| `screenshots/hall.png` | Hall of Songs posters |
| `screenshots/brains.png` | live 720-neuron brain map |

## Modified existing files

| File | Change |
|---|---|
| `drosophila/flycore/{rng,math,collision}.js` | reused unchanged |
| `drosophila/flycore/{fly,connectomeBrain}.js`, `malecns.js`, `assets.js`, `camera.js`, `flight.js` | new/extended shared core; the MaleCNS brain is copied from `flycademy` as `malecns.js` + `connectomeBrain.js` |
| `drosophila/index.html` | one Flymusic card |
| `drosophila/README.md` | one project bullet + Live table row |
| `drosophila/.gitignore` | ignore live checkpoints/recordings; keep samples |

`flymaze/`, `flyhunt/`, `flycademy/` and `fly-lab/` are otherwise untouched.

## Known limitations

- Browser static hosting cannot write repo folders; use the bundled Node server
  for real files. MP3 encoding is not bundled; WAV is guaranteed, MIDI/sheet are
  always written.
- Fly-eye is a real camera at the fly eye, not a per-ommatidium render; the 280
  faceted eyes are visual. This keeps six flies at interactive frame rates.
- Learning agents are compact and interpretable, not deep RL. They converge to
  the stage metrics; the graph is the honest attempt history.
- Reference MIDI supports standard format 0/1 note-on/off and tempo; no CC
  automation or tempo-map editing.
- Concert audience is instanced bobbing flies, not individually simulated.
- The MaleCNS graph is a real 720-neuron subgraph (the same one used by the
  repo's flycademy), not the full 166k-neuron connectome.
