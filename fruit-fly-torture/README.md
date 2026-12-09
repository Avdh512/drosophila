<div align="center">

<h1>🪰 Fruit Fly Torture</h1>

<p><em>A home for small, slightly mean experiments on tiny artificial animals.</em><br>
One body. One spiking brain. Four reinforcement-learning algorithms. One spider that runs.</p>

<a href="https://flycademy.surge.sh">
  <img src="https://img.shields.io/badge/%E2%96%B6%20WATCH%20LIVE-Surge-79e0c0?style=for-the-badge&logo=lightning&logoColor=white" height="40" alt="Live">
</a>
<a href="https://avdh512.github.io/drosophila/flycademy/">
  <img src="https://img.shields.io/badge/MIRROR-GitHub%20Pages-e0705a?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Mirror">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/SOURCE-GitHub-181717?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Source">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Bricolage+Grotesque&weight=600&size=19&pause=1100&color=E0705A&center=true&vCenter=true&width=560&lines=four+flies+%C2%B7+four+algorithms+%C2%B7+one+spider;vision-only+retina%2C+no+cheating;the+spider+runs%2C+and+it+can+escape;first+to+three+catches+takes+the+match" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="760" alt="Four flies on four trays, each with a first-person eye camera">

<br><br>

<a href="https://flycademy.surge.sh"><b>Live</b></a> &nbsp;·&nbsp;
<a href="https://avdh512.github.io/drosophila/flycademy/"><b>Mirror</b></a> &nbsp;·&nbsp;
<a href="flycademy/README.md"><b>App docs</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila"><b>Source</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-none-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![three.js](https://img.shields.io/badge/three.js-r180-111111?style=for-the-badge&logo=threedotjs)
![Stars](https://img.shields.io/github/stars/Avdh512/fruit-fly-torture?style=for-the-badge&color=e0705a)
![Last commit](https://img.shields.io/github/last-commit/Avdh512/fruit-fly-torture?style=for-the-badge)

</div>

---

<div align="center">

> **"A fly is a machine for turning sugar into more flies."**
> — every fly, probably

</div>

---

## 🧪 The experiments

| Folder | What it is | Live |
|:---|:---|:---|
| **[`flycademy/`](../flycademy/)** | Four cartoon flies on four big trays. Same body, same 720-neuron spiking brain, four different RL algorithms. They learn to see a spider with a 16-cell retina, chase it, eat it. The spider can escape. First to three catches wins. | [Surge](https://flycademy.surge.sh) · [Pages](https://avdh512.github.io/drosophila/flycademy/) |

*More experiments will land here as separate folders. This repo is the cage, not a single app.*

## 👀 What is inside `flycademy/`

- 🪰 **Four characters** — classic orange, sunglasses + pencil, cap + hoodie, green + headphones
- 🧠 **A vision-only policy** — 16 ommatidia/rays, no distance, no world bearing. It sees the blob or it sees nothing
- 🏁 **Four RL algorithms** on the identical brain — Evolution Strategies, REINFORCE, Cross-Entropy, Augmented Random Search
- 🕷️ **A spider with agency** — it flees the nearest fly and, when cornered, bolts for the rim and escapes
- 📷 **First-person eye cameras** — a live inset per tray, sitting at the fly's head and aimed at its target
- 🖥️ **Four big trays** — separate viewports, a room shell, fullscreen theatre mode at 70% of the page, wheel/+− zoom
- 🏆 **Live standings** — 1st–4th on every tray, every card, and a standings bar
- 💾 **Best-only saves** — a brain is written to localStorage only when its score improves
- ♾️ **Forever** — matches restart on their own; training never stops

## 🛠️ Quick start

```bash
git clone https://github.com/Avdh512/drosophila.git
cd fruit-fly-torture/flycademy
python -m http.server 4173      # open http://localhost:4173
```

No `npm install`, no bundler, no backend. `vendor/` holds three.js r180 and the fonts (Bricolage Grotesque, DM Sans, DM Mono — all OFL).

## 🚀 Deploy

```bash
cd flycademy
npx surge . flycademy.surge.sh
```

Live at **[flycademy.surge.sh](https://flycademy.surge.sh)** ·
mirrored at **[avdh512.github.io/drosophila/flycademy](https://avdh512.github.io/drosophila/flycademy/)** ·
folder preview at **[avdh512.github.io/fruit-fly-torture/flycademy](https://avdh512.github.io/drosophila/flycademy/)**.

## 📁 Layout

```
fruit-fly-torture/
├── README.md              this file
├── assets/
│   └── hero.jpg
└── flycademy/             experiment 01
    ├── index.html
    ├── styles.css
    ├── src/               walker, retina brain, trainers, worker, scene, ui
    ├── tools/bench.mjs    headless trainer / benchmark
    └── vendor/            three.js + fonts
```

## 🔬 The loop, briefly

```
retina (16 rays) ──► 56 LIF neurons ──► 236-number readout ──► 6 legs
        ▲                                      │
        └──────── spider flees / escapes ◄─────┘
                     reward = catch it
```

Four learners, same body, same wiring, only the search algorithm differs. That is the experiment.

## ⚖️ Is this cruel?

No — and the name is a provocation, not a claim. This is a **720-neuron synthetic circuit**, not the 166,700-neuron MaleCNS connectome. There is no measured wiring, no chemistry, no plasticity rule, and nothing here establishes experience. The flies are six-legged meshes with a small readout being fitted by search.

If you want the real thing, and the real ethical questions that come with it:

- [MaleCNS connectome](https://male-cns.janelia.org/) · CC BY 4.0
- [dotFly](https://github.com/kkokosa/dotFly) · whole connectome in C#, real time
- [fly-api](https://github.com/dtch1997/fly-api) · brain-in-the-loop
- [Fruit-Fly / FlyBrain Lab](https://github.com/tiredbooy/Fruit-Fly) · Three.js / WebGPU observatory

## 🪶 Standing on the shoulders of a fly

<div align="center">

**Built with [three.js](https://threejs.org) · type by Bricolage Grotesque, DM Sans, DM Mono**

<br>

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](LICENSE) · the flies are fictional; the spider had it coming.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E0705A,100:79E0C0&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little flies made you feel something, star the cage.</sub>

</div>
