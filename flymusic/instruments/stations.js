// flymusic/instruments/stations.js — keyboard, drum pads and xylophone.
// Each is a small landing surface with real notes/pads, plus animation.

import * as THREE from '../../flycore/vendor/three.module.min.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.04, ...opts });
}
function box(w, h, d, m, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
function cyl(r, h, m, x, y, z, seg = 24) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

class Station {
  constructor(config, synth, scene, key, name) {
    this.config = config;
    this.synth = synth;
    this.scene = scene;
    this.key = key;
    this.name = name;
    this.group = new THREE.Group();
    this.group.name = key;
    const pos = config.studio[key] || { pos: [0, 1, 0], rotY: 0 };
    this.group.position.set(...pos.pos);
    this.group.rotation.y = pos.rotY || 0;
    scene.add(this.group);
    this.contacts = [];
    this.pickables = [];
    this.pulse = 0;
    this.group.updateMatrixWorld(true);
  }

  _addContact(obj, data) {
    this.group.updateMatrixWorld(true);
    const local = new THREE.Vector3(obj.position.x, obj.position.y + 0.08, obj.position.z);
    const world = this.group.localToWorld(local.clone());
    const c = { ...data, local, position: world, normal: new THREE.Vector3(0, 1, 0), station: this.key };
    this.contacts.push(c);
    obj.userData.contact = c;
    return c;
  }

  nearest(worldPoint) {
    let best = null;
    let bd = Infinity;
    for (const c of this.contacts) {
      const d = c.position.distanceToSquared(worldPoint);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  raycast(raycaster) {
    const hits = raycaster.intersectObjects(this.pickables, false);
    if (!hits.length) return null;
    return hits[0].object.userData.contact || null;
  }

  update(dt, time) {
    this.pulse = Math.max(0, this.pulse - dt * 3);
  }
}

export class KeyboardStation extends Station {
  constructor(config, synth, scene) {
    super(config, synth, scene, 'keyboard', 'Mini keyboard');
    this.keys = [];
    this._build();
  }

  _build() {
    const wood = mat(0x8c5a34);
    const white = mat(0xf4ead6, { roughness: 0.5 });
    const black = mat(0x211b17, { roughness: 0.4 });
    const red = mat(0xc35b4c);
    this.group.add(box(3.4, 0.28, 1.3, wood, 0, 0.02, 0));
    this.group.add(box(3.5, 0.08, 1.36, mat(0xd4a464), 0, 0.2, 0));
    const whites = [0, 2, 4, 5, 7, 9, 11, 12];
    const ww = 0.36;
    const startX = -1.35;
    whites.forEach((semi, i) => {
      const x = startX + i * ww;
      const key = box(ww - 0.025, 0.12, 1.05, white, x, 0.3, 0.02);
      key.userData.baseY = key.position.y;
      this.group.add(key);
      const contact = this._addContact(key, { midi: 60 + semi, note: 'white', label: `key ${semi}` });
      key.userData.midi = 60 + semi;
      this.pickables.push(key);
      this.keys.push(key);
    });
    const blacks = [[1, 0.5], [3, 1.2], [6, 2.7], [8, 3.4], [10, 4.1]];
    for (const [semi, idx] of blacks) {
      const x = startX + idx * ww;
      const key = box(ww * 0.58, 0.13, 0.64, black, x, 0.36, -0.18);
      key.userData.baseY = key.position.y;
      this.group.add(key);
      this._addContact(key, { midi: 60 + semi, note: 'black', label: `key ${semi}` });
      key.userData.midi = 60 + semi;
      this.pickables.push(key);
      this.keys.push(key);
    }
    // tiny controls / LEDs
    for (let i = 0; i < 3; i++) {
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: i === 0 ? 0xe0705a : 0x6a8f6b }));
      led.position.set(-1.4 + i * 0.18, 0.28, -0.55);
      this.group.add(led);
    }
    this.group.add(box(3.1, 0.18, 0.1, red, 0, 0.26, -0.58));
    // stand
    for (const x of [-1.1, 1.1]) {
      const leg = box(0.11, 1.1, 0.11, wood, x, -0.5, 0.35);
      leg.rotation.x = 0.08;
      this.group.add(leg);
    }
  }

  play(contact, opts = {}) {
    if (!contact) return;
    this.synth.keyboard(contact.midi, {
      when: opts.when, flyId: opts.flyId, velocity: opts.velocity ?? 0.62, pan: opts.pan ?? 0,
    });
    for (const k of this.keys) {
      if (k.userData.midi === contact.midi) {
        k.userData.depress = 1;
        k.userData.lit = 1;
      }
    }
    this.pulse = 1;
  }

  update(dt) {
    super.update(dt);
    for (const k of this.keys) {
      if (k.userData.depress > 0) {
        k.userData.depress = Math.max(0, k.userData.depress - dt * 5);
        k.position.y = k.userData.baseY - 0.05 * k.userData.depress;
      }
      if (k.userData.lit > 0) {
        k.userData.lit = Math.max(0, k.userData.lit - dt * 4);
        k.material.emissive?.setRGB(0.35 * k.userData.lit, 0.22 * k.userData.lit, 0.05 * k.userData.lit);
      }
    }
  }
}

export class XylophoneStation extends Station {
  constructor(config, synth, scene) {
    super(config, synth, scene, 'xylophone', 'Xylophone');
    this.bars = [];
    this._build();
  }

  _build() {
    const frame = mat(0x7a4c2a);
    const felt = mat(0x7d2f2b);
    this.group.add(box(3.2, 0.14, 1.4, frame, 0, 0.04, 0));
    this.group.add(box(3.0, 0.05, 1.2, felt, 0, 0.13, 0));
    const colors = [0xe0705a, 0xd98a4f, 0xd9bd7f, 0x9dbb95, 0x6f9fe0, 0x8fb6ff, 0xc58fff, 0xe0a0b8];
    const notes = [60, 62, 64, 65, 67, 69, 71, 72];
    notes.forEach((midi, i) => {
      const w = 0.31 - i * 0.012;
      const bar = box(w, 0.13, 1.1 - i * 0.06, mat(colors[i], { roughness: 0.36 }), -1.3 + i * 0.37, 0.23, 0);
      bar.userData.baseY = bar.position.y;
      this.group.add(bar);
      this._addContact(bar, { midi, label: `bar ${i + 1}` });
      bar.userData.midi = midi;
      this.pickables.push(bar);
      this.bars.push(bar);
    });
    for (const x of [-1.25, 1.25]) {
      const leg = box(0.1, 1.1, 0.1, frame, x, -0.5, 0.3);
      leg.rotation.x = -0.08;
      this.group.add(leg);
    }
  }

  play(contact, opts = {}) {
    if (!contact) return;
    this.synth.xylophone(contact.midi, { when: opts.when, flyId: opts.flyId, velocity: opts.velocity ?? 0.55 });
    for (const b of this.bars) {
      if (b.userData.midi === contact.midi) {
        b.userData.lit = 1;
        b.userData.depress = 1;
      }
    }
    this.pulse = 1;
  }

  update(dt) {
    super.update(dt);
    for (const b of this.bars) {
      if (b.userData.depress > 0) {
        b.userData.depress = Math.max(0, b.userData.depress - dt * 8);
        b.position.y = b.userData.baseY - 0.03 * b.userData.depress;
      }
      if (b.userData.lit > 0) {
        b.userData.lit = Math.max(0, b.userData.lit - dt * 6);
        b.material.emissive?.setRGB(0.3 * b.userData.lit, 0.2 * b.userData.lit, 0.1 * b.userData.lit);
      }
    }
  }
}

export class DrumStation extends Station {
  constructor(config, synth, scene) {
    super(config, synth, scene, 'drums', 'Drum pads');
    this.pads = [];
    this._build();
  }

  _build() {
    const base = mat(0x3a3330, { roughness: 0.7 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb9a98e, metalness: 0.35, roughness: 0.45 });
    this.group.add(cyl(1.35, 0.18, base, 0, 0.02, 0, 32));
    const kinds = [
      { kind: 'kick', color: 0xe0705a, x: -0.55, z: -0.45 },
      { kind: 'snare', color: 0xd9bd7f, x: 0.55, z: -0.45 },
      { kind: 'hat', color: 0x9dbb95, x: -0.55, z: 0.45 },
      { kind: 'clap', color: 0x6f9fe0, x: 0.55, z: 0.45 },
    ];
    for (const k of kinds) {
      const pad = cyl(0.4, 0.11, mat(k.color, { roughness: 0.48 }), k.x, 0.16, k.z, 28);
      pad.userData.kind = k.kind;
      pad.userData.baseY = pad.position.y;
      this.group.add(pad);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.035, 8, 28), rim);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(k.x, 0.22, k.z);
      this.group.add(ring);
      const contact = this._addContact(pad, { kind: k.kind, midi: null, label: k.kind });
      contact.kind = k.kind;
      this.pickables.push(pad, ring);
      this.pads.push(pad);
    }
  }

  play(contact, opts = {}) {
    if (!contact) return;
    const kind = contact.kind || 'kick';
    this.synth.drum(kind, { when: opts.when, flyId: opts.flyId, velocity: opts.velocity ?? 0.9 });
    for (const p of this.pads) {
      if (p.userData.kind === kind) {
        p.userData.depress = 1;
        p.userData.lit = 1;
      }
    }
    this.pulse = 1;
  }

  update(dt) {
    super.update(dt);
    for (const p of this.pads) {
      if (p.userData.depress > 0) {
        p.userData.depress = Math.max(0, p.userData.depress - dt * 7);
        p.position.y = p.userData.baseY - 0.04 * p.userData.depress;
      }
      if (p.userData.lit > 0) {
        p.userData.lit = Math.max(0, p.userData.lit - dt * 5);
        p.material.emissive?.setRGB(0.3 * p.userData.lit, 0.22 * p.userData.lit, 0.18 * p.userData.lit);
      }
    }
  }
}

export function buildStations(config, synth, scene) {
  return {
    keyboard: new KeyboardStation(config, synth, scene),
    xylophone: new XylophoneStation(config, synth, scene),
    drums: new DrumStation(config, synth, scene),
  };
}
