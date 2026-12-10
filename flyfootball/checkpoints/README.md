# Checkpoints — the Hive League memory

The trainer writes one JSON envelope per checkpoint:

```json
{
  "format": "flyfootball.ckpt",
  "version": 1,
  "name": "latest",
  "savedAt": "2026-12-10T…",
  "meta": { "elo": 1234, "stage": 3, "iteration": 120, "note": "autosave" },
  "checksum": "fnv1a(payload)",
  "payload": {
    "agent": { "actor": {...}, "critic": {...}, "actorAdam": {...}, "criticAdam": {...} },
    "counter": { "iteration": 120, "episode": 900, "stage": 3, "season": 0 },
    "rng": { "train": 123456789 },
    "config": { ...full CONFIG... },
    "elo": { "ratings": {...}, "history": [...] },
    "pool": [ { "name": "milestone_iter100", "elo": 1210 } ],
    "best": { "score": 2.1, "iteration": 100, "elo": 1210 },
    "curve": { "iter": [...], "ret": [...], ... },
    "rewardWeights": { ... },
    "runDir": "flyfootball/runs/2026-…",
    "seed": 20261210
  }
}
```

## Files

| Name | Meaning |
|---|---|
| `latest.json` | newest autosave; auto-resume reads this |
| `best.json` | best evaluation score (win rate + goal difference + possession) |
| `resume.json` | written when a new process resumes |
| `bc-stageN.json` | optional behaviour-cloning warm start |
| `stageN_complete.json` | curriculum milestone |
| `seasonNN_end.json` | league season milestone |
| `milestone_iterN.json` | permanent training milestone |
| `sample-stage3.json` | compact tracked sample so a fresh clone has a policy |

`index.json` lists them for the Files panel. A checkpoint is written to a
temp file and renamed (atomic on the same filesystem), with a checksum over the
payload.

## Resume

```bash
node flyfootball/train.mjs                 # auto-resume latest
node flyfootball/train.mjs --fresh         # start over
node flyfootball/train.mjs --resume stage3_complete --stage 4
```

`tests/resume.test.mjs` trains one iteration, spawns a **fresh Node process**,
reloads `latest.json` and compares actor weights, critic weights, log-std, Adam
moments, counters and RNG state exactly.

Live checkpoints are gitignored; only the sample(s) and this README are tracked.
