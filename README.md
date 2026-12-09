# Flycademy 🪰

Two cartoon flies on a dark little campus, learning — by trial and error, right now, in the tab —
to run down a spider that turns and flees.

Each fly runs a different reinforcement-learning algorithm on the same body and the same 48-neuron brain. First to three catches wins the match. Click a fly (or its card) for its world: first-person eye view, reward curve, live spikes.

Everything runs in the browser. No server, no Python, no GPU, no build step.

---

## The race

- Each fly has its own 48-neuron spiking brain and its own 156-number readout.
- **Four years**: Freshman → Sophomore → Junior → Senior. The spider gets faster and hugs the rim
  harder each year.
- **The race**: first to **three catches** takes the match. The spider flees from the nearest fly, and if it is cornered for long enough it bolts for the rim and **escapes** � escapes are counted.
- A winner card drops over the tray, the Roll of Honour records it, and ten seconds later a new match starts on the same tray.\r\n- When a fly catches the spider, it eats it. Then a new one drops in.

## What you are watching

**The body.** A six-legged walker with anchored feet. Each stance foot is a spring the body is
pulled toward, so the gait is real mechanics, not a canned animation. Stride, frequency, splay and
per-leg phase are the controls.

**The brain.** 48 leaky integrate-and-fire neurons in three layers — 8 sensory, 32 local
interneurons, 8 descending — wired sparse and recurrent in the style of the *Drosophila*
connectome: Dale's law, local + long-range edges, tonic drive, one-step synaptic delay. The wiring
is fixed. What learns is a 156-number readout (14 inputs → 10 motor outputs, plus a 6-value gait
pattern).

**The loop.** Every generation: 12 mutated readouts walk four different starts, get a reward for
closing the gap and catching the spider, and the best direction is kept. This is evolution
strategies, a black-box reinforcement-learning method — the same try → check → adjust loop, with no
gradients and no dataset.

---

## What this is *not*

The real thing is the point of the projects this borrows from: the **MaleCNS** connectome —
166,700 neurons, 25.6 million synapses — and the **FlyWire** reconstruction of the female brain,
running as spiking models on CPU or in WebGPU. This is not that.

This is a **48-neuron, connectome-shaped** circuit: real LIF dynamics, real spiking, real recurrent
wiring, but small, synthetic, and selected to be legible in a browser. It is not a simulation of a
fly's nervous system, it makes no claim about insect experience, and the "learning" is a small
readout being fitted by search — not a biological plasticity rule.

If that is what you came for:

- [MaleCNS connectome](https://male-cns.janelia.org/) — CC BY 4.0
- [dotFly](https://github.com/kkokosa/dotFly) — whole connectome in C#, real time on a laptop
- [fly-api](https://github.com/dtch1997/fly-api) — train the connectome in a body
- [Fruit-Fly / FlyBrain Lab](https://github.com/tiredbooy/Fruit-Fly) — Three.js / WebGPU observatory
- [Xenova's browser simulation](https://huggingface.co/spaces/Xenova/fruit-fly-simulation)

---

## Run it

Any static server. ES modules will not load from `file://`.

```bash
python -m http.server 4173      # then open http://localhost:4173
# or
npx serve .
```

`vendor/` holds three.js r180 (MIT) and the fonts (Bricolage Grotesque, DM Sans, DM Mono — all OFL).

`?fresh=1` starts a clean school.

## Test the learner without a browser

```bash
node tools/bench.mjs 0 140      # year 0, 140 generations
node tools/bench.mjs 3 200      # the senior spider
```

It prints reward, catch rate and exam passes per generation, plus throughput. On a laptop this runs
at roughly **0.5–0.8 million simulation steps per second**; the browser worker is capped lower by
default so the page stays smooth.

## Files

```
index.html            shell
styles.css            the whole look: dark botanical, cream type, thin rules
src/walker.js         anchored-gait body + the fleeing spider
src/brain.js          48-neuron LIF circuit + learned readout (fixed wiring)
src/trainer.js        reward, rollouts, held-out exam, evolution strategies
src/worker.js         the always-on training loop and match logic
src/scene.js          Three.js campus, flies, spiders, camera, click picking
src/ui.js             strips, cards, sparklines, sheets, brain panel, toasts
src/app.js            fixed-step simulation, rendering, worker wiring, save/resume
tools/bench.mjs       headless trainer / benchmark
```

## Controls

- Click a fly or a card to open its world; `Esc`, the scrim, or **back to both** to leave.
- Drag to orbit, scroll to zoom inside the stage.
- Speed cycles **1× / 2× / 4× / max**. Pause freezes training, not rendering.
- Progress (both brains, match results) is saved to `localStorage`.

## Deploy

Static files, so anywhere:

```bash
npx surge . flycademy.surge.sh
# GitHub Pages: push, then Settings → Pages → deploy from main / root
```

## Licence

MIT for the code. three.js is MIT, the fonts are OFL. The flies are fictional; the spider had it
coming.
