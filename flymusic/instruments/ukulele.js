// flymusic/instruments/ukulele.js — the hero instrument, built procedurally.
// A giant (fly-scale) GCEA ukulele lying on a stand. Every string/fret is a
// real note and a landing target; plucking drives a Karplus-Strong voice and a
// visible standing wave on the string.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { CHORD_SHAPES, UKULELE, chordStringNotes, fretNote, noteName, shapeForChord } from '../audio/theory.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// local layout (the group is positioned at the body centre)
const BODY = { x0: -1.9, x1: 1.9, top: 0.22 };
const NUT_X = 5.05;
const BRIDGE_X = -1.05;
const STRING_Y = 0.39;
const NUT_Z = [-0.18, -0.06, 0.06, 0.18];
const BRIDGE_Z = [-0.62, -0.2, 0.2, 0.62];
const SCALE_LEN = NUT_X - BRIDGE_X;

function woodTexture(base = '#b57a43', grain = '#8d562c') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    const y = Math.random() * 512;
    g.strokeStyle = grain;
    g.globalAlpha = 0.08 + Math.random() * 0.16;
    g.lineWidth = 1 + Math.random() * 2.5;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.03 + i) * 3);
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  return t;
}

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.03, ...opts });
}

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(r1, r2, h, material, x = 0, y = 0, z = 0, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export class Ukulele {
  constructor({ config, synth, scene, onNote }) {
    this.config = config;
    this.synth = synth;
    this.scene = scene;
    this.onNote = onNote || (() => {});
    this.group = new THREE.Group();
    this.group.name = 'ukulele';
    const u = config.studio.ukulele;
    this.group.position.set(...u.pos);
    this.group.rotation.y = u.rotY || 0;
    this.group.scale.setScalar(u.scale || 1);
    scene.add(this.group);

    this.strings = [];
    this.contacts = [];
    this.pickables = [];
    this.lastChord = null;
    this.vibrate = 0;
    this._build();
    this._buildContacts();
    this._buildMarker();
    this.group.updateMatrixWorld(true);
  }

  _build() {
    const bodyWood = mat(0xb57a43, { map: woodTexture('#b57a43', '#8d562c'), roughness: 0.52 });
    const topWood = mat(0xd3a260, { map: woodTexture('#d3a260', '#b17a3d'), roughness: 0.48 });
    const neckWood = mat(0x8a5a32, { roughness: 0.58 });
    const fretMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c2, metalness: 0.72, roughness: 0.35 });
    const ebony = mat(0x2a211b, { roughness: 0.7 });
    const black = mat(0x171310, { roughness: 0.5 });
    const cream = mat(0xf0e6cf, { roughness: 0.7 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xc9b98d, metalness: 0.8, roughness: 0.3 });

    // body: two flattened discs + a waist
    const lower = cyl(1.22, 1.18, 0.34, bodyWood, -0.72, 0.0, 0, 40);
    lower.scale.z = 1.12;
    this.group.add(lower);
    const upper = cyl(0.98, 0.95, 0.3, bodyWood, 0.86, 0.0, 0, 36);
    upper.scale.z = 0.92;
    this.group.add(upper);
    const waist = box(1.6, 0.28, 1.15, bodyWood, 0.12, 0.0, 0);
    this.group.add(waist);

    // top plates (slightly proud, lighter wood)
    const topLower = cyl(1.23, 1.19, 0.045, topWood, -0.72, 0.19, 0, 40);
    topLower.scale.z = 1.13;
    this.group.add(topLower);
    const topUpper = cyl(0.99, 0.96, 0.04, topWood, 0.86, 0.17, 0, 36);
    topUpper.scale.z = 0.93;
    this.group.add(topUpper);
    this.group.add(box(1.62, 0.05, 1.16, topWood, 0.12, 0.14, 0));

    // sound hole
    const hole = cyl(0.42, 0.42, 0.02, black, -0.55, 0.215, 0, 36);
    this.group.add(hole);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.035, 8, 40), cream);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(-0.55, 0.225, 0);
    this.group.add(ring);
    // rosette
    const rosette = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.55, 40), mat(0x7c4b2b));
    rosette.rotation.x = -Math.PI / 2;
    rosette.position.set(-0.55, 0.222, 0);
    this.group.add(rosette);

    // bridge + saddle
    this.group.add(box(0.92, 0.09, 0.16, ebony, BRIDGE_X, 0.25, 0));
    this.group.add(box(0.8, 0.035, 0.05, cream, BRIDGE_X, 0.3, 0));

    // neck + fretboard
    this.group.add(box(3.7, 0.18, 0.5, neckWood, 3.25, 0.11, 0));
    this.group.add(box(3.55, 0.075, 0.62, ebony, 3.25, 0.23, 0));

    // frets
    for (let f = 1; f <= UKULELE.frets; f++) {
      const x = this.fretX(f);
      const fret = box(0.035, 0.025, 0.64, fretMat, x, 0.282, 0);
      this.group.add(fret);
    }
    // fret markers
    for (const f of [3, 5, 7, 9]) {
      const dot = cyl(0.035, 0.035, 0.01, cream, this.fretX(f), 0.282, 0, 12);
      this.group.add(dot);
    }

    // nut
    this.group.add(box(0.075, 0.09, 0.62, cream, NUT_X, 0.28, 0));
    // headstock
    this.group.add(box(0.5, 0.2, 0.58, neckWood, 5.3, 0.15, 0));
    for (const [side, z] of [[-1, -0.36], [1, -0.36], [-1, 0.36], [1, 0.36]]) {
      const peg = cyl(0.055, 0.055, 0.2, metal, 5.28 + side * 0.22, 0.2, z, 12);
      peg.rotation.z = Math.PI / 2;
      this.group.add(peg);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), cream);
      knob.position.set(5.28 + side * 0.3, 0.2, z);
      this.group.add(knob);
    }

    // pickguard
    const pg = new THREE.Mesh(new THREE.CircleGeometry(0.34, 20), mat(0xe9dcc2, { roughness: 0.5 }));
    pg.rotation.x = -Math.PI / 2;
    pg.position.set(1.05, 0.22, 0.26);
    this.group.add(pg);

    // strings as lines with a standing-wave vertex buffer
    const colors = ['#e7d9bd', '#f2ead8', '#dfd0ae', '#f7f0dc'];
    for (let s = 0; s < 4; s++) {
      const pts = [];
      const n = 22;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = BRIDGE_X + (NUT_X - BRIDGE_X) * t;
        pts.push(new THREE.Vector3(x, STRING_Y, this.stringZ(s, x)));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: colors[s], transparent: true, opacity: 0.92 }));
      line.frustumCulled = false;
      this.group.add(line);
      this.strings.push({ line, geo, positions: geo.attributes.position, amp: 0, phase: Math.random() * TAU, s, n });
    }

    // pickables for clicks/raycasts
    this.pickables = [lower, upper, waist, topLower, topUpper, ...this.group.children.filter((c) => c.isMesh && c !== lower && c !== upper && c !== waist)];
    // keep only meshes that are part of the instrument geometry
    this.pickables = this.group.children.filter((c) => c.isMesh).filter((c) => !/dot|knob|peg/i.test(c.name || ''));

    // tiny status LEDs on the headstock
    this.leds = [];
    for (let i = 0; i < 4; i++) {
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0x4a3a24 }));
      led.position.set(5.22, 0.29, -0.21 + i * 0.14);
      this.group.add(led);
      this.leds.push(led.material);
    }
  }

  fretX(f) {
    if (f <= 0) return NUT_X;
    const d = SCALE_LEN * (1 - Math.pow(2, -f / 12));
    return NUT_X - d;
  }

  stringZ(s, x) {
    const t = clamp((x - BRIDGE_X) / (NUT_X - BRIDGE_X), 0, 1);
    return THREE.MathUtils.lerp(BRIDGE_Z[s], NUT_Z[s], t);
  }

  _buildContacts() {
    this.group.updateMatrixWorld(true);
    for (let s = 0; s < 4; s++) {
      for (let f = 0; f <= UKULELE.frets; f++) {
        const x = f === 0 ? NUT_X - 0.22 : this.fretX(f) + 0.045;
        const local = new THREE.Vector3(x, STRING_Y + 0.02, this.stringZ(s, x));
        const world = this.group.localToWorld(local.clone());
        this.contacts.push({
          index: this.contacts.length, string: s, fret: f,
          midi: fretNote(s, f), note: noteName(fretNote(s, f)),
          local, position: world, normal: new THREE.Vector3(0, 1, 0),
          label: `${UKULELE.tuning[s].name}${f === 0 ? '' : ' fret ' + f}`,
        });
      }
    }
    this.contactsByKey = new Map(this.contacts.map((c) => [`${c.string}:${c.fret}`, c]));
  }

  _buildMarker() {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.1, 0.15, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    this.group.add(ring);
    this.marker = ring;
  }

  getContact(string, fret) {
    return this.contactsByKey.get(`${string}:${fret}`) || null;
  }

  setMarker(contact) {
    if (!contact) {
      this.marker.visible = false;
      return;
    }
    this.marker.position.set(contact.local.x, STRING_Y + 0.06, contact.local.z);
    this.marker.visible = true;
    this.marker.material.color.set(0xffd27a);
  }

  /** Map a 3D point on/above the instrument to the nearest playable contact. */
  pickFromPoint(worldPoint) {
    const p = this.group.worldToLocal(worldPoint.clone());
    let bestString = 0;
    let bestDz = Infinity;
    for (let s = 0; s < 4; s++) {
      const dz = Math.abs(p.z - this.stringZ(s, p.x));
      if (dz < bestDz) {
        bestDz = dz;
        bestString = s;
      }
    }
    let bestFret = 0;
    let bestDx = Infinity;
    for (let f = 0; f <= UKULELE.frets; f++) {
      const x = f === 0 ? NUT_X - 0.22 : this.fretX(f) + 0.045;
      const dx = Math.abs(p.x - x);
      if (dx < bestDx) {
        bestDx = dx;
        bestFret = f;
      }
    }
    return this.getContact(bestString, bestFret);
  }

  raycast(raycaster) {
    const hits = raycaster.intersectObjects(this.pickables, false);
    if (!hits.length) return null;
    return this.pickFromPoint(hits[0].point);
  }

  /** Pluck one string; position on the neck sets the pitch. */
  pluck(string, fret, opts = {}) {
    const c = this.getContact(string, fret);
    if (!c) return null;
    const when = opts.when ?? this.synth.now;
    const velocity = clamp(opts.velocity ?? 0.82, 0.02, 1.3);
    this.synth.pluck(c.midi, {
      when, flyId: opts.flyId, string, velocity,
      brightness: opts.brightness ?? 0.6,
      muted: opts.muted,
    });
    const st = this.strings[string];
    if (st) {
      st.amp = 0.055 + velocity * 0.085;
      st.phase = Math.random() * TAU;
    }
    this.vibrate = Math.max(this.vibrate, velocity);
    if (this.leds[string]) {
      this.leds[string].color.set(0xffd27a);
      this.leds[string].userData.lit = 1;
    }
    this.onNote({ ...c, velocity, muted: opts.muted, when });
    return c;
  }

  pluckContact(c, opts = {}) {
    return this.pluck(c.string, c.fret, opts);
  }

  /** Strum a chord shape (or a chord name). Returns the scheduled notes. */
  strum(chordName, opts = {}) {
    const shapeName = shapeForChord(chordName);
    const shape = CHORD_SHAPES[shapeName];
    if (!shape) return [];
    const when = opts.when ?? this.synth.now;
    const dir = opts.direction || 'down';
    const order = dir === 'up' ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const spread = opts.spread ?? this.config.audio.chordSpread;
    let schedule = 0;
    for (const s of order) {
      const fret = shape.frets[s];
      if (fret < 0) continue;
      const c = this.getContact(s, fret);
      if (!c) continue;
      this.synth.pluck(c.midi, {
        when: when + schedule * spread, flyId: opts.flyId, string: s,
        velocity: (opts.velocity ?? 0.9) * (1 - schedule * 0.02),
        muted: opts.muted?.[s] || false,
      });
      const st = this.strings[s];
      if (st) {
        st.amp = 0.07 + (opts.velocity ?? 0.9) * 0.06;
        st.phase = Math.random() * TAU;
      }
      this.onNote({ ...c, velocity: opts.velocity ?? 0.9, chord: shapeName, muted: opts.muted?.[s], when: when + schedule * spread });
      schedule++;
    }
    this.lastChord = shapeName;
    this.vibrate = 1;
    return chordStringNotes(shapeName);
  }

  update(dt, time) {
    this.vibrate = Math.max(0, this.vibrate - dt * 1.8);
    for (const st of this.strings) {
      if (st.amp < 0.0002) {
        st.amp = 0;
        continue;
      }
      st.amp *= Math.exp(-dt * 2.1);
      const pos = st.positions;
      const arr = pos.array;
      for (let i = 0; i <= st.n; i++) {
        const t = i / st.n;
        const envelope = Math.sin(Math.PI * t);
        const wave = Math.sin(st.phase + t * Math.PI * 5 + time * 46) * st.amp * envelope;
        arr[i * 3 + 1] = STRING_Y + wave;
      }
      pos.needsUpdate = true;
    }
    // LEDs cool down
    for (const m of this.leds) {
      if (m.userData.lit > 0) {
        m.userData.lit = Math.max(0, m.userData.lit - dt * 3);
        m.color.lerp(new THREE.Color(0x4a3a24), 1 - Math.exp(-dt * 4));
      }
    }
    if (this.marker.visible) {
      this.marker.material.opacity = 0.55 + Math.sin(time * 6) * 0.25;
    }
  }

  get position() {
    return this.group.position;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh || o.isLine) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
    this.scene.remove(this.group);
  }
}
