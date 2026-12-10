// flyfootball/src/core/vec.js — tiny allocation-light vector helpers.
// Pure maths, importable from Node and the browser.

export const V = (x = 0, y = 0, z = 0) => ({ x, y, z });

export function set(v, x, y, z) {
  v.x = x; v.y = y; v.z = z; return v;
}
export function copy(v, o) {
  o.x = v.x; o.y = v.y; o.z = v.z; return o;
}
export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}
export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
export function scale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}
export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
export function len(a) {
  return Math.hypot(a.x, a.y, a.z);
}
export function len2(a) {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}
export function norm(a) {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}
export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
export function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
export function wrapPi(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}
export function forwardFrom(yaw, pitch = 0) {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}
export function rightFrom(yaw) {
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
}
export function flatForward(yaw) {
  return { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
}
/** World vector -> [right, up, forward] body frame. */
export function localize(v, yaw, out = [0, 0, 0]) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out[0] = v.x * c - v.z * s; // right
  out[1] = v.y;
  out[2] = v.x * s + v.z * c; // forward
  return out;
}
export function gaussian(rng) {
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}
