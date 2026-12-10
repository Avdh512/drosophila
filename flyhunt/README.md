<div align="center">

<h1>🪰 Flyhunt — Kitchen Hunter</h1>

<p><em>A real Drosophila hunting a spookable bug in a warm 3D kitchen.</em><br>
Two compound eyes. A 720-neuron MaleCNS brain. One bug that sits, watches,
panics and runs.<br>
<strong>Sneak close. Touch gently. Don't get swatted.</strong></p>

<a href="https://avdh512.github.io/drosophila/flyhunt/">
  <img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20LIVE-GitHub%20Pages-e0b23a?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Play live">
</a>
<a href="https://github.com/Avdh512/drosophila/tree/main/flyhunt">
  <img src="https://img.shields.io/badge/SOURCE-flyhunt-181717?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Source">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/THE%20LAB-Drosophila-d9bd7f?style=for-the-badge&logo=github&logoColor=white" height="40" alt="The lab">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Fraunces&weight=600&size=19&pause=1100&color=E0B23A&center=true&vCenter=true&width=620&lines=two+eyes%2C+700+lenses+each;a+4%C3%974+retina+feeds+the+brain;the+bug+sits%2C+spooks%2C+and+runs;sneak+slow%2C+touch+gently%2C+don%27t+get+swatted" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="820" alt="Flyhunt: a realistic fly over a fruit bowl in a warm kitchen, with compound-eye views, a map and a game HUD">

<br><br>

<a href="https://avdh512.github.io/drosophila/flyhunt/"><b>Play live</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila/tree/main/flyhunt"><b>Source</b></a> &nbsp;·&nbsp;
<a href="../README.md"><b>The lab</b></a> &nbsp;·&nbsp;
<a href="../flycademy/README.md"><b>Flycademy</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-none-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Brain](https://img.shields.io/badge/MaleCNS-720%20real%20neurons-6f9fe0?style=for-the-badge)
![Eyes](https://img.shields.io/badge/vision-2%20%C3%97%20700%20lenses-e0b23a?style=for-the-badge)
![three.js](https://img.shields.io/badge/three.js-r180-111111?style=for-the-badge&logo=threedotjs)

</div>

---

<div align="center">

> **"The bug was asking for it. The fly was just asking for lunch."**

</div>

---

## 🪰 What you are watching

Flyhunt is a **cozy kitchen hunt**. A fly patrols the room, finds one of three
bug variants, and tries to close the gap before the bug panics. The bug sits on
perches, flees in zig-zags, and counts every clean getaway. There are no portal
gates in this build — the room *is* the arena.

The fly is the lab's **realistic `drosophila.glb`** — exoskeleton, two rear
wings, halteres — with animated wing hinges and a baked red compound-eye tint.
The world is a warm kitchen: tiled floor, counter, high-definition CC0 props
from Poly Haven, a window, a hanging lamp, a ceiling fan, crates, a spider web,
a frog with a tongue, and a door the visitor comes through.

The interface is the **bold butter-yellow / black Fraunces** look: cream cards,
chunky display type, a red full-stop, and a real-time game HUD.

## 🧭 How it works

```mermaid
flowchart TD
  F["fly patrols<br/>player or autopilot"] --> B["bug on a perch<br/>sits and watches"]
  B -->|"sneak in slow"| C["gentle touch<br/>catch"]
  B -->|"fast or too close"| S["spooked<br/>flee + zig-zag"]
  S --> E["escape counter +1"]
  E --> P["safer, less-visited perch"]
  P --> B
  C --> R["score + combo<br/>clip saved"]
  R --> T["policy update<br/>ES worker"]
  T --> F
  style F fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style B fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style C fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style S fill:#2a1a1a,stroke:#e0705a,color:#eae2cc
  style E fill:#22282a,stroke:#9aa0a6,color:#eae2cc
  style P fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style R fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style T fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
```

1. **See.** Two eye cameras render the kitchen into a hex mosaic; only a 4×4
   retinal summary reaches the brain. The fly gets light, not a target vector.
2. **Move.** Player input or the autopilot drives lift, strafe, yaw and roll.
   Stamina drains in flight, wind pushes, collisions are solid, and `U` rescues
   a stuck fly.
3. **Hunt.** The bug sits on perches and watches. Distance, closing speed and
   looming decide whether it stays or bolts.
4. **Get paid.** A gentle touch is a catch (score + combo). A fast or close
   approach spooks it; a clean `FLEE → RETURN` counts as an escape.
5. **Learn.** A Web Worker runs ES/CEM on the same 63-number policy the live
   autopilot uses; the curve, best score and policy persist across reloads.

> **The one thing to try:** hold **Shift** once, watch the bug bolt, then approach
> the next perch at walking pace — the spook meter is about speed, not distance.

<div align="center">

<img src="assets/demo.gif" width="760" alt="Flyhunt in motion: the fly sneaks across the kitchen while the compound eyes, retina and live brain panel update">

<br>
<em>live from the app — the hunt, both eyes and the 720-neuron panel in one shot</em>

</div>

## 👁️ Two compound eyes, one honest retina

<div align="center">

<img src="assets/eye-view.jpg" width="820" alt="Full compound-eye view: a hexagonal ommatidial mosaic of the kitchen">

<br>
<em>the fly's left eye — ~700 lenses, rendered live</em>

</div>

<br>

- Two live **112² eye render targets**, ~44-column hex mosaic in the PiP
  (64-column in full-screen eye view) → ~700 lenses per eye on the model
- A shared **4×4 retinal mosaic** is what actually feeds the brain and the
  autopilot — 16 cells, no world-space target bearing
- A **looming detector** from the change in angular size drives the bug's spook
  and the fly's dodge reflex
- **Optical-flow overlay** (toggle `O`, off by default for a clean eye view)
- Camera modes: third person, cinema, map, full fly-eye L, full fly-eye R,
  split human | fly (`C` cycles, `V` for the eye PiP)
- Experiment toggles: blind left/right eye, wing damage, wind, odour, clips

## 🕷️ The bug

- Three variants — **slow fat bug, fast mosquito, decoy**
- State machine: `FLY_AROUND → LAND_AND_SIT → SPOOKED → FLEE → RETURN`
- Spook depends on distance, closing speed and looming. A slow, low sneak gets
  closer than a fast dash
- Every clean `FLEE → RETURN` adds to the **escape counter**
- Perch memory: after a spook, the bug biases toward safer, less-visited perches
- Odour trail emitted while it moves; the autopilot can follow the gradient
- Physical contact: bump it and it bolts; touch it gently and it is caught

## 🌿 The kitchen and its hazards

- Ceiling fan, swatting hand, spider web, frog tongue and the visitor's swat
- Wind gusts push the fly off line; a visible **day/night cycle** with warm
  ceiling panels and a ☀/☾ time pill
- High-definition **Poly Haven CC0** props: round table, dining chair, potted
  plant, wooden bowl + berries, wine bottles, carved plate
- A circular rug under the table and a round doormat at the visitor door
- **The visitor**: every so often a stylised person (chef / shopper / worker)
  opens the door, walks to the counter, takes a prop and leaves. The fly panics,
  dodges, and gets swatted if it flies into their space

## 🧠 The brain and the trainer

- Live **720-neuron / 19,512-synapse MaleCNS v1.0 subgraph**, fed by the 16
  retinal cells. The brain panel lights real neurons and spikes
- A **Web Worker autopilot trainer** runs evolution-strategy search on the same
  63-number policy used live, with a learning curve and catch-rate readout
- The live autopilot blends the trained policy with an innate stabiliser, so it
  behaves before training converges
- The learning curve, generation, best score and policy are saved to
  `localStorage` and resumed on reload

## 🎮 Controls

| Input | Action |
|:---:|---|
| **W / S** | forward / back |
| **A / D** | strafe left / right |
| **Mouse drag** / arrow keys | look (yaw / pitch) |
| **Q / E** | roll |
| **Shift** | boost |
| **Tab** | auto / player |
| **C** | cycle camera |
| **V** | eye picture-in-picture |
| **O** | optical-flow overlay |
| **U** | rescue / unstick the fly |
| **N** | advance the day/night cycle |
| **P** | pause |
| **H** | help / experiments |
| **R** | reset run |
| **F** | fullscreen |

## 🚀 Quick start

The app is static but uses ES modules and a local GLB, so serve it rather than
opening the file directly.

```bash
git clone https://github.com/Avdh512/drosophila.git
cd drosophila
python -m http.server 8000
```

Open **http://localhost:8000/flyhunt/**. A tiny batch launcher also exists:

```bat
flyhunt\start.bat
```

No `npm install`, no bundler, no backend. `vendor/` holds three.js r180, the
GLTF loader and the fonts.

## ⚙️ Under the hood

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
```

## 📊 The real data, honestly

The brain panel is a **720-neuron, 19,512-synapse subgraph of MaleCNS v1.0**
(FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google; CC BY 4.0).
It runs live with the retina as input and is drawn from real somas and edges.

The live autopilot trainer runs a **simplified headless pursuit sim**, not the
full 166,606-neuron connectome. The live brain panel is the real 720-neuron
subgraph; the policy search is a separate small controller. That is the same
honest split as the rest of the lab.

> **Scope:** a subgraph + a trained readout, not the full 166.7k-neuron /
> 25.6M-synapse brain in a box.

## ⚠️ Known limits

- **Portals removed** — the earlier portal-gate route and its race/ghost mode
  were deliberately dropped; the room is a single hunt arena
- **One fly only, two rear wings** — no ghost wings, no separate cornea spheres
- **No fruit landing** — stamina recovers in flight; the big procedural fruit
  spheres were replaced by a high-def bowl with tiny berries
- The bug's perfume is a particle gradient, not a fluid simulation
- Highlight clips start when a catch happens and last ~2.6 s; they are not
  retroactive
- The visitor is a stylised procedural person, not a scanned character
- The trainer is a Web Worker approximation; the live fly always has an innate
  stabiliser
- **No sound yet**

## 🙏 Credits

**Connectome** — MaleCNS v1.0, FlyEM / HHMI Janelia, University of Cambridge,
MRC LMB, Google Research (CC BY 4.0)

**Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and
Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0 —
simplified, re-materialled, re-scaled by the lab

**Algorithms** — ES (Hansen) · CEM (Rubinstein), implemented from the papers; no
RL library involved

**Rendering** — [three.js](https://threejs.org) r180 (MIT); Fraunces & Nunito
(OFL); DM Mono (OFL); Bricolage Grotesque (OFL)

**UI direction** — bold yellow/black, chunky display type and the dotted rule
are inspired by the [Otterly gallery piece](https://impeccable.style/gallery/view/a34a229c58c3067c/)

**Room props** — Poly Haven models (CC0): `wooden_bowl_01`,
`potted_plant_02`, `dining_chair_02`, `round_wooden_table_02`,
`wine_bottles_01`, `carved_wooden_plate`

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](../flycademy/LICENSE) · the flies are meshes; the fruit is innocent.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E0B23A,100:79E0C0&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little hunter made you feel something, star the lab.</sub>

</div>
