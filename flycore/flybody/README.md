# flycore/flybody — moving logic

The reference for fly locomotion in this lab is
[TuragaLab/flybody](https://github.com/TuragaLab/flybody) (Apache-2.0):
an anatomically detailed Drosophila body for MuJoCo with six legs, two wings,
adhesion and whole-body learned control.

## What runs here

The repo is a **no-build browser lab**, so MuJoCo itself cannot run in a module.
This folder therefore provides the part that can run everywhere:

| File | What it is |
|---|---|
| `motion.js` | Dependency-free six-leg **tripod gait**, stance adhesion, swing lift, wing beat, take-off/land phases, deterministic serialisable state. |
| `trace.js` | Player/interpolator for `flybody.trace/1` clips recorded from the real model. |
| `bridge.py` | Optional Python recorder: runs `flybody.fly_envs` where Python 3.10 + MuJoCo are installed and writes a trace. It refuses honestly if flybody is absent. |
| `demo.html` | A runnable canvas demo of the gait (`python -m http.server`, open `/flycore/flybody/demo.html`). |

`motion.js` is **not** a port of flybody's learned DMPO policy. It implements
the same movement contract in a form the browser can use:

- six legs, one tripod in stance while the other swings;
- duty factor 0.62, planted feet move backwards, swing feet lift and return;
- adhesion is 1 only during stance;
- walk ↔ take-off ↔ fly ↔ land state machine;
- wing beat frequency rises with wing power;
- `toJSON()/loadJSON()` so a resumed run continues the same gait phase.

`trace.js` is how the *real* model is used when available: `bridge.py` records
`pos`, `quat`, joint angles and contacts, and the lab can play that trace. A
trace recorded with zero/random actions is labelled as such in its metadata —
it is not a learned gait.

## Use

```js
import { FlyBodyGait } from '../flycore/flybody/motion.js';

const gait = new FlyBodyGait({ seed: 7 });
const out = gait.step(dt, { speed: 1.6, mode: 'walk', wing: 0, grounded: true });
// out.legs[i].foot, out.legs[i].stance, out.legs[i].adhesion
// out.wingPhase, out.mode
```

The football viewer uses the same phase to animate its six shoes. The persistence
layer stores the gait state wherever a module includes it in `get_state()`.

## Real flybody (optional)

```bash
conda create -n flybody -c conda-forge python=3.10
conda activate flybody
pip install "flybody @ git+https://github.com/TuragaLab/flybody.git"
python flycore/flybody/bridge.py --env walk --seconds 2 --out walk.json
```

Then load `walk.json` with `trace.js`:

```js
import { sampleTrace, framePose } from './flycore/flybody/trace.js';
const pose = framePose(sampleTrace(trace, t));
```

This does **not** change the lab's runtime dependency: flybody remains an
optional recorder on machines that can install MuJoCo. Attribution: Vaxenburg
et al., *Whole-body physics simulation of fruit fly locomotion*, Nature 643
(2025); Apache-2.0 code, CC-BY/asset licences as listed by that repository.
