# Vendored: TuragaLab/flybody

- **Source:** https://github.com/TuragaLab/flybody
- **License:** Apache-2.0 (`LICENSE` in this folder)
- **Fetched:** 2026-12-10 from `main`
- **Files:**
  - `fruitfly.xml` — MuJoCo model, unchanged. Body/leg/wing geometry and joints.
  - `wing_left_membrane.obj` — wing membrane mesh, unchanged. Used only to compute wing span and area.
- **Not vendored:** the ~200 MB of body OBJ meshes, the Python task code, the
  MuJoCo solver. Flycolony does not render the flybody meshes and does not run
  MuJoCo.

`tools/extract-flybody.py` parses the XML and wing OBJ into
`data/flybody-model.json` and `sim/flybody-model.js`. `sim/flybody.js` uses those
numbers for:

- body length, leg length (1.215 × body), tripod gait grouping,
- stride geometry → walking speed,
- 218 Hz wingbeat and 47.5° flight body pitch,
- 7× flight energy cost.

See `REFERENCES.md`, `ASSETS.md`, `PLAN.md` and the flycolony README for what is
ported and what is not.

Apache-2.0 requires retaining this notice and the license when redistributing the
XML/OBJ files. They are unmodified.
