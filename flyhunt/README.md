# 🪰 Flyhunt — Kitchen Hunter

**A real fruit-fly model hunting a spookable bug in a warm 3D kitchen.**
Two compound eyes. A 720-neuron MaleCNS subgraph. A bug that sits, watches,
gets spooked, and runs. A fly that can get bumped, panic when the big visitor
walks in, learn to sneak, and be rescued when it wedges itself somewhere.

Built as a self-contained folder inside the
[Drosophila lab](https://github.com/Avdh512/drosophila), using the repo’s
existing three.js stack, fonts, MaleCNS data and the realistic
`drosophila.glb` mesh.

**Live:** [avdh512.github.io/drosophila/flyhunt](https://avdh512.github.io/drosophila/flyhunt/)

<p align="center">
  <img src="assets/hero.jpg" width="820" alt="A fruit fly with visible wings hovering over the fruit bowl, with two compound-eye views and a map" />
</p>

<p align="center">
  <img src="assets/eye-view.jpg" width="820" alt="Full compound-eye view: a hexagonal ommatidial mosaic of the kitchen" />
</p>

---

## 🍯 What it is

Flyhunt is a **cozy kitchen hunt**. A fly patrols the room, finds one of three
bug variants, and tries to close the gap before the bug panics. The bug sits on
perches, flees in zig-zags, and counts every clean getaway. There are no portal
gates in this build — the room is the arena.

The fly is the repo’s **realistic `drosophila.glb`** — exoskeleton, two rear
wings, halteres — with animated wing hinges and a baked red compound-eye tint.
The world is a warm kitchen: tiled floor, counter, high-definition CC0 props
from Poly Haven (table, chair, plant, wooden bowl, wine bottles, carved plate),
a window, a hanging lamp, a ceiling fan, crates, a spider web, a frog with a
tongue, and a door the visitor comes through.

The interface is the **bold butter-yellow / black Fraunces** look (Otterly-style)
from the gallery reference: cream cards, chunky display type, red full-stop,
and a real-time game HUD.

## ✨ Features

### The fly
- Reuses `fly-lab/projects/fly-academy/drosophila.glb` (same asset as the rest of the lab).
- Hinged `wing_left` / `wing_right` with motion-blur ghosts and a visible vein outline.
- Haltere oscillation, body banking, saccade turns, altitude/strafe control.
- Red compound eyes are baked into the head vertices (not separate balls) + glossy cornea.
- Stamina drains in flight and recovers gradually; **there is no fruit landing**, so
  the fly never perches on a red fruit ball.
- **Rescue / Unstick** button and `U` key: moves the fly to a clear perch if it is
  stationary for a while, NaN’d, or trapped. Auto-rescue after 4 s.
- Solid collisions with crates, the counter, the high-def table, the visitor and
  the bug; collision with the bug is a physical bump (slow touch = catch, fast
  touch = spook). The camera is also pushed out of props and over the table.
- **Visitor fear + swat**: when the door opens and the person walks in, the fly
  panics and flees; flying into the person’s space gets it swatted.

### Vision
- Two live 112² eye render targets, ~44-column hex mosaic in the PiP (64-column
  in full-screen eye view) → ~700 lenses/eye on the model.
- Shared **4×4 retinal mosaic** feeds the brain and the autopilot.
- **Looming detector** from the change in angular size; drives the bug’s spook
  and the fly’s dodge reflex.
- **Optical-flow overlay** (toggle with `O`; off by default for a clear eye view).
- Camera modes: third person, cinema, map, full fly-eye L, full fly-eye R, split
  human | fly (`C` to cycle, `V` for eye PiP).
- Experiment toggles: blind left/right eye, wing damage, wind, odour, clips.

### The bug
- Three variants: slow fat bug, fast mosquito, decoy.
- State machine: `FLY_AROUND → LAND_AND_SIT → SPOOKED → FLEE → RETURN`.
- Spook = distance + closing speed + looming. A slow, low sneak gets closer than
  a fast dash. Every clean FLEE→RETURN adds to the **escape counter**.
- Perch memory: after a spook the bug biases toward safer, less-visited perches.
- Odour trail emitted while it moves; the autopilot can follow the gradient.
- Physical fly contact: bump it and it bolts; touch it gently and it is caught.

### World and hazards
- Ceiling fan, swatting hand, spider web, frog tongue, and the visitor’s swat.
- Wind gusts push the fly off line; a visible **day/night cycle** with warm ceiling
  panels and a ☀/🌇/🌙 time pill.
- High-definition Poly Haven CC0 props: round table, dining chair, potted plant,
  wooden bowl + berries, wine bottles, carved plate.
- A circular rug under the table and a round doormat at the visitor door.
- **The visitor**: every so often a stylised person (chef / shopper / worker
  variants) opens the door, walks to the counter, takes a prop and leaves. The
  fly is scared of them and will dodge; contact gets a swat.

### Brain + training
- Live **720-neuron / 19,512-synapse MaleCNS v1.0 subgraph** from the lab data,
  fed by the 16 retinal cells. The brain panel lights real neurons/spikes.
- Web Worker autopilot trainer: evolution-strategy search on the same 63-number
  policy used live; learning curve and catch-rate readout.
- The live autopilot blends the trained policy with an innate stabiliser, so it
  behaves before training converges.

### Game feel
- Score, combo multiplier, catches, escape counter, session log.
- Minimap with hiding spots, bug, fly trail and hazard zones.
- Live dashboard: speed, max speed, distance, hits, wingbeat, turn rate.
- Catch highlight clips via `MediaRecorder` (optional; falls back to a still frame).
- **Save graph**: download the live learning curve as PNG; the curve, generation,
  best score and policy are persisted in localStorage and resumed on reload.
- **One fly only, two rear wings** — no rival fly, no ghost wings, no extra eye balls.
- Help/experiments modal, pause, fullscreen.

## 🎮 Controls

| Input | Action |
| --- | --- |
| **W / S** | forward / back |
| **A / D** | strafe left / right |
| **Mouse drag** | look (yaw / pitch) |
| **Arrow keys** | look (yaw / pitch) |
| **Q / E** | roll |
| **Shift** | boost |
| **U** | rescue / unstick the fly |
| **N** | advance the day/night cycle |
| **Tab** | auto / player |
| **C** | cycle camera |
| **V** | eye picture-in-picture |
| **O** | optical-flow overlay |
| **P** | pause |
| **H** | help / experiments |
| **R** | reset run |
| **F** | fullscreen |

## 🚀 Run it

The app is static but uses ES modules and a local GLB, so serve it rather than
opening the file directly.

```bash
git clone https://github.com/Avdh512/drosophila.git
cd drosophila
python -m http.server 8000
```

Then open:

```text
http://localhost:8000/flyhunt/
```

A tiny batch launcher is also provided:

```bat
flyhunt\start.bat
```

## ☁️ Deploy

GitHub Pages (the existing workflow publishes the whole repo):

```bash
git add flyhunt
git commit -m "Flyhunt: cozy kitchen hunt"
git push
# https://avdh512.github.io/drosophila/flyhunt/
```

Surge:

```bash
cd flyhunt
npx surge . flyhunt.surge.sh
```

## 🧱 Architecture

```text
flyhunt/
  index.html          HUD shell, import map, boot/manual
  styles.css          butter-yellow Otterly-style UI
  config.js           every tunable (eyes, spook, wind, stamina, hazards)
  src/
    main.js           boot, fixed-step loop, modes, input, camera, scoring
    world.js          kitchen, hazards, day/night, wind, props, camera collision
    fly.js            GLB loader, two wing hinges, head eye tint, fallback
    flight.js         flight physics, stamina, player input, autopilot + fear
    vision.js         eye cameras, render targets, hex shader, retina, looming
    prey.js           bug state machine, perch memory, odour field
    visitor.js        door, stylised person, prop take, swat, variants
    props.js          Poly Haven CC0 GLTF prop loader + grounding
    hazards.js        fan, hand, web, frog
    policy.js         shared 63-number policy
    trainer.js        Web Worker ES/CEM trainer (restores saved graph)
    ui.js             HUD, map, retina, brain graph, curve, flow overlay
    brain.js          copied 720-neuron MaleCNS circuit
    connectome.js     copied MaleCNS blob
    rng.js            copied PRNG helpers
  vendor/             three r180 + GLTFLoader + fonts
  assets/             drosophila.glb, hero, eye view, icon
  assets/props/       Poly Haven CC0 GLTF props + textures + manifest
  docs/               architecture/credits + model viewer
```

### Data / assets reused verbatim
- `flycademy/vendor/three.module.min.js`, `three.core.min.js`, `vendor/fonts/*`
- `flycademy/src/connectome.js`, `brain.js`, `rng.js`
- `fly-lab/projects/fly-academy/drosophila.glb`
- `GLTFLoader.js` / `BufferGeometryUtils.js` vendored from three r180

### Existing files changed
- `index.html` at the repo root: one new card linking to `flyhunt/`.
- `README.md` at the repo root: one line/card linking to `flyhunt/`.
- No other existing files were restructured.

## 🧠 The real data, honestly

The brain panel is a **720-neuron, 19,512-synapse subgraph of MaleCNS v1.0**
(FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google; CC BY 4.0).
It runs live with the retina as input and is drawn from the real somas/edges.

The live autopilot trainer runs a **simplified headless pursuit sim**, not the
full 166,606-neuron connectome. The live brain panel is the real 720-neuron
subgraph; the policy search is a separate small controller. This is the same
honest split as the rest of the lab.

## ⚠️ Known limitations / deliberate changes

- **Portals removed** — the earlier portal-gate route and its race/ghost mode
  were deliberately removed for this build; the room is now a single hunt arena.
- **One fly only, two rear wings** — the previous ghost-wing blur and the separate
  cornea spheres were removed; the red eye is baked into the actual head.
- **No fruit landing / no red balls** — stamina now recovers in flight, and the
  big procedural fruit spheres were replaced by a high-def bowl with tiny berries.
- The bug’s perfume is a particle gradient, not a fluid simulation.
- Highlight clips start when a catch happens and last ~2.6 s; they are not
  retroactive.
- The visitor is a stylised procedural person, not a scanned character; the room
  props are real Poly Haven CC0 models.
- The trainer is a Web Worker approximation; the live fly always has an innate
  stabiliser so it remains flyable while the policy is early.
- No sound yet.

## 🙏 Credits

- **Connectome** — MaleCNS v1.0, FlyEM / HHMI Janelia, University of Cambridge,
  MRC LMB, Google Research (CC BY 4.0).
- **Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and
  Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo
  [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0
  (simplified, re-materialled, re-scaled by the lab).
- **Algorithms** — ES (Hansen), CEM (Rubinstein), from the papers; no RL library.
- **Rendering** — [three.js](https://threejs.org) r180 (MIT); Fraunces & Nunito
  (OFL); DM Mono (OFL); Bricolage Grotesque (OFL).
- **UI direction** — bold yellow/black, chunky display type and the dotted rule
  are inspired by the [Otterly gallery piece](https://impeccable.style/gallery/view/a34a229c58c3067c/).
- **Room props** — Poly Haven models (CC0): `wooden_bowl_01`, `potted_plant_02`,
  `dining_chair_02`, `round_wooden_table_02`, `wine_bottles_01`,
  `carved_wooden_plate`. Manifest in `assets/props/manifest.json`.

**License** — MIT (see `LICENSE`). The flies are meshes; the fruit is innocent.
