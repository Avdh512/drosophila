import * as THREE from '../vendor/three.module.min.js';

const UP = new THREE.Vector3(0, 1, 0);
const FLOOR = 0.07;
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _dir = new THREE.Vector3();

export const FLY_COLORS = ['#e0705a', '#6f9fe0', '#d9bd7f', '#9dbb95'];
export const ARENA_SLOTS = [[0, 0]];

function gradientMap() {
  const data = new Uint8Array([52, 112, 172, 232]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0f0b';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#1b2a1e';
  g.beginPath();
  g.arc(10, 10, 2.2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#16251a';
  g.beginPath();
  g.arc(74, 74, 1.4, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(46, 46);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cyl(r, h, mat) {
  const geo = new THREE.CylinderGeometry(r, r * 0.82, h, 6, 1);
  geo.translate(0, h / 2, 0);
  return new THREE.Mesh(geo, mat);
}

let _gridTex = null;
function gridTexture() {
  if (_gridTex) return _gridTex;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(214,232,234,0.30)';
  g.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    const p = i * 64;
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(0, p);
    g.lineTo(512, p);
    g.stroke();
  }
  g.strokeStyle = 'rgba(226,240,240,0.45)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 256);
  g.lineTo(512, 256);
  g.stroke();
  g.beginPath();
  g.moveTo(256, 0);
  g.lineTo(256, 512);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _gridTex = t;
  return t;
}

let _wingTex = null;
function wingTexture() {
  if (_wingTex) return _wingTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 256);
  g.beginPath();
  g.moveTo(64, 8);
  g.bezierCurveTo(122, 38, 124, 202, 64, 248);
  g.bezierCurveTo(4, 202, 6, 38, 64, 8);
  g.closePath();
  g.fillStyle = 'rgba(224,238,246,0.3)';
  g.fill();
  g.strokeStyle = 'rgba(118,150,164,0.6)';
  g.lineWidth = 3;
  g.stroke();
  g.lineWidth = 1.7;
  for (let i = 0; i < 7; i++) {
    const tx = 14 + i * 16;
    g.beginPath();
    g.moveTo(64, 238);
    g.quadraticCurveTo(64 + (tx - 64) * 0.35, 150, tx, 26 + Math.abs(i - 3) * 9);
    g.stroke();
  }
  for (const y of [82, 134, 186]) {
    g.beginPath();
    g.moveTo(12, y);
    g.lineTo(116, y - 14);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _wingTex = t;
  return t;
}

export class World {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b100c');
    this.scene.fog = new THREE.FogExp2('#0b100c', 0.034);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    this.cam = {
      yaw: 0,
      pitch: 0.52,
      dist: 8.8,
      target: new THREE.Vector3(0, 0, 0.1),
      wantYaw: 0,
      wantpitch: 0.52,
      wantDist: 8.8,
      wantTarget: new THREE.Vector3(0, 0, 0.1),
    };

    this.grad = gradientMap();
    this.buildLights();
    this.buildGround();
    this.arenas = [];
    this.platforms = [];
    for (let i = 0; i < ARENA_SLOTS.length; i++) this.buildArena(i);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.resize();
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xb9d0bd, 0x0b100c, 1.25));

    const key = new THREE.DirectionalLight(0xffe6c6, 2.5);
    key.position.set(7, 13, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -12;
    key.shadow.camera.right = 12;
    key.shadow.camera.top = 12;
    key.shadow.camera.bottom = -12;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 44;
    key.shadow.bias = -0.0006;
    key.shadow.radius = 2.5;
    this.scene.add(key);
    this.key = key;

    const rim = new THREE.DirectionalLight(0x8fb6ff, 1.05);
    rim.position.set(-9, 5, -9);
    this.scene.add(rim);

    const warm = new THREE.PointLight(0xffb066, 22, 36, 1.6);
    warm.position.set(0, 5.5, -6);
    this.scene.add(warm);
  }

  buildGround() {
    const tex = dotTexture();
    const geo = new THREE.CircleGeometry(70, 64);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // a soft pool of light under the campus
    const glowGeo = new THREE.CircleGeometry(12, 48);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x2a3c50,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.y = 0.0;
    this.scene.add(glow);
  }

  buildArena(i) {
    const [x, z] = ARENA_SLOTS[i];
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.scene.add(group);

    const R = 3.35;
    const top = new THREE.CylinderGeometry(R, R + 0.06, 0.07, 80);
    const topMat = new THREE.MeshToonMaterial({ color: 0x1a2a2b, gradientMap: this.grad });
    const platform = new THREE.Mesh(top, topMat);
    platform.position.y = 0.035;
    platform.receiveShadow = true;
    group.add(platform);
    this.platforms.push(platform);

    // specimen-stage grid floor
    const grid = new THREE.Mesh(
      new THREE.CircleGeometry(R - 0.02, 80),
      new THREE.MeshBasicMaterial({ map: gridTexture(), transparent: true }),
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = FLOOR + 0.001;
    group.add(grid);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(R + 0.005, 0.026, 6, 120),
      new THREE.MeshBasicMaterial({ color: 0xc7d8cd }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = FLOOR + 0.004;
    group.add(rim);

    const chalkMat = new THREE.MeshBasicMaterial({
      color: 0xe9e2cc,
      transparent: true,
      opacity: 0.16,
    });
    const chalk = new THREE.Mesh(new THREE.TorusGeometry(R - 0.32, 0.006, 5, 120), chalkMat);
    chalk.rotation.x = Math.PI / 2;
    chalk.position.y = FLOOR + 0.003;
    group.add(chalk);

    // a coloured disc under each fly so you can tell them apart in the scrum
    const markers = [];
    for (let k = 0; k < FLY_COLORS.length; k++) {
      const m = new THREE.Mesh(
        new THREE.TorusGeometry(0.32, 0.01, 5, 36),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(FLY_COLORS[k]),
          transparent: true,
          opacity: 0.9,
        }),
      );
      m.rotation.x = Math.PI / 2;
      m.position.y = FLOOR + 0.012;
      group.add(m);
      markers.push(m);
    }

    const arena = {
      i,
      x,
      z,
      R,
      group,
      platform,
      chalkMat,
      markers,
      fly: [],
      legs: [],
      legSegs: [],
      wings: [],
      proboscis: [],
      trail: [],
      trailArr: [],
      trailPts: [],
      trailN: 110,
      eatT: [-1, -1, -1, -1],
      catchX: [0, 0, 0, 0],
      catchZ: [0, 0, 0, 0],
    };

    this.arenas.push(arena);
    for (let k = 0; k < FLY_COLORS.length; k++) {
      this.buildFly(arena, k);
      this.buildTrail(arena, k);
    }
    this.buildSpider(arena);
  }

  buildFly(arena, k) {
    const accent = new THREE.Color(FLY_COLORS[k]);
    const body = new THREE.MeshStandardMaterial({
      color: k === 3 ? 0xc97f46 : 0xd98a4f,
      roughness: 0.58,
      metalness: 0.04,
    });
    const body2 = new THREE.MeshStandardMaterial({ color: 0xac6538, roughness: 0.72 });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: k === 1 ? 0x8f1414 : 0xc0151d,
      roughness: 0.26,
      metalness: 0.12,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.85 });

    const g = new THREE.Group();
    arena.group.add(g);

    // abdomen
    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), body);
    abdomen.scale.set(0.12, 0.108, 0.185);
    abdomen.position.set(0, 0.155, -0.14);
    abdomen.castShadow = true;
    g.add(abdomen);
    for (const z of [-0.07, -0.145, -0.22]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 5, 26), body2);
      band.scale.set(0.113, 0.1, 1);
      band.position.set(0, 0.155, z);
      g.add(band);
    }

    // thorax with bristles
    const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), body);
    thorax.scale.set(0.12, 0.112, 0.13);
    thorax.position.set(0, 0.17, 0.015);
    thorax.castShadow = true;
    g.add(thorax);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const bristle = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.03, 4), dark);
      bristle.position.set(Math.cos(a) * 0.072, 0.262, 0.015 + Math.sin(a) * 0.078);
      bristle.rotation.set(-0.35, 0, Math.cos(a) * 0.45);
      g.add(bristle);
    }

    // head + the big compound eyes
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), body);
    head.scale.set(0.085, 0.082, 0.078);
    head.position.set(0, 0.178, 0.16);
    head.castShadow = true;
    g.add(head);

    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), eyeMat);
      eye.scale.set(0.055, 0.063, 0.055);
      eye.position.set(s * 0.05, 0.193, 0.184);
      g.add(eye);
      const shine = new THREE.Mesh(
        new THREE.SphereGeometry(0.009, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xffd7cf }),
      );
      shine.position.set(s * 0.062, 0.212, 0.212);
      g.add(shine);
    }

    for (const [dx, dz] of [
      [-0.022, 0.16],
      [0, 0.17],
      [0.022, 0.16],
    ]) {
      const o = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), dark);
      o.position.set(dx, 0.247, dz);
      g.add(o);
    }

    const antMat = new THREE.MeshStandardMaterial({ color: 0x3a2415, roughness: 0.8 });
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0035, 0.1, 5), antMat);
      a.position.set(s * 0.031, 0.224, 0.208);
      a.rotation.set(-1.0, 0, s * 0.35);
      g.add(a);
      const club = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), antMat);
      club.scale.set(1, 1.6, 1);
      club.position.set(s * 0.058, 0.244, 0.262);
      g.add(club);
    }

    const proboscis = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.007, 0.07, 6), dark);
    proboscis.position.set(0, 0.136, 0.19);
    proboscis.rotation.x = 1.1;
    proboscis.scale.y = 0.4;
    g.add(proboscis);

    // translucent, veined wings
    const wingMat = new THREE.MeshBasicMaterial({
      map: wingTexture(),
      color: accent.clone().lerp(new THREE.Color('#ffffff'), 0.55),
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wings = [];
    for (const s of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.46), wingMat);
      w.position.set(s * 0.075, 0.256, -0.08);
      w.rotation.set(-Math.PI / 2 + 0.16, 0, s * 0.34);
      g.add(w);
      wings.push(w);
    }

    // legs live in world space; three segments per leg
    const legs = new THREE.Group();
    arena.group.add(legs);
    const legMat = new THREE.MeshStandardMaterial({ color: 0xc07a44, roughness: 0.7 });
    const segs = [];
    for (let s = 0; s < 18; s++) {
      const m = cyl(0.0088, 1, legMat);
      m.castShadow = false;
      legs.add(m);
      segs.push(m);
    }

    arena.fly[k] = g;
    arena.legs[k] = legs;
    arena.legSegs[k] = segs;
    arena.wings[k] = wings;
    arena.proboscis[k] = proboscis;
  }

  buildSpider(arena) {
    const g = new THREE.Group();
    g.position.set(0, 0, 0);
    arena.group.add(g);

    const bodyMat = new THREE.MeshToonMaterial({ color: 0x5c3550, gradientMap: this.grad });
    const legMat = new THREE.MeshToonMaterial({ color: 0x45293c, gradientMap: this.grad });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff5c5c });

    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), bodyMat);
    abdomen.scale.set(0.135, 0.12, 0.16);
    abdomen.position.set(0, 0.15, -0.06);
    abdomen.castShadow = true;
    g.add(abdomen);

    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), bodyMat);
    head.scale.set(0.085, 0.075, 0.08);
    head.position.set(0, 0.135, 0.1);
    head.castShadow = true;
    g.add(head);

    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 8), eyeMat);
      e.position.set(s * 0.032, 0.152, 0.155);
      g.add(e);
    }

    const legs = [];
    for (let k = 0; k < 8; k++) {
      const side = k < 4 ? -1 : 1;
      const idx = k % 4;
      const m = cyl(0.007, 1, legMat);
      m.castShadow = true;
      g.add(m);
      legs.push({ mesh: m, side, idx });
    }

    arena.spider = g;
    arena.spiderLegs = legs;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.3, 0.009, 4, 40),
      new THREE.MeshBasicMaterial({ color: 0xff6b5c, transparent: true, opacity: 0.5 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = FLOOR + 0.004;
    arena.group.add(ring);
    arena.spiderRing = ring;
  }

  buildTrail(arena, k) {
    const geo = new THREE.BufferGeometry();
    const n = arena.trailN;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr[i * 3 + 1] = -10;
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(FLY_COLORS[k]),
      transparent: true,
      opacity: 0.3,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    arena.group.add(line);
    arena.trail[k] = line;
    arena.trailArr[k] = arr;
    arena.trailPts[k] = [];
  }

  pushTrail(arena, k, x, z) {
    const pts = arena.trailPts[k];
    pts.push(x, z);
    if (pts.length > arena.trailN * 2) pts.splice(0, pts.length - arena.trailN * 2);
    const arr = arena.trailArr[k];
    arr.fill(-10);
    const count = pts.length / 2;
    for (let i = 0; i < count; i++) {
      arr[i * 3] = pts[i * 2];
      arr[i * 3 + 1] = FLOOR + 0.02;
      arr[i * 3 + 2] = pts[i * 2 + 1];
    }
    arena.trail[k].geometry.attributes.position.needsUpdate = true;
  }

  clearTrail(arena, k) {
    arena.trailPts[k].length = 0;
    arena.trailArr[k].fill(-10);
    arena.trail[k].geometry.attributes.position.needsUpdate = true;
  }

  updateFly(arena, k, walker, t, dt) {
    const g = arena.fly[k];
    const S = 1.7;
    const bob =
      Math.sin(walker.gait * Math.PI * 2) * 0.005 + Math.sin(walker.gait * Math.PI * 4) * 0.002;
    g.position.set(walker.x, FLOOR + 0.016 + bob, walker.z);
    g.rotation.set(0, walker.psi, -walker.omega * 0.05);
    g.scale.setScalar(S);

    const sp = Math.min(1, Math.hypot(walker.vx, walker.vz));
    const flutter = Math.sin(t * 44 + k) * (0.06 + sp * 0.18);
    arena.wings[k][0].rotation.z = 0.34 + flutter;
    arena.wings[k][1].rotation.z = -0.34 - flutter;

    const eating = arena.eatT[k] >= 0 && arena.eatT[k] < 1.1;
    const ext = eating ? 1.7 + Math.sin(t * 24) * 0.22 : 0.4;
    arena.proboscis[k].scale.y += (ext - arena.proboscis[k].scale.y) * Math.min(1, dt * 14);

    // three-segment legs with a raised insect knee
    const segs = arena.legSegs[k];
    const hy = FLOOR + 0.152 * S + bob;
    for (let i = 0; i < 6; i++) {
      const hx = walker.x + (walker.hipX[i] - walker.x) * S;
      const hz = walker.z + (walker.hipZ[i] - walker.z) * S;
      const fx = walker.x + (walker.fx[i] - walker.x) * S;
      const fz = walker.z + (walker.fz[i] - walker.z) * S;
      const fy = FLOOR + walker.fy[i] * S + 0.008;

      _va.set(hx, hy, hz);
      _vb.set(hx + (fx - hx) * 0.32, FLOOR + (0.245 + Math.sin(t * 3 + i) * 0.004) * S, hz + (fz - hz) * 0.32);
      _vc.set(hx + (fx - hx) * 0.70, FLOOR + 0.085 * S, hz + (fz - hz) * 0.70);
      this.placeSeg(segs[i * 3], _va, _vb);
      this.placeSeg(segs[i * 3 + 1], _vb, _vc);
      _vb.set(fx, fy, fz);
      this.placeSeg(segs[i * 3 + 2], _vc, _vb);
    }

    arena.markers[k].position.set(walker.x, FLOOR + 0.012, walker.z);
  }

  placeSeg(mesh, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
    mesh.position.set(a.x, a.y, a.z);
    mesh.scale.set(1, len, 1);
    _dir.set(dx / len, dy / len, dz / len);
    mesh.quaternion.setFromUnitVectors(UP, _dir);
  }

  updateSpider(arena, x, z, t, scale = 1, face = 0) {
    const g = arena.spider;
    g.position.set(x, FLOOR, z);
    g.rotation.y = face;
    g.scale.setScalar(scale);
    g.visible = scale > 0.01;

    const legs = arena.spiderLegs;
    for (let k = 0; k < 8; k++) {
      const { mesh, side, idx } = legs[k];
      const ang = side * (Math.PI / 2) + (idx - 1.5) * 0.42;
      const wob = Math.sin(t * 7 + k * 1.7) * 0.055;
      _va.set(0, 0.14, 0);
      _vb.set(Math.sin(ang) * (0.21 + wob), 0.005, Math.cos(ang) * (0.21 + wob));
      this.placeSeg(mesh, _va, _vb);
    }

    arena.spiderRing.position.set(x, FLOOR + 0.004, z);
    arena.spiderRing.scale.setScalar(0.75 + Math.sin(t * 3.2) * 0.06);
    arena.spiderRing.visible = scale > 0.05;
  }

  hitLabel(i) {
    return this.arenas[i].labelEl;
  }

  // ---- camera ----
  setCampus() {
    // frame both plates in whatever aspect the stage card has
    const aspect = Math.max(0.6, this.camera.aspect || 1.3);
    const tan = Math.tan(((this.camera.fov * Math.PI) / 180) / 2);
    const distForWidth = 3.35 / (0.72 * tan * aspect);
    const distForHeight = 2.15 / tan;
    this.cam.wantYaw = 0;
    this.cam.wantPitch = 0.52;
    this.cam.wantDist = Math.max(distForWidth, distForHeight);
    this.cam.wantTarget.set(0, -0.55, 0);
  }

  setFocus(k, shiftX = 0) {
    this.cam.wantYaw = 0.06;
    this.cam.wantPitch = 0.52;
    this.cam.wantDist = 3.0;
    // target is driven by trackFocus() so the camera can follow the fly
    this.cam.wantTarget.set(0 + shiftX, 0.26, 0);
  }

  trackFocus(x, z, shiftX) {
    this.cam.wantTarget.set(x + shiftX, 0.26, z);
  }

  updateCamera(dt) {
    const c = this.cam;
    const k = 1 - Math.pow(0.0015, dt);
    c.yaw += (c.wantYaw - c.yaw) * k;
    c.pitch += (c.wantPitch - c.pitch) * k;
    c.dist += (c.wantDist - c.dist) * k;
    c.target.lerp(c.wantTarget, k);

    const cp = Math.cos(c.pitch);
    this.camera.position.set(
      c.target.x + c.dist * cp * Math.sin(c.yaw),
      c.target.y + c.dist * Math.sin(c.pitch),
      c.target.z + c.dist * cp * Math.cos(c.yaw),
    );
    this.camera.lookAt(c.target);
  }

  orbit(dx, dy) {
    this.cam.wantYaw -= dx * 0.005;
    this.cam.wantPitch = Math.max(0.18, Math.min(1.35, this.cam.wantPitch + dy * 0.004));
  }

  zoom(delta) {
    this.cam.wantDist = Math.max(3.2, Math.min(34, this.cam.wantDist * (1 + delta * 0.0012)));
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  createEyeView(canvas) {
    this.eyeCanvas = canvas;
    this.eyeRenderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.eyeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.eyeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    this.eyeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.eyeRenderer.toneMappingExposure = 1.15;
    this.eyeCam = new THREE.PerspectiveCamera(96, 1.7, 0.05, 80);
    this.resizeEye();
  }

  resizeEye() {
    if (!this.eyeRenderer || !this.eyeCanvas) return;
    const w = Math.max(1, this.eyeCanvas.clientWidth || 340);
    const h = Math.max(1, this.eyeCanvas.clientHeight || 170);
    this.eyeRenderer.setSize(w, h, false);
    this.eyeCam.aspect = w / h;
    this.eyeCam.updateProjectionMatrix();
  }

  renderEye(k, walker) {
    if (!this.eyeRenderer) return;
    const fx = Math.sin(walker.psi);
    const fz = Math.cos(walker.psi);
    const y = FLOOR + 0.5;
    this.eyeCam.position.set(walker.x + fx * 0.6, y, walker.z + fz * 0.6);
    this.eyeCam.lookAt(walker.x + fx * 6, y - 0.2, walker.z + fz * 6);
    this.eyeRenderer.render(this.scene, this.eyeCam);
  }

  project(x, y, z) {
    _va.set(x, y, z).project(this.camera);
    return {
      x: (_va.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_va.y * 0.5 + 0.5) * window.innerHeight,
      visible: _va.z < 1,
    };
  }

  setEating(k, x, z) {
    const a = this.arenas[0];
    a.eatT[k] = 0;
    a.catchX[k] = x;
    a.catchZ[k] = z;
  }

  pickFly(px, py) {
    const a = this.arenas[0];
    const r = this.canvas.getBoundingClientRect();
    let best = -1;
    let bestD = 110;
    for (let k = 0; k < a.fly.length; k++) {
      _va.copy(a.fly[k].position);
      _va.y += 0.25;
      _va.project(this.camera);
      const sx = r.left + (_va.x * 0.5 + 0.5) * r.width;
      const sy = r.top + (-_va.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  }
}
