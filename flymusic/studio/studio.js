// flymusic/studio/studio.js — the cozy recording studio.
// Procedural room, stage, desk, props, chalkboard, Hall of Songs, reactive
// lights, particles and the collider set shared with flycore flight.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { box as aabb } from '../../flycore/math.js';
import { MonitorWall } from './monitors.js';
import { NoteParticles, ParticleField } from './particles.js';
import { mergeGeometries } from '../../flycore/vendor/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d') };
}

function tex(c, repeat = [1, 1]) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  return t;
}

function woodFloor() {
  const { c, g } = canvas(1024, 1024);
  g.fillStyle = '#b98a5e';
  g.fillRect(0, 0, 1024, 1024);
  const plankH = 64;
  for (let y = 0; y < 1024; y += plankH) {
    const off = (y / plankH) % 2 ? 180 : 0;
    for (let x = -200; x < 1024; x += 260) {
      const shade = 0.86 + Math.random() * 0.16;
      g.fillStyle = `rgba(${Math.floor(150 * shade)},${Math.floor(100 * shade)},${Math.floor(64 * shade)},0.55)`;
      g.fillRect(x + off, y + 2, 255, plankH - 4);
      g.strokeStyle = 'rgba(80,48,28,0.22)';
      g.lineWidth = 2;
      g.strokeRect(x + off, y + 2, 255, plankH - 4);
      for (let k = 0; k < 5; k++) {
        g.strokeStyle = 'rgba(90,55,30,0.12)';
        g.beginPath();
        const yy = y + 8 + k * 10;
        g.moveTo(x + off + 8, yy);
        g.bezierCurveTo(x + off + 80, yy + 3, x + off + 160, yy - 3, x + off + 248, yy);
        g.stroke();
      }
    }
  }
  return tex(c, [4, 3]);
}

function wallTex() {
  const { c, g } = canvas(512, 512);
  g.fillStyle = '#efe6d4';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    g.strokeStyle = 'rgba(150,175,145,0.16)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.ellipse(x, y, 7, 3, Math.random() * TAU, 0, TAU);
    g.stroke();
  }
  g.strokeStyle = 'rgba(170,150,120,0.16)';
  for (let x = 0; x < 512; x += 64) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 512);
    g.stroke();
  }
  return tex(c, [4, 2]);
}

function rugTex() {
  const { c, g } = canvas(512, 512);
  g.fillStyle = '#d9b6a0';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#e8d4be';
  g.fillRect(26, 26, 460, 460);
  g.strokeStyle = '#b9816c';
  g.lineWidth = 9;
  g.strokeRect(48, 48, 416, 416);
  g.strokeStyle = '#8d9d7a';
  g.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.arc(256, 256, 70 + i * 28, 0, TAU);
    g.stroke();
  }
  g.fillStyle = 'rgba(180,120,95,0.35)';
  for (let i = 0; i < 18; i++) {
    g.beginPath();
    g.arc(80 + Math.random() * 350, 80 + Math.random() * 350, 3 + Math.random() * 5, 0, TAU);
    g.fill();
  }
  return tex(c);
}

function posterTex(title, subtitle, color, score, seed) {
  const { c, g } = canvas(360, 480);
  g.fillStyle = color || '#e3c7a8';
  g.fillRect(0, 0, 360, 480);
  g.fillStyle = 'rgba(255,250,238,0.88)';
  g.fillRect(18, 18, 324, 444);
  g.fillStyle = '#2f2a23';
  g.font = '700 26px Georgia, serif';
  wrapText(g, title, 36, 80, 288, 30);
  g.fillStyle = 'rgba(80,64,48,0.75)';
  g.font = '500 15px "DM Sans", sans-serif';
  wrapText(g, subtitle || 'an original by the fly band', 36, 230, 288, 20);
  g.fillStyle = 'rgba(80,64,48,0.55)';
  g.font = '12px "DM Mono", monospace';
  g.fillText(`seed ${seed ?? '—'}`, 36, 410);
  g.fillText(`score ${score ? Math.round(score * 100) + '%' : '—'}`, 36, 430);
  // little fly doodle
  g.fillStyle = 'rgba(120,90,60,0.28)';
  g.beginPath();
  g.ellipse(290, 392, 22, 13, 0.4, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(258, 378, 12, 8, -0.5, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(310, 366, 9, 5, 0.7, 0, TAU);
  g.fill();
  return tex(c);
}

function wrapText(g, text, x, y, maxW, lineH) {
  const words = String(text || '').split(' ');
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y);
      line = w;
      y += lineH;
    } else line = test;
  }
  if (line) g.fillText(line, x, y);
}

const MAT_CACHE = new Map();
function mat(color, opts = {}) {
  const { map, ...rest } = opts;
  const key = `${color}|${JSON.stringify(rest)}|${map?.uuid || ''}`;
  if (MAT_CACHE.has(key)) return MAT_CACHE.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.02, ...opts });
  MAT_CACHE.set(key, m);
  return m;
}
function box(w, h, d, m, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
function cyl(r1, r2, h, m, x, y, z, seg = 20) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class Studio {
  constructor({ scene, config, synth, clock, onPoster }) {
    this.scene = scene;
    this.config = config;
    this.synth = synth;
    this.clock = clock;
    this.onPoster = onPoster || (() => {});
    this.group = new THREE.Group();
    scene.add(this.group);
    this.colliders = [];
    this.pickables = [];
    this.posters = [];
    this.songs = [];
    this.spotlights = [];
    this.lamps = [];
    this.keyLights = [];
    this.particles = new ParticleField(scene);
    this._buildRoom();
    this._buildLighting();
    this._buildDesk();
    this._buildStage();
    this._buildInstruments();
    this._buildChalkboard();
    this._buildHall();
    this._buildFurniture();
    this._buildLightsProps();
    this._buildColliders();
    this.monitors = new MonitorWall({ config, scene, onSelect: () => {} });
    this._lastMonitor = 0;
    // Static batching is left available but disabled: baking transformed props
    // into world-space merged meshes changed the visual layout on some drivers.
    // this._mergeStatic();
    this._drawChalkboard({});
    this.setHallSongs([]);
  }

  // -------------------------------------------------------------- room -----
  _buildRoom() {
    const room = this.config.studio.room;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(room.w, room.d),
      new THREE.MeshStandardMaterial({ map: woodFloor(), roughness: 0.82 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.group.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex(), roughness: 0.92 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(room.w, room.h), wallMat);
    back.position.set(0, room.h / 2, -room.d / 2);
    back.receiveShadow = true;
    this.group.add(back);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(room.d, room.h), wallMat);
    left.rotation.y = Math.PI / 2;
    left.position.set(-room.w / 2, room.h / 2, 0);
    left.receiveShadow = true;
    this.group.add(left);
    const right = new THREE.Mesh(new THREE.PlaneGeometry(room.d, room.h), wallMat);
    right.rotation.y = -Math.PI / 2;
    right.position.set(room.w / 2, room.h / 2, 0);
    right.receiveShadow = true;
    this.group.add(right);

    // baseboards
    const trim = mat(0xf5edda, { roughness: 0.8 });
    this.group.add(box(room.w, 0.22, 0.18, trim, 0, 0.11, -room.d / 2 + 0.1));
    this.group.add(box(0.18, 0.22, room.d, trim, -room.w / 2 + 0.1, 0.11, 0));
    this.group.add(box(0.18, 0.22, room.d, trim, room.w / 2 - 0.1, 0.11, 0));

    // rug
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 5.2),
      new THREE.MeshStandardMaterial({ map: rugTex(), roughness: 0.96 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(-0.8, 0.012, 1.8);
    rug.receiveShadow = true;
    this.group.add(rug);

    // window on the right wall with a warm sky
    const win = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.0),
      new THREE.MeshBasicMaterial({ color: 0xf6d9a8 }),
    );
    win.rotation.y = -Math.PI / 2;
    win.position.set(room.w / 2 - 0.11, 5.0, 2.8);
    this.group.add(win);
    const frame = mat(0x7a5a3c);
    for (const [w, h, x, y] of [[3.5, 0.16, 0, 1.05], [3.5, 0.16, 0, -1.05], [0.16, 2.2, -1.65, 0], [0.16, 2.2, 1.65, 0], [0.1, 2.0, 0, 0]]) {
      const b = box(0.16, h, 0.1, frame, 0, 0, 0);
      b.scale.x = w / 0.16 || 1;
      b.position.set(room.w / 2 - 0.15, 5.0 + y, 2.8 + x);
      b.rotation.y = -Math.PI / 2;
      this.group.add(b);
    }
    // curtains
    for (const z of [0.9, 4.7]) {
      const cur = box(0.16, 2.8, 0.7, mat(0xd9a6a0, { roughness: 0.95 }), room.w / 2 - 0.25, 5.0, z);
      cur.rotation.y = -Math.PI / 2;
      this.group.add(cur);
    }

    // ceiling beams
    for (let x = -10; x <= 10; x += 5) {
      this.group.add(box(0.22, 0.22, room.d, mat(0x6d5138), x, 9.2, 0));
    }
  }

  _buildLighting() {
    const hemi = new THREE.HemisphereLight(0xfff0d2, 0x6b5240, 1.35);
    this.group.add(hemi);
    const key = new THREE.DirectionalLight(0xffe0b0, 2.4);
    key.position.set(-7, 12, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -16;
    key.shadow.camera.right = 16;
    key.shadow.camera.top = 16;
    key.shadow.camera.bottom = -16;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.0006;
    key.shadow.radius = 2.5;
    this.scene.add(key);
    this.keyLights.push(key);

    const fill = new THREE.DirectionalLight(0x9cc4dc, 0.55);
    fill.position.set(10, 7, 8);
    this.scene.add(fill);

    // warm practical point lights
    for (const [x, y, z, color, intensity, dist] of [
      [-8.8, 5.2, 3.2, 0xffb066, 22, 8],
      [-6.9, 3.6, -5.0, 0xffc98a, 12, 5],
      [5.4, 6.8, -3.0, 0xff8a6a, 16, 7],
      [6.5, 7.4, 0.6, 0x8fc7ff, 12, 7],
      [0.3, 5.6, -7.9, 0xffd8a0, 8, 5],
    ]) {
      const p = new THREE.PointLight(color, intensity, dist, 2);
      p.position.set(x, y, z);
      this.scene.add(p);
      this.lamps.push({ light: p, base: intensity, phase: Math.random() * TAU });
    }

    // colored stage spotlights
    const target = new THREE.Object3D();
    target.position.set(6.0, 1.4, -2.5);
    this.scene.add(target);
    const specs = [
      { color: 0xff7a6a, pos: [3.4, 8.6, -1.2], intensity: 55 },
      { color: 0x7fb8ff, pos: [8.2, 8.6, -1.5], intensity: 45 },
      { color: 0xffcf7a, pos: [10.2, 7.8, 1.8], intensity: 38 },
      { color: 0xc58fff, pos: [-3.4, 8.4, -2.8], intensity: 26 },
    ];
    for (const s of specs) {
      const light = new THREE.SpotLight(s.color, s.intensity, 30, 0.62, 0.55, 1.2);
      light.position.set(...s.pos);
      light.target = target;
      light.castShadow = false;
      this.scene.add(light);
      this.spotlights.push({ light, base: s.intensity, hue: new THREE.Color(s.color) });
    }
    // light beams (visual cones)
    for (const s of specs) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(1.1, 7.8, 20, 1, true),
        new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.018, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      cone.position.set((s.pos[0] + 6) / 2, (s.pos[1] + 1.4) / 2, (s.pos[2] - 2.5) / 2);
      cone.lookAt(6, 1.4, -2.5);
      cone.rotateX(Math.PI / 2);
      // subtle light shafts off by default; the actual SpotLights still react
      // this.group.add(cone);
    }
  }

  // -------------------------------------------------------------- desk -----
  _buildDesk() {
    const d = this.config.studio.desk;
    const g = new THREE.Group();
    g.position.set(...d.pos);
    g.rotation.y = d.rotY || 0;
    this.group.add(g);
    const top = mat(0x8d5d3a, { roughness: 0.5 });
    const leg = mat(0x2a2420, { roughness: 0.65 });
    g.add(box(6.3, 0.18, 2.3, top, 0, 2.16, 0));
    for (const x of [-2.8, 2.8]) for (const z of [-0.8, 0.8]) g.add(box(0.16, 2.1, 0.16, leg, x, 1.05, z));
    // back panel
    g.add(box(6.2, 1.0, 0.08, mat(0x7a4f30), 0, 1.55, -1.05));
    // PC towers
    for (const x of [-2.2, 1.9]) {
      const pc = box(0.7, 1.25, 0.7, mat(0x262321), x, 0.65, -1.05);
      g.add(pc);
      for (let i = 0; i < 3; i++) {
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: [0x7fe0b0, 0xffc36a, 0xe0705a][i] }));
        led.position.set(x + 0.18 + i * 0.1, 0.9, -0.69);
        g.add(led);
      }
    }
    // mixing desk (angled) with knobs and faders
    const mixer = box(2.0, 0.16, 1.05, mat(0x2d2925, { roughness: 0.4 }), 0, 2.3, 0.42);
    mixer.rotation.x = -0.22;
    g.add(mixer);
    for (let i = 0; i < 8; i++) {
      const k = cyl(0.035, 0.035, 0.05, mat(0xd8b46a, { metalness: 0.2 }), -0.78 + i * 0.22, 2.4, 0.34, 10);
      g.add(k);
      const fader = box(0.04, 0.02, 0.22, mat(0x9dbb95), -0.78 + i * 0.22, 2.4, 0.63);
      g.add(fader);
    }
    // speakers
    for (const x of [-2.9, 2.9]) {
      g.add(box(0.62, 1.0, 0.55, mat(0x2a2522), x, 2.75, 0.15));
      g.add(cyl(0.17, 0.17, 0.06, mat(0x141312, { roughness: 0.5 }), x, 2.95, 0.46, 20));
      g.add(cyl(0.09, 0.09, 0.05, mat(0x141312), x, 2.6, 0.46, 16));
    }
    // little plant on desk
    const pot = cyl(0.16, 0.12, 0.22, mat(0xd08b6c), 2.45, 2.34, 0.7, 12);
    g.add(pot);
    for (let i = 0; i < 5; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mat(0x7e9d6a));
      leaf.scale.set(0.5, 1.6, 0.3);
      leaf.position.set(2.45 + Math.sin(i * 1.4) * 0.1, 2.56 + i * 0.03, 0.7 + Math.cos(i * 1.4) * 0.1);
      leaf.rotation.z = Math.sin(i) * 0.5;
      g.add(leaf);
    }
  }

  // ------------------------------------------------------------- stage -----
  _buildStage() {
    const s = this.config.studio.stage;
    const g = new THREE.Group();
    g.position.set(...s.pos);
    g.rotation.y = s.rotY || 0;
    this.group.add(g);
    const platform = box(5.2, 0.32, 3.0, mat(0x7c4f30), 0, 0.16, 0);
    g.add(platform);
    g.add(box(5.0, 0.05, 2.8, mat(0xa57045), 0, 0.33, 0));
    // backdrop
    g.add(box(5.0, 4.2, 0.16, mat(0x6d3f45), 0, 2.4, -1.5));
    for (let i = 0; i < 6; i++) {
      const curtain = box(0.75, 4.0, 0.2, mat(i % 2 ? 0x7d4a50 : 0x8a535a), -2.0 + i * 0.85, 2.3, -1.38);
      curtain.rotation.z = Math.sin(i) * 0.02;
      g.add(curtain);
    }
    // stage monitor wedge
    g.add(box(0.8, 0.4, 0.5, mat(0x2c2723), -1.8, 0.55, 0.45));
    // mic stand
    const mic = this._micStand(g, 1.6, 0.35, 0.9);
    mic.rotation.y = -0.4;
    // amp
    g.add(box(1.0, 0.8, 0.55, mat(0x2b2622), 2.1, 0.75, -0.4));
    g.add(cyl(0.27, 0.27, 0.04, mat(0x171514), 2.1, 0.85, -0.1, 24));
    g.add(box(0.8, 0.08, 0.05, mat(0xd9bd7f), 2.1, 1.08, -0.1));
    // poster above stage
    const p = this._posterPlane(posterTex('Live tonight', 'five tiny musicians · one large lamp', '#e0705a', 0.8, 12), 1.1, 1.5);
    p.position.set(0, 4.6, -1.28);
    g.add(p);
  }

  _micStand(parent, x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const metal = mat(0x3b3835, { metalness: 0.6, roughness: 0.4 });
    g.add(cyl(0.06, 0.06, 2.3, metal, 0, 1.15, 0, 10));
    const boom = cyl(0.035, 0.035, 1.2, metal, 0.45, 2.25, 0, 8);
    boom.rotation.z = 1.1;
    g.add(boom);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), mat(0x2a2826, { roughness: 0.3 }));
    head.position.set(0.9, 2.55, 0);
    g.add(head);
    g.add(cyl(0.1, 0.1, 0.1, mat(0x1e1c1a), 0.9, 2.45, 0, 10));
    const base = cyl(0.32, 0.38, 0.08, metal, 0, 0.04, 0, 16);
    g.add(base);
    parent.add(g);
    return g;
  }

  // ------------------------------------------------------- instruments -----
  _buildInstruments() {
    // stands / tables under the stations (the instruments themselves are
    // separate scene objects managed by flymusic/instruments)
    const wood = mat(0x7d5233);
    const uk = this.config.studio.ukulele;
    const ukStand = new THREE.Group();
    ukStand.position.set(uk.pos[0], 0, uk.pos[2]);
    this.group.add(ukStand);
    for (const [x, z] of [[-1.1, -0.7], [1.1, -0.7], [-1.1, 1.4], [1.1, 1.4]]) {
      ukStand.add(cyl(0.06, 0.08, 2.75, wood, x, 1.38, z, 8));
    }
    ukStand.add(box(2.7, 0.14, 2.5, mat(0x9a6a42), 0, 2.78, 0.3));
    ukStand.add(box(2.9, 0.08, 2.7, mat(0xc3925c), 0, 2.86, 0.3));

    const k = this.config.studio.keyboard;
    const kStand = new THREE.Group();
    kStand.position.set(k.pos[0], 0, k.pos[2]);
    this.group.add(kStand);
    for (const [x, z] of [[-1.2, -0.4], [1.2, -0.4], [-1.2, 0.5], [1.2, 0.5]]) {
      kStand.add(cyl(0.055, 0.07, 2.0, mat(0x4a4540, { metalness: 0.3 }), x, 1.0, z, 8));
    }
    kStand.add(box(3.0, 0.1, 1.3, mat(0x2e2a26), 0, 2.02, 0));

    const x = this.config.studio.xylophone;
    const xStand = new THREE.Group();
    xStand.position.set(x.pos[0], 0, x.pos[2]);
    this.group.add(xStand);
    for (const [dx, dz] of [[-1.2, -0.4], [1.2, -0.4], [-1.2, 0.4], [1.2, 0.4]]) {
      xStand.add(cyl(0.05, 0.065, 2.15, wood, dx, 1.08, dz, 8));
    }
    xStand.add(box(3.0, 0.1, 1.4, mat(0x8d5b35), 0, 2.17, 0));

    const dr = this.config.studio.drums;
    const dStand = new THREE.Group();
    dStand.position.set(dr.pos[0], 0, dr.pos[2]);
    this.group.add(dStand);
    dStand.add(cyl(0.7, 0.8, 0.7, mat(0x3a3330), 0, 0.35, 0, 20));
  }

  // --------------------------------------------------------- chalkboard ----
  _buildChalkboard() {
    const cp = this.config.studio.chalkboard.pos;
    const g = new THREE.Group();
    g.position.set(...cp);
    this.group.add(g);
    const frame = box(5.0, 2.9, 0.16, mat(0x7a5232), 0, 0, 0);
    g.add(frame);
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(4.7, 2.6),
      new THREE.MeshBasicMaterial({ color: 0x304137 }),
    );
    board.position.z = 0.09;
    g.add(board);
    const { c, g: cg } = canvas(1024, 566);
    this.chalkCanvas = c;
    this.chalkCtx = cg;
    this.chalkTex = new THREE.CanvasTexture(c);
    this.chalkTex.colorSpace = THREE.SRGBColorSpace;
    this.chalkTex.anisotropy = 4;
    this.chalkMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.7, 2.6),
      new THREE.MeshBasicMaterial({ map: this.chalkTex, transparent: true }),
    );
    this.chalkMesh.position.z = 0.095;
    g.add(this.chalkMesh);
    // chalk tray
    g.add(box(4.4, 0.08, 0.18, mat(0x8d5b35), 0, -1.36, 0.18));
    for (const x of [-1.2, 0.1, 1.4]) {
      const chalk = box(0.06, 0.06, 0.32, mat([0xf0e6cf, 0xe0705a, 0x9dbb95][Math.floor(Math.random() * 3)]), x, -1.29, 0.22);
      chalk.rotation.z = Math.random() * 0.2;
      g.add(chalk);
    }
  }

  _drawChalkboard(data = {}) {
    const g = this.chalkCtx;
    if (!g) return;
    const W = 1024;
    const H = 566;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#304137';
    g.fillRect(0, 0, W, H);
    // chalk dust
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(230,240,225,${Math.random() * 0.035})`;
      g.beginPath();
      g.arc(Math.random() * W, Math.random() * H, Math.random() * 2.2, 0, TAU);
      g.fill();
    }
    g.strokeStyle = 'rgba(240,236,220,0.14)';
    g.lineWidth = 2;
    g.strokeRect(22, 22, W - 44, H - 44);
    g.strokeStyle = 'rgba(240,236,220,0.08)';
    g.strokeRect(30, 30, W - 60, H - 60);

    g.fillStyle = '#f3eee0';
    g.font = '700 38px Georgia, serif';
    const stage = data.stage ?? 1;
    const title = data.stageTitle || `Stage ${stage}`;
    g.fillText(title, 50, 86);
    g.strokeStyle = 'rgba(243,238,224,0.5)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(50, 100);
    g.lineTo(W - 50, 100);
    g.stroke();

    g.font = '500 22px "DM Sans", sans-serif';
    g.fillStyle = '#e8e2d2';
    wrapText(g, data.lesson || 'Today: land on the string, and make one clean sound.', 50, 142, W - 100, 30);

    g.font = '600 20px "DM Mono", monospace';
    g.fillStyle = '#f0d49a';
    g.fillText(data.examLine || 'Exam: land, pluck, listen.', 50, 216);

    // metrics / report card
    const lines = data.reportLines || [];
    g.font = '17px "DM Mono", monospace';
    g.fillStyle = '#cfe4d3';
    lines.slice(0, 7).forEach((line, i) => {
      g.fillText(line, 50, 258 + i * 27);
    });

    // right side: band progress + current note
    g.fillStyle = 'rgba(240,230,205,0.85)';
    g.font = '600 18px "DM Mono", monospace';
    g.fillText('THE BAND', W - 340, 142);
    const flies = data.flies || [];
    flies.slice(0, 6).forEach((f, i) => {
      g.fillStyle = f.color || '#f0d49a';
      g.beginPath();
      g.arc(W - 326, 170 + i * 35, 7, 0, TAU);
      g.fill();
      g.fillStyle = '#e8e2d2';
      g.font = '16px "DM Mono", monospace';
      g.fillText(`${f.name} · st ${f.stage} · ${Math.round((f.best || 0) * 100)}%`, W - 306, 176 + i * 35);
    });
    if (data.targetNote) {
      g.fillStyle = '#f0d49a';
      g.font = '700 28px Georgia, serif';
      g.fillText(`♪ ${data.targetNote}`, W - 330, 410);
    }
    if (data.tempo) {
      g.fillStyle = 'rgba(232,226,210,0.72)';
      g.font = '17px "DM Mono", monospace';
      g.fillText(`${data.key || 'C'} ${data.scale || ''} · ${data.tempo} BPM`, W - 330, 445);
    }
    // doodle fly
    g.strokeStyle = 'rgba(240,230,205,0.35)';
    g.lineWidth = 2;
    g.beginPath();
    g.ellipse(W - 130, 500, 30, 16, 0.2, 0, TAU);
    g.stroke();
    g.beginPath();
    g.ellipse(W - 175, 478, 16, 10, -0.6, 0, TAU);
    g.stroke();
    g.beginPath();
    g.ellipse(W - 88, 466, 14, 8, 0.7, 0, TAU);
    g.stroke();
    g.beginPath();
    g.arc(W - 178, 474, 2.5, 0, TAU);
    g.stroke();
    this.chalkTex.needsUpdate = true;
  }


  /**
   * Merge static studio props by material. The room has hundreds of little
   * boxes/cylinders; batching them keeps the draw-call count sane on laptops.
   * Interactive canvases (chalkboard, posters) stay as separate meshes.
   */
  _mergeStatic() {
    const exclude = new Set([this.chalkMesh, ...this.posters.map((p) => p.mesh)]);
    const byMat = new Map();
    const meshes = [];
    this.group.traverse((o) => {
      if (!o.isMesh || exclude.has(o) || o.userData.noMerge) return;
      if (!o.geometry || !o.material || Array.isArray(o.material)) return;
      if (o.material.transparent || o.material.map?.isCanvasTexture) return;
      meshes.push(o);
    });
    if (!meshes.length) return;
    for (const m of meshes) {
      const key = m.material.uuid;
      if (!byMat.has(key)) byMat.set(key, { material: m.material, geos: [] });
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      // normalise attributes so mergeGeometries accepts every prop
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      if (!g.index) {
        const count = g.attributes.position.count;
        const idx = new Uint32Array(count);
        for (let i = 0; i < count; i++) idx[i] = i;
        g.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      byMat.get(key).geos.push(g);
    }
    for (const entry of byMat.values()) {
      if (entry.geos.length < 2) {
        entry.geos.forEach((g) => g.dispose());
        continue;
      }
      const merged = mergeGeometries(entry.geos, false);
      entry.geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, entry.material);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      mesh.userData.noMerge = true;
      this.group.add(mesh);
    }
    // remove the originals that were folded into merged meshes
    const removed = new Set();
    for (const m of meshes) {
      if (!byMat.get(m.material.uuid) || byMat.get(m.material.uuid).geos.length < 2) continue;
      m.parent?.remove(m);
      removed.add(m);
    }
    // dispose only geometries; materials are shared/cached
    for (const m of removed) m.geometry?.dispose?.();
  }

  setChalkboard(data) {
    this._drawChalkboard(data);
  }

  // ------------------------------------------------------------ Hall ------
  _buildHall() {
    const h = this.config.studio.hall.pos;
    const g = new THREE.Group();
    g.position.set(...h);
    this.group.add(g);
    const frame = mat(0x6e4a2e);
    const cols = 3;
    const rows = 2;
    for (let i = 0; i < cols * rows; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - 1) * 1.55;
      const y = -row * 2.05;
      const f = box(1.36, 1.8, 0.1, frame, x, y, 0);
      g.add(f);
      const plane = this._posterPlane(posterTex('Empty frame', 'a song will live here', '#d9c8ae', 0, null), 1.18, 1.61);
      plane.position.set(x, y, 0.07);
      plane.userData.songIndex = i;
      g.add(plane);
      this.posters.push({ mesh: plane, index: i, song: null });
    }
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 0.42),
      new THREE.MeshBasicMaterial({ map: (() => {
        const { c, g: cg } = canvas(512, 60);
        cg.fillStyle = '#f5edda';
        cg.fillRect(0, 0, 512, 60);
        cg.fillStyle = '#5a4633';
        cg.font = '700 26px Georgia, serif';
        cg.textAlign = 'center';
        cg.fillText('HALL OF SONGS', 256, 38);
        return tex(c);
      })(), transparent: true }),
    );
    label.position.set(0, 1.45, 0.06);
    g.add(label);
  }

  setHallSongs(songs = []) {
    this.songs = songs;
    for (const p of this.posters) {
      if (p.decorative) continue;
      const song = songs[p.index] || null;
      p.song = song;
      const texture = song
        ? posterTex(song.title || 'Untitled', `${song.key || 'C'} · ${song.bpm || 92} BPM`, p.index % 3 === 0 ? '#e0a0b8' : p.index % 3 === 1 ? '#a9c7a3' : '#e3c7a8', song.score, song.seed)
        : posterTex('Empty frame', 'a song will live here', '#d9c8ae', 0, null);
      p.mesh.material.map = texture;
      p.mesh.material.needsUpdate = true;
    }
  }

  _posterPlane(texture, w, h) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    );
    m.userData.pickable = true;
    this.pickables.push(m);
    return m;
  }

  // --------------------------------------------------------- furniture -----
  _buildFurniture() {
    const c = this.config.studio.couch.pos;
    const g = new THREE.Group();
    g.position.set(...c);
    g.rotation.y = 0.28;
    this.group.add(g);
    const fabric = mat(0xd9a6a0, { roughness: 0.96 });
    const fabric2 = mat(0xc98f8b, { roughness: 0.96 });
    g.add(box(3.6, 0.45, 1.5, fabric, 0, 0.55, 0));
    g.add(box(3.5, 1.0, 0.36, fabric2, 0, 1.05, -0.62));
    g.add(box(0.35, 0.85, 1.4, fabric2, -1.75, 0.95, 0));
    g.add(box(0.35, 0.85, 1.4, fabric2, 1.75, 0.95, 0));
    g.add(box(1.55, 0.22, 1.2, mat(0xe8c4bd), -0.82, 0.82, 0.06));
    g.add(box(1.55, 0.22, 1.2, mat(0xe8c4bd), 0.82, 0.82, 0.06));
    for (const [x, z] of [[-1.5, 0.55], [1.5, 0.55], [-1.5, -0.55], [1.5, -0.55]]) g.add(cyl(0.09, 0.1, 0.35, mat(0x6d4c35), x, 0.18, z, 8));
    // throw blanket
    const blanket = box(1.1, 0.05, 1.2, mat(0x8fa88a), 1.1, 0.95, 0.15);
    blanket.rotation.z = 0.05;
    g.add(blanket);
    // plant beside couch
    this._plant(-10.4, 0, 3.1, 1.05);
    this._plant(10.3, 0, -7.2, 1.2);
    this._plant(9.8, 0, 5.9, 0.85);
    // shelf on back wall
    const shelf = box(3.2, 0.12, 0.55, mat(0x7a5232), -10.1, 3.0, -8.55);
    this.group.add(shelf);
    for (let i = 0; i < 7; i++) {
      const book = box(0.16, 0.5 + Math.random() * 0.3, 0.35, mat([0x9dbb95, 0xe0a0b8, 0xd9bd7f, 0x7fb8d9][i % 4]), -11.4 + i * 0.22, 3.32, -8.55);
      this.group.add(book);
    }
    // records leaning
    for (let i = 0; i < 4; i++) {
      const rec = cyl(0.42, 0.42, 0.04, mat(0x1e1b19), -9.3 + i * 0.06, 3.28, -8.6, 20);
      rec.rotation.x = Math.PI / 2;
      rec.rotation.z = 0.1;
      this.group.add(rec);
    }
    // cables
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 });
    const curves = [
      [[-6.2, 0.03, -4.6], [-5.4, 0.02, -3.2], [-4.8, 0.03, -1.9], [-4.1, 0.02, -0.8]],
      [[3.2, 0.03, -4.5], [3.8, 0.02, -2.8], [4.5, 0.03, -1.2], [5.3, 0.02, 0.6]],
      [[6.8, 0.03, 1.6], [5.4, 0.02, 2.9], [3.2, 0.03, 3.4], [1.4, 0.02, 3.1]],
    ];
    for (const cps of curves) {
      const curve = new THREE.CatmullRomCurve3(cps.map((p) => new THREE.Vector3(...p)));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.035, 5, false), cableMat);
      this.group.add(tube);
    }
  }

  _plant(x, y, z, scale = 1) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.scale.setScalar(scale);
    this.group.add(g);
    g.add(cyl(0.42, 0.32, 0.6, mat(0xc17e5e), 0, 0.3, 0, 18));
    g.add(cyl(0.38, 0.4, 0.05, mat(0x5c4632), 0, 0.58, 0, 18));
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + Math.random() * 0.4;
      const h = 1.0 + Math.random() * 0.9;
      const stem = cyl(0.025, 0.03, h, mat(0x4f6b45), Math.cos(a) * 0.12, 0.58 + h / 2, Math.sin(a) * 0.12, 6);
      stem.rotation.z = Math.cos(a) * 0.22;
      stem.rotation.x = Math.sin(a) * 0.22;
      g.add(stem);
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mat(i % 3 ? 0x7e9d6a : 0x91ad78));
      leaf.scale.set(0.5, 0.22, 0.85);
      leaf.position.set(Math.cos(a) * (0.3 + Math.random() * 0.2), 0.58 + h, Math.sin(a) * (0.3 + Math.random() * 0.2));
      leaf.rotation.set(Math.random() * 0.8, a, Math.random() * 0.5);
      g.add(leaf);
    }
  }

  _buildLightsProps() {
    // floor lamp
    const lamp = new THREE.Group();
    lamp.position.set(-10.1, 0, 1.8);
    this.group.add(lamp);
    lamp.add(cyl(0.3, 0.36, 0.1, mat(0x3a332d), 0, 0.05, 0, 16));
    lamp.add(cyl(0.045, 0.045, 4.3, mat(0x3a332d), 0, 2.2, 0, 8));
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.8, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0xf0d5a6, emissive: 0xffb066, emissiveIntensity: 0.65, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
    shade.position.set(0, 4.4, 0);
    lamp.add(shade);
    const bulb = new THREE.PointLight(0xffb066, 18, 7, 2);
    bulb.position.set(0, 4.3, 0);
    lamp.add(bulb);
    this.lamps.push({ light: bulb, base: 18, phase: 1.2 });
    // desk lamp
    const dl = new THREE.Group();
    dl.position.set(-6.4, 2.25, -4.9);
    this.group.add(dl);
    dl.add(cyl(0.12, 0.16, 0.05, mat(0x2c2825), 0, 0.02, 0, 12));
    const arm = cyl(0.03, 0.03, 0.8, mat(0x2c2825), 0.15, 0.4, 0, 6);
    arm.rotation.z = -0.5;
    dl.add(arm);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.28, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xd9bd7f, emissive: 0xffc36a, emissiveIntensity: 0.4, side: THREE.DoubleSide }));
    head.position.set(0.42, 0.75, 0);
    head.rotation.z = -0.9;
    dl.add(head);
    // posters on the wall
    const posterSpots = [
      [-3.0, 5.3, -8.86, '#e0a0b8', 'Tour poster', 'the fly band · autumn room tour', 0.9],
      [3.4, 5.6, -8.86, '#a9c7a3', 'Practice', 'every day, one small note', 0.7],
      [10.6, 4.7, 1.2, '#e3c7a8', 'Good flies', 'listen first', 0.6],
    ];
    for (const [x, y, z, color, title, sub, sc] of posterSpots) {
      const p = this._posterPlane(posterTex(title, sub, color, sc, 1), 1.4, 1.85);
      p.position.set(x, y, z);
      if (x > 9) {
        p.rotation.y = -Math.PI / 2;
        p.position.x = 11.86;
      }
      this.group.add(p);
      this.posters.push({ mesh: p, index: -1, song: null, decorative: true });
    }
    // a little clock
    const clock = new THREE.Group();
    clock.position.set(-1.8, 6.8, -8.82);
    this.group.add(clock);
    clock.add(cyl(0.42, 0.42, 0.08, mat(0xf2ead8), 0, 0, 0, 28).rotateX(Math.PI / 2));
    clock.add(cyl(0.03, 0.03, 0.05, mat(0x3a332d), 0, 0, 0.07, 8));
  }

  // --------------------------------------------------------- colliders -----
  _buildColliders() {
    const room = this.config.studio.room;
    const add = (x, y, z, w, h, d) => this.colliders.push({ b: aabb(x, y, z, w, h, d) });
    add(0, -0.4, 0, room.w, 0.8, room.d); // floor
    add(0, room.h + 0.4, 0, room.w, 0.8, room.d); // ceiling
    add(0, room.h / 2, -room.d / 2 - 0.2, room.w, room.h, 0.4);
    add(-room.w / 2 - 0.2, room.h / 2, 0, 0.4, room.h, room.d);
    add(room.w / 2 + 0.2, room.h / 2, 0, 0.4, room.h, room.d);
    // desk
    const d = this.config.studio.desk;
    add(d.pos[0], 1.1, d.pos[2], 6.3, 2.2, 2.3);
    // stage
    const s = this.config.studio.stage;
    add(s.pos[0], 0.16, s.pos[2], 5.2, 0.32, 3.0);
    add(s.pos[0], 2.4, s.pos[2] - 1.4, 5.0, 4.2, 0.3);
    // couch
    const c = this.config.studio.couch.pos;
    add(c[0], 0.6, c[2], 3.8, 1.2, 1.6);
    // plant pots
    add(10.3, 0.3, -7.2, 0.8, 0.6, 0.8);
    add(-10.4, 0.3, 3.1, 0.7, 0.6, 0.7);
    // instrument stands
    const uk = this.config.studio.ukulele;
    add(uk.pos[0], 1.4, uk.pos[2] + 0.3, 2.8, 2.8, 2.5);
    const k = this.config.studio.keyboard;
    add(k.pos[0], 1.0, k.pos[2], 3.0, 2.0, 1.3);
    const x = this.config.studio.xylophone;
    add(x.pos[0], 1.05, x.pos[2], 3.0, 2.1, 1.4);
    const dr = this.config.studio.drums;
    add(dr.pos[0], 0.35, dr.pos[2], 1.4, 0.7, 1.4);
    // lamp
    add(-10.1, 2.2, 1.8, 0.4, 4.4, 0.4);
  }

  // ----------------------------------------------------------- update ------
  update(dt, time, state = {}) {
    this.particles.update(dt);
    if (this.config.ui.showMonitors !== false) {
      const now = performance.now();
      if (now - this._lastMonitor > 1000 / (this.config.ui.monitorHz || 15)) {
        this.monitors.update(state);
        this._lastMonitor = now;
      }
    }
    const bands = state.bands || { low: 0, mid: 0, high: 0 };
    const pulse = state.beatPulse ?? 0;
    for (let i = 0; i < this.spotlights.length; i++) {
      const s = this.spotlights[i];
      const band = i % 3 === 0 ? bands.low : i % 3 === 1 ? bands.mid : bands.high;
      s.light.intensity = s.base * (0.68 + band * 1.5 + pulse * 0.55);
      const hue = (s.hue.getHSL({ h: 0, s: 0, l: 0 }), s.hue);
      // slight colour drift with the music
      s.light.color.copy(s.hue).offsetHSL(Math.sin(time * 0.4 + i) * 0.03, 0, band * 0.08);
    }
    for (const l of this.lamps) {
      l.light.intensity = l.base * (0.92 + Math.sin(time * 7.2 + l.phase) * 0.02 + bands.low * 0.25);
    }
    // marker / instrument pulses handled by their owners
  }

  spawnParticles(position, color, count = 6) {
    this.particles.spawnNote(position, color, count);
  }

  trail(id, color) {
    return this.particles.trail(id, color);
  }

  // ---------------------------------------------------------- raycast ------
  raycast(raycaster, ukulele, stations) {
    // posters first (wall-mounted, visually in front)
    const posterHits = raycaster.intersectObjects(this.posters.map((p) => p.mesh), false);
    if (posterHits.length) {
      const p = this.posters.find((x) => x.mesh === posterHits[0].object);
      if (p && p.song) return { type: 'poster', song: p.song, poster: p };
    }
    if (ukulele) {
      const c = ukulele.raycast(raycaster);
      if (c) return { type: 'ukulele', contact: c };
    }
    if (stations) {
      for (const [key, st] of Object.entries(stations)) {
        const c = st.raycast(raycaster);
        if (c) return { type: key, contact: c, station: st };
      }
    }
    return null;
  }

  tourPose(t) {
    // 34 s scripted flythrough: wide → desk → ukulele → stage → top
    const path = [
      { p: [0.5, 8.6, 15.5], l: [0, 3.1, -0.4] },
      { p: [-6.2, 4.6, 6.8], l: [-6.8, 2.7, -4.8] },
      { p: [-1.2, 4.1, 3.2], l: [-4.1, 3.3, -1.8] },
      { p: [3.1, 3.7, 2.6], l: [6.6, 1.9, -3.2] },
      { p: [8.9, 3.5, 2.1], l: [6.6, 1.9, -3.2] },
      { p: [2.2, 7.4, 5.2], l: [0, 2.4, -3.8] },
      { p: [0.5, 8.6, 15.5], l: [0, 3.1, -0.4] },
    ];
    const n = path.length - 1;
    const f = clamp(t, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const u = f - i;
    const e = u * u * (3 - 2 * u);
    const a = path[i];
    const b = path[i + 1];
    return {
      pos: new THREE.Vector3(...a.p).lerp(new THREE.Vector3(...b.p), e),
      look: new THREE.Vector3(...a.l).lerp(new THREE.Vector3(...b.l), e),
    };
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
