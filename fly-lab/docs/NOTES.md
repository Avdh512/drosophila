# Notes

Working notes for the lab. Keep these short.

## Open questions

- **Curriculum pacing.** Currently ~110 generations per level at 3 gen/s ≈ 40 s
  per level. Should a level take longer? The gate is `bestReward > 0.85`.
- **Memory.** `S.memory` is a list of level keys, not weights. The actual memory
  is the policy vector — but it resets between levels. Do we want transfer
  (freeze part of the policy) or a clean slate?
- **Ask mode.** Works, but the answer is the policy's output while the "working"
  is the formula. That mismatch is honest, but should the caption say so?
- **Plot.** Linear and systems plots are new; check them at extreme coefficients.

## Known issues

- The fly's answer is approximate (±0.2 typical). Tolerance for a "correct" mark
  is 0.45.
- Negative discriminants: she still writes two numbers.
- The panel scrolls on short windows (< 760 px tall).

## Ideas for the next experiment

- 3×3 systems (needs a bigger input encoding).
- A "forgetting" mechanic: if she is idle, decay sigma and force relearning.
- A second fly competing on the same curriculum, shared scoreboard.
- Export the policy to JSON and re-import it, so memory survives a refresh.
