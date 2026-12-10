# ASSETS & LICENCES — Flymusic

Everything runs offline. No asset pack is downloaded at build time. The only
third-party binary art is the repo's own fruit-fly mesh; everything else is
procedural, generated in code.

## Reused assets

| Asset | Where | Licence / credit |
|---|---|---|
| `drosophila.glb` (exoskeleton, `wing_left`, `wing_right`, `halteres`) | `flycore/assets/drosophila.glb`, copied from `fly-lab/projects/fly-academy/drosophila.glb` (originally in `flyhunt/assets/`) | **CC BY 4.0**. Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021). Simplified, re-materialled and re-scaled for this studio; the GLB file itself is unchanged. |
| MaleCNS v1.0 720-neuron / 19,512-synapse subgraph | `flycore/malecns.js` (data) and `flycore/connectomeBrain.js` (LIF simulation), copied from `flycademy/src/connectome.js` + `brain.js` | **CC BY 4.0**. FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google Research. Real cell types, real wiring, real signs; the graph is fixed. |
| three.js r180 (`three.module.min.js`, `three.core.min.js` if present) | `flycore/vendor/` | **MIT**. three.js authors. |
| `GLTFLoader.js`, `BufferGeometryUtils.js` | `flycore/vendor/` | **MIT**. three.js authors (r180 addons). |
| Bricolage Grotesque (`bricolage.woff2`) | `flycore/fonts/` | **SIL OFL 1.1**. |
| DM Sans (`dmsans.woff2`) | `flycore/fonts/` | **SIL OFL 1.1**. |
| DM Mono (`dmmono-400.woff2`, `dmmono-500.woff2`) | `flycore/fonts/` | **SIL OFL 1.1**. |

## Procedural / synthesized

- Studio room, wood floor, wallpaper, rug, windows, curtains, desk, monitors,
  speakers, mixer, PC towers, stage, curtains, mic stands, couch, plants, lamps,
  shelves, records, posters, chalkboard, Hall of Songs frames, note particles,
  wing trails, speech bubbles.
- Ukulele body, neck, fretboard, frets, bridge, sound hole, rosette, tuning pegs,
  strings, fret markers and stand.
- Keyboard, drum pads and xylophone.
- Audio: Karplus-Strong ukulele, FM/electric piano, synthesized kick/snare/hats/
  claps/toms/crash/cowbell/shaker, struck xylophone, bass, wing-hum oscillators,
  generated reverb impulse response, metronome. No audio samples.
- Learning: CEM, (1+1)-ES, tabular Q-learning, imitation prior, seeded rule-based
  composer. Implemented from first principles; no ML library.

## UI reference

The user supplied an "Acornnest" cozy-UI screenshot as a visual reference. It is
not included as an asset and no pixels are copied; Flymusic uses its own cream
palette, rounded cards, serif display type and warm illustration language.

## Fonts / screenshots in the repo

`flymusic/screenshots/` is for local screenshots; README uses placeholders so no
binary screenshots are required. Add your own PNGs there if you want the README
previews to show.

## What is not included

No Kenney / Quaternius / Poly Haven / Sketchfab downloads are bundled. If you
add one later, put its licence and source URL in this file and keep it under
`flymusic/assets/`.
