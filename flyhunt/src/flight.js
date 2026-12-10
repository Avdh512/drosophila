// FLYHUNT — flight dynamics + the two pilots.
// Flight is arcade-real: thrust along the body axis, banked turns, saccades,
// stamina, wind, landing and feeding. The auto-pilot sees only the 4×4 retina,
// smell gradient and memory (never a hidden world-space bearing for steering).

import * as THREE from 'three';
import { FLY, FLIGHT, STAMINA, ROOM } from '../config.js';
import { clamp, wrapPi } from './rng.js';
import { policyAct } from './policy.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

export class Flight {
  constructor(start = FLY.start) {
    this.start = V(start.x, start.y, start.z);
    this.reset();
  }

  reset() {
    this.pos = this.start.clone();
    this.prev = this.pos.clone();
    this.vel = V(0, 0, 0);
    this.yaw = Math.PI * 0.5;
    this.pitch = 0;
    this.roll = 0;
    this.yawRate = 0;
    this.pitchRate = 0;
    this.speed = FLY.cruiseSpeed;
    this.stamina = STAMINA.start;
    this.landed = false;
    this.landOn = null;
    this.stun = 0;
    this.slow = 1;
    this.hitFlash = 0;
    this.wingDamage = 1;
    this.blind = 0;
    this.boost = false;
    this.energy = 1;
    this.distance = 0;
    this.maxSpeed = 0;
    this.turnRate = 0;
    this.t = 0;
    this.lastHit = 0;
    this.bob = 0;
    this.landTimer = 0;
    this.landTarget = null;
    this.feeding = 0;
    this.landedName = '';
  }

  get forward() {
    const cp = Math.cos(this.pitch);
    return V(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  get right() {
    return V(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  get up() {
    const f = this.forward;
    const r = this.right;
    return new THREE.Vector3().crossVectors(r, f).normalize().multiplyScalar(-1);
  }

  get quaternion() {
    const q = new THREE.Quaternion();
    q.setFromEuler(new THREE.Euler(-this.pitch, this.yaw, this.roll, 'YXZ'));
    return q;
  }

  step(dt, control, world, t) {
    this.t += dt;
    this.prev.copy(this.pos);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3);
    this.stun = Math.max(0, this.stun - dt);
    this.slow = 1;
    this.feeding = Math.max(0, this.feeding - dt);
    this.boost = !!control.boost;

    if (this.landed) {
      this.speed = 0;
      this.vel.set(0, 0, 0);
      const perch = this.landOn;
      if (perch) {
        this.pos.copy(perch.pos).add(V(0, 0.28, 0));
        this.pos.y += Math.sin(t * 2.1) * 0.012;
      }
      this.landTimer += dt;
      this.stamina = Math.min(FLY.staminaMax, this.stamina + STAMINA.feedPerSecond * dt);
      this.feeding = Math.min(1, this.feeding + dt * 2);
      this.roll *= 1 - Math.min(1, dt * 6);
      this.pitch *= 1 - Math.min(1, dt * 3);
      // leave the fruit after a short feed, or immediately on player throttle
      if (control.thrust > 0.35 || this.stamina > STAMINA.lowLeave + 18 || this.landTimer > 3.4) {
        this.takeOff();
      }
      this.integrateVisual(dt);
      return;
    }

    const stunned = this.stun > 0 ? 0.18 : 1;
    const staminaFactor = this.stamina <= 0 ? 0.55 : 1;
    const wingFactor = this.wingDamage;
    const yawInput = clamp(control.yaw, -1, 1) * stunned;
    const pitchInput = clamp(control.pitch, -1, 1) * stunned;
    const thrustInput = clamp(control.thrust, -1, 1);
    const rollInput = clamp(control.roll || 0, -1, 1);

    // body rates
    const yawTarget = yawInput * FLY.yawRate;
    const pitchTarget = pitchInput * FLY.pitchRate;
    this.yawRate += (yawTarget - this.yawRate) * Math.min(1, dt * 12);
    this.pitchRate += (pitchTarget - this.pitchRate) * Math.min(1, dt * 10);
    this.yaw += this.yawRate * dt;
    this.pitch += this.pitchRate * dt;
    this.pitch = clamp(this.pitch, -FLIGHT.pitchClamp, FLIGHT.pitchClamp);
    this.yaw = wrapPi(this.yaw);
    const strafeInput = clamp(control.strafe || 0, -1, 1);
    const rollTarget = clamp(-this.yawRate * 0.33 + rollInput * 0.55 - strafeInput * 0.32, -0.95, 0.95);
    this.roll += (rollTarget - this.roll) * Math.min(1, dt * 7);

    // speed / thrust
    const boost = this.boost && this.stamina > 4;
    const cruise = (boost ? FLY.boostSpeed : FLY.cruiseSpeed) * staminaFactor * wingFactor;
    let targetSpeed = cruise * (0.35 + 0.65 * clamp(thrustInput, 0, 1));
    if (thrustInput < 0) targetSpeed = FLY.minSpeed * 0.6;
    if (boost) targetSpeed *= 1.08;
    const accel = FLY.accel * (0.6 + 0.4 * wingFactor);
    const fwd = this.forward;
    const right = this.right;
    // W/S = forward/back, A/D = strafe left/right
    const desired = fwd.multiplyScalar(targetSpeed).addScaledVector(right, strafeInput * 4.8 * wingFactor);
    this.vel.lerp(desired, Math.min(1, dt * (accel / Math.max(2, targetSpeed))));

    // wind
    const w = world.windAccel();
    this.vel.addScaledVector(w, dt * 0.55);

    // gravity-ish sink when slow / stalled
    if (this.speed < FLY.minSpeed) this.vel.y -= 1.2 * dt;

    const sp = this.vel.length();
    if (sp > FLY.maxSpeed * (0.7 + 0.3 * wingFactor)) this.vel.multiplyScalar((FLY.maxSpeed * (0.7 + 0.3 * wingFactor)) / sp);
    this.pos.addScaledVector(this.vel, dt);
    this.speed = this.vel.length();
    this.distance += this.prev.distanceTo(this.pos);
    this.maxSpeed = Math.max(this.maxSpeed, this.speed);
    this.turnRate = Math.abs(this.yawRate);

    // bounds
    const pad = FLIGHT.boundsPad;
    let bounced = false;
    if (this.pos.x > ROOM.halfW - pad) {
      this.pos.x = ROOM.halfW - pad;
      if (this.vel.x > 0) this.vel.x *= -0.35;
      bounced = true;
    }
    if (this.pos.x < -ROOM.halfW + pad) {
      this.pos.x = -ROOM.halfW + pad;
      if (this.vel.x < 0) this.vel.x *= -0.35;
      bounced = true;
    }
    if (this.pos.z > ROOM.halfD - pad) {
      this.pos.z = ROOM.halfD - pad;
      if (this.vel.z > 0) this.vel.z *= -0.35;
      bounced = true;
    }
    if (this.pos.z < -ROOM.halfD + pad) {
      this.pos.z = -ROOM.halfD + pad;
      if (this.vel.z < 0) this.vel.z *= -0.35;
      bounced = true;
    }
    if (this.pos.y > ROOM.h - FLIGHT.ceilingPad) {
      this.pos.y = ROOM.h - FLIGHT.ceilingPad;
      if (this.vel.y > 0) this.vel.y *= -0.25;
      bounced = true;
    }
    if (this.pos.y < FLIGHT.floorPad) {
      this.pos.y = FLIGHT.floorPad;
      if (this.vel.y < 0) this.vel.y *= -0.25;
      bounced = true;
    }
    if (bounced && this.speed > 6 && this.hitFlash < 0.1) {
      this.hitFlash = 0.5;
      this.stamina = Math.max(0, this.stamina - 1.2);
    }

    // solid props: fruit spheres, crates and the counter
    if (world.resolveCollisions?.(this.pos, 0.46, this.vel)) {
      this.speed = this.vel.length();
      if (this.speed > 7) this.hitFlash = Math.max(this.hitFlash, 0.25);
    }

    // stamina
    // no fruit-landing: stamina recovers gradually in normal flight and drains
    // hard only while boosting, so the fly never has to perch on a fruit ball.
    const drain = this.boost ? FLY.staminaBoostDrain : Math.max(0.2, 1.4 - this.speed * 0.14);
    this.stamina = clamp(this.stamina - drain * dt, 0, FLY.staminaMax);
    this.energy = this.stamina / FLY.staminaMax;
    this.bob += dt;
  }

  integrateVisual(dt) {
    this.speed = 0;
    this.energy = this.stamina / FLY.staminaMax;
  }

  takeOff() {
    if (!this.landed) return;
    this.landed = false;
    this.landOn = null;
    this.landedName = '';
    this.landTimer = 0;
    this.vel.copy(this.forward).multiplyScalar(2.5);
    this.pitch = 0.15;
  }

  land(food) {
    if (this.landed) return;
    this.landed = true;
    this.landOn = food;
    this.landedName = food?.name || 'fruit';
    this.landTimer = 0;
    this.vel.set(0, 0, 0);
    this.pos.copy(food.pos).add(V(0, 0.28, 0));
    this.pitch = 0;
    this.roll = 0;
    this.feeding = 0;
  }

  hit(effect) {
    if (effect.damage) {
      this.stamina = Math.max(0, this.stamina - effect.damage);
      this.hitFlash = 1;
      this.stun = Math.max(this.stun, effect.damage > 20 ? 0.45 : 0.2);
    }
    if (effect.knock) {
      const dir = effect.dir ? effect.dir.clone() : V(0, 1, 0);
      this.vel.addScaledVector(dir, effect.knock);
      this.vel.y += 1.8;
    }
    if (effect.slow) this.slow = Math.min(this.slow, effect.slow);
  }
}

// ------------------------------------------------------------------ player ---

export class Player {
  constructor() {
    this.keys = new Set();
    this.mouseYaw = 0;
    this.mousePitch = 0;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.enabled = false;
  }

  attach(canvas) {
    this.canvas = canvas;
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.mouseYaw = clamp(this.mouseYaw + dx * 0.004, -1, 1);
      this.mousePitch = clamp(this.mousePitch - dy * 0.004, -1, 1);
    });
    const end = () => {
      this.dragging = false;
      this.mouseYaw *= 0.0;
      this.mousePitch *= 0.0;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  update(dt) {
    if (!this.enabled) return { thrust: 0, strafe: 0, yaw: 0, pitch: 0, roll: 0, boost: false };
    const k = this.keys;
    let yaw = 0;
    let pitch = 0;
    let roll = 0;
    let strafe = 0;
    // A/D move the fly left/right; W/S move forward/back.
    if (k.has('KeyA')) strafe -= 1;
    if (k.has('KeyD')) strafe += 1;
    if (k.has('ArrowLeft')) yaw -= 1;
    if (k.has('ArrowRight')) yaw += 1;
    if (k.has('ArrowUp')) pitch += 1;
    if (k.has('ArrowDown')) pitch -= 1;
    if (k.has('KeyQ')) roll -= 1;
    if (k.has('KeyE')) roll += 1;
    yaw += this.mouseYaw;
    pitch += this.mousePitch;
    const thrust = k.has('KeyW') ? 1 : k.has('KeyS') ? -0.75 : 0.35;
    return {
      thrust,
      strafe: clamp(strafe, -1, 1),
      yaw: clamp(yaw, -1, 1),
      pitch: clamp(pitch, -1, 1),
      roll,
      boost: k.has('ShiftLeft') || k.has('ShiftRight') || k.has('Space'),
    };
  }
}

// ------------------------------------------------------------------- auto ---

export class AutoPilot {
  constructor(world, vision) {
    this.world = world;
    this.vision = vision;
    this.mode = 'patrol';
    this.decision = 'launch';
    this.lastSeen = new Map();
    this.memoryAge = 0;
    this.memoryTarget = null;
    this.policyWeight = 0.0;
    this.params = null;
    this.saccade = 0;
    this.saccadeDir = 0;
    this.stuck = 0;
    this.lastPos = new THREE.Vector3();
    this.targetBug = null;
    this.targetInfo = null;
    this.avoid = new THREE.Vector3();
    this.patrol = null;
    this.patrolTimer = 0;
    this.fear = 0;
    this.t = 0;
  }

  setPolicy(params, weight = 0.35) {
    this.params = params;
    this.policyWeight = weight;
  }

  reset() {
    this.lastSeen.clear();
    this.mode = 'patrol';
    this.decision = 'launch';
    this.memoryTarget = null;
    this.targetBug = null;
    this.patrol = null;
    this.patrolTimer = 0;
    this.fear = 0;
  }

  visibleToFly(flight, p) {
    const f = flight.forward;
    const d = p.clone().sub(flight.pos);
    const dist = d.length();
    if (dist < 0.02) return false;
    d.multiplyScalar(1 / dist);
    const dot = f.dot(d);
    if (dot < 0.18) return false;
    // crude occlusion by walls only; the room is open
    return true;
  }

  pickBug(flight, bugs) {
    let best = null;
    let bestScore = Infinity;
    for (const b of bugs) {
      if (b.caught) continue;
      const d = b.pos.distanceTo(flight.pos);
      if (!this.visibleToFly(flight, b.pos)) continue;
      if (d > 14) continue;
      let s = d;
      if (b.cfg.key === 'decoy') s += 2.5; // prefer the real meal
      if (b.state === 'LAND_AND_SIT') s -= 1.2;
      if (s < bestScore) {
        bestScore = s;
        best = b;
      }
    }
    return best;
  }

  update(dt, flight, bugs, odour, t) {
    this.t += dt;
    if (this.saccade > 0) this.saccade -= dt;
    this.patrolTimer -= dt;
    let target = null;
    let targetKind = 'patrol';
    this.mode = 'patrol';
    this.decision = 'scanning the kitchen';

    // 1) hunt visible bug
    if (!target) {
      const bug = this.pickBug(flight, bugs);
      if (bug) {
        const d = bug.pos.distanceTo(flight.pos);
        this.targetBug = bug;
        this.lastSeen.set(bug.id, { pos: bug.pos.clone(), t: 0, bug });
        target = bug.pos.clone();
        targetKind = 'bug';
        this.mode = bug.state === 'LAND_AND_SIT' ? 'stalk' : 'hunt';
        this.decision = `${bug.cfg.key} · ${bug.stateLabel} · ${d.toFixed(1)}u`;
        // aim slightly behind a sitting bug's current spot, so we can grab
        if (bug.state === 'LAND_AND_SIT') target.add(V(0, 0.15, 0));
      }
    }

    // 3) fresh memory / smell
    if (!target) {
      let newest = null;
      for (const [id, m] of this.lastSeen) {
        m.t += dt;
        if (m.t < 4.2 && (!newest || m.t < newest.t)) newest = m;
      }
      if (newest) {
        target = newest.pos.clone();
        targetKind = 'memory';
        this.mode = 'memory';
        this.decision = `remembered ${newest.bug?.cfg?.key || 'bug'}`;
        this.memoryTarget = target;
      } else {
        const g = odour.gradientAt(flight.pos, 7.5);
        if (g.lengthSq() > 0.002) {
          target = flight.pos.clone().addScaledVector(g, 4.5);
          targetKind = 'smell';
          this.mode = 'smell';
          this.decision = 'following odour';
        }
      }
    }

    // 4) free patrol between the safe perches
    if (!target) {
      this.patrolTimer -= dt;
      if (this.patrolTimer <= 0 || (this.patrol && flight.pos.distanceTo(this.patrol) < 1.6)) {
        let best = null;
        let bestScore = -Infinity;
        for (const p of this.world.perches) {
          if (p.label === 'web corner') continue;
          let s = Math.random() * 1.2;
          s += Math.min(6, p.pos.distanceTo(flight.pos)) * 0.25;
          if (bestScore < s) {
            bestScore = s;
            best = p;
          }
        }
        this.patrol = best ? best.pos.clone().addScaledVector(best.normal, 1.1) : new THREE.Vector3(0, 4.5, 0);
        this.patrolTimer = 5 + Math.random() * 4;
      }
      target = this.patrol;
      targetKind = 'patrol';
      this.mode = 'patrol';
      this.decision = 'patrolling · looking for movement';
    }

    if (!target) target = flight.pos.clone().add(flight.forward.clone().multiplyScalar(5));

    // the big visitor is a predator-sized scare: drop the hunt and run
    const visitor = this.world.visitor;
    if (visitor?.active) {
      const vd = Math.hypot(flight.pos.x - visitor.pos.x, flight.pos.z - visitor.pos.z);
      const threat = vd < 7.5 && flight.pos.y < 7.5 ? clamp(1 - vd / 6.5, 0, 1) : 0;
      this.fear += (threat - this.fear) * Math.min(1, dt * 6);
      if (vd < 6.2 && flight.pos.y < 7.5) {
        const away = flight.pos.clone().sub(visitor.pos);
        away.y = 0;
        if (away.lengthSq() < 0.01) away.set(0, 0, 1);
        target = flight.pos.clone().addScaledVector(away.normalize(), 9);
        target.y = Math.min(ROOM.h - 2, Math.max(flight.pos.y + 2.4, 5.5));
        targetKind = 'visitor';
        this.mode = 'scared';
        this.decision = `visitor ${vd.toFixed(1)} u · get away`;
      }
    } else {
      this.fear *= 1 - Math.min(1, dt * 2);
    }

    // --- steering
    let desire = target.clone().sub(flight.pos);
    const dist = desire.length();
    if (dist < 1e-3) desire.set(0, 0, 1);
    desire.normalize();

    // stalking: slow down near a sitting bug; do not rush the last metre
    let throttle = 0.82;
    if (targetKind === 'bug' && this.targetBug && this.targetBug.state === 'LAND_AND_SIT') {
      if (dist < 3.2) throttle = 0.34;
      else if (dist < 5.5) throttle = 0.56;
    }
    if (targetKind === 'patrol') throttle = 0.62;
    if (targetKind === 'visitor') throttle = 1.0;

    // wall / floor / ceiling avoidance
    const pad = 2.6;
    const av = V(0, 0, 0);
    if (flight.pos.x < -ROOM.halfW + pad) av.x += (-ROOM.halfW + pad - flight.pos.x) / pad;
    if (flight.pos.x > ROOM.halfW - pad) av.x -= (flight.pos.x - (ROOM.halfW - pad)) / pad;
    if (flight.pos.z < -ROOM.halfD + pad) av.z += (-ROOM.halfD + pad - flight.pos.z) / pad;
    if (flight.pos.z > ROOM.halfD - pad) av.z -= (flight.pos.z - (ROOM.halfD - pad)) / pad;
    if (flight.pos.y < 1.7) av.y += (1.7 - flight.pos.y) * 0.7;
    if (flight.pos.y > ROOM.h - 1.9) av.y -= (flight.pos.y - (ROOM.h - 1.9)) * 0.7;
    // avoid fan + web
    const fan = this.world.hazards.fan.center;
    const fd = flight.pos.distanceTo(fan);
    if (fd < 4.2) av.addScaledVector(flight.pos.clone().sub(fan).normalize(), (4.2 - fd) * 0.35);
    const web = this.world.hazards.web.center;
    const wd = flight.pos.distanceTo(web);
    if (wd < 3.4) av.addScaledVector(flight.pos.clone().sub(web).normalize(), (3.4 - wd) * 0.30);
    const vis = this.world.visitor;
    if (vis?.active) {
      const vd = flight.pos.distanceTo(vis.pos);
      if (vd < 5.0) av.addScaledVector(flight.pos.clone().sub(vis.pos).normalize(), (5.0 - vd) * 0.38);
    }

    if (av.lengthSq() > 0.001) desire.addScaledVector(av.normalize(), 0.55).normalize();

    // policy modulation from retina + smell + stamina
    if (this.params && this.policyWeight > 0) {
      const r = this.vision.retinaSmooth;
      const g = odour.gradientAt(flight.pos, 6);
      const feats = new Float32Array(20);
      for (let i = 0; i < 16; i++) feats[i] = r[i] || 0;
      feats[16] = g.x;
      feats[17] = g.y;
      feats[18] = g.z;
      feats[19] = flight.stamina / 100;
      const out = policyAct(this.params, feats);
      // a learned bias on the measured bearing; harmless when near zero
      const px = out[0] * this.policyWeight * 0.35;
      const py = out[1] * this.policyWeight * 0.30;
      const fwd = flight.forward;
      const right = flight.right;
      const up = flight.up;
      desire.addScaledVector(right, px).addScaledVector(up, py).normalize();
      throttle = clamp(throttle + out[2] * this.policyWeight * 0.2, 0.2, 1.0);
    }

    // convert desired direction to yaw/pitch rates
    const desiredYaw = Math.atan2(desire.x, desire.z);
    const desiredPitch = Math.asin(clamp(desire.y, -1, 1));
    const yawErr = wrapPi(desiredYaw - flight.yaw);
    const pitchErr = desiredPitch - flight.pitch;
    let yaw = clamp(yawErr * 2.3, -1, 1);
    let pitch = clamp(pitchErr * 2.6, -1, 1);

    // saccade: straight flight, then a quick large reorientation
    if (Math.abs(yawErr) > FLY.turnThreshold && this.saccade <= 0 && Math.abs(flight.yawRate) < 1.0) {
      this.saccade = FLY.saccadeTime;
      this.saccadeDir = Math.sign(yawErr) || 1;
    }
    if (this.saccade > 0) {
      yaw = this.saccadeDir * 1.0;
      pitch *= 0.5;
      this.decision += ' · saccade';
    }

    const boost =
      flight.stamina > 12 &&
      (this.mode === 'hunt' || this.mode === 'patrol' || this.mode === 'scared') &&
      dist > 4.0;
    const control = { thrust: throttle, strafe: 0, yaw, pitch, roll: -yaw * 0.35, boost };

    this.targetInfo = { target, kind: targetKind, dist };
    return control;
  }
}
