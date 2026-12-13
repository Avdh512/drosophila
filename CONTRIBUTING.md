# Contributing

A set of self-contained browser experiments plus a shared core, deliberately
build-free. Keep it that way.

## Run it

```bash
git clone https://github.com/Avdh512/drosophila.git
cd drosophila
node flypersist/server.mjs        # hub at http://localhost:8000
```

`python -m http.server 8000` also serves the apps; use the Node server for the
persistence Hub and the Node trainers.

## Ground rules

- **No build step, no framework, no runtime dependencies.** If a change needs a
  bundler or an `npm install`, it is not ready.
- **One folder per experiment.** Shared code lives in `flycore/` (rendering,
  flight, vision, brains) or `flypersist/` (save/resume). Lift a module into the
  core instead of copying it between projects, and pass options.
- **Determinism is a feature.** Use `flycore/rng.js` for randomness and snapshot
  state through `flypersist/` rather than inventing a new storage key.

## Tests

Plain Node 18+, nothing to install. Run the suite for the folder you touched:

```bash
cd flypersist && node --test tests/*.test.mjs
cd flymusic   && node --test tests/*.test.mjs
cd flymaze    && node --test tests/smoke.test.mjs
```

## Adding an experiment

Create `your-experiment/` with an `index.html` that runs from a static server
and a `README.md` describing the idea, the model and the controls. Reuse
`flycore/` and `flypersist/`, keep generated checkpoints and recordings out of
git (one small sample is fine), and add the project to the root `README.md`.

## Assets and credits

Meshes, connectome extracts and props are third-party. Anything new must be
redistributable (CC0, CC BY, MIT or OFL) and credited in the folder README and
the root **Credits** section. The MaleCNS data and the fly mesh are CC BY 4.0;
never commit raw connectome tables — link the build script and note the size.

## Pull requests

Keep changes small and focused. Use a conventional subject (`docs:`, `fix:`,
`feat:`, `perf:`) and say in the body what you saw before, what you changed and
how you checked it. Screenshots or a short clip help for anything visual.
