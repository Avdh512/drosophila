# drosophila

One home for the fruit-fly lab: three projects, side by side, with their original git histories intact.

## Live

| Project | Play |
|---|---|
| Fly Academy | https://avdh512.github.io/drosophila/fly-lab/projects/fly-academy/ |
| Flycademy | https://avdh512.github.io/drosophila/flycademy/ |

## Contents

| Folder | Project |
|---|---|
| `fly-lab/` | Teaching a fruit fly mathematics: an RL fly with a linear → systems → quadratics curriculum and real MaleCNS data. |
| `flycademy/` | Four cartoon flies, four RL algorithms, one real MaleCNS subgraph. Vision-only retina, stereo eye cameras, four big trays. |
| `fruit-fly-torture/` | The cage notes: the experiment index, assets and licence. |

Each folder is a self-contained project root — start at `fly-lab/projects/fly-academy/index.html` or
`flycademy/index.html`.

## History

All three projects were merged in with `git subtree`, so every commit from the original repositories is still present and reachable here. Each import commit sits directly on top of that project's own timeline:

```bash
git log --oneline --graph
```

| Original repository | Merged into |
|---|---|
| `Avdh512/fly-lab` | `fly-lab/` |
| `Avdh512/fruit-fly-torture` | `fruit-fly-torture/` |
| `Avdh512/flycademy` | `flycademy/` |

Merged on 2026-12-09. The standalone repositories were retired after the merge; nothing was dropped — their full history lives in this repository.
