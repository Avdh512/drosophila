// flycore/flybody/trace.js — a tiny player for `flybody.trace/1` motion clips.
// The Python bridge (bridge.py) records the real MuJoCo model where flybody is
// installed; this file plays/interpolates the result in the browser or Node.
//
// Frame shape:
//   { t, pos:[x,y,z], quat:[w,x,y,z], joints:{name:value}, contacts:[...] }

export const TRACE_FORMAT = 'flybody.trace/1';

export function makeTrace({ frames, meta = {}, env = 'walk' }) {
  return {
    format: TRACE_FORMAT,
    env,
    createdAt: new Date().toISOString(),
    meta,
    duration: frames.length ? frames[frames.length - 1].t : 0,
    frames,
  };
}

export function validateTrace(trace) {
  if (!trace || trace.format !== TRACE_FORMAT) return { ok: false, error: 'not a flybody trace' };
  if (!Array.isArray(trace.frames) || trace.frames.length === 0) return { ok: false, error: 'no frames' };
  let last = -Infinity;
  for (const f of trace.frames) {
    if (!Number.isFinite(f.t)) return { ok: false, error: 'frame time is not finite' };
    if (f.t < last) return { ok: false, error: 'frames are not sorted by time' };
    if (!Array.isArray(f.pos) || f.pos.length !== 3) return { ok: false, error: 'frame has no pos[3]' };
    last = f.t;
  }
  return { ok: true, duration: last, frames: trace.frames.length };
}

function lerp(a, b, s) { return a + (b - a) * s; }

export function sampleTrace(trace, time) {
  const v = validateTrace(trace);
  if (!v.ok) throw new Error(v.error);
  const frames = trace.frames;
  if (time <= frames[0].t) return { ...frames[0], sampled: true };
  if (time >= frames[frames.length - 1].t) return { ...frames[frames.length - 1], sampled: true };
  // Binary search for speed on long clips.
  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= time) lo = mid; else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = b.t - a.t || 1;
  const s = Math.max(0, Math.min(1, (time - a.t) / span));
  const joints = {};
  for (const k of new Set([...Object.keys(a.joints || {}), ...Object.keys(b.joints || {})])) {
    const av = a.joints?.[k] ?? 0;
    const bv = b.joints?.[k] ?? 0;
    joints[k] = lerp(av, bv, s);
  }
  const quat = [0, 0, 0, 1];
  if (Array.isArray(a.quat) && Array.isArray(b.quat)) {
    for (let i = 0; i < 4; i++) quat[i] = lerp(a.quat[i], b.quat[i], s);
    const n = Math.hypot(...quat) || 1;
    for (let i = 0; i < 4; i++) quat[i] /= n;
  }
  return {
    t: lerp(a.t, b.t, s),
    pos: [lerp(a.pos[0], b.pos[0], s), lerp(a.pos[1], b.pos[1], s), lerp(a.pos[2], b.pos[2], s)],
    quat,
    joints,
    contacts: s < 0.5 ? (a.contacts || []) : (b.contacts || []),
    sampled: true,
  };
}

/** Convert a frame to the same small pose shape the renderers use. */
export function framePose(frame) {
  return {
    pos: frame.pos,
    yaw: quatYaw(frame.quat),
    pitch: quatPitch(frame.quat),
    roll: quatRoll(frame.quat),
    joints: frame.joints || {},
    contacts: frame.contacts || [],
  };
}

export function quatYaw(q) {
  if (!q) return 0;
  const [w, x, y, z] = q;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
}
export function quatPitch(q) {
  if (!q) return 0;
  const [w, x, y, z] = q;
  return Math.asin(Math.max(-1, Math.min(1, 2 * (w * x - y * z))));
}
export function quatRoll(q) {
  if (!q) return 0;
  const [w, x, y, z] = q;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
}
