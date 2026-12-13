# FlyAlgebra source map and regression notes

This is the Phase 0 audit for the notebook work. It records the functions the
notebook is allowed to observe, the intentional behaviour fixes, and the
fixed-seed baseline used after those fixes.

## Entry points

| Area | Location | Notes |
|---|---|---|
| Source page | `src.html` | edit this file; `__FLY_B64__` and the notebook markers are filled at build time |
| Build | `build.js` | inlines `notebook/notebook.css` and `notebook/*.js`, then embeds `drosophila.glb` |
| Built page | `index.html` | self-contained; classic notebook scripts run before the app module |
| Persistence adapter | `flypersist-adapter.js` | loaded only over `http(s)`; module name stays `flyacademy` |

## Trainer and policy

| Boundary | Function | What the notebook may record |
|---|---|---|
| Network shape | `NP`, `NH`, `unpack`, `forwardNet` | 2 inputs → 10 hidden → 2 outputs; no symbolic actions |
| Attempt | `predictWith`, `predict` | scaled output pair |
| Error | `attemptError`, `relErr` | strict ordering except `quad`/`ncert` (two roots) |
| Reward | `rewardOf` | batch average `exp(-3 × error)`; not stored as a per-attempt reward |
| Test score | `evaluate` | held-out accuracy at error `< 0.11` |
| Optimiser | `generation` | 36 candidates, best 9, 10 questions per generation |
| Promotion | `promote` | held-out accuracy `>= 0.82` after generation 180 |
| Best model | `saveBestModel` | one model per topic; replaces only on strictly higher test accuracy |
| Ask | `askQuestion`, `newEq` | answer-only attempt, tolerance 0.5 |
| Book | `bookTick` | answer-only NCERT attempt, tolerance 0.5, reference label |
| Resume | `flypersist-adapter.js` | policy/level/record restored; a fresh test set is created |

## Notebook modules

| Module | Responsibility |
|---|---|
| `notebook/events.js` | event validation/normalisation, stable ids, page classification |
| `notebook/question.js` | coefficient capture, plain/LaTeX answer formatting, topic metadata |
| `notebook/textbook.js` | labelled reference working for all nine topics |
| `notebook/math.js` | KaTeX rendering and safe plain-text fallback |
| `notebook/storage.js` | IndexedDB event store, settings, 500-page automatic cap |
| `notebook/renderer.js` | visible page only, handwriting animation, report/reference pages |
| `notebook/models.js` | 52-parameter model validation and best-model rules |
| `notebook/export.js` | standalone notebook HTML, raw stats JSON, escaping |
| `notebook/ui.js` | capture bridge, filters, revision, forgetting test, import/export |

## Intentional behaviour changes from section 14

1. Persistence hooks and the conditional adapter were copied into `src.html`.
2. The New question handler now uses the array returned by `predict()`.
3. Swapped outputs count only for `quad` and `ncert`.
4. Ask mode sends the same linear second input (`1`) as training.
5. Each passed topic saves weights, range, accuracy, generation and date.
6. Resume creates a fresh test set.
7. Promotion uses held-out test accuracy, not the best batch reward.
8. The Ask form redraws when all nine topics are learned.

The "Her working" HUD card is relabelled **Textbook working · reference, not the
fly**, because it is generated from the formula rather than emitted by the
network.

## Regression baseline (after section 14)

Run in the browser with training paused:

```js
window.__dbg.setSeed(1234);
window.__dbg.jump(0);
window.__dbg.runGenerations(40);
window.__dbg.snapshotTrainer();
```

Recorded on 2026-12-13:

| Value | Result |
|---|---|
| generation | 40 |
| level | 0 |
| held-out accuracy | 0.20 |
| best reward | 0.7069368017223159 |
| `mu` hash (6 dp, FNV-1a) | `5afadd69` |
| `sig` hash (6 dp, FNV-1a) | `5375c2b9` |

Two identical runs produced byte-identical snapshots. A third run with notebook
capture stubbed out produced the same snapshot, so notebook capture does not
consume the training RNG.

## Tests

```bash
cd fly-lab/projects/fly-algebra
node --test tests/notebook.test.mjs
```

Browser checks performed manually with the live page:

- all nine topics create answer-only pages with `actionTrace: null`;
- Ask linear inputs are `[b/R, 1]`;
- swap is allowed only for `quad`/`ncert`;
- promotion to a saved model happens on test accuracy;
- reload keeps pages and does not duplicate event ids;
- export → clear → import restores the same event ids and leaves models intact;
- no console errors over `file://` or `http://`, with and without flypersist;
- 380 px width has no horizontal overflow; keyboard `B`, `←`, `→`, `Esc` work;
- reduced motion reveals every line at once.
