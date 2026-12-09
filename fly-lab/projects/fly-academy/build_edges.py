"""
Build a compact edge list from the MaleCNS v1.0 weighted connectome.

    python build_edges.py weights.feather

Verifies the SHA-256, writes ../../data/malecns/v1.0/edges.bin.gz
(uint32 pre | uint32 post) and refreshes stats.json with the edge count.

Requires: pyarrow  (pip install pyarrow)
"""
import gzip
import hashlib
import json
import os
import struct
import sys

import pyarrow.feather as feather

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(HERE, "..", "..", "data", "malecns", "v1.0"))
ANN = os.path.join(OUT_DIR, "annotations.feather")

EXPECTED_SHA = "e35da783d1c686b2b58b3b87cd6a403ae43bfcfba8bff28e08ef752c1a56afc1"


def sha256(path, chunk=8 << 20):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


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

    print("hashing", path, "...")
    digest = sha256(path)
    if digest != EXPECTED_SHA:
        print("!! SHA-256 mismatch")
        print("   expected", EXPECTED_SHA)
        print("   got     ", digest)
        print("   the download is incomplete or corrupt — resume it before building")
        return 2
    print("sha256 ok")

    keep = valid_bodies()
    print("valid bodies:", len(keep))

    t = feather.read_table(path).to_pydict()
    print("columns:", list(t.keys()))

    pre_key = next(k for k in t if k.lower() in ("body_pre", "pre", "presynaptic"))
    post_key = next(k for k in t if k.lower() in ("body_post", "post", "postsynaptic"))

    n = 0
    out = os.path.join(OUT_DIR, "edges.bin.gz")
    with gzip.open(out, "wb", compresslevel=6) as f:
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

    print("edges written:", n, "->", out, os.path.getsize(out), "bytes")

    stats_path = os.path.join(OUT_DIR, "stats.json")
    stats = json.load(open(stats_path))
    stats["edges"] = n
    json.dump(stats, open(stats_path, "w"), indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
