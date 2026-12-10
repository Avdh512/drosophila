// flymusic/band/musician.js — one fly: body, flight, accessories, voice.
// Physics/collision come from flycore's FlyBody; studio steering is layered on
// top as a force so a fly can hover, land on a 2 cm string and stay put.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { FlyBody } from '../../flycore/flight.js';
import { clamp, damp, wrapPi } from '../../flycore/math.js';
import { SpeechBubble, WingTrail } from '../studio/particles.js';
import { FlyBrain } from '../../flycore/connectomeBrain.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...opts });
}
function sphere(r, m, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), m);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.castShadow = true;
  return mesh;
}
function box(w, h, d, m, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

export function buildAccessory(kind, color = '#e0705a', includeEyes = true) {
  const g = new THREE.Group();
  g.name = `accessory-${kind}`;
  const col = new THREE.Color(color);
  const fabric = mat(col, { roughness: 0.85 });
  const dark = mat(0x2a2622, { roughness: 0.7 });
  const metal = mat(0xd8c79a, { metalness: 0.55, roughness: 0.35 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x9d141c, roughness: 0.25, metalness: 0.25, emissive: 0x3a0307, emissiveIntensity: 1.1 });
  const shine = new THREE.MeshBasicMaterial({ color: 0xffd7cf });

  // the realistic GLB already has compound eyes; only the cartoon fallback
  // (or a fly clicked before the GLB loads) needs these.
  if (includeEyes) {
    for (const s of [-1, 1]) {
      g.add(sphere(0.048, eyeMat, s * 0.082, 0.085, 0.292, 1, 1.08, 0.92));
      g.add(sphere(0.012, shine, s * 0.093, 0.098, 0.33));
    }
  }

  if (kind === 'headphones') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.018, 8, 20, Math.PI), dark);
    band.rotation.z = 0;
    band.rotation.x = Math.PI / 2;
    band.position.set(0, 0.14, 0.23);
    g.add(band);
    for (const s of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 14), fabric);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(s * 0.13, 0.09, 0.23);
      g.add(cup);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 8, 16), metal);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(s * 0.162, 0.09, 0.23);
      g.add(rim);
    }
  } else if (kind === 'beanie') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), fabric);
    cap.scale.set(1, 0.8, 0.85);
    cap.position.set(0, 0.14, 0.22);
    g.add(cap);
    g.add(box(0.24, 0.035, 0.19, mat(col.clone().multiplyScalar(0.8)), 0, 0.11, 0.22));
    const pom = sphere(0.04, mat(0xf0e6cf), 0, 0.25, 0.22);
    g.add(pom);
  } else if (kind === 'bandana') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.028, 8, 18), fabric);
    band.rotation.x = Math.PI / 2;
    band.scale.set(1, 0.8, 1);
    band.position.set(0, 0.02, 0.22);
    g.add(band);
    const knot = sphere(0.045, fabric, 0, 0.01, 0.34, 1, 0.8, 1);
    g.add(knot);
    for (const s of [-1, 1]) {
      const tail = box(0.045, 0.02, 0.12, fabric, s * 0.05, -0.01, 0.4);
      tail.rotation.z = s * 0.4;
      g.add(tail);
    }
  } else if (kind === 'cap') {
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), fabric);
    crown.scale.set(1, 0.7, 0.9);
    crown.position.set(0, 0.15, 0.21);
    g.add(crown);
    const brim = box(0.22, 0.025, 0.13, mat(col.clone().multiplyScalar(0.75)), 0, 0.14, 0.34);
    brim.rotation.x = -0.16;
    g.add(brim);
    g.add(box(0.23, 0.03, 0.18, mat(0x3d4b5a), 0, 0.13, 0.22));
  } else if (kind === 'bowtie') {
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.09, 4), fabric);
      wing.rotation.z = s * Math.PI / 2;
      wing.position.set(s * 0.06, -0.015, 0.34);
      g.add(wing);
    }
    g.add(sphere(0.028, metal, 0, -0.015, 0.35));
  } else if (kind === 'flower') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const petal = sphere(0.05, mat(0xf0b8c8), Math.cos(a) * 0.075, 0.19 + Math.sin(a) * 0.05, 0.27, 1, 0.6, 1);
      petal.scale.set(1, 0.5, 1.2);
      g.add(petal);
    }
    g.add(sphere(0.03, mat(0xf0d06a), 0, 0.19, 0.31));
  } else {
    // a tiny collar as the default
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.022, 8, 18), fabric);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.0, 0.24);
    g.add(collar);
  }
  return g;
}

export class FlyMusician {
  constructor({ index, def, config, scene, synth, studio, model, flyRenderer, isPlayer = false, onNote }) {
    this.index = index;
    this.id = def.id;
    this.name = def.name;
    this.role = def.role;
    this.color = def.color;
    this.accessoryKind = def.accessory;
    this.personality = { ...def.personality };
    this.config = config;
    this.scene = scene;
    this.synth = synth;
    this.studio = studio;
    this.model = model || null;
    this.flyRenderer = flyRenderer;
    this.isPlayer = isPlayer;
    if (this.model?.setVisible) this.model.setVisible(scene, true);
    this.onNote = onNote || (() => {});

    const spawn = config.studio.spawn;
    this.body = new FlyBody({
      radius: this.config.fly?.radius ?? 0.2,
      x: spawn.x + (index - 2) * 0.6,
      y: spawn.y + (index % 2) * 0.4,
      z: spawn.z + (index % 3) * 0.4,
      yaw: Math.PI,
      genes: {
        wingPower: 0.9 + this.personality.focus * 0.2,
        turnSpeed: 1.1,
        visionRange: 12,
        caution: 0.5,
        curiosity: this.personality.creativity,
      },
    });
    this.mode = 'fly';
    this.targetPoint = new THREE.Vector3(this.body.pos.x, this.body.pos.y, this.body.pos.z);
    this.targetContact = null;
    this.perchContact = null;
    this.strike = 0;
    this.phaseT = Math.random() * 10;
    this.anchorOffset = new THREE.Vector3();
    this.lastTrail = 0;
    this.lastPlayed = null;
    this.currentStation = null;
    this.level = 0;
    this.muted = false;
    this.solo = false;
    this.volume = 0.85;
    this.hue = new THREE.Color(this.color).getHSL({ h: 0, s: 0, l: 0 }).h * 360;
    this.bus = synth.bus(this.id, { volume: this.volume, pan: (index - 2.5) * 0.12 });
    this.rig = buildAccessory(this.accessoryKind, this.color, !this.model);
    this.rigScale = (this.config.fly?.accessoryScale ?? 1.35) * (this.model ? 1 : 0.74);
    scene.add(this.rig);
    this.bubble = new SpeechBubble(scene, this.name);
    this.trail = new WingTrail(scene, this.color);
    this.selected = false;
    this.wingPhase = Math.random() * Math.PI * 2;
    this.velocity = new THREE.Vector3();
    this._steer = new THREE.Vector3();
    this.stationCooldown = 0;
    // The real MaleCNS connectome: 720 neurons / 19,512 synapses per fly.
    this.brain = new FlyBrain();
    this.brainX = new Float32Array(16);
    this.brainAccum = 0;
    this.brainActivity = 0;
    this.brainHz = 0;
    this.setStationHome();
  }

  restoreBrain(saved) {
    if (!saved || !this.brain) return;
    try {
      if (Array.isArray(saved.rate)) this.brain.rate.set(saved.rate.slice(0, this.brain.rate.length));
      if (Array.isArray(saved.v)) this.brain.v.set(saved.v.slice(0, this.brain.v.length));
      if (Number.isFinite(saved.steps)) this.brain.steps = saved.steps;
    } catch (err) {
      console.warn('[brain] restore failed', err);
    }
  }

  brainSnapshot() {
    return {
      activity: this.brainActivity,
      spikeCount: this.brain.spikeCount,
      steps: this.brain.steps,
      rate: Array.from(this.brain.rate),
      v: Array.from(this.brain.v),
    };
  }

  thinkBrain(dt, ctx = {}) {
    const x = this.brainX;
    const music = ctx.music || {};
    const spectrum = music.spectrum;
    const bands = music.bands || { low: 0, mid: 0, high: 0 };
    const beat = music.beatPulse || 0;
    const beatFloat = ctx.beatFloat || 0;
    if (spectrum && spectrum.length) {
      const bins = 16;
      for (let j = 0; j < bins; j++) {
        const idx = Math.min(spectrum.length - 1, Math.floor((j / bins) * spectrum.length * 0.55));
        x[j] = spectrum[idx] / 255 + beat * 0.18;
      }
    } else {
      for (let j = 0; j < 16; j++) {
        x[j] = 0.35 + 0.3 * Math.sin(beatFloat * 1.7 + j * 0.9 + this.index) + beat * 0.2;
      }
    }
    // left/right, low/high structure: music features become 16 sensory cells
    for (let j = 0; j < 16; j++) x[j] = x[j] > 0.42 ? 1 : 0;
    // role-specific flavour
    if (this.role === 'drummer') for (let j = 0; j < 4; j++) x[j] = Math.max(x[j], beat > 0.6 ? 1 : 0);
    if (this.role === 'singer') for (let j = 8; j < 12; j++) x[j] = Math.max(x[j], bands.mid > 0.35 ? 1 : 0);
    this.brain.think(x, 0.055);
    this.brainActivity = this.brain.activity();
    this.brainHz = this.brainActivity * 60;
  }

  get brainSynapses() {
    return 19512;
  }

  setStationHome() {
    // a default perch per role, assigned by the band later
    this.home = null;
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1.4);
    this.synth.setFlyVolume(this.id, this.volume);
  }

  setMuted(v) {
    this.muted = !!v;
    this.synth.setMuted(this.id, this.muted);
  }

  setSolo(v) {
    this.solo = !!v;
    this.synth.setSolo(this.id, this.solo);
  }

  say(text, seconds = 3) {
    this.bubble.say(text, seconds);
  }

  play(contact, opts = {}) {
    if (!contact) return;
    this.strike = 1;
    this.lastPlayed = { ...contact, at: performance.now() };
    this.onNote(this, contact, opts);
    this.studio.spawnParticles(contact.position || new THREE.Vector3(), this.color, 4);
  }

  goToPoint(point, contact = null) {
    if (!point) return;
    this.targetPoint.copy(point);
    this.targetContact = contact;
    if (this.mode === 'perch') this.mode = 'fly';
  }

  goToContact(contact) {
    if (!contact) return;
    this.targetContact = contact;
    const p = contact.position.clone().addScaledVector(contact.normal || UP, 0.24);
    this.goToPoint(p, contact);
  }

  takeOff() {
    if (this.mode === 'perch') {
      this.mode = 'fly';
      this.perchContact = null;
      this.body.vel.y += 1.4;
      this.targetPoint.set(this.body.pos.x, this.body.pos.y + 1.2, this.body.pos.z + 0.4);
    }
  }

  action() {
    if (this.mode === 'perch' && this.perchContact) {
      this.play(this.perchContact, {});
      return { type: 'play', contact: this.perchContact };
    }
    if (this.targetContact && this.mode !== 'perch') {
      this.goToContact(this.targetContact);
      return { type: 'approach', contact: this.targetContact };
    }
    return { type: 'none' };
  }

  /**
   * Player steering: `input` from the HUD (keys + optional click point).
   * AI steering: uses targetPoint/targetContact.
   */
  update(dt, time, ctx = {}) {
    const colliders = ctx.colliders || [];
    this.stationCooldown = Math.max(0, this.stationCooldown - dt);
    this.brainAccum += dt;
    if (this.brainAccum > 0.055) {
      this.thinkBrain(this.brainAccum, ctx);
      this.brainAccum = 0;
    }
    if (this.isPlayer && ctx.input) this._playerInput(dt, ctx);

    if (this.mode === 'perch') {
      const c = this.perchContact;
      if (c) {
        const target = c.position.clone().addScaledVector(c.normal || UP, 0.16);
        this.body.pos.x = damp(this.body.pos.x, target.x, 10, dt);
        this.body.pos.y = damp(this.body.pos.y, target.y + Math.sin(time * 4 + this.phaseT) * 0.014, 10, dt);
        this.body.pos.z = damp(this.body.pos.z, target.z, 10, dt);
        this.body.vel = { x: 0, y: 0, z: 0 };
        this.body.yaw = damp(this.body.yaw, wrapPi(Math.atan2(target.x - this.body.pos.x, target.z - this.body.pos.z) || this.body.yaw), 5, dt);
        this.body.pitch = damp(this.body.pitch, -0.75, 5, dt);
        this.body.roll = damp(this.body.roll, 0, 5, dt);
        this.wingPhase += dt * 12;
      }
    } else if (this.mode === 'approach' && this.targetContact) {
      const c = this.targetContact;
      const target = c.position.clone().addScaledVector(c.normal || UP, 0.18);
      this.body.pos.x = damp(this.body.pos.x, target.x, 5.2, dt);
      this.body.pos.y = damp(this.body.pos.y, target.y, 5.2, dt);
      this.body.pos.z = damp(this.body.pos.z, target.z, 5.6, dt);
      this.body.yaw = damp(this.body.yaw, Math.atan2(target.x - this.body.pos.x, target.z - this.body.pos.z), 5, dt);
      this.body.pitch = damp(this.body.pitch, -0.9, 4, dt);
      this.body.vel = { x: 0, y: 0, z: 0 };
      this.phaseT += dt;
      this.wingPhase += dt * 42;
      const d = Math.hypot(this.body.pos.x - target.x, this.body.pos.y - target.y, this.body.pos.z - target.z);
      if (d < 0.08) {
        this.mode = 'perch';
        this.perchContact = c;
        this.currentStation = c.station || (c.string !== undefined ? 'ukulele' : null);
        this.body.pos.x = target.x;
        this.body.pos.y = target.y;
        this.body.pos.z = target.z;
      }
    } else {
      this._fly(dt, time, colliders);
    }

    this._updateVisual(dt, time);
  }

  _playerInput(dt, ctx) {
    const input = ctx.input;
    const keys = input.keys || new Set();
    const camYaw = input.cameraYaw ?? 0;
    let fx = 0;
    let fz = 0;
    let fy = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) fz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fz -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
    if (keys.has('KeyE') || keys.has('Space')) fy += 0; // space is action, not lift
    if (keys.has('KeyQ')) fy -= 1;
    if (keys.has('KeyR')) fy += 1;
    if (input.pointer && input.pointer.point) {
      this.goToPoint(input.pointer.point, input.pointer.contact || null);
      input.pointer.point = null;
      return;
    }
    if (fx || fz || fy) {
      if (this.mode === 'perch') this.takeOff();
      const speed = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight') ? 4.2 : 2.6;
      const sin = Math.sin(camYaw);
      const cos = Math.cos(camYaw);
      const dx = (sin * fz + cos * fx) * speed;
      const dz = (cos * fz - sin * fx) * speed;
      this.targetPoint.set(this.body.pos.x + dx, this.body.pos.y + fy * speed * 0.7, this.body.pos.z + dz);
      this.targetContact = null;
    }
  }

  _fly(dt, time, colliders) {
    const p = this.body.pos;
    const tp = this.targetPoint;
    const dx = tp.x - p.x;
    const dy = tp.y - p.y;
    const dz = tp.z - p.z;
    const dist = Math.hypot(dx, dy, dz);
    const speed = this.mode === 'approach' ? 1.2 : 2.3 + this.personality.focus * 0.6;
    const desiredVx = dist > 0.02 ? (dx / dist) * Math.min(speed, dist * 2.6) : 0;
    const desiredVy = dist > 0.02 ? (dy / dist) * Math.min(speed * 0.8, dist * 2.2) : 0;
    const desiredVz = dist > 0.02 ? (dz / dist) * Math.min(speed, dist * 2.6) : 0;
    const k = 5.2;
    const ax = (desiredVx - this.body.vel.x) * k;
    const ay = (desiredVy - this.body.vel.y) * k + 9.2;
    const az = (desiredVz - this.body.vel.z) * k;
    // look where we are going
    if (dist > 0.05) {
      const targetYaw = Math.atan2(dx, dz);
      this.body.yaw = damp(this.body.yaw, wrapPi(targetYaw), 7, dt);
      const horiz = Math.hypot(dx, dz);
      this.body.pitch = damp(this.body.pitch, clamp(Math.atan2(dy, Math.max(0.2, horiz)) * 0.6, -0.8, 0.8), 6, dt);
    }
    const r = this.body.step(dt, { thrust: 0.04, yaw: 0, pitch: 0, roll: 0 }, {
      entries: colliders,
      force: { x: ax, y: ay, z: az },
      dragMul: 0.2,
    });
    // remain inside the cosy room
    const room = this.config.studio.room;
    this.body.pos.x = clamp(this.body.pos.x, -room.w / 2 + 0.5, room.w / 2 - 0.5);
    this.body.pos.z = clamp(this.body.pos.z, -room.d / 2 + 0.5, room.d / 2 - 0.5);
    this.body.pos.y = clamp(this.body.pos.y, 0.35, room.h - 0.6);
    if (r.impact > 2) this.strike = 0.4;
    if (this.targetContact) {
      const c = this.targetContact;
      const d = c.position.distanceTo(new THREE.Vector3(this.body.pos.x, this.body.pos.y, this.body.pos.z));
      if (d < 0.42) {
        this.mode = 'approach';
        this.body.vel = { x: 0, y: 0, z: 0 };
      }
    }
    // keep the wings busy; the sound of flight is the hum
    this.wingPhase += dt * (60 + Math.min(60, Math.hypot(this.body.vel.x, this.body.vel.y, this.body.vel.z) * 8));
  }

  _updateVisual(dt, time) {
    if (this.model) {
      this.model.setSelected?.(this.selected);
      this.model.setTransform(
        this.body.pos, this.body.yaw, this.body.pitch, this.body.roll,
        Math.hypot(this.body.vel.x, this.body.vel.y, this.body.vel.z), dt, time,
        this.mode === 'perch',
      );
    } else if (this.flyRenderer) {
      const scale = this.selected ? 1.08 : 1.0;
      this.flyRenderer.setFly(this.index, this.body.pos, this.body.yaw, this.body.pitch, this.body.roll, this.wingPhase, scale);
    }
    _e.set(-this.body.pitch, this.body.yaw, this.body.roll, 'YXZ');
    _q.setFromEuler(_e);
    this.rig.position.set(this.body.pos.x, this.body.pos.y, this.body.pos.z);
    this.rig.quaternion.copy(_q);
    this.rig.scale.setScalar(this.rigScale * (this.selected ? 1.08 : 1.0));
    // accessory pulse with the solo / selected state
    for (const child of this.rig.children) {
      if (child.material && child.material.emissive) {
        child.material.emissiveIntensity = 0.4 + this.brainActivity * 5 + (this.strike > 0 ? this.strike * 1.5 : 0);
      }
    }
    if (this.strike > 0) this.strike = Math.max(0, this.strike - dt * 3.5);
    this.level = Math.max(0, this.level - dt * 1.6);
    if (this.studio && this.config.ui.showTrails !== false) {
      this.lastTrail += dt;
      if (this.lastTrail > 0.035) {
        this.lastTrail = 0;
        this.trail.push(this.body.pos);
      }
    }
    this.bubble.update(dt, this.body.pos);
    if (this.bubble.timer <= 0) {
      // humming bubble every so often during practice
      if (Math.random() < dt * 0.06) {
        const lines = ['la', 'doo', 'hmm', 'ta-da', 'one more time', 'listen!', 'again?', 'that was clean'];
        this.say(lines[(Math.random() * lines.length) | 0], 2.4);
      }
    }
    this.body.yaw = wrapPi(this.body.yaw);
  }

  onBeat(info, time) {
    // little bob on the beat when perched
    if (this.mode === 'perch') this.body.pos.y += 0.012;
    this.bubble.update(0.016, this.body.pos);
  }

  dispose() {
    this.bubble.dispose();
    this.trail.dispose();
    this.scene.remove(this.rig);
    this.rig.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
  }
}
