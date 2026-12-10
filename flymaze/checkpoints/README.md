# Live checkpoints

This folder documents the checkpoint shape and keeps a tiny tracked sample.
Live `latest.ckpt`, `best.ckpt` and `gen_N.ckpt` files are written by the browser
to **IndexedDB** (atomic transactions) and by the Node test adapter to a temp
directory with temp-file + rename. They are not committed.

A production checkpoint envelope:

```json
{
  "format": "flymaze.ckpt",
  "version": 1,
  "name": "latest",
  "savedAt": "2026-12-10T…Z",
  "meta": {
    "generation": 3,
    "episode": 40,
    "reason": "generation",
    "mode": "rl",
    "fitness": 1522.96,
    "escapeTime": 86.6
  },
  "checksum": "faa90782",
  "payload": {
    "format": "flymaze.game/1",
    "mazeSeed": 1207,
    "cfg": { },
    "signature": "…",
    "state": {
      "generation": 3,
      "episodeCounter": 40,
      "rngState": 123456789,
      "danger": [ ],
      "history": [ ],
      "best": { },
      "bestEscape": { },
      "flies": [ ],
      "hubState": { "reached": true, "count": 4, "firstFly": 1 },
      "switches": [ ],
      "doorOpen": [ ]
    }
  }
}
```

The resume test (`flymaze/tests/smoke.test.mjs`) writes this envelope with the
Node `FileAdapter`, constructs a fresh manager (“restart”), loads `latest`,
verifies the checksum and compares the state to the saved state.

## Milestones

- `latest.ckpt` — overwritten every generation / autosave.
- `best.ckpt` — only when fitness or an escape record improves.
- `gen_N.ckpt` — permanent milestone for generation N.

Use **Files → checkpoints** in the UI to load any milestone, download it, or
delete it. “Reset to beginner” clears only `latest.ckpt`.
