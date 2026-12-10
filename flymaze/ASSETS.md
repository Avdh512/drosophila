# ASSETS — Flymaze

Everything is local/offline. No new asset packs were downloaded; no npm packages were added.

| Asset | Path | Source / author | Licence | Used for |
|---|---|---|---|---|
| Drosophila GLB | `flymaze/assets/drosophila.glb` (copied from `fly-lab/projects/fly-academy/drosophila.glb`) | Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo [10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021); simplified/re-materialled by the drosophila repo | **CC BY 4.0** | The realistic fly (exoskeleton, wings, halteres). The followed fly uses the full mesh; the instanced swarm uses a vertex-clustered copy of the same file. |
| three.js r180 | `flycore/vendor/three.module.min.js`, `three.core.min.js` | three.js authors | **MIT** | Renderer, instancing, scene. |
| GLTFLoader r180 | `flycore/vendor/GLTFLoader.js` | three.js authors (addons) | **MIT** | Loads the GLB. Import path patched to the vendored `three.module.min.js`. |
| BufferGeometryUtils r180 | `flycore/vendor/BufferGeometryUtils.js` | three.js authors (addons) | **MIT** | GLTFLoader dependency. |
| Bricolage Grotesque | referenced from `../flycademy/vendor/fonts/bricolage.woff2` | OFL, vendored by Flycademy | **SIL OFL 1.1** | Display/UI fallback. |
| DM Sans | referenced from `../flycademy/vendor/fonts/dmsans.woff2` | Colophon Foundry / Google Fonts, vendored by Flycademy | **SIL OFL 1.1** | Body text. |
| DM Mono | referenced from `../flycademy/vendor/fonts/dmmono-400.woff2` | Colophon Foundry / Google Fonts, vendored by Flycademy | **SIL OFL 1.1** | Labels, data, tabs. |
| Generated props / textures | — | Procedural boxes/cylinders/canvas textures drawn in `world/render.js`, `world/maze.js`, `ui.js` | Repo code (MIT) | Crates, pipes, shelves, lamps, fans, vents, web, hand, portal, path maps. |

## Not used / deliberately avoided

- No external CC0 packs (Kenney/Quaternius/Poly Haven) were added, so the game stays offline and self-contained. If a future module wants them, add them under the module's `assets/` with a row here.
- No video files or clips are produced. Escape episodes are saved as **PNG + JSON path maps** (`flymaze/paths/`).
- No new runtime dependencies.

## Attribution notes

The fly mesh is the only third-party visual asset. Keep the CC BY 4.0 credit in `README.md`, `ASSETS.md`, and any public deployment footer. The three.js MIT licence travels with the vendored files.
