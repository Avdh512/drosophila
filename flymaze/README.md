<div align="center">

<h1>🌀 Flymaze — Escape the Tower</h1>

<p><em>Four flies. Four sides. One glowing middle.</em><br>
Reach the hub, unlock the exit, then climb a real multi-floor tower toward the
window.<br>
<strong>No map. No shortcuts. Just senses and generations.</strong></p>

<a href="https://avdh512.github.io/drosophila/flymaze/">
  <img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20LIVE-GitHub%20Pages-f2d43b?style=for-the-badge&logo=lightning&logoColor=black" height="40" alt="Play live">
</a>
<a href="https://github.com/Avdh512/drosophila/tree/main/flymaze">
  <img src="https://img.shields.io/badge/SOURCE-flymaze-181717?style=for-the-badge&logo=github&logoColor=white" height="40" alt="Source">
</a>
<a href="https://github.com/Avdh512/drosophila">
  <img src="https://img.shields.io/badge/THE%20LAB-Drosophila-d9bd7f?style=for-the-badge&logo=github&logoColor=white" height="40" alt="The lab">
</a>

<br>

<img src="https://readme-typing-svg.demolab.com?font=Fraunces&weight=700&size=19&pause=1100&color=E63B2E&center=true&vCenter=true&width=620&lines=four+flies%2C+four+sides%2C+one+hub;one+shared+25%E2%86%928%E2%86%924+REINFORCE+policy;12+depth+rays+%C2%B7+odour+%C2%B7+pheromone+memory;the+map+remembers+the+way+out" alt="typing animation">

<br>

<img src="assets/hero.jpg" width="820" alt="Flymaze: the escape tower, four flies on the current floor, live sim HUD and a hub reward toast">

<br><br>

<a href="https://avdh512.github.io/drosophila/flymaze/"><b>Play live</b></a> &nbsp;·&nbsp;
<a href="https://github.com/Avdh512/drosophila/tree/main/flymaze"><b>Source</b></a> &nbsp;·&nbsp;
<a href="../README.md"><b>The lab</b></a> &nbsp;·&nbsp;
<a href="../flycademy/README.md"><b>Flycademy</b></a>

<br><br>

![License](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)
![Backend](https://img.shields.io/badge/backend-none-brightgreen?style=for-the-badge)
![Build](https://img.shields.io/badge/build-step%20free-ffb627?style=for-the-badge)
![Policy](https://img.shields.io/badge/RL-shared%20REINFORCE-e63b2e?style=for-the-badge)
![Brain](https://img.shields.io/badge/eyes-32%C3%9732%20stereo-f2d43b?style=for-the-badge)
![Tests](https://img.shields.io/badge/tests-5%2F5%20passing-2ea44f?style=for-the-badge)

</div>

---

<div align="center">

> **"The tower is not the obstacle. The tower is the homework."**

</div>

---

## 🌀 What you are watching

Four fruit flies wake up on the bottom floor, one at each side. Learn to reach
the glowing middle, then climb a real multi-height maze toward the exit window.

The game is a **new module** in the drosophila lab. It reuses the repo's
realistic `drosophila.glb`, the vendored three.js r180 stack and the
no-build/no-npm conventions, with a bolder Impeccable/Otterly art direction:
butter yellow, chunky Fraunces display type and a red full-stop.

## 🧭 How it works

```mermaid
flowchart TD
  S["4 flies spawn<br/>4 sides of the bottom floor"] --> H["reach the glowing hub<br/>exit odour unlocks"]
  H --> C["climb shafts, vents,<br/>tunnels & atriums"]
  C --> E["exit window<br/>top floor"]
  E --> R["record + saved<br/>path map"]
  R --> N["next generation"]
  N --> S
  style S fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style H fill:#2a2417,stroke:#e63b2e,color:#eae2cc
  style C fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style E fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style R fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
  style N fill:#22282a,stroke:#9aa0a6,color:#eae2cc
```

1. **Gather.** Four flies spawn on the bottom floor from four different sides.
   The centre has a beacon. Reaching it pays a one-time reward (+260 fitness,
   +8 RL step reward) and unlocks the exit odour for that fly.
2. **Climb.** The tower has shafts, vents, low tunnels, atriums, narrow slits,
   one-way drops and a top-floor exit window. Only one floor is rendered at a
   time; the camera follows the selected fly's floor.
3. **Learn.** Reinforcement learning is the default: one shared **25 → 8 → 4
   REINFORCE policy**. The best policy is preserved across generations, so a bad
   generation cannot erase it. Switch to **evolution** for per-fly linear
   genomes.
4. **Remember.** Dead ends and crashes leave a pheromone danger map. It decays,
   is stored in checkpoints, and can be saved/loaded across runs with the
   *remember across runs* switch.
5. **Save the path.** No video. Every new record and every generation saves a
   **multi-floor path map** as PNG + JSON.

## 🧠 The learning loop

```mermaid
flowchart LR
  O["25 senses<br/>12 depth rays · odour · pheromone"] --> P["shared 25→8→4<br/>REINFORCE + Adam"]
  P --> A["4 actions<br/>thrust · yaw · climb · dive"]
  A --> W["maze physics<br/>10 Hz decisions"]
  W -->|"shaped reward"| P
  style O fill:#1b2a3a,stroke:#6f9fe0,color:#eae2cc
  style P fill:#2a2417,stroke:#d9bd7f,color:#eae2cc
  style A fill:#1e2a20,stroke:#9dbb95,color:#eae2cc
  style W fill:#2a1f2a,stroke:#e0705a,color:#eae2cc
```

- **Senses:** 12 depth rays (8 horizontal, 2 up, 2 down), hub/exit odour gradient
  projected into the fly's forward/right/up frame, six pheromone directions,
  looming/retina proximity, speed and height. The policy is **never given a
  world-space exit bearing**.
- **Exploration:** Gaussian noise at 10 Hz, shaped progress rewards, trust-region
  rollback to the best generation, saved optimizer state.
- **Evolution mode:** each fly owns a linear genome, selected/crossed/mutated
  between generations; genes for wing power, turn speed, vision, caution and
  curiosity evolve too.

> **The one thing to try:** select a fly, press `T` for the top view, then `R` to
> replay its best escape — the saved path map draws the whole climb.

<div align="center">

<img src="assets/demo.gif" width="760" alt="Flymaze in motion: four flies climbing the tower, shared policy running, floors and escapes updating">

<br>
<em>four flies, one shared policy, and the tower learning itself — live</em>

<br><br>

<img src="assets/learning.jpg" width="300" alt="Today's run panel: alive, crashes, generation time, escapees, best and average times">

<br>
<em>today's run — alive, crashes, gen time, escapes, best and average</em>

</div>

## ✨ Features

- **Multi-floor tower** — 6 / 10 / 12 / 14 floors by preset, generated up front
- **Four side spawns + a glowing hub** — the hub reward unlocks the exit odour
- **One floor on screen at a time** — the camera follows the selected fly
- **Two learning modes** — shared REINFORCE (default) or per-fly evolution
- **Pheromone memory** — dead ends and crashes leave a decaying danger map
- **True compound eye** — left/right 32×32 renders for the followed fly, hex
  overlay, looming and nearest-wall readout
- **Live panels** — maze map with floor tabs, learning curve, inspector, tiny
  brain, saved worlds, leaderboard
- **Saved path maps** — PNG + JSON per record and generation; no video needed
- **Atomic checkpoints** — IndexedDB (browser) or temp-file + rename (Node)
- **Reproducible** — seed 1207 by default, daily seeds, `?seed=` override

## 🎮 Controls

| Input | Action |
|:---:|---|
| Mouse drag | Orbit the follow/free camera, or steer in player mode |
| Wheel | Zoom |
| Click a fly | Select / inspect it |
| `Space` | Pause / resume (when not flying by hand) |
| `C` | Cycle follow ↔ free camera |
| `T` / `V` / `F` | Top-down / first-person fly-eye / follow |
| `[` `]` | Previous / next fly |
| `1`–`9` | Select a floor in top view |
| `P` | Take over the selected fly; `Esc` / `P` gives it back |
| `W A S D` | Player thrust / yaw (and free-camera movement) |
| Arrow keys | Player pitch; `Shift` boost |
| `R` | Replay the best escape |
| `Ctrl+S` | Save a checkpoint now |

## 🚀 Quick start

From the repository root:

```bash
python -m http.server 8000
```

Open:

| URL | You get |
|---|---|
| `http://localhost:8000/flymaze/` | the game |
| `http://localhost:8000/flymaze/?fresh=1` | ignore `latest.ckpt`, fresh colony |
| `http://localhost:8000/flymaze/?preset=warehouse&flies=4&mode=rl` | choose preset, fly count and learning mode |
| `http://localhost:8000/flymaze/?seed=1207&daily=2026-12-10` | reproduced or daily tower |

No build step and no install. The only 3D dependency is the repo's vendored
three.js r180.

## 🧪 Tests

```bash
node --test flymaze/tests/smoke.test.mjs
```

**5/5 passing** — maze determinism/connectivity, four sides + hub, hub reward,
snapshot/resume, atomic checkpoint reload.

## 📁 Layout

```text
flycore/                 reusable core, no maze assumptions
  rng, math, collision, brain, flight, vision, assets,
  flymodel, camera, persistence, decimate, vendor/
flymaze/                 this game
  index.html, styles.css, main.js, config.js, sim.js, ui.js,
  evolution.js, pathmap.js, world/maze.js, world/render.js
  tests/smoke.test.mjs
  checkpoints/           tracked sample only
  README.md, PLAN.md, ASSETS.md
```

`flycore` is deliberately generic: flight, vision, model, camera and persistence
are passed options and reused by the later Flymusic and Flypaint modules.
`flymaze/config.js` is the single config file for fly count, maze size/levels,
learning rates, mutation, wind, hazards, persistence and UI.

## 💾 Persistence

The app is static, so browser-owned storage is the live store:

| What | Where |
|---|---|
| `latest.ckpt`, `best.ckpt`, `gen_N.ckpt` | IndexedDB `flymaze`, atomic transactions |
| Run output | Origin Private File System, `flymaze/runs/<runId>/` |
| Path maps | `flymaze/paths/seed-…-gen-…-fly-….png/json` |
| Shared memory | `flymaze/memory/seed-<seed>.json` + `localStorage` |

- Auto-save every generation, every 50 episodes, on a record / first hub reach,
  on `pagehide`, and on `Ctrl+S`
- **Auto-resume** from `latest.ckpt` unless `?fresh=1`
- **Reset to beginner** clears only `latest`; milestones stay downloadable
- Checkpoint atomicity is tested end to end

## ⚠️ Known limitations

- **One floor rendered at a time**, but the tower is generated up front. True
  unbounded/streaming levels is the main remaining engineering task
- 60 fps is not yet met everywhere (roughly 30 fps top view / 15 fps follow on
  an Intel Iris Xe)
- The followed fly uses the full-resolution model; the swarm uses a clustered
  copy of the same GLB
- Browser storage is origin-scoped; clearing site data deletes live checkpoints
- Curated levels are fixed-seed generator presets with authored anchors, not
  hand-drawn ASCII grids

## 🙏 Credits

**Fly mesh** — Katsamenis, De Boose, Wijnen & Thielens (2025), Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0 —
simplified / re-materialled by the lab

**Rendering** — [three.js](https://threejs.org) r180 (MIT); fonts Bricolage
Grotesque, DM Sans, DM Mono (OFL), vendored by Flycademy

**Algorithms** — REINFORCE (Williams) · Adam (Kingma & Ba) · evolution
strategies (Hansen) · novelty-shaped fitness — implemented from the papers

**UI direction** — Impeccable / Otterly: butter yellow, black type, red accents

<br>

<div align="center">

<a href="https://openCode.ai"><img src="https://img.shields.io/badge/Built_with-OpenCode-111111?style=for-the-badge&logo=terminal&logoColor=white" alt="OpenCode"></a>
<a href="https://deepseek.com"><img src="https://img.shields.io/badge/Model-DeepSeek_V4.1_Flash_1017_(high)-4D6BFE?style=for-the-badge&logo=openai&logoColor=white" alt="DeepSeek V4.1 Flash 1017"></a>

<br><br>

**License** — [MIT](../flycademy/LICENSE) · the flies are fictional; the tower is rude.

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:F2D43B,100:E63B2E&height=90&section=footer" width="100%" alt="footer">

<sub>⭐ If the little climbers made you feel something, star the lab.</sub>

</div>
