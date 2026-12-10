<div align="center">

# 🪰 Drosophila

### A fruit-fly lab: one fly learns mathematics, four flies learn to hunt, and the cage notes keep the receipts.

<em>Three experiments, side by side, running on real <b>MaleCNS</b> connectome data.<br>
No backend. No build step. No flies were harmed — they are meshes.</em>

<br>

<a href="https://avdh512.github.io/drosophila/">
  <img src="https://img.shields.io/badge/%F0%9F%94%AC%20THE%20LAB-Open%20the%20hub-6b91cf?style=for-the-badge&logo=github&logoColor=white" height="40" alt="The lab">
</a>
<a href="https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/">
  <img src="https://img.shields.io/badge/%F0%9F%8E%93%20FLY%20ACADEMY-Play-79e0c0?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Fly Academy">
</a>
<a href="https://avdh512.github.io/drosophila/flycademy/">
  <img src="https://img.shields.io/badge/%F0%9F%8F%81%20FLYCADEMY-Watch%20the%20race-e0705a?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Flycademy">
</a>

<br><br>

<img src="https://readme-typing-svg.demolab.com?font=Bricolage+Grotesque&weight=600&size=19&pause=1100&color=E0705A&center=true&vCenter=true&width=640&lines=one+fly+learns+linear+equations;four+flies+race+four+RL+algorithms;one+spider+runs%2C+and+it+can+escape;166%2C606+real+neurons+underneath" alt="typing animation">

<br>

<img src="flycademy/assets/hero.jpg" width="820" alt="Flycademy: four flies on four trays, each with a first-person eye camera">

<br><br>

<a href="https://avdh512.github.io/drosophila/"><b>Lab hub</b></a> &nbsp;·&nbsp;
<a href="https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/"><b>Fly Academy</b></a> &nbsp;·&nbsp;
<a href="https://avdh512.github.io/drosophila/flycademy/"><b>Flycademy</b></a> &nbsp;·&nbsp;
<a href="https://flycademy.surge.sh"><b>Flycademy mirror</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Projects](https://img.shields.io/badge/projects-3-e0705a?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-none-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Neurons](https://img.shields.io/badge/MaleCNS-166%2C606%20real%20neurons-6f9fe0?style=for-the-badge)
![Algorithms](https://img.shields.io/badge/RL-4%20algorithms-e0705a?style=for-the-badge)

</div>

---

<div align="center">

> **"A fly is a machine for turning sugar into more flies."** — every fly, probably

</div>

---

## 🪰 What this is

One home for the fruit-fly lab. Six projects, each a self-contained folder with its own `index.html`, all merged here with their original git histories intact.

- 🎓 **Fly Academy** — a fly at a desk, taught linear equations → systems → quadratics by trial and error
- 🏁 **Flycademy** — four cartoon flies, four RL algorithms, one spider that runs and can escape
- 🪰 **Flyhunt** — a real Drosophila hunts a spookable bug in a warm kitchen, with two compound eyes, live hazards, stamina, rescues and a 720-neuron brain panel
- 🌀 **Flymaze** — four flies, four sides, one glowing middle: a multi-floor escape tower with a shared REINFORCE policy, compound eyes and saved path maps
- 🗂️ **Fruit Fly Torture** — the cage notes: experiment index, assets and licence
- 🎹 **Flymusic** — a cozy 3D studio where five flies learn ukulele, rhythm, chords and songs from zero, with real 720-neuron MaleCNS brains and every take saved

Everything runs in the browser. Nothing needs `npm install`, a bundler or a server-side brain.

## 🚀 Live now

| | Project | What you're watching | Play |
|:---:|:---|:---|:---|
| 🔬 | **The hub** | The lab front door — pick a specimen | [Open](https://avdh512.github.io/drosophila/) |
| 🎓 | **Fly Academy** | One fly, one desk, one curriculum. Watch the reward curve climb, then ask her a question. | [Play](https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/) |
| 🏁 | **Flycademy** | Four containers, four learners, a live spider. First to three catches takes the match. | [Watch](https://avdh512.github.io/drosophila/flycademy/) · [Mirror](https://flycademy.surge.sh) |
| 🪰 | **Flyhunt** | A real Drosophila hunts a spookable bug in a warm kitchen. Catch it, dodge the fan, learn to sneak. | [Play](https://avdh512.github.io/drosophila/flyhunt/) |
| 🎹 | **Flymusic** | Five flies learn ukulele, rhythm, chords and songs in a cozy studio; real connectome brains, live DAW monitors, saved originals | [Play](https://avdh512.github.io/drosophila/flymusic/) |
| 🗂️ | **Fruit Fly Torture** | The experiment index and cage notes | [Read](fruit-fly-torture/) |

## ⚖️ The three projects at a glance

| | 🎓 Fly Academy | 🏁 Flycademy | 🗂️ Cage notes |
|:---|:---|:---|:---|
| **Flies** | 1 | 4 | — |
| **Task** | solve the math on the sheet | catch the spider first | keep the receipts |
| **Learning** | cross-entropy / ES policy search on a 2 → 10 → 2 net | ES · REINFORCE · CEM · ARS on a shared readout | — |
| **Brain** | 166,606-neuron MaleCNS **visualisation** (23,277 real somas) | 720-neuron / 19,512-synapse subgraph, simulated | provenance + licence |
| **Senses** | the desk, the paper, the pencil | 16-cell retina, stereo eye cameras | — |
| **Ends?** | no — harder semesters forever | no — matches restart themselves | — |

The honest version: Fly Academy *draws* the full connectome and learns with a small policy; Flycademy *runs* a real 720-neuron subgraph with a trained readout. Neither one is the full 166,700-neuron brain in a box — see [the real data](#-the-real-data).

---

## 🎓 Fly Academy

<div align="center">

<img src="fly-lab/projects/fly-academy/preview.png" width="760" alt="Fly Academy: a fly at a desk with a pencil, a math sheet, a parabola plot and a real-neuron brain card">

<br>
<em>a·x + b = 0. That is the whole crime.</em>

</div>

<br>

A fruit fly sits at a desk — chair, pencil, notebook — and works through a curriculum: **linear equations → systems → quadratics**, then derivatives, integrals, trigonometry, complex numbers and real NCERT Class 10 problems.

She is not doing a formula lookup. A small policy network is searched by **cross-entropy / evolution-strategy policy search**: copy the policy 36 times with jitter, score each copy on fresh questions with `exp(−3·error)`, keep the best 9, average them, repeat. The reward curve is the honest record of her getting worse before she gets better.

- 📝 **The sheet** — the question, her answer, the true answer, and a live plot (a line, two crossing lines, or a parabola)
- 🧠 **A real brain card** — 23,277 real soma positions sampled from MaleCNS v1.0, reported against the real totals
- 🔓 **"Ask her one"** — stays locked until all three levels are actually in her memory panel
- 📊 **Generations per topic** — a live bar chart of how many policy generations each level needed, kept across sessions
- 📚 **The book** — real NCERT Ch 4 questions with a printable worksheet and answer key
- 🪶 **Self-contained** — no build, no server, no install; the fly mesh is embedded base64

<br>

<div align="center">

<img src="fly-lab/projects/fly-academy/demo.gif" width="760" alt="Fly Academy demo: the fly works a linear equation, the plot updates, the reward rises">

<br><br>

<a href="https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/"><b>▶ Play Fly Academy</b></a> &nbsp;·&nbsp;
<a href="fly-lab/"><b>Source</b></a> &nbsp;·&nbsp;
<a href="fly-lab/projects/fly-academy/worksheet.pdf"><b>Worksheet (PDF)</b></a>

</div>

---

## 🏁 Flycademy

<div align="center">

<img src="flycademy/assets/demo-v3.gif" width="760" alt="Flycademy live demo: four trays, stereo eye cameras, catches, escapes and standings">

<br>
<em>four trays · four cameras · first to three catches</em>

</div>

<br>

Four cartoon flies on four big trays in a little room. Each one has the same body, the same spiking brain, and a different way of learning. They can only see through a **16-cell retina** — no target bearing, no distance, no cheating. The spider flees the nearest fly and, when cornered, bolts for the rim and **escapes**. First to three catches wins; then a new match starts on its own.

- 🪰 **Four characters** — classic orange, sunglasses + pencil, cap + hoodie, green + headphones
- 👁️ **Vision-only policy** — 16 ommatidia/rays; a ray fires only if it hits the spider
- 🧠 **A real connectome** — a 720-neuron, 19,512-synapse subgraph of MaleCNS v1.0 (real T4/T5/L visual cells, real descending neurons, real signs)
- 🏁 **Four RL algorithms** on the identical readout — Evolution Strategies, REINFORCE, Cross-Entropy, Augmented Random Search
- 🕷️ **A spider with agency** — flees, panics, escapes the tray; escapes are counted
- 📷 **Stereo eye cameras** — left/right insets per tray, aimed at the target
- 🏆 **Live 1st–4th** — on every tray, every card, and a standings bar
- 💾 **Best-only saves** — a brain is written to localStorage only when its score improves
- ♾️ **Forever** — matches restart themselves; training never stops

<br>

<div align="center">

<a href="https://avdh512.github.io/drosophila/flycademy/"><b>▶ Watch the race</b></a> &nbsp;·&nbsp;
<a href="https://flycademy.surge.sh"><b>Surge mirror</b></a> &nbsp;·&nbsp;
<a href="flycademy/"><b>Source</b></a> &nbsp;·&nbsp;
<a href="flycademy/README.md"><b>App docs</b></a>

</div>

---

## 🗂️ Fruit Fly Torture

The cage, not a single app. It holds the experiment index, the shared assets and the licence — and it is where Flycademy first lived. Start there if you want the story of how the lab was assembled.

<a href="fruit-fly-torture/"><b>Read the cage notes →</b></a>

---

## 🧭 How it fits together

```mermaid
flowchart TD
  H["🪰 drosophila<br/>the lab"] --> A["🎓 Fly Academy<br/>1 fly · math curriculum"]
  H --> B["🏁 Flycademy<br/>4 flies · 4 RL algorithms"]
  H --> C["🗂️ Fruit Fly Torture<br/>cage notes"]
  A --> D["MaleCNS v1.0<br/>166,606 neurons · 25.6M edges"]
  B --> E["720-neuron subgraph<br/>19,512 real synapses"]
  D --> E
  style H fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style A fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style B fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style C fill:#22282a,stroke:#9aa0a6,color:#eae2cc
  style D fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style E fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
```

## 📊 The real data

| | Fly Academy | Flycademy |
|:---|:---|:---|
| Source | flyem-male-cns v1.0, min confidence 0.5, CC-BY | same release, extracted subgraph |
| Annotated rows | 211,577 | — |
| Valid bodies | 166,606 | — |
| Bodies with a soma | 139,659 | 23,277 sampled somas drawn |
| Retained edges | 25,574,615 | 19,512 synapses, 720 neurons |
| In the browser | visualisation + small policy search | simulated LIF circuit + trained readout |

> **Scope, honestly:** the live trainers do **not** run the full 166,700-neuron / 25.6M-synapse connectome. Its weights are fixed, the data is tens of MB, and one generation would need billions of neuron updates. What you get is a real subgraph with a trained readout — the architecture the open fly-brain demos use.

If you want the full thing:

- [MaleCNS connectome](https://male-cns.janelia.org/) — CC BY 4.0
- [dotFly](https://github.com/kkokosa/dotFly) — whole connectome in C#, real time
- [fly-api](https://github.com/dtch1997/fly-api) — brain-in-the-loop
- [Fruit-Fly / FlyBrain Lab](https://github.com/tiredbooy/Fruit-Fly) — Three.js / WebGPU observatory

## 🚀 Quick start

No build, no server-side code, no install.

```bash
git clone https://github.com/Avdh512/drosophila.git
cd drosophila
python -m http.server 8000
```

Then open:

| URL | You get |
|---|---|
| `http://localhost:8000/` | the lab hub |
| `http://localhost:8000/fly-lab/projects/fly-academy/` | Fly Academy |
| `http://localhost:8000/flycademy/` | Flycademy |

Fly Academy pulls three.js and its fonts from a CDN; Flycademy vendors everything in `vendor/`. `?fresh=1` starts Flycademy with a clean school.

## 🧪 Headless training

Flycademy ships its trainer as a benchmark, no browser required:

```bash
cd flycademy
node tools/bench.mjs 0 120 es     # year 0, 120 generations, Evolution Strategies
node tools/bench.mjs 3 160 pg     # senior spider, REINFORCE
node tools/bench.mjs 0 120 cem    # Cross-Entropy
node tools/bench.mjs 0 120 ars    # Augmented Random Search
```

Prints reward, catch rate, exam passes and throughput — about **70–150k sim steps/s** with the real 720-neuron circuit.

## 📁 Layout

```text
drosophila/
├── index.html                 the hub — pick a specimen
├── fly-lab/
│   ├── index.html
│   ├── projects/
│   │   ├── fly-academy/       main app: desk, curriculum, brain card
│   │   └── cartoon-fly/       earlier pass, hand-drawn SVG character
│   └── data/malecns/          provenance for the full connectome
├── flycademy/
│   ├── index.html
│   ├── src/                   retina, connectome, brain, walker, trainers, ui
│   ├── tools/bench.mjs        headless trainer
│   └── vendor/                three.js r180 + fonts
└── fruit-fly-torture/
    ├── README.md              the cage notes
    └── assets/
```

## 🕰️ History

All three projects were merged in with `git subtree`, so every commit from the original repositories is still present and reachable here. Each import commit sits directly on top of that project's own timeline:

```bash
git log --oneline --graph
```

| Original repository | Merged into | Status |
|:---|:---|:---|
| `Avdh512/fly-lab` | `fly-lab/` | retired after merge |
| `Avdh512/fruit-fly-torture` | `fruit-fly-torture/` | retired after merge |
| `Avdh512/flycademy` | `flycademy/` | retired after merge |

Merged on **2026-12-09**. The standalone repositories were retired after the merge; nothing was dropped — their full history lives in this repository.

## 🙏 Credits

**Connectome data** — FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google Research (CC BY 4.0)  
166,606-neuron MaleCNS v1.0 and the 720-neuron / 19,512-synapse subgraph used by the open fly-brain demos

**Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0 (simplified, re-materialled, re-scaled)

**Algorithms** — ES (Hansen) · REINFORCE (Williams) · CEM (Rubinstein) · ARS (Mania et al.) — implemented from the papers; no RL library involved

**Scene & rendering** — [three.js](https://threejs.org) (MIT); type by Bricolage Grotesque, DM Sans, DM Mono (OFL); scene approach inspired by [tiredbooy/Fruit-Fly](https://github.com/tiredbooy/Fruit-Fly)

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](flycademy/LICENSE) · the flies are fictional; the spider had it coming.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E0705A,100:79E0C0&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little flies made you feel something, star the lab.</sub>

</div>
