# Sample recordings

Small, tracked examples. Live game output goes to `../songs/` and is ignored.

- `../songs/song_0002_2675622180.wav` — 33 s, a stage-7 original (“Warm Antenna Lullaby”)
- `../songs/song_0002_2675622180.mid` — the same song as MIDI
- `../songs/song_0002_2675622180.json` — sheet, tracks, chords, seed and metadata
- `../../checkpoints/sample-stage7.ckpt` — a complete stage-7 checkpoint (load it from Files)
- `../../logs/sample-learning.png` — the stage-7 learning curve
- `../../runs/sample-run/` — reproducible run config + environment

You can load the sample checkpoint from **Files → Checkpoints → load**. The app
writes future sessions next to these files when `node server.mjs` is used.
