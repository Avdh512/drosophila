# Architecture & credits

## Runtime shape

- `index.html` sets an import map: `"three" -> "./vendor/three.module.min.js"`.
- `src/main.js` creates the renderer/scene, world, fly model, vision, bugs,
  hazards, autopilot, brain panel, worker trainer and UI.
- Fixed simulation step: 1/60 s; render on `requestAnimationFrame`.
- The visual fly is a GLB; the flight model is analytic (thrust, bank, pitch,
  strafe, stamina, wind). Collision is resolved against crates/counter/table,
  the visitor and the bug.
- High-definition room props are Poly Haven CC0 `.gltf` packs loaded once by
  `src/props.js`; each is scaled to a target height and grounded from its box.
- `src/visitor.js` builds the door + stylised person. It walks a waypoint path,
  takes a prop, walks out, and swats/panics the fly if it gets too close.
- The two eye render targets are 128×128. Each eye refreshes at 30 Hz (alternating
  frames). A full-screen eye uses a finer 64-column hex grid; the PiP uses 44.
- The 16-cell retinal mosaic is computed from the target’s angular position in
  the fly frame — the same data the eye pixels contain — and is fed to both the
  autopilot policy and the 720-neuron brain panel.

## Real data

- MaleCNS v1.0 720-neuron / 19,512-synapse subgraph: FlyEM / HHMI Janelia,
  University of Cambridge, MRC LMB, Google Research; CC BY 4.0.
- The full 166,606-neuron / 25.6M-edge connectome is **not** simulated in the
  browser; the brain panel is the real subgraph, as in the rest of the lab.

## Fly mesh

Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and Reproduction of
Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0.
The lab’s simplified/re-materialled/rescaled GLB is reused at
`assets/drosophila.glb`.

## Room props

Poly Haven (CC0) models, 1k textures, downloaded into `assets/props/`:
`wooden_bowl_01`, `potted_plant_02`, `dining_chair_02`,
`round_wooden_table_02`, `wine_bottles_01`, `carved_wooden_plate`.
Source URLs and licence are in `assets/props/manifest.json`.

## Rendering & type

- three.js r180 (MIT).
- Fraunces, Nunito, DM Mono, Bricolage Grotesque (OFL).
- UI direction: bold butter-yellow/black, chunky serif, dotted rule, red
  full-stop — inspired by the Otterly gallery piece.

## Dev tools

- `docs/model.html` — raw GLB axis/orientation viewer.
- `docs/flymodel.html` — the actual `FlyModel` rig viewer (wings, eyes, halteres).
