# FlyAlgebra

The main project of [Fly Lab](../../README.md).

A fly on a chair at a desk with a pencil and a notebook. She is taught a
curriculum by trial and error — linear equations, then 2×2 systems, then
quadratics, calculus, trigonometry, complex numbers and NCERT textbook
problems. Once a topic is learned she will answer a question you type.

![demo](demo.gif)

![preview](preview.png)

## Run

Double-click `index.html`. No build, no server. Internet is needed for three.js,
KaTeX and the fonts.

## Curriculum

| Level | Task | Answer |
|---|---|---|
| I · Linear | `a·x + b = 0` | `x = −b/a` |
| II · Systems | `x + y = s`, `x − y = d` | `x = (s+d)/2`, `y = (s−d)/2` |
| III · Quadratics | `x² + bx + c = 0` | both roots |
| IV · Derivatives | `d/dx (a·xⁿ)` | `n·a·xⁿ⁻¹` |
| V · Integrals | `∫ a·xⁿ dx` | `a/(n+1)·xⁿ⁺¹` |
| VI · Partial | `f = a·x² + b·y²` | `∂x = 2a, ∂y = 2b` |
| VII · Trig | `θ` | `sin θ, cos θ` |
| VIII · Complex | `(a+bi)²` | `a²−b², 2ab` |
| IX · NCERT | `ax² + bx + c = 0`, a ≠ 1 | both roots, textbook style |

A topic is passed on **held-out test accuracy**, not on the luckiest training
batch. The exact thresholds are `accuracy >= 0.82` after generation 180. The
policy then resets and the next concept begins. Numbers grow each semester.

## Learning

A 2 → 10 → 2 policy network searched by cross-entropy / evolution-strategy:

1. Sample 36 jittered copies of the policy.
2. Each answers 10 fresh questions, scored `exp(−3 × error)`.
3. Average the best 9 into the new policy.

No labels, no backprop. The reward curve is the only teacher. Training
randomness is injectable for fixed-seed regression tests; normal play still
uses `Math.random`.

## What is on screen

- **Sheet** — the question, her answer, the true answer, and a plot: a line, two
  crossing lines, or a parabola depending on the level.
- **Textbook working** — the derivation, typed out step by step. It is generated
  from the question and labelled as reference material, not as the fly's own
  steps.
- **Memory** — the nine concepts, dim until cleared.
- **Ask her one** — locked until all nine are in memory. Then type the numbers
  and press Solve.
- **Notebook** — a separate handwritten record of real attempts. Every page maps
  to a structured event: question, policy output, correctness, error, source,
  generation, weights id and timestamp. The network emits a final answer only,
  so pages say **answer-only attempt** unless a future environment really
  supplies symbolic actions.
- **Book** — NCERT Class 10, Chapter 4. Nine questions from Exercises 4.2, 4.3
  and 4.4; the fly answers one at a time, three tries each, marks are kept.
- **Sheet (PDF)** — the printable worksheet, `worksheet.pdf`, with the answer key.
- **Generations per topic** — a bar chart of how many policy generations each
  level needed, kept across sessions in `localStorage`.

## Notebook details

Open **Notebook** in the topic pills. The notebook has:

- attempt, mistake, progress, reference and revision pages;
- a squared-paper page with blue handwriting and crisp KaTeX equations;
- progressive writing with pause, replay and 1×/2× speed;
- a reduced-motion setting (also follows the OS preference);
- filters by topic, source, correct/wrong, saved pages and revision due;
- first-try vs now, a report card, a quiz, bookmarks and a forgetting test;
- one best model per topic with **Download notebook JSON**, **Download stats
  JSON**, **Download notebook HTML** and **Print / PDF**;
- import of a notebook backup, and a separate explicit **Clear notebook
  history** action that never touches training weights.

Notebook events are stored in IndexedDB (`flyalgebra.notebook`). Small display
settings use `localStorage`. `flypersist` still stores the training checkpoint
under the original `flyacademy` name and `flylab.record.v1` key, so old progress
survives the rename.

## Files

| File | |
|---|---|
| `index.html` | built page, self-contained |
| `src.html` | source, `__FLY_B64__` placeholder and notebook markers |
| `build.js` | `node build.js` inlines the notebook and regenerates `index.html` |
| `notebook/` | event model, storage, renderer, textbook working, export, UI |
| `tests/` | `node --test tests/notebook.test.mjs` |
| `SOURCE-MAP.md` | Phase 0 audit, intentional fixes and the fixed-seed baseline |
| `drosophila.glb` | fly mesh (CC BY 4.0) |
| `demo.gif` | 8-second recording of the app |
| `legacy-2d.html` | the first flat 2D version |

Edit `src.html` or `notebook/`, then `node build.js`.

## Controls

`N` new question · `Space` pause · `B` notebook · `←`/`→` previous/next page ·
`Esc` close · speed slider = generations per second · drag to orbit.
