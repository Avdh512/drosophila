# MaleCNS v1.0

The real connectome behind the "Brain" card.

**Source:** [flyem-male-cns](https://storage.googleapis.com/flyem-male-cns/v1.0/connectome-data/flat-connectome/)
v1.0, min confidence 0.5, CC-BY. Official download page:
<https://male-cns.janelia.org/download/>.

## What is in this folder

| File | Size | What it is |
|---|---|---|
| `source-manifest.json` | 1 KB | Official URLs, SHA-256 hashes, record layout |
| `stats.json` | 1 KB | Counts, superclass histogram, coordinate bounds |
| `neurons.bin` | 1.5 MB | 139,659 soma positions + superclass, packed |

`neurons.bin` layout, little-endian, 13 bytes per record:

```
uint32  bodyId
uint8   superclass index          (see stats.json → superclasses)
uint16  x                         (0..65535, mapped into stats.json → bounds)
uint16  y
uint16  z
```

The browser does not read this file — `projects/fly-academy/brain-data.js` carries a
23,277-point base64 sample of the same records, because `fetch()` of local files is
blocked when the page is opened from disk.

## The numbers

| Quantity | Count |
|---|---|
| Annotated rows | 211,577 |
| Valid bodies (non-empty superclass, not `tbc`) | **166,606** |
| Bodies with a soma position | 139,659 |
| Retained directed edges | **25,574,615** |

## About the 70–80 MB figure

The raw weighted edge table is **1.05 GB** (1,051,241,946 bytes), not 70–80 MB.
A packed `uint32 pre + uint32 post` edge list of all 25.57M edges is ~205 MB raw,
which gzips to **92,087,367 bytes (92 MB)** — that is where the 70–80 MB figure
comes from. Built and verified locally; it is not checked in.

Built output (verified):

```
sha256 ok
valid bodies: 166606
columns: ['body_pre', 'body_post', 'weight']
edges written: 25574615 -> edges.bin.gz  92087367 bytes
```

Download it with:

```bash
curl -o weights.feather \
  https://storage.googleapis.com/flyem-male-cns/v1.0/connectome-data/flat-connectome/connectome-weights-male-cns-v1.0-minconf-0.5.feather
```

`projects/fly-academy/build_edges.py` converts it into `edges.bin.gz` when present.
