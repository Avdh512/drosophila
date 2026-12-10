# FLYHUNT — build plan

_Last updated: 2026-12-10 — build complete; deployment commands are at the bottom._

## 1. What already existed (study notes)

**Repo**: `github.com/Avdh512/drosophila` — static, no-build, GitHub Pages/Surge lab.

| Folder | Stack | Reused |
|---|---|---|
| `fly-lab/projects/fly-academy/` | single HTML + three.js r180 + GLTFLoader | `drosophila.glb` (22,547-vertex exoskeleton, separate wing/haltere meshes) |
| `flycademy/` | ES modules, vendored three r180 | MaleCNS 720-neuron / 19,512-synapse subgraph (`connectome.js`, `brain.js`), PRNG, fonts, three |
| `index.html` | plain HTML hub | one card added for Flyhunt |
| `.github/workflows/pages.yml` | Pages deploy | whole repo is uploaded, so the root folder is published automatically |

## 2. Assumptions

- 1 world unit ≈ 10 cm; fly body ≈ 1 unit. Tuned for arcade readability.
- Static site, no build step, same as the repo. ES modules need a local server.
- Compound eye = two live 112² scene renders, sampled through a hex shader; the
  3D eye uses the GLB’s actual head shape, recoloured red, plus a cornea.
- The autopilot trainer is a headless approximation in a Web Worker; the live
  fly always blends in an innate stabiliser.
- **User revision (this build):** remove the portal gates and race/ghost route;
  make the room warmer/lit but not blown out; A/D = strafe, W/S = forward/back;
  add an escape counter, fly↔bug collision, an unstick/rescue control, and put
  the UI in the bold yellow/black gallery style.

## 3. Final layout

```text
flyhunt/
  index.html          HUD shell + import map + boot + manual
  styles.css          Otterly-style butter-yellow UI
  README.md           what / run / controls / architecture / credits
  PLAN.md             this file
  start.bat           double-click local server launcher
  config.js           all tunables
  src/
    main.js           fixed-step loop, camera, input, modes, scoring
    world.js          kitchen, fruit, hazards, day/night, wind, camera collision
    fly.js            GLB load, wing/haltere hinges, red eye vertices, fallback
    flight.js         physics, stamina, feeding, player, auto-pilot
    vision.js         eye cameras/targets, hex shader, retina, looming, flow
    prey.js           bug states, variants, perch memory, odour
    visitor.js        door, chef/shopper, prop take, swat, fly fear
    props.js          Poly Haven CC0 GLTF prop loader + grounding
    hazards.js        fan, hand, web, frog
    policy.js         shared 63-param policy
    trainer.js        Web Worker ES trainer (restores saved curve)
    ui.js             HUD, map, retina, brain, curve, eye overlay
    brain.js / connectome.js / rng.js   copied lab data + helpers
  vendor/             three r180, GLTFLoader, fonts
  assets/             drosophila.glb, hero.jpg, eye-view.jpg, icon.svg
  assets/props/       Poly Haven CC0 GLTF props + textures + manifest
  docs/               credits + architecture + model viewer tools
```

## 4. Progress

- [x] **Phase 0** — repo study, model inspection, vendored dependencies, plan.
- [x] **Phase 1** — realistic GLB fly, wing hinges, halteres, flight physics,
  stamina, landing/feeding, player + auto controls.
- [x] **Phase 2** — warm kitchen room, fruit bowl, shelves, lamp, window, fan,
  crates, web, frog; map + next-target/patrol guidance.
  **Portal gates removed per user revision.**
- [x] **Phase 3** — two live compound-eye renders, hex mosaic shader, 700-lens
  eye, retina, looming, optical-flow overlay (off by default), camera modes
  (chase/cinema/map/full eye L/full eye R/split/PiP).
- [x] **Phase 4** — bug state machine (fat/mosquito/decoy), spook from distance +
  closing speed + looming, zig-zag flee, perch memory, odour trail, escapes.
- [x] **Phase 5** — scoring/combo, hazards, wind, day/night, stamina/feeding,
  fly↔bug collision, fruit/crate/counter collision, camera collision,
  rescue/unstick button + auto-recovery.
- [x] **Phase 6** — auto-fly from retina + smell + memory, Web Worker ES trainer,
  learning curve, innate prior blend.
- [x] **Phase 7** — live 720-neuron brain, dashboard, experiment toggles,
  highlight clips, help/manual, Otterly UI, saved/exportable learning graph.
- [x] **Phase 8** — lighting/perf pass, eye visibility fix, high-definition
  Poly Haven CC0 room props, big visitor with prop take + swat + fly fear,
  circular rug/doormat, one fly / two rear wings, no fruit landing/red balls,
  browser-run test, README/PLAN, screenshots, commit/push/deploy attempt.

## 5. Deliberate removals / fallbacks

- **Portals**: removed. Their route, gates, race timer and ghost replay were
  retired with them. The map now shows hiding spots, fruit, hazards and the fly.
- **Red eye balls**: replaced by vertex-coloured eyes on the actual GLB head.
  The floating transparent cornea and ghost wings were removed entirely.
- **Only one fly / two wings**: no rival fly, no wing-blur clones; exactly the
  GLB’s `wing_left` + `wing_right`.
- **Eye views black**: the eye insets were covered by an opaque CSS background;
  fixed by making the eye boxes transparent so the live stage render shows
  through. Added a forward headlight and shadow-lifting eye shader.
- **Too bright**: the room was lifted to full studio daylight, then dialled back
  to warm, readable kitchen light (exposure 1.02, 1.3k-ish key, warm lamps).
- **Stuck in fruit**: removed the procedural fruit balls entirely, replaced the
  bowl with a high-definition CC0 model + tiny berries, disabled fruit landing,
  added prop/counter/crate collision, camera-safe pushes and auto-rescue.
- **Big visitor**: a procedural chef/shopper walks in through a new door, takes
  a prop and leaves; the fly is scared and flees; contact triggers a swat.
- **Lag**: fewer lights, no real-time shadow maps (blob shadows), eye PiP
  renders at ~7 Hz (30 Hz only when the full eye is on screen), pixel ratio 1,
  2 Hz trainer, no backdrop blur, high-def props grounded and loaded once.
- **Flypaper** was removed: at chase distance its 4 m yellow sheet filled the
  lens and read as a giant wall. The room still has fan/hand/web/frog/visitor
  hazards.

## 6. Run / deploy

```bash
cd drosophila
python -m http.server 8000
# http://localhost:8000/flyhunt/
```

**Live on GitHub Pages:**
`https://avdh512.github.io/drosophila/flyhunt/`

The push to `main` triggered the `Deploy Pages` workflow successfully
(commit `6e926f7`).

Surge deploy is ready but this agent has no Surge credentials:

```bash
cd flyhunt
npx surge login          # one-time on your machine
npx surge . flyhunt.surge.sh
```

`npx surge whoami` currently returns `Not Authenticated`; once logged in (or
with `SURGE_TOKEN` set) the folder is self-contained and deploys unchanged.
