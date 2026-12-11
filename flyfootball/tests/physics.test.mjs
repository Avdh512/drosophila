// flyfootball/tests/physics.test.mjs — validate the physical contract:
// bounce, rolling friction, spin, flight energy, take-off/land and rules.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, withOverrides } from '../config.js';
import { Ball } from '../src/core/ball.js';
import { Fly } from '../src/core/fly.js';
import { Pitch } from '../src/core/pitch.js';
import { FlyFootballMatch } from '../src/core/match.js';

const cfg = withOverrides(CONFIG, {});
const pitch = new Pitch(cfg.pitch);
const colliders = pitch.colliders();
const world = (rain = false) => ({
  gravity: cfg.physics.gravity, wind: { x: 0, z: 0 }, colliders,
  rain, rainFrictionScale: cfg.physics.rainFrictionScale,
});

function idle(n) { return Array.from({ length: n }, () => new Float32Array(9)); }

test('ball drop rebounds to 25–35% of the drop height', () => {
  const b = new Ball(cfg.physics.ball, pitch, 0, 0);
  b.pos.y = 4;
  b.vel.y = 0;
  const w = world();
  let bounced = false;
  let maxAfter = 0;
  for (let i = 0; i < 1500; i++) {
    b.step(1 / 120, w);
    if (b.vel.y > 0.2) bounced = true;
    if (bounced) maxAfter = Math.max(maxAfter, b.pos.y);
  }
  assert.ok(bounced, 'ball should bounce');
  assert.ok(maxAfter > 0.9, `rebound too low: ${maxAfter}`);
  assert.ok(maxAfter < 1.6, `rebound too high: ${maxAfter}`);
});

test('a 6 u/s roll stops in a plausible distance and loses spin', () => {
  const b = new Ball(cfg.physics.ball, pitch, 0, -40);
  b.vel.z = 6;
  const z0 = b.pos.z;
  const w = world();
  let steps = 0;
  while (steps++ < 3000 && Math.hypot(b.vel.x, b.vel.z) > 0.05) b.step(1 / 120, w);
  const dist = b.pos.z - z0;
  assert.ok(dist > 4 && dist < 16, `roll distance ${dist}`);
  assert.ok(Math.abs(b.vel.z) < 0.2);
});

test('rain lowers friction and lets the ball roll farther', () => {
  const dry = new Ball(cfg.physics.ball, pitch, 0, -40);
  const wet = new Ball(cfg.physics.ball, pitch, 0, -40);
  dry.vel.z = wet.vel.z = 6;
  for (let i = 0; i < 600; i++) { dry.step(1 / 120, world(false)); wet.step(1 / 120, world(true)); }
  assert.ok(wet.pos.z > dry.pos.z, 'wet ball should roll farther (lower friction)');
});

test('a full-power kick carries from the centre to the far half', () => {
  // Regression for the 12v12 0-0 bug: the old 6.4 u/s kick died after ~13 u,
  // so no shot could ever reach the goal from the middle of a 90 u pitch.
  const b = new Ball(cfg.physics.ball, pitch, 0, 0);
  const f = new Fly(cfg.physics.fly, cfg.physics.energy, pitch, { team: 0, index: 0, id: 0, role: 'FWD' });
  f.place(0, -0.5, 0);
  const ev = [];
  const w = world();
  f.step(Float32Array.from([0, 0, 0, 0, 0, 0, 0, 1, 0]), 1 / 120, w, b, 0, ev);
  assert.ok(ev.some((e) => e.type === 'kick'), 'full kick should fire');
  let steps = 0;
  while (steps++ < 2000 && Math.hypot(b.vel.x, b.vel.z) > 0.05) b.step(1 / 120, w);
  assert.ok(b.pos.z > 30, `kick carry too short: ${b.pos.z.toFixed(1)} u`);
});

test('walk-only model stays on the ground even when wing/mode are requested', () => {
  const f = new Fly(cfg.physics.fly, cfg.physics.energy, pitch, { team: 0, index: 0, id: 0, role: 'FWD' });
  f.place(0, 0, 0);
  const ev = [];
  const w = { gravity: cfg.physics.gravity, wind: { x: 0, z: 0 }, rain: false };
  for (let i = 0; i < 240; i++) f.step([0, 0, 0, 1, 0, 0, 1, 0, 1], 1 / 120, w, null, i / 120, ev);
  assert.equal(f.mode, 'walk');
  assert.ok(f.altitude < 0.01, `altitude ${f.altitude}`);
  assert.equal(ev.filter((e) => e.type === 'takeoff').length, 0);
  assert.equal(f.stats.flightTime, 0);
  assert.ok(f.gait > 0, 'six-leg gait phase advances');
});

test('walking accelerates, turns and recovers energy', () => {
  const f = new Fly(cfg.physics.fly, cfg.physics.energy, pitch, { team: 0, index: 0, id: 0, role: 'FWD' });
  f.place(0, 0, 0);
  f.energy = 0.4;
  const w = { gravity: cfg.physics.gravity, wind: { x: 0, z: 0 }, rain: false };
  for (let i = 0; i < 120; i++) f.step([1, 0, 0.4, 0, 0, 0, 0, 0, 0], 1 / 120, w, null, i / 120, []);
  assert.ok(f.pos.z > 0.5, `walked ${f.pos.z}`);
  assert.ok(Math.abs(f.yaw) > 0.1);
  assert.ok(f.energy > 0.4, 'walking should recover energy');
});

test('goal detection and score update', () => {
  const m = new FlyFootballMatch(cfg, { teamSize: 3, opponents: 3, seed: 7, halfSeconds: 30 });
  m.freeze = 0;
  m.state = 'play';
  const z = cfg.pitch.length / 2 - 2;
  m.ball.reset(0, z);
  m.ball.vel.z = 12;
  m.prevBallZ = z;
  for (let i = 0; i < 20 && m.score[0] === 0; i++) m.step(idle(m.flies.length));
  assert.deepEqual(m.score, [1, 0]);
  assert.ok(m.events.some((e) => e.type === 'goal'));
});

test('out of play becomes a throw-in and restarts frozen', () => {
  const m = new FlyFootballMatch(cfg, { teamSize: 3, opponents: 3, seed: 3, halfSeconds: 30 });
  m.freeze = 0;
  m.state = 'play';
  m.ball.reset(cfg.pitch.width / 2 + 8, 0);
  m.ball.lastTouch = { team: 0, agent: 0, time: 0, kind: 'kick', travel: 0 };
  m.prevBallZ = 0;
  m.step(idle(m.flies.length));
  assert.equal(m.state, 'throwin');
  assert.ok(m.freeze > 0);
  assert.ok(Math.abs(m.ball.pos.x) <= cfg.pitch.width / 2);
});

test('identical seeds and actions are deterministic', () => {
  const a = new FlyFootballMatch(cfg, { teamSize: 3, opponents: 3, seed: 99, halfSeconds: 30 });
  const b = new FlyFootballMatch(cfg, { teamSize: 3, opponents: 3, seed: 99, halfSeconds: 30 });
  const acts = Array.from({ length: a.flies.length }, (_, i) =>
    Float32Array.from({ length: 9 }, (_, k) => ((i * 7 + k * 13) % 10) / 10 - 0.5));
  for (let i = 0; i < 60; i++) { a.step(acts); b.step(acts); }
  assert.deepEqual(a.score, b.score);
  assert.equal(a.ball.pos.x.toFixed(6), b.ball.pos.x.toFixed(6));
  assert.equal(a.ball.pos.z.toFixed(6), b.ball.pos.z.toFixed(6));
  for (let i = 0; i < a.flies.length; i++) {
    assert.equal(a.flies[i].pos.x.toFixed(5), b.flies[i].pos.x.toFixed(5));
  }
});
