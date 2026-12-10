#!/usr/bin/env python3
"""flycore/flybody/bridge.py — optional real-flybody motion recorder.

TuragaLab/flybody is a MuJoCo model (Python 3.10 + mujoco + dm_control), so it
cannot run inside this no-build browser repo. Where it *is* installed, this
script runs one of its environments and writes a `flybody.trace/1` clip that
the browser/Node player (`trace.js`) can play, or that a module can use as a
motion reference.

Install (separate environment; not required by the lab):

    conda create -n flybody -c conda-forge python=3.10
    conda activate flybody
    pip install "flybody @ git+https://github.com/TuragaLab/flybody.git"

Then:

    python flycore/flybody/bridge.py --env walk --seconds 2 --out flybody-walk.json

If flybody is missing, the script prints these instructions and exits 2. It
never pretends random actions are a learned gait: the trace metadata records
`controller: "random"` unless you pass `--policy`.

Licence: flybody is Apache-2.0. No flybody code or mesh is vendored here.
"""

import argparse
import json
import sys
import time


def fail(msg: str, code: int = 2):
    print(f"[flybody bridge] {msg}", file=sys.stderr)
    return code


def main() -> int:
    ap = argparse.ArgumentParser(description="Record a flybody MuJoCo rollout to a trace JSON.")
    ap.add_argument("--env", choices=["walk", "flight", "vision"], default="walk")
    ap.add_argument("--seconds", type=float, default=2.0)
    ap.add_argument("--fps", type=float, default=50.0)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--controller", choices=["zero", "random", "policy"], default="zero")
    ap.add_argument("--policy", help="optional callable file exporting policy(obs) -> action")
    ap.add_argument("--out", default="flybody-trace.json")
    args = ap.parse_args()

    try:
        import numpy as np
        from flybody.fly_envs import walk_imitation, flight_imitation, vision_guided_flight
    except Exception as err:  # noqa: BLE001
        print("[flybody bridge] flybody/MuJoCo is not installed in this Python.", file=sys.stderr)
        print(f"  ({type(err).__name__}: {err})", file=sys.stderr)
        print("  python 3.10 + `pip install \"flybody @ git+https://github.com/TuragaLab/flybody.git\"`", file=sys.stderr)
        print("  The lab's JS gait (flycore/flybody/motion.js) remains the default.", file=sys.stderr)
        return 2

    if args.env == "walk":
        env = walk_imitation()
    elif args.env == "flight":
        env = flight_imitation()
    else:
        env = vision_guided_flight()

    rng = np.random.default_rng(args.seed)
    policy = None
    if args.controller == "policy":
        if not args.policy:
            return fail("--controller policy requires --policy file.py")
        import importlib.util
        spec = importlib.util.spec_from_file_location("flybody_policy", args.policy)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        policy = mod.policy

    spec = env.action_spec()
    control_dt = float(getattr(env, "control_timestep", lambda: 1.0 / args.fps)())
    steps = max(1, int(args.seconds / max(1e-6, control_dt)))
    ts = env.reset()
    frames = []
    t0 = time.time()
    physics = env.physics

    def body_pos():
        for name in ("thorax", "body", "head"):
            try:
                return [float(v) for v in physics.named.data.xpos[name]]
            except Exception:
                continue
        return [float(v) for v in physics.data.qpos[:3]]

    def body_quat():
        for name in ("thorax", "body", "head"):
            try:
                return [float(v) for v in physics.named.data.xquat[name]]
            except Exception:
                continue
        return [1.0, 0.0, 0.0, 0.0]

    joint_names = []
    try:
        joint_names = [str(n) for n in physics.named.data.qpos.axes.row.names]
    except Exception:
        joint_names = []

    for i in range(steps):
        if policy is not None:
            action = policy(ts.observation)
        elif args.controller == "random":
            action = rng.normal(0, 0.2, size=spec.shape)
        else:
            action = np.zeros(spec.shape)
        ts = env.step(action)
        physics = env.physics
        joints = {}
        for name in joint_names:
            try:
                joints[name] = round(float(physics.named.data.qpos[name][0]), 5)
            except Exception:
                pass
        ncon = int(getattr(physics.data, "ncon", 0))
        contacts = []
        for c in range(min(ncon, 24)):
            try:
                contacts.append(int(physics.data.contact[c].geom1))
            except Exception:
                break
        frames.append({
            "t": round(i * control_dt, 5),
            "pos": [round(v, 5) for v in body_pos()],
            "quat": [round(v, 5) for v in body_quat()],
            "joints": joints,
            "contacts": contacts,
        })

    trace = {
        "format": "flybody.trace/1",
        "env": args.env,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "duration": frames[-1]["t"] if frames else 0,
        "meta": {
            "source": "TuragaLab/flybody",
            "controller": args.controller,
            "seed": args.seed,
            "fps": round(1.0 / max(1e-6, control_dt), 3),
            "steps": steps,
            "seconds": args.seconds,
            "wallSeconds": round(time.time() - t0, 2),
            "warning": "random/zero actions are not a learned gait" if args.controller != "policy" else None,
        },
        "frames": frames,
    }
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(trace, fh)
    print(f"[flybody bridge] wrote {args.out} ({len(frames)} frames, {trace['duration']:.2f}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
