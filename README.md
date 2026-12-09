<div align="center">

<h1>🪰 Flycademy</h1>

<p><em>Four flies. Four reinforcement-learning algorithms. One spider that runs.</em><br>
Four big trays, a vision-only retina, and a real MaleCNS connectome underneath.<br>
First to three catches takes the match. <strong>Forever.</strong></p>

<a href="https://flycademy.surge.sh">
  <img src="https://img.shields.io/badge/%E2%96%B6%20WATCH%20LIVE-Surge-79e0c0?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Live">
</a>
<a href="https://avdh512.github.io/flycademy/">
  <img src="https://img.shields.io/badge/MIRROR-GitHub%20Pages-e0705a?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Mirror">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/THE%20CAGE-Fruit%20Fly%20Torture-d9bd7f?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Umbrella repo">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Bricolage+Grotesque&weight=600&size=19&pause=1100&color=E0705A&center=true&vCenter=true&width=620&lines=vision-only+retina+%C2%B7+no+distance%2C+no+cheating;720+real+neurons+%C2%B7+19%2C512+real+synapses;ES+vs+REINFORCE+vs+CEM+vs+ARS;the+spider+runs%2C+and+it+can+escape" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="760" alt="Four flies racing on four trays">

<br>

<img src="assets/demo.gif" width="760" alt="Live demo: four trays, stereo eye cameras, catches and escapes">

<br><br>

<a href="https://flycademy.surge.sh"><b>Live</b></a> &nbsp;·&nbsp;
<a href="https://avdh512.github.io/flycademy/"><b>Mirror</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/flycademy"><b>Source</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila"><b>Cage</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-none-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Neurons](https://img.shields.io/badge/MaleCNS-720%20real%20neurons-6f9fe0?style=for-the-badge)
![Algorithms](https://img.shields.io/badge/RL-4%20algorithms-e0705a?style=for-the-badge)
![Stars](https://img.shields.io/github/stars/Avdh512/flycademy?style=for-the-badge&color=e0705a)

</div>

---

<div align="center">

> **"A fly is a machine for turning sugar into more flies."**
> — every fly, probably

</div>

---

## 🪰 What you are watching

Four cartoon flies on four big trays in a little room. Each one has the same body, the same
spiking brain, and a different way of learning. They can only see through a **16-cell retina** —
no target bearing, no distance, no cheating. The spider flees the nearest fly and, when cornered,
bolts for the rim and **escapes**. First to three catches wins; then a new match starts on its own.

Click any tray and you get that fly's world: its live **first-person eye cameras**, reward curve,
real neuron map, exam countdown, escapes and score.

## ✨ Features

- 🪰 **Four characters** — classic orange, sunglasses + pencil, cap + hoodie, green + headphones
- 👁️ **Vision-only policy** — 16 ommatidia/rays; a ray fires only if it hits the spider
- 🧠 **A real connectome** — a 720-neuron, 19,512-synapse subgraph of MaleCNS v1.0 (real T4/T5/L visual cells, real descending neurons, real signs)
- 🏁 **Four RL algorithms** on the identical readout — Evolution Strategies, REINFORCE, Cross-Entropy, Augmented Random Search
- 🕷️ **A spider with agency** — flees, panics, escapes the tray; escapes are counted
- 📷 **Stereo eye cameras** — left/right insets per tray, aimed at the target
- 🖥️ **Four close-up trays** — separate viewports, room shell, 70%-height theatre fullscreen, wheel/+− zoom
- 🏆 **Live 1st–4th** — on every tray, every card, and a standings bar
- 💾 **Best-only saves** — a brain is written to localStorage only when its score improves; scores persist separately
- ♾️ **Forever** — matches restart themselves; training never stops
- 🪶 **Zero dependencies** — no backend, no build step, no framework

## 🎮 Controls

| Input | Action |
|:---:|---|
| **Click a tray** | open that fly's world |
| **Scroll** / **− +** | zoom the four trays |
| **⛶** / <kbd>F</kbd> | theatre fullscreen (70% of the page) |
| <kbd>Esc</kbd> | leave fullscreen / close the sheet |
| **Pause** | freeze training, keep rendering |
| **2×** | training speed: 1× → 2× → 4× → max |

## 🧠 The four learners

| Fly | Algorithm | What it does |
|:---|:---|:---|
| **Ada** | Evolution Strategies | antithetic pairs, normalised advantages |
| **Rex** | REINFORCE | score-function policy gradient + running baseline |
| **Nova** | Cross-Entropy Method | keep the best 4 of 20, refit a diagonal Gaussian |
| **Ash** | Augmented Random Search | sample directions, step along the top 3 by return gap |

Same body, same brain, same 266-number readout. Only the search differs — that is the experiment.
The readout starts with an innate tripod gait and an optomotor reflex; RL refines it from there.

## 🧭 How the whole thing works

```mermaid
flowchart LR
  S["🕷️ spider<br/>flees the nearest fly"] -->|"16-ray retina"| V["16 real visual cells<br/>T4 · T5 · L2 · Lp"]
  V --> C["720-neuron MaleCNS subgraph<br/>19,512 real synapses"]
  C --> P["8 descending pools"]
  R["16 retina cells"] --> A["266-number readout<br/>ES / PG / CEM / ARS"]
  P --> A
  A --> G["gait + turn<br/>stride · rhythm · splay"]
  G --> L["6 legs<br/>anchored feet"]
  L --> S
  S -.->|"cornered"| X["bolts for the rim<br/>escape counted"]
  style S fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style V fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style C fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style P fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style A fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style G fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style L fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style X fill:#2a1a1a,stroke:#e0705a,color:#eae2cc
```

The fly only ever gets **light on 16 retinal cells**. The fixed connectome turns that into
descending activity; the trained readout turns retina + descending pools into six legs. No target
bearing, no distance, no state cheating.

## ♾️ How the endless matches work

```mermaid
flowchart LR
  A["4 flies train<br/>in a worker"] --> B["catch a spider"]
  B --> C{"3 catches?"}
  C -- "not yet" --> A
  C -- "yes" --> D["winner card<br/>+ Roll of Honour"]
  D --> E["10s later<br/>new match, same brains"]
  E --> A
  style A fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style B fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style C fill:#22282a,stroke:#9aa0a6,color:#eae2cc
  style D fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style E fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
```

There is **no final match**. A match ends when one fly reaches **3 catches**, and ten seconds
later the same four brains start again. Nothing resets the learning.

| Year | Spider rate | Orbit | Episode | To pass |
|:---|--:|:---|--:|:---|
| **Freshman** | 0.20 | 1.55 – 2.05 | 5 s | 3 / 3 unseen |
| **Sophomore** | 0.28 | 1.65 – 2.20 | 7 s | 3 / 3 unseen |
| **Junior** | 0.36 | 1.75 – 2.40 | 8 s | 3 / 3 unseen |
| **Senior** | 0.46 | 1.85 – 2.60 | 9 s | 3 / 3 unseen |

- Exams run every 30 generations after generation 90; a pass **graduates** the fly and raises the spider's speed
- A fly that keeps missing shows as *struggling* instead of looping silently
- After Senior it becomes **alumni** and keeps training at the hardest level
- Escapes are counted all match; the **best genome** is saved only when it improves, while scores save every match
- Training itself never stops — switch tabs, come back, it is still going

## 🚀 Quick start

```bash
git clone https://github.com/Avdh512/flycademy.git
cd flycademy
python -m http.server 4173        # open http://localhost:4173
```

`?fresh=1` starts a clean school. No `npm install`, no bundler, no backend.
`vendor/` holds three.js r180 and the fonts (Bricolage Grotesque, DM Sans, DM Mono — OFL).

## 🧪 Headless training

```bash
node tools/bench.mjs 0 120 es     # year 0, 120 generations, Evolution Strategies
node tools/bench.mjs 3 160 pg     # senior spider, REINFORCE
node tools/bench.mjs 0 120 cem    # Cross-Entropy
node tools/bench.mjs 0 120 ars    # Augmented Random Search
```

Prints reward, catch rate, exam passes and throughput. About **70–150k sim steps/s** with the
real 720-neuron circuit.

## ⚙️ Under the hood

```
retina (16 rays) ──► 16 real sensory cells ──► 720-neuron MaleCNS subgraph ──► 8 descending pools
        ▲                                              │
        │                                              ▼
        └──────── spider flees / escapes ◄──── 266-number readout ──► 6 legs
```

- **Body** — six legs on anchored feet; stance feet are springs, so the gait is mechanics
- **Retina** — 16 rays across the visual field; only ray hits light sensory cells
- **Connectome** — MaleCNS v1.0 subgraph: 720 neurons, 19,512 synapses, real cell types and signs, fixed weights
- **Learning** — only the readout; four black-box RL algorithms run in a worker
- **Rendering** — four cameras, four viewports, one renderer; instanced primitives, zero per-frame allocation in the sim
- **Saving** — best genome only, when it improves; scores always

## 📊 The real data

The brain graph is extracted from the **MaleCNS v1.0** release and shipped as a 124 KB compressed
subgraph. Real neurons, real synapses, real neurotransmitter signs.

> **Scope, honestly:** this is a **720-neuron subgraph**, not the full 166,700-neuron / 25.6M-synapse
> connectome. The full graph cannot be the live in-browser trainer — its weights are fixed, the data
> is tens of MB, and one generation would need billions of neuron updates. A subgraph + a trained
> readout is the architecture the reference projects use.

If you want the full thing:

- [MaleCNS connectome](https://male-cns.janelia.org/) — CC BY 4.0
- [dotFly](https://github.com/kkokosa/dotFly) — whole connectome in C#, real time
- [fly-api](https://github.com/dtch1997/fly-api) — brain-in-the-loop
- [Fruit-Fly / FlyBrain Lab](https://github.com/tiredbooy/Fruit-Fly) — Three.js / WebGPU observatory

## 📁 Layout

```
flycademy/
├── index.html
├── styles.css
├── src/
│   ├── connectome.js     720 real neurons + 19,512 real synapses (base64)
│   ├── brain.js          LIF + real wiring + trained readout
│   ├── walker.js         6 legs, anchored feet, retina
│   ├── trainer.js        reward, exams, ES / PG / CEM / ARS
│   ├── worker.js         always-on training loop
│   ├── scene.js          four trays, room, stereo eye cameras
│   ├── ui.js             cards, sheets, brain map, standings
│   └── app.js            match logic, save-best, render loop
└── tools/bench.mjs       headless trainer
```

## 🙏 Credits

<div align="center">

**Connectome data** — FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google Research (CC BY 4.0)
<br><sub>extracted from the MaleCNS v1.0 release used by the open fly-brain demos</sub>

<br><br>

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>


**Algorithms** — ES (Hansen), REINFORCE (Williams), CEM (Rubinstein), ARS (Mania et al.)
<br><sub>implemented from the papers; no RL library involved</sub>

**Type** — Bricolage Grotesque · **UI** — DM Sans / DM Mono · **3D** — three.js · **License** — [MIT](LICENSE)
<br><sub>the flies are fictional; the spider had it coming</sub>

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E0705A,100:79E0C0&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little flies made you feel something, star the repo.</sub>

</div>
