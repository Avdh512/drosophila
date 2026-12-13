# Fly Lab

Experiments in teaching a fruit fly mathematics.

A fly sits at a desk — chair, pencil, notebook — and works through a curriculum:
linear equations, systems, quadratics, calculus, trigonometry, complex numbers, and NCERT textbook problems. She learns by trial and
error, keeps what she learns, and only once she is actually good does she let
you ask her a question.

This repo is a lab, not a single demo. Each project is a self-contained folder
with its own `index.html`; open it and it runs.

## Projects

| Project | What it is | Open |
|---|---|---|
| [`fly-algebra`](projects/fly-algebra) | The main one. 3D room, RL fly, curriculum, memory, "ask her one", and a handwritten notebook of real attempts. | `projects/fly-algebra/index.html` |
| [`cartoon-fly`](projects/cartoon-fly) | Earlier pass: the same engine with a hand-drawn SVG character. | `projects/cartoon-fly/index.html` |

## Real connectome data

The **Brain** card in the app is not decoration. It draws 23,277 real soma
positions sampled from the MaleCNS v1.0 release, and the header reports the real
totals: **166,606 neurons** and **25,574,615** retained directed edges.

| | |
|---|---|
| Source | flyem-male-cns v1.0, min confidence 0.5, CC-BY |
| Annotated rows | 211,577 |
| Valid bodies | 166,606 |
| Bodies with a soma | 139,659 |
| Retained edges | 25,574,615 |

Full provenance and binary layouts: [`data/malecns/v1.0/README.md`](data/malecns/v1.0/README.md).

The raw weighted edge table is 1.05 GB; a packed edge list is ~205 MB and gzips
to **92 MB** (92,087,367 bytes), matching the 70–80 MB ballpark. It is not
checked in. To build it:

```bash
python projects/fly-algebra/build_edges.py weights.feather
```

## Quickstart

No build, no server, no install.

```bash
git clone <this-repo>
cd fly-lab
# then just double-click:
#   projects/fly-algebra/index.html
```

Internet is needed for three.js and the fonts (CDN). Everything else is inside
the file — the fly mesh is embedded as base64, so the page is self-contained.

## How the learning works

Not supervised, not a formula lookup. A small policy network (2 → 10 → 2) is
searched by **cross-entropy / evolution-strategy policy search**:

1. Copy the policy 36 times with jitter.
2. Each copy answers 10 fresh questions; score it with `exp(−3 × error)`.
3. Keep the best 9, average them into the new policy, repeat.

That is trial and error with a reward — she gets worse before she gets better,
and the reward curve is the honest record of it.

## The curriculum

| Level | Task | What it must produce |
|---|---|---|
| I · Linear | `a·x + b = 0` | one root |
| II · Systems | `x + y = s`, `x − y = d` | `x` and `y` |
| III · Quadratics | `x² + bx + c = 0` | both roots |
| IV · Derivatives | `d/dx (a·xⁿ)` | `n·a·xⁿ⁻¹` |
| V · Integrals | `∫ a·xⁿ dx` | `a/(n+1)·xⁿ⁺¹` |
| VI · Partial derivatives | `f = a·x² + b·y²` | `∂x = 2a, ∂y = 2b` |
| VII · Trigonometry | `θ` | `sin θ, cos θ` |
| VIII · Complex numbers | `(a+bi)²` | `a²−b², 2ab` |
| IX · NCERT | `ax² + bx + c = 0`, a ≠ 1 | both roots, Class 10 style |

**The book:** nine real questions from NCERT Class 10, Chapter 4 (Exercises 4.2, 4.3 and 4.4). The fly works through them one by one, with a printable worksheet and answer key in `projects/fly-algebra/worksheet.pdf`.

A level is passed on held-out test accuracy (at least 82% after generation
180), not on the best training batch. Then the policy resets and the next,
harder concept begins. Numbers get larger each semester.

She keeps a **memory** panel listing the concepts she has actually cleared, and
an **ask her one** card that stays locked until all nine topics are in memory.

## Reading the screen

- **The sheet** — the question, her answer, the true answer, and a live plot:
  a line (linear), two crossing lines (system), or a parabola (quadratics).
- **Textbook working** — the derivation typed out and labelled as reference:
  `x = −b/a`, or `2x = s+d`, or `Δ = b² − 4c` and both roots. It is generated
  from the question, not emitted by the network.
- **The board** — the current rule, the nine levels, and the reward bar.
- **The notebook** — a handwritten page per real attempt, with mistakes,
  revision, saved pages, a report card, quiz, export and print.

## Repo layout

```
fly-lab/
├─ README.md
├─ projects/
│  ├─ fly-algebra/      # main app
│  │  ├─ index.html     # built, self-contained
│  │  ├─ src.html       # source (has __FLY_B64__ placeholder)
│  │  ├─ build.js       # node build.js → rebuilds index.html
│  │  ├─ drosophila.glb # fly mesh
│  │  └─ preview.png
│  └─ cartoon-fly/
│     └─ index.html     # SVG character build
└─ docs/
   └─ NOTES.md
```

## Adding the next experiment

1. Copy `projects/fly-algebra` to `projects/<name>`.
2. Open its `src.html`, add a level to the `LEVELS` array and a question builder
   in `makeQuestion()`.
3. Add a plot branch in `drawPaper()` if the concept needs a new picture.
4. `node build.js`, open it, and add a row to the table above.

## Credits

Fly mesh: Katsamenis, De Boose, Wijnen & Thielens (2025), *Behaviour and
Reproduction of Drosophila Melanogaster Exposed to 3.5 GHz RF Fields*, Zenodo
[10.5281/zenodo.14838021](https://doi.org/10.5281/zenodo.14838021), CC BY 4.0.
Simplified surface, re-materialled and re-scaled.

Scene approach inspired by [tiredbooy/Fruit-Fly](https://github.com/tiredbooy/Fruit-Fly)
(MIT for its code). Rendering: [three.js](https://threejs.org) (MIT).
