# Fly Academy

The main project of [Fly Lab](../../README.md).

A fly on a chair at a desk with a pencil and a notebook. She is taught a
curriculum by trial and error — linear equations, then 2×2 systems, then
quadratics — and once she is good at all three, you can ask her a question.

![demo](demo.gif)

![preview](preview.png)

## Run

Double-click `index.html`. No build, no server. Internet for three.js + fonts.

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

Each level is passed when the reward holds above threshold for enough
generations. Then the policy resets and the next concept begins. Numbers grow
each semester.

## Learning

A 2 → 10 → 2 policy network searched by cross-entropy / evolution-strategy:

1. Sample 36 jittered copies of the policy.
2. Each answers 10 fresh questions, scored `exp(−3 × error)`.
3. Average the best 9 into the new policy.

No labels, no backprop. The reward curve is the only teacher.

## What is on screen

- **Sheet** — the question, her answer, the true answer, and a plot: a line, two
  crossing lines, or a parabola depending on the level.
- **Her working** — the derivation, typed out step by step.
- **Memory** — the three concepts, dim until cleared.
- **Ask her one** — locked until all three are in memory. Then type the numbers
  and press Solve.
- **Notebook** — the trial log: guess, reward, misses.
- **Record** — best reward, passes and levels learned, saved to `localStorage` so it survives a refresh.
- **Book** — NCERT Class 10, Chapter 4. Eight questions taken from Exercises 4.2 and 4.3; the fly answers one at a time, three tries each, marks are kept.
- **Sheet (PDF)** — the printable worksheet, `worksheet.pdf`, with the answer key.
- **Generations per topic** — a bar chart of how many policy generations each level needed, kept across sessions in `localStorage`.

## Files

| File | |
|---|---|
| `index.html` | built page, self-contained |
| `src.html` | source, `__FLY_B64__` placeholder |
| `build.js` | `node build.js` regenerates `index.html` |
| `drosophila.glb` | fly mesh (CC BY 4.0) |
| `demo.gif` | 8-second recording of the app |
| `legacy-2d.html` | the first flat 2D version |

Edit `src.html`, then `node build.js`.

## Controls

`N` new question · `Space` pause · speed slider = generations per second · drag
to orbit.
