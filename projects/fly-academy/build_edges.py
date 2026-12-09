"""
Build a compact edge list from the MaleCNS v1.0 weighted connectome.

    python build_edges.py weights.feather

Writes ../../data/malecns/v1.0/edges.bin.gz  (uint32 pre | uint32 post)
and refreshes stats.json with the observed edge count.

Requires: pyarrow  (pip install pyarrow)
"""
import gzip
import json
import os
import struct
import sys

import pyarrow.feather as feather

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(HERE, "..", "..", "data", "malecns", "v1.0"))
ANN = os.path.join(OUT_DIR, "annotations.feather")


def valid_bodies():
    t = feather.read_table(ANN, columns=["bodyId", "superclass"]).to_pydict()
    keep = set()
    for body, sc in zip(t["bodyId"], t["superclass"]):
        if sc is None or "tbc" in sc.lower():
            continue
        keep.add(body)
    return keep


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    path = sys.argv[1]
    keep = valid_bodies()
    print("valid bodies:", len(keep))

    t = feather.read_table(path).to_pydict()
    print("columns:", list(t.keys()))

    pre_key = next(k for k in t if k.lower() in ("body_pre", "pre", "presynaptic"))
    post_key = next(k for k in t if k.lower() in ("body_post", "post", "postsynaptic"))

    n = 0
    with gzip.open(os.path.join(OUT_DIR, "edges.bin.gz"), "wb", compresslevel=6) as f:
        buf = bytearray()
        for a, b in zip(t[pre_key], t[post_key]):
            if a not in keep or b not in keep:
                continue
            buf += struct.pack("<II", a, b)
            n += 1
            if len(buf) > 8 << 20:
                f.write(buf)
                buf.clear()
        f.write(buf)

    print("edges written:", n)

    stats_path = os.path.join(OUT_DIR, "stats.json")
    stats = json.load(open(stats_path))
    stats["edges"] = n
    json.dump(stats, open(stats_path, "w"), indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
