<div align="center">

<h1>🎹 Flymusic — The Fly Band Studio</h1>

<p><em>Five tiny musicians. One ukulele. A seven-stage music school.</em><br>
They start by touching a string, then learn notes, rhythm, chords, melodies,
band sync — and finally write and perform their own songs.<br>
<strong>Every clumsy first attempt is saved.</strong></p>

<a href="https://avdh512.github.io/drosophila/flymusic/">
  <img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20LIVE-GitHub%20Pages-7f9a6a?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Play live">
</a>
<a href="https://github.com/Avdh512/drosophila/tree/main/flymusic">
  <img src="https://img.shields.io/badge/SOURCE-flymusic-181717?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Source">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/THE%20LAB-Drosophila-d9bd7f?style=for-the-badge&logo=github&logoColor=white" height="40" alt="The lab">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Fraunces&weight=600&size=19&pause=1100&color=6F8F5E&center=true&vCenter=true&width=620&lines=five+flies+learn+the+ukulele+from+zero;notes+%E2%86%92+rhythm+%E2%86%92+chords+%E2%86%92+band;real+720-neuron+MaleCNS+brains;every+take+saved+as+WAV%2C+MIDI+and+sheet" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="820" alt="Flymusic: a cozy 3D studio with a ukulele, keyboard, xylophone, drums, a chalkboard, five flies and live DAW monitors">

<br><br>

<a href="https://avdh512.github.io/drosophila/flymusic/"><b>Play live</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila/tree/main/flymusic"><b>Source</b></a> &nbsp;·&nbsp;
<a href="../README.md"><b>The lab</b></a> &nbsp;·&nbsp;
<a href="../flycademy/README.md"><b>Flycademy</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-optional%20Node-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Brain](https://img.shields.io/badge/MaleCNS-5%20real%20720--neuron%20brains-6f9fe0?style=for-the-badge)
![Stages](https://img.shields.io/badge/curriculum-7%20stages-7f9a6a?style=for-the-badge)
![Tests](https://img.shields.io/badge/tests-3%20suites-2ea44f?style=for-the-badge)

</div>

---

<div align="center">

> **"Play it again, fly. And this time, in key."**

</div>

---

## 🎹 What you are watching

A cozy 3D music school for fruit flies. Five tiny musicians start by learning to
touch a ukulele string, then work through notes, rhythm, chords, melodies, band
sync and finally write and perform original verse/chorus songs. Everything they
learn, play and compose is saved.

Built inside the existing `drosophila/` static lab. No backend is required. The
optional bundled Node server gives the browser real files in this folder.

```text
drosophila/flymusic/      this app
drosophila/flycore/       shared fly model, flight, camera, MaleCNS brain, assets
```

## 🧭 How it works

```mermaid
flowchart TD
  L["lesson<br/>chalkboard + target"] --> A["fly attempts<br/>pluck · note · strum"]
  A --> S["score<br/>pitch · timing · cleanliness"]
  S --> P{"pass mark?"}
  P -- "no" --> T["learner updates<br/>CEM / Q / ES / imitation"]
  T --> A
  P -- "yes" --> N["next stage<br/>harder lesson"]
  N --> L
  N --> H["Hall of Songs<br/>originals saved"]
  style L fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style A fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style S fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style P fill:#22282a,stroke:#9aa0a6,color:#eae2cc
  style T fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style N fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style H fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
```

1. **Pick a lesson.** The chalkboard shows the stage target and the report card
   shows where each fly stands.
2. **Attempt.** Flies fly to the instrument, land and play. Each stage has its own
   action space: contact, notes, rhythm, chord strums, melody lines, band sync.
3. **Score.** Pitch, timing error in milliseconds, string/fret accuracy and
   cleanliness are compared against the stage pass mark.
4. **Learn.** A different compact learner per stage — CEM over motor parameters,
   tabular Q-learning, (1+1)-ES, cooperative CEM, or Q-learning with an imitation
   prior.
5. **Graduate.** A pass unlocks the next stage; stage 7 lets the band compose
   original verse/chorus songs and save them as WAV + MIDI + sheet JSON.

### The brain loop

```mermaid
flowchart LR
  M["music features<br/>spectrum · beat · role"] --> B["16 sensory cells<br/>720-neuron MaleCNS subgraph"]
  B --> V["spikes → brain map<br/>and accessory lights"]
  B --> R["19,512 synapses<br/>real signs, fixed weights"]
  style M fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style B fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style V fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style R fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
```

Every fly owns a real **720-neuron / 19,512-synapse MaleCNS v1.0 subgraph**
(`flycore/malecns.js`, `flycore/connectomeBrain.js`). Music features drive its 16
sensory cells; spikes light the accessories and the live brain map in the Band
drawer. Brain state is saved with checkpoints.

> **The one thing to try:** open **Hall**, click a saved poster, and hear a song
> the band wrote by itself — then load `stage_1.ckpt` and compare the first
> pluck with stage 7.

<div align="center">

<img src="assets/demo.gif" width="760" alt="Flymusic in motion: five flies at the instruments, notes and particles, live learning graph and studio HUD updating">

<br>
<em>the band at work — ukulele, notes, particles and the live graph</em>

<br><br>

<img src="assets/panels.jpg" width="300" alt="Studio status, learning graph, files and Hall of Songs panels">

<br>
<em>stage progress, learning curve and the Hall of Songs, side by side</em>

</div>

## ✨ Features

- 🎸 **A real ukulele** — GCEA, 4 strings × 12 frets, every string/fret is a note
  and a landing target; Karplus-Strong plucks with body EQ and reverb
- 🎼 **Seven-stage curriculum** — touch → notes → rhythm → chords → melodies →
  band → original songs
- 🧠 **Five real connectome brains** — one 720-neuron MaleCNS subgraph per fly
- 🤖 **Five compact learners** — CEM, Q-learning, (1+1)-ES, cooperative CEM,
  imitation prior
- 🥁 **A full band** — keyboards, 4 drum pads, 8-bar xylophone, bass, wing hums,
  choir
- 🎛️ **Live DAW monitors** — waveform, spectrum, piano roll, mixer and learning
  graph on the studio desk
- 🖼️ **Hall of Songs** — every original saved with audio, MIDI, sheet and
  metadata
- 📷 **Fly-eye and follow cameras** — plus wide, ukulele close-up, top and tour
- 💾 **Save everything** — checkpoints, WAV, MIDI, JSON, learning curves, run
  metadata
- 🪶 **No build** — static server or the bundled zero-dependency Node server

## 🎓 The curriculum

| Stage | Skill | Learner | Pass |
|:---:|:---|:---|:---:|
| 1 | Touching the string — contact, strength, no mute/bounce | CEM over 6 motor params | 62% |
| 2 | Single notes — target note, right string/fret | tabular Q-learning | 66% |
| 3 | Rhythm — timing error in ms at 70/110 BPM | (1+1)-ES | 68% |
| 4 | Chords — C/G/Am/F, clean strums | CEM over strum params | 70% |
| 5 | Melodies — sheet notes + timing | Q-learning + imitation prior | 72% |
| 6 | Band play — sync, notes, drummer | cooperative CEM | 76% |
| 7 | Original compositions — verse/chorus | CEM genes + musical rules | 77% |

## 🎮 Controls

| Input | Action |
|:---:|---|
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

## 🚀 Quick start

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

With the static server, checkpoints and recordings go to IndexedDB and can be
downloaded from the **Files** panel. Everything still runs; only the storage
backend changes.

`?fresh=1` starts a beginner band. The **Reset to beginner** button does the same
without deleting permanent milestones.

### Tests

```bash
cd drosophila
node --test flymusic/tests/audio.test.mjs flymusic/tests/learning.test.mjs flymusic/tests/persistence.test.mjs
```

## 💾 What gets saved

With `node server.mjs` every save is a real file:

- `checkpoints/latest.ckpt` — overwritten atomically on every save
- `checkpoints/best.ckpt` — only when the score improves
- `checkpoints/stage_1.ckpt` … `stage_7.ckpt` and `song_*.ckpt` — permanent
  milestones, never overwritten
- `recordings/performance_<timestamp>.wav/.mid` — preset performances
- `recordings/songs/song_*.wav/.mid/.json` — every original: audio, MIDI, full
  sheet/tracks JSON and metadata
- `logs/notes_*.json`, `logs/performance_*.json`, `logs/learning_stage_N_*.png`
- `runs/<timestamp>/config.json` + `env.json` — reproducible environment, seed,
  versions, storage backend

Atomic writes use temp-file + fsync + rename (Node) or a single IndexedDB
transaction. Each checkpoint has a checksum and schema version.

**Auto-save:** every 50 episodes, after a stage pass, after a saved song, every
45 s, on `pagehide`, on `Ctrl+S` and on **Save now**.
**Auto-resume:** startup loads `latest.ckpt` and says exactly what it loaded —
use `?fresh=1` or **Reset to beginner** to change that.

## 📁 Layout

```text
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
└── PLAN.md, ASSETS.md, README.md
```

## 🎼 The music

- Key/scale selector (major pentatonic default), quantizer, 92 BPM tempo clock
  with lookahead scheduling, metronome
- Ukulele GCEA, 4 strings × 12 frets; Karplus-Strong string model, body EQ and
  reverb
- Chords C, G, Am, F, Dm, Em, G7, C7, A, D, E7, Bb, Fmaj7 with real shapes
- Keyboards, 4 drum pads, 8-bar xylophone, bass, wing hums, choir
- Preset songs are JSON (`songs/index.json`). Add a file, add it to the manifest,
  reload; no code change
- Free play, generative improvisation, rhythm game, duet, choir, reference MIDI,
  concert mode, studio tour, speech bubbles

## ⚠️ Known limitations

- Browser static hosting cannot write repo folders; use the bundled Node server
  for real files. MP3 encoding is not bundled; WAV is guaranteed, MIDI/sheet are
  always written
- Fly-eye is a real camera at the fly eye, not a per-ommatidium render; the 280
  faceted eyes are visual
- Learning agents are compact and interpretable, not deep RL
- Reference MIDI supports standard format 0/1 note-on/off and tempo; no CC
  automation or tempo-map editing
- The concert audience is instanced bobbing flies, not individually simulated
- The MaleCNS graph is a real 720-neuron subgraph, not the full 166k-neuron
  connectome

## 🙏 Credits

**Connectome** — MaleCNS v1.0, FlyEM / HHMI Janelia, University of Cambridge,
MRC LMB, Google Research (CC BY 4.0)

**Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0

**Rendering** — [three.js](https://threejs.org) r180 (MIT); fonts Bricolage
Grotesque, DM Sans, DM Mono (OFL)

**Everything else** — procedural art, synthesis and audio by the project; see
[`ASSETS.md`](ASSETS.md) for the full licence list

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](../flycademy/LICENSE) · the band is fictional; the encore is real.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:7F9A6A,100:D4AD62&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little band made you feel something, star the lab.</sub>

</div>
