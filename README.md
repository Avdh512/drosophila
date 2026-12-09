# drosophila

One home for the fruit-fly lab: two projects, side by side, with their original git histories intact.

## Live

| Project | Play |
|---|---|
| Fly Academy | https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/ |
| Flycademy | https://avdh512.github.io/drosophila/fruit-fly-torture/flycademy/ |

## Contents

| Folder | Project |
|---|---|
| `fly-lab/` | Teaching a fruit fly mathematics: an RL fly with a linear → systems → quadratics curriculum and real MaleCNS data. |
| `fruit-fly-torture/` | Small, slightly mean experiments on tiny artificial animals. Experiment 01: four flies, four RL algorithms, one spider. |

Each folder is a self-contained project root — start at `fly-lab/projects/fly-academy/index.html` or
`fruit-fly-torture/flycademy/index.html`.

## History

Both projects were merged in with `git subtree`, so every commit from the original repositories is still present and reachable here. Each import commit sits directly on top of that project's own timeline:

```bash
git log --oneline --graph
```

| Original repository | Merged into |
|---|---|
| `Avdh512/fly-lab` | `fly-lab/` |
| `Avdh512/fruit-fly-torture` | `fruit-fly-torture/` |

Merged on 2026-12-09. The standalone repositories were retired after the merge; nothing was dropped — their full history lives in this repository.
