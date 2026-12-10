<div align="center">

<h1>🎨 Fly Bob Ross — Happy Little Flies</h1>

<p><em>A cozy 3D painting classroom where a fruit fly learns to paint.</em><br>
Hold the brush, mix colour, compose a landscape, then paint seeded
Bob Ross-style worlds.<br>
<strong>No mistakes here — only happy accidents.</strong></p>

<a href="https://avdh512.github.io/drosophila/flypaint/">
  <img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20LIVE-GitHub%20Pages-c87245?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Play live">
</a>
<a href="https://github.com/Avdh512/drosophila/tree/main/flypaint">
  <img src="https://img.shields.io/badge/SOURCE-flypaint-181717?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Source">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/THE%20LAB-Drosophila-d9bd7f?style=for-the-badge&logo=github&logoColor=white" height="40" alt="The lab">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Fraunces&weight=600&size=19&pause=1100&color=C87245&center=true&vCenter=true&width=640&lines=holding+the+brush+%E2%86%92+strokes+%E2%86%92+colour;shapes+%E2%86%92+composition+%E2%86%92+masterpieces;a+real+1024%C3%97768+canvas+with+wet-on-wet+paint;prompt+it%2C+and+the+fly+keeps+painting" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="820" alt="Fly Bob Ross: a warm 3D painting classroom with easels, a chalkboard, a fly POV inset and painting tools">

<br><br>

<a href="https://avdh512.github.io/drosophila/flypaint/"><b>Play live</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila/tree/main/flypaint"><b>Source</b></a> &nbsp;·&nbsp;
<a href="../README.md"><b>The lab</b></a> &nbsp;·&nbsp;
<a href="../flycademy/README.md"><b>Flycademy</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-optional%20Node-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Canvas](https://img.shields.io/badge/canvas-1024%C3%97768%20real-c87245?style=for-the-badge)
![Policy](https://img.shields.io/badge/policy-16%E2%86%9220%E2%86%9210%20ES-6f9fe0?style=for-the-badge)
![Tests](https://img.shields.io/badge/tests-15%2F15%20passing-2ea44f?style=for-the-badge)

</div>

---

<div align="center">

> **"We don't make mistakes. We make happy little flies."**

</div>

---

## 🎨 What you are watching

A cozy 3D painting classroom where a cartoon fruit fly starts with no skill,
learns to hold a brush, mix colours, compose a landscape, and finally paints
seeded Bob Ross-style worlds. Every finished painting is saved with its strokes,
metadata and a timelapse replay.

The fly uses the repo's realistic `drosophila.glb` — same scale convention as
the rest of the lab — with a brush, grip, expression and POV rig layered on top.

<div align="center">

<img src="assets/demo.gif" width="760" alt="Fly Bob Ross in motion: the classroom, fly POV, easel, painting tools and live report card">

<br>
<em>the classroom in motion — fly POV, easel, tools and the live report card</em>

<br><br>

<img src="gallery/samples/stage6_0040_2705423050.png" width="720" alt="A finished fly painting: snowy mountains, clouds, a lake, pine trees and a cabin at dusk">

<br>
<em>a prompt-mode painting — “snowy mountain with a cabin”, scored 90/100</em>

</div>

## 🧭 How it works

```mermaid
flowchart TD
  T["target or prompt<br/>reference image + plan"] --> P["landscape planner<br/>horizon · layers · palette"]
  P --> S["stroke plan<br/>brush · colour · pressure"]
  S --> C["1024×768 canvas<br/>wet-on-wet paint"]
  C --> E["score<br/>CIELAB distance + coverage"]
  E --> U["ES update<br/>16→20→10 policy"]
  U --> S
  C --> G["gallery<br/>PNG + strokes + timelapse"]
  G --> N["next attempt<br/>keep the best"]
  N --> S
  style T fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style P fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style S fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style C fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style E fill:#22282a,stroke:#9aa0a6,color:#eae2cc
  style U fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style G fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style N fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
```

1. **Look.** The lesson gives the fly a target: a mark, a shape, a still life or
   a written prompt turned into a reference painting.
2. **Plan.** At the top stages, a rule-guided planner owns the Bob Ross layer
   order — sky, clouds, mountains, water, land, trees, cabin.
3. **Paint.** A real canvas engine turns brush size, pressure, opacity, bristle
   spread, paint load and wet-on-wet mixing into actual strokes.
4. **Score.** The attempt is compared to the target in CIELAB colour space and
   by coverage, then the score drives the next generation.
5. **Keep it.** The painting, its stroke JSON and a before/after frame are saved;
   the gallery can replay the whole thing as a timelapse.

### The six stages

| Stage | Skill | What it must produce |
|:---:|:---|:---|
| 1 | Holding the brush | contact, pressure, one clean mark |
| 2 | Basic strokes | controlled lines and blends |
| 3 | Colour theory | mix the right hue and value |
| 4 | Basic shapes | trees, mountains, clouds |
| 5 | Composition | horizon, layers, focal point |
| 6 | Masterpieces | full seeded landscapes from a prompt |

### The connectome muse

The real **720-neuron / 19,512-synapse MaleCNS v1.0 subgraph** now runs inside
the painting loop. Its 16 sensory cells are driven by the stage, target, palette
and attempt number; pooled descending activity plus a small readout biases the
ten style knobs and adds per-stroke hand variation. The learned Policy still
draws — the connectome decides the mood, so attempts no longer collapse into one
repeated picture. The **Fly mind** card shows the live activity and spike count.

**Learning honesty:** stages 1–4 are real Evolution Strategies over a tiny
stroke policy; stage 6 learns 10 style knobs (warmth, horizon, mountain, snow,
lake, trees, clouds, cabin…) over the planner. Prompt mode searches that style
vector against a reference while keeping the planner. It is a painterly stroke
engine, **not** a diffusion model.

<div align="center">

<img src="gallery/samples/stage6_0040_2705423050_beforeafter.png" width="760" alt="Before and after: a blank canvas next to the finished snowy mountain painting, scored 90 out of 100">

<br>
<em>before → after, stage 6 — a blank canvas and the 90/100 result</em>

</div>

> **The one thing to try:** type *“snowy mountain with a cabin”*, press
> **Auto-paint**, then open **Gallery** and replay the timelapse.

## ✨ Features

- 🖌️ **A real paintable canvas** — a 1024×768 2D buffer is the source of truth
  and the easel texture; brush physics and wet-on-wet pigment mixing
- 🎨 **Five tools** — round, flat, fan, palette knife, sponge; 13 paints with
  RYB-style mixing and CIELAB distance
- 📚 **Six-stage curriculum** — targets, pass marks and a report card per stage
- 🤖 **Learned policy** — a 16 → 20 → 10 MLP trained by Evolution Strategies in
  a worker
- ✨ **Prompt auto-paint** — type a scene once; the fly chooses a matching
  scene archetype (mountain, forest, desert, coast, meadow, town) with snow /
  night / sunset modifiers, then keeps painting, scoring and mutating its style
  until you press Stop. The loop survives a reload and resumes where it left off.
- 👁️ **Fly POV + thoughts** — a live fly-eye camera and a thought panel showing
  what the fly is attempting and how confident it is
- 🎥 **Named classroom cameras** — wide, easel, canvas, top, follow, fly POV,
  gallery wall, teacher desk, window light
- 🖼️ **Gallery** — 3D frames + 2D viewer, stats, timelapse replay, WebM export,
  poster export, year-in-art collage, growth timeline
- 🧑‍🏫 **Teacher** — calm Bob Ross-style captions and optional browser TTS (off by
  default)
- 💾 **Save everything** — checkpoints, gallery PNGs, strokes, run logs

## 🎮 Controls

| Input | Action |
|:---:|---|
| Drag on the 3D canvas or Studio canvas | Paint |
| Palette / brush buttons | Pick paint / tool |
| `D` | Re-dip the brush |
| `C` | Cycle camera angles |
| Camera menu / chips | Pick any named angle (all nine always reachable) |
| `Ctrl`/`Cmd` + `S` | Save now |
| `Ctrl`/`Cmd` + `Z` / `Shift` + `Z` | Undo / redo |
| `Tab` | Enter/leave Studio view |
| `Esc` | Close a modal / Studio |
| **Auto-paint** | Start painting the prompt (empty box uses the default scene) |
| **Stop** | Stop prompt auto-paint or auto-improve |
| **Auto improve** | Train + attempt the current lesson until it passes |

## 🚀 Quick start

Requires **Node 20+** (no npm packages, no build step, no bundler).

```bash
cd drosophila/flypaint
node server.mjs
# open http://localhost:4174/flypaint/
```

The server exists so checkpoints, gallery PNGs and run logs land in real folders
and are written atomically. Opening the app as a static page or from `file://`
falls back to IndexedDB automatically.

### Tests

```bash
node tools/test-resume.mjs
# or: npm test
```

Expected: **`RESULT: 15 passed, 0 failed`**.

```bash
node tools/test-retention.mjs   # top-5 checkpoint pruning
```

## 💾 What gets saved

```text
flypaint/
├── checkpoints/
│   ├── latest.ckpt          # overwritten atomically every save / N episodes
│   ├── best.ckpt            # best score so far
│   └── stage_N.ckpt         # first-pass milestone (top 5 kept)
├── gallery/
│   ├── stage6_0042_<seed>.png
│   ├── stage6_0042_<seed>.json          # title, stage, seed, score, strokes…
│   ├── stage6_0042_<seed>_strokes.json  # timelapse replay
│   ├── stage6_0042_<seed>_beforeafter.png
│   ├── stage6_0042_<seed>_target.png
│   ├── growth_timeline_<stamp>.png
│   ├── poster_<id>_<stamp>.png
│   └── samples/                         # tracked demo outputs
└── runs/<timestamp>/
    ├── config.json
    ├── env.json                         # browser, server, seed, package list
    ├── train-log.csv
    └── report-card-stageN.json
```

Each checkpoint stores model weights, ES optimizer state (mean/sigma/generation/
elite/best), stage, episode, attempt, RNG seeds, config, reward history, prompt
memory, gallery ids and a timestamp.

- **Resume:** startup reads `latest.ckpt` automatically and shows what loaded.
  `?fresh=1` starts a clean fly
- **Reset to beginner:** Files → Reset to beginner; old paintings stay on disk
- **Milestones:** load any surviving `stage_N.ckpt` and replay its painting;
  stage 1 vs stage 6 is the honest progress bar when both make the top five
- **Top 5 only:** after every save, checkpoints are ranked by best score and the
  rest are deleted. `latest.ckpt` is always kept so the fly can resume, and
  `best.ckpt` survives while it exists

## 📁 Layout

```text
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

## ⚠️ Known limitations

- The landscape is intentionally stylised; mountain/cloud texture could be
  pushed further toward a hand-painted look
- Class critique is a three-canvas comparison, not three fully simulated flies
- TTS is the browser's generic voice, off by default
- Timelapse exports WebM where `MediaRecorder` exists; stroke JSON and PNG are
  always kept
- `gallery/samples/` holds the curated 90/100 prompt sample; earlier local
  iterations may remain in the working folder

## 🙏 Credits

**Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0

**Rendering** — [three.js](https://threejs.org) r180 (MIT); fonts Bricolage
Grotesque, DM Sans, DM Mono, Fraunces (OFL)

**Algorithms** — Evolution Strategies (Hansen); colour distance in CIELAB;
implemented from first principles, no ML library

**Everything else** — procedural classroom, brush engine and audio by the
project; see [`ASSETS.md`](ASSETS.md) for licences

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](../flycademy/LICENSE) · the fly is fictional; the mountains are happy accidents.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:C87245,100:F2D43B&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little painter made you feel something, star the lab.</sub>

</div>
