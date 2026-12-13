"""
Degree analysis of the packed MaleCNS edge list.

    python analyze_edges.py

Reads  ../../data/malecns/v1.0/edges.bin.gz   (uint32 pre | uint32 post)
Writes ../../data/malecns/v1.0/hubs.json      (top neurons by degree)
and prints a summary.

Requires: pyarrow (for the annotation labels)
"""
import gzip
import json
import os
import struct
from collections import Counter

import pyarrow.feather as feather

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(HERE, "..", "..", "data", "malecns", "v1.0"))
EDGES = os.path.join(OUT_DIR, "edges.bin.gz")
ANN = os.path.join(OUT_DIR, "annotations.feather")


def labels():
    t = feather.read_table(ANN, columns=["bodyId", "type", "superclass", "class"]).to_pydict()
    out = {}
    for i, b in enumerate(t["bodyId"]):
        out[b] = {
            "type": t["type"][i],
            "superclass": t["superclass"][i],
            "class": t["class"][i],
        }
    return out


def main():
    if not os.path.exists(EDGES):
        print("run build_edges.py first — no edges.bin.gz")
        return 1

    out_deg = Counter()
    in_deg = Counter()
    n = 0
    batch = 1 << 20

    with gzip.open(EDGES, "rb") as f:
        while True:
            chunk = f.read(batch)
            if not chunk:
                break
            for i in range(0, len(chunk), 8):
                pre, post = struct.unpack_from("<II", chunk, i)
                out_deg[pre] += 1
                in_deg[post] += 1
                n += 1

    print("edges:", n)
    print("unique pre:", len(out_deg), "unique post:", len(in_deg))

    lab = labels()
    top = sorted(set(out_deg) | set(in_deg), key=lambda b: out_deg[b] + in_deg[b], reverse=True)[:40]

    hubs = []
    for b in top:
        L = lab.get(b, {})
        hubs.append({
            "bodyId": b,
            "in": in_deg[b],
            "out": out_deg[b],
            "type": L.get("type"),
            "superclass": L.get("superclass"),
            "class": L.get("class"),
        })

    stats = {
        "edges": n,
        "preSynapticNeurons": len(out_deg),
        "postSynapticNeurons": len(in_deg),
        "maxOut": max(out_deg.values()),
        "maxIn": max(in_deg.values()),
        "top": hubs,
    }
    json.dump(stats, open(os.path.join(OUT_DIR, "hubs.json"), "w"), indent=1)

    print("top 5 by degree:")
    for h in hubs[:5]:
        print(f"  {h['bodyId']:>8}  in {h['in']:>7}  out {h['out']:>7}  {h['type']}  ({h['superclass']})")

    # browser payload
    browser = {
        "edges": n,
        "top": hubs[:12],
    }
    with open(os.path.join(HERE, "brain-hubs.js"), "w") as f:
        f.write("window.FLY_HUBS=" + json.dumps(browser) + ";\n")
    print("wrote hubs.json and brain-hubs.js")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
