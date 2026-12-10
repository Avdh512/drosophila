# ASSETS — what is used, where it came from, and its licence

The rule for this module: **no new downloaded binaries**. The fly is the
repository's own CC BY 4.0 mesh; everything else is generated in code. That
keeps the install a `python -m http.server` away and makes redistribution
simple.

## Used

| Asset | Where | Licence / credit | Notes |
|---|---|---|---|
| **Drosophila GLB** (`drosophila.glb`, 1.4 MB) | `../flycore/assets/drosophila.glb`, loaded by `../flycore/flymodel.js` | **CC BY 4.0** — Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021); simplified/re-materialled by this lab | Exoskeleton + wing_left + wing_right + halteres. Not modified in this module. |
| **three.js r180** | `../flycore/vendor/three.module.min.js`, `GLTFLoader.js`, `BufferGeometryUtils.js` | **MIT** | Vendored by the existing repo; no npm. |
| **Fonts** Bricolage Grotesque, DM Sans, DM Mono | `../flycore/fonts/*.woff2` | **SIL OFL 1.1** | Vendored by the existing repo. |
| **flybody mesh pack** (`assets/flybody/*.msh`, 60 real body/head/abdomen/wing/leg parts, 11 MB) | [TuragaLab/flybody](https://github.com/TuragaLab/flybody) | **Apache-2.0** | Actual flybody meshes. `assets/flybody-hero.bin` + `.json` bake the body hierarchy; `assets/flybody-walk-clip.json` is a 60-frame walk clip generated from the real flybody MJCF in MuJoCo. |
| **flybody MJCF reference** (`assets/flybody-fruitfly.xml`, 66 KB) | [TuragaLab/flybody](https://github.com/TuragaLab/flybody) | **Apache-2.0** | Kept for morphology/contact/gait reference and rebuilds; MuJoCo is used at build time to bake the clinic, not at runtime. |
| **MaleCNS full soma map** (`assets/neurons-full.bin`, 1.7 MB, 166,700 neurons / 139,659 somas) | baked from the MaleCNS v1.0 `neurons.json.gz` metadata | **CC BY 4.0** — FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google Research | Rendered as the faint constellation behind the live circuit. The source graph has 25,582,938 edges (~92 MB packed); the edge table is **not** bundled. |
| **MaleCNS 720-neuron subgraph** (`flycore/malecns.js`, 124 KB) | `../flycore/malecns.js` / `connectomeBrain.js` | **CC BY 4.0** | 720 real neurons, 19,512 real synapses; drives the MAP panel live. |
| **Stadium, pitch, grass texture, lines, goals, nets, stands, crowd, floodlights, corner flags, ad boards** | `src/viewer/stadium.js` | **MIT** (original code for this repo) | Procedural: CanvasTexture grass, box/cylinder/ring geometry, instanced crowd. |
| **Ball** | `src/viewer/stadium.js` + `src/core/ball.js` | **MIT** (original) | Procedural sphere + canvas panel texture. |
| **Crowd / kick / whistle audio** | `src/viewer/audio.js` | **MIT** (original) | Synthesised with WebAudio (filtered noise + oscillators); no samples. |
| **UI icons / diagrams** | `index.html`, `styles.css`, README | **MIT** (original) | Inline SVG/CSS, no icon font. |
| **Highlight clips** | Browser `MediaRecorder` (WebM) | — | Captured from the viewer canvas; no external encoder bundled. |

## Considered but not used

| Source | Licence | Why not |
|---|---|---|
| **Kenney** stadium/ball kits | CC0 | The procedural stadium matches the lab's art direction and avoids a download; CC0 is compatible if a future contributor swaps it in. |
| **Poly Haven** grass/HDRIs | CC0 | A 4K HDRI is far larger than the whole module and needs a render budget the GTX 1650 viewer does not have. |
| **Quaternius** stadium props | CC0 | Same reason; procedural stands/crowd are cheaper and stylised. |
| **Sketchfab CC0** goal/net models | CC0 | Net geometry is a line grid; a textured mesh adds no gameplay value. |
| **flybody / flygym** MJCF/STL assets | Apache-2.0 | Not used: Python/MuJoCo stack and licence/attribution overhead. See `REFERENCES.md`. |
| **Google Research Football** assets | Apache-2.0 | Archived engine; rules only. |
| **Unity ML-Agents soccer** assets | Unity Companion License | Not redistributable here. |

## Generated at runtime (not committed)

- `flyfootball/checkpoints/*.json` — trained weights (gitignored except samples)
- `flyfootball/runs/<timestamp>/` — config, metrics CSV, learning/Elo PNGs
- `flyfootball/replays/*.json` — replay logs (gitignored except samples)
- `flyfootball/league/*.json|csv` — season tables, Elo, Hall of Champions
- `runs/*.webm` — optional highlight clips (download from the viewer)

## Attribution text (for the README/footer)

> Fly mesh: Katsamenis et al. (2025), CC BY 4.0, via the drosophila lab.
> three.js r180 (MIT), fonts under OFL. Stadium, ball, UI and audio are original
> procedural work for this module (MIT).
