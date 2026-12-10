# Flycolony checkpoints

Written by the browser (via `server.mjs`) and by `tools/train.mjs`. Each `.json`
file is a `flycolony.ckpt` envelope: format, version, name, timestamp, meta,
FNV-1a checksum and the payload.

| file | what it is |
|---|---|
| `latest.json` | most recent state, auto-resumed at startup |
| `best.json` | highest colony score seen |
| `gen_XXXX.json` | permanent milestone at a generation boundary (PBT / hall of champions) |
| `stage_N_start.json` / `stage_N_final.json` | curriculum-stage boundaries |
| `sample-colony.json` | **committed sample** — stage 3 policy, generation 3, ~53 flies, 3 techs |
| `_*.json` | scratch files (ignored) |

Each payload contains:

- seed, stage, sim time, generation, decisions, config,
- full world state (pheromone/food/alarm fields, material grid, fruit, RNG),
- every living fly (position, energy, health, age, traits, role, behaviour EMA,
  genome inheritance, pending decision),
- colonies (stock, structures, tech, research points, policy delta, coordinator
  trace), brood, predators, events, stats, hall of champions,
- the shared PPO policy with Adam state and the coordinator with Adam state.

Writes are atomic: the store writes `<name>.json.tmp` and renames it. Loading
verifies the checksum and refuses anything that is not a `flycolony.ckpt` file.

```bash
node flycolony/tools/train.mjs --fresh          # ignores checkpoints
node flycolony/tools/train.mjs                  # resumes latest
node flycolony/tools/train.mjs --resume best    # loads a specific one
```

Tests: `node flycolony/tools/test-persistence.mjs` saves, restarts a child
process, resumes and compares the full state hash before/after 40 ticks.
