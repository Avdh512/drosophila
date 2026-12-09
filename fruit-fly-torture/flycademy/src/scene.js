import * as THREE from '../vendor/three.module.min.js';

const UP = new THREE.Vector3(0, 1, 0);
const FLOOR = 0.07;
const ARENA_R = 3.35;
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _dir = new THREE.Vector3();

export const FLY_COLORS = ['#e0705a', '#6f9fe0', '#d9bd7f', '#9dbb95'];
// four separate trays, far enough apart that fog hides the neighbours
export const ARENA_SLOTS = [
  [-20, -20],
  [20, -20],
  [-20, 20],
  [20, 20],
];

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
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(46, 46);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let _gridTex = null;
function gridTexture() {
  if (_gridTex) return _gridTex;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(214,232,234,0.3)';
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

function cyl(r, h, mat) {
  const geo = new THREE.CylinderGeometry(r, r * 0.82, h, 6, 1);
  geo.translate(0, h / 2, 0);
  return new THREE.Mesh(geo, mat);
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
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b100c');
    this.scene.fog = new THREE.FogExp2('#0b100c', 0.03);

    this.grad = gradientMap();
    this.buildLights();
    this.buildGround();

    this.arenas = [];
    this.cams = [];
    this.platforms = [];
    for (let k = 0; k < ARENA_SLOTS.length; k++) this.buildArena(k);

    this.zoom = 1;
    this.eyeRenderer = null;
    this.resize();
  }

  buildLights() {
    const hemi = new THREE.HemisphereLight(0xb9d0bd, 0x0b100c, 1.3);
    hemi.layers.set(0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe6c6, 2.6);
    key.position.set(7, 16, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -28;
    key.shadow.camera.right = 28;
    key.shadow.camera.top = 28;
    key.shadow.camera.bottom = -28;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 70;
    key.shadow.bias = -0.0006;
    key.shadow.radius = 2.5;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x8fb6ff, 1.0);
    rim.position.set(-9, 6, -9);
    rim.layers.set(0);
    this.scene.add(rim);
  }

  buildGround() {
    const floorTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      const g = c.getContext('2d');
      g.fillStyle = '#111713';
      g.fillRect(0, 0, 512, 512);
      g.strokeStyle = 'rgba(210,230,215,0.06)';
      g.lineWidth = 3;
      for (let i = 0; i <= 8; i++) {
        const p = i * 64;
        g.beginPath();
        g.moveTo(0, p);
        g.lineTo(512, p);
        g.stroke();
      }
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 6;
      for (let i = 0; i <= 8; i++) {
        const p = i * 64;
        g.beginPath();
        g.moveTo(p, 0);
        g.lineTo(p, 512);
        g.stroke();
      }
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(14, 14);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    })();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 120),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.96 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const wallTex = (() => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = '#18251e';
      g.fillRect(0, 0, 512, 256);
      for (let i = 0; i < 8; i++) {
        const x = i * 64;
        g.fillStyle = i % 2 ? '#1b2a22' : '#16211b';
        g.fillRect(x, 0, 64, 256);
        g.strokeStyle = 'rgba(210,230,215,0.05)';
        g.lineWidth = 2;
        g.strokeRect(x + 8, 10, 48, 236);
      }
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(8, 1);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.94 });
    const wallGeo = new THREE.PlaneGeometry(120, 26);
    const back = new THREE.Mesh(wallGeo, wallMat);
    back.position.set(0, 13, -40);
    this.scene.add(back);
    const front = new THREE.Mesh(wallGeo, wallMat);
    front.position.set(0, 13, 40);
    front.rotation.y = Math.PI;
    this.scene.add(front);
    const left = new THREE.Mesh(wallGeo, wallMat);
    left.position.set(-40, 13, 0);
    left.rotation.y = Math.PI / 2;
    this.scene.add(left);
    const right = new THREE.Mesh(wallGeo, wallMat);
    right.position.set(40, 13, 0);
    right.rotation.y = -Math.PI / 2;
    this.scene.add(right);
  }

  buildArena(k) {
    const [x, z] = ARENA_SLOTS[k];
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.scene.add(group);

    const top = new THREE.CylinderGeometry(ARENA_R, ARENA_R + 0.06, 0.07, 96);
    const topMat = new THREE.MeshToonMaterial({ color: 0x1a2a2b, gradientMap: this.grad });
    const platform = new THREE.Mesh(top, topMat);
    platform.position.y = 0.035;
    platform.receiveShadow = true;
    group.add(platform);
    this.platforms.push(platform);

    const grid = new THREE.Mesh(
      new THREE.CircleGeometry(ARENA_R - 0.02, 96),
      new THREE.MeshBasicMaterial({ map: gridTexture(), transparent: true }),
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = FLOOR + 0.001;
    group.add(grid);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(ARENA_R + 0.005, 0.026, 6, 140),
      new THREE.MeshBasicMaterial({ color: 0xc7d8cd }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = FLOOR + 0.004;
    group.add(rim);

    const marker = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.011, 5, 40),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(FLY_COLORS[k]),
        transparent: true,
        opacity: 0.9,
      }),
    );
    marker.rotation.x = Math.PI / 2;
    marker.position.y = FLOOR + 0.012;
    group.add(marker);

    const arena = {
      k,
      x,
      z,
      group,
      platform,
      marker,
      fly: null,
      legSegs: null,
      wings: null,
      proboscis: null,
      spider: null,
      spiderLegs: null,
      spiderRing: null,
      trail: null,
      trailArr: null,
      trailPts: [],
      trailN: 110,
      eatT: -1,
      catchX: 0,
      catchZ: 0,
    };

    this.buildFly(arena, k);
    this.buildSpider(arena);
    this.buildTrail(arena);

    // put the whole tray on its own layer, so each camera sees only its tray
    group.traverse((o) => o.layers.set(k + 1));
    arena.group = group;

    const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
    const d = 9.4;
    const p = 0.42;
    cam.position.set(x, d * Math.sin(p), z + d * Math.cos(p));
    cam.lookAt(x, 0.0, z);
    cam.layers.enable(0);
    cam.layers.enable(k + 1);
    this.cams.push(cam);
    this.arenas.push(arena);
  }

  buildFly(arena, k) {
    const style = k;
    const bodyColor = style === 3 ? 0x9aa86a : style === 2 ? 0xb9714a : 0xd98a4f;
    const body = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.58, metalness: 0.04 });
    const body2 = new THREE.MeshStandardMaterial({
      color: style === 3 ? 0x7f8c55 : 0xac6538,
      roughness: 0.72,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: style === 1 ? 0xa31414 : 0xc0151d,
      roughness: 0.3,
      metalness: 0.12,
      flatShading: true,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x241812, roughness: 0.85 });
    const black = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.5 });

    const g = new THREE.Group();
    arena.group.add(g);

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

    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), body);
    head.scale.set(0.085, 0.082, 0.078);
    head.position.set(0, 0.178, 0.16);
    head.castShadow = true;
    g.add(head);

    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), eyeMat);
      eye.scale.set(0.06, 0.069, 0.06);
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

    const wingMat = new THREE.MeshBasicMaterial({
      map: wingTexture(),
      color: new THREE.Color(FLY_COLORS[k]).lerp(new THREE.Color('#ffffff'), 0.55),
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

    // ---- character accessories, one per fly ----
    if (style === 1) {
      // sunglasses + a pencil behind the head
      const glass = new THREE.MeshStandardMaterial({ color: 0x101014, roughness: 0.3, metalness: 0.3 });
      for (const s of [-1, 1]) {
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.055, 0.02), glass);
        lens.position.set(s * 0.058, 0.196, 0.227);
        lens.rotation.y = s * 0.14;
        g.add(lens);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.01, 0.012), glass);
      bridge.position.set(0, 0.205, 0.232);
      g.add(bridge);
      const pencil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 0.3, 6),
        new THREE.MeshStandardMaterial({ color: 0xe3b94a, roughness: 0.6 }),
      );
      pencil.position.set(0.12, 0.31, -0.02);
      pencil.rotation.set(0.2, 0, -0.45);
      g.add(pencil);
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.014, 0.04, 6),
        new THREE.MeshStandardMaterial({ color: 0xd98a7a, roughness: 0.7 }),
      );
      tip.position.set(0.185, 0.44, -0.02);
      tip.rotation.z = -0.45;
      g.add(tip);
    } else if (style === 2) {
      // black cap + hoodie collar
      const capMat = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.75 });
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.075, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
        capMat,
      );
      cap.position.set(0, 0.238, 0.145);
      cap.scale.set(1.15, 0.8, 1.1);
      g.add(cap);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 16, 1, false, 0, Math.PI), capMat);
      brim.position.set(0, 0.236, 0.225);
      brim.rotation.set(-0.12, 0, 0);
      g.add(brim);
      const hood = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.028, 6, 18), capMat);
      hood.position.set(0, 0.17, 0.02);
      hood.rotation.x = Math.PI / 2;
      g.add(hood);
    } else if (style === 3) {
      // headphones with a cyan glow
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.014, 6, 20, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0x191b20, roughness: 0.5 }),
      );
      band.position.set(0, 0.235, 0.145);
      band.rotation.y = Math.PI / 2;
      band.rotation.z = Math.PI / 2;
      g.add(band);
      const neon = new THREE.MeshBasicMaterial({ color: 0x4fe0d0 });
      for (const s of [-1, 1]) {
        const cup = new THREE.Mesh(
          new THREE.CylinderGeometry(0.042, 0.042, 0.032, 14),
          new THREE.MeshStandardMaterial({ color: 0x191b20, roughness: 0.5 }),
        );
        cup.position.set(s * 0.115, 0.195, 0.14);
        cup.rotation.z = Math.PI / 2;
        g.add(cup);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.005, 4, 18), neon);
        ring.position.set(s * 0.132, 0.195, 0.14);
        ring.rotation.y = Math.PI / 2;
        g.add(ring);
      }
    }

    const legs = new THREE.Group();
    arena.group.add(legs);
    const legMat = new THREE.MeshStandardMaterial({ color: style === 3 ? 0x87995a : 0xc07a44, roughness: 0.7 });
    const segs = [];
    for (let s = 0; s < 18; s++) {
      const m = cyl(0.0088, 1, legMat);
      m.castShadow = false;
      legs.add(m);
      segs.push(m);
    }

    arena.fly = g;
    arena.legSegs = segs;
    arena.wings = wings;
    arena.proboscis = proboscis;
  }

  buildSpider(arena) {
    const g = new THREE.Group();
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

  buildTrail(arena) {
    const geo = new THREE.BufferGeometry();
    const n = arena.trailN;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr[i * 3 + 1] = -10;
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(FLY_COLORS[arena.k]),
      transparent: true,
      opacity: 0.3,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    arena.group.add(line);
    arena.trail = line;
    arena.trailArr = arr;
    arena.trailPts = [];
  }

  pushTrail(arena, x, z) {
    const pts = arena.trailPts;
    pts.push(x, z);
    if (pts.length > arena.trailN * 2) pts.splice(0, pts.length - arena.trailN * 2);
    const arr = arena.trailArr;
    arr.fill(-10);
    const count = pts.length / 2;
    for (let i = 0; i < count; i++) {
      arr[i * 3] = pts[i * 2];
      arr[i * 3 + 1] = FLOOR + 0.02;
      arr[i * 3 + 2] = pts[i * 2 + 1];
    }
    arena.trail.geometry.attributes.position.needsUpdate = true;
  }

  clearTrail(arena) {
    arena.trailPts.length = 0;
    arena.trailArr.fill(-10);
    arena.trail.geometry.attributes.position.needsUpdate = true;
  }

  updateFly(arena, walker, t, dt) {
    const g = arena.fly;
    const S = 1.7;
    const bob =
      Math.sin(walker.gait * Math.PI * 2) * 0.005 + Math.sin(walker.gait * Math.PI * 4) * 0.002;
    g.position.set(walker.x, FLOOR + 0.016 + bob, walker.z);
    g.rotation.set(0, walker.psi, -walker.omega * 0.05);
    g.scale.setScalar(S);

    const sp = Math.min(1, Math.hypot(walker.vx, walker.vz));
    const flutter = Math.sin(t * 44 + arena.k) * (0.06 + sp * 0.18);
    arena.wings[0].rotation.z = 0.34 + flutter;
    arena.wings[1].rotation.z = -0.34 - flutter;

    const eating = arena.eatT >= 0 && arena.eatT < 1.1;
    const ext = eating ? 1.7 + Math.sin(t * 24) * 0.22 : 0.4;
    arena.proboscis.scale.y += (ext - arena.proboscis.scale.y) * Math.min(1, dt * 14);

    const segs = arena.legSegs;
    const hy = FLOOR + 0.152 * S + bob;
    for (let i = 0; i < 6; i++) {
      const hx = walker.x + (walker.hipX[i] - walker.x) * S;
      const hz = walker.z + (walker.hipZ[i] - walker.z) * S;
      const fx = walker.x + (walker.fx[i] - walker.x) * S;
      const fz = walker.z + (walker.fz[i] - walker.z) * S;
      const fy = FLOOR + walker.fy[i] * S + 0.008;

      _va.set(hx, hy, hz);
      _vb.set(hx + (fx - hx) * 0.32, FLOOR + (0.245 + Math.sin(t * 3 + i) * 0.004) * S, hz + (fz - hz) * 0.32);
      _vc.set(hx + (fx - hx) * 0.7, FLOOR + 0.085 * S, hz + (fz - hz) * 0.7);
      this.placeSeg(segs[i * 3], _va, _vb);
      this.placeSeg(segs[i * 3 + 1], _vb, _vc);
      _vb.set(fx, fy, fz);
      this.placeSeg(segs[i * 3 + 2], _vc, _vb);
    }

    arena.marker.position.set(walker.x, FLOOR + 0.012, walker.z);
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

  setEating(k, x, z) {
    const a = this.arenas[k];
    a.eatT = 0;
    a.catchX = x;
    a.catchZ = z;
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    const qa = w / 2 / (h / 2);
    for (const c of this.cams) {
      c.aspect = qa;
      c.updateProjectionMatrix();
    }
    if (this.eyeRenderer) this.resizeEye();
  }

  setZoom(z) {
    this.zoom = Math.max(0.8, Math.min(2.4, z));
    for (const c of this.cams) {
      c.fov = 38 / this.zoom;
      c.updateProjectionMatrix();
    }
  }

  renderStage() {
    const r = this.renderer;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    r.setScissorTest(false);
    r.clear(true, true, true);
    r.setScissorTest(true);
    const hw = w / 2;
    const hh = h / 2;
    for (let k = 0; k < this.arenas.length; k++) {
      const col = k % 2;
      const row = (k / 2) | 0;
      const x = col * hw;
      const y = (1 - row) * hh;
      r.setViewport(x, y, hw, hh);
      r.setScissor(x, y, hw, hh);
      r.clearDepth();
      r.render(this.scene, this.cams[k]);

      // the fly's own eye camera, inset in the corner of its tray
      if (this.eyeCam && this.povWalkers && this.povWalkers[k]) {
        const a = this.arenas[k];
        const wk = this.povWalkers[k];
        const fw = hw * 0.36;
        const fh = (fw * 9) / 16;
        const fx = col * hw + hw - 10 - fw;
        const fy = h - (row * hh + 40) - fh;
        const pfx = Math.sin(wk.psi);
        const pfz = Math.cos(wk.psi);
        const rx = Math.cos(wk.psi);
        const rz = -Math.sin(wk.psi);
        const ey = FLOOR + 0.5;
        const fw2 = fw / 2;
        const tdx = wk.prey.x - wk.x;
        const tdz = wk.prey.z - wk.z;
        const tdl = Math.hypot(tdx, tdz) || 1;
        const tx0 = a.x + wk.x + (tdx / tdl) * 0.45;
        const tz0 = a.z + wk.z + (tdz / tdl) * 0.45;
        this.eyeCam.layers.set(0);
        this.eyeCam.layers.enable(k + 1);
        this.eyeCam.aspect = fw2 / fh;
        this.eyeCam.updateProjectionMatrix();
        for (let e = 0; e < 2; e++) {
          const off = e === 0 ? -0.075 : 0.075;
          this.eyeCam.position.set(tx0 + rx * off, ey, tz0 + rz * off);
          this.eyeCam.lookAt(a.x + wk.prey.x, FLOOR + 0.18, a.z + wk.prey.z);
          r.setViewport(fx + e * fw2, fy, fw2, fh);
          r.setScissor(fx + e * fw2, fy, fw2, fh);
          r.clearDepth();
          r.render(this.scene, this.eyeCam);
        }
      }
    }
    r.setScissorTest(false);
  }

  createEyeView(canvas) {
    this.eyeCanvas = canvas;
    this.eyeRenderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.eyeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.eyeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    this.eyeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.eyeRenderer.toneMappingExposure = 1.15;
    this.eyeCam = new THREE.PerspectiveCamera(96, 1.7, 0.05, 80);
    this.eyeCam.layers.enable(0);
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
    const a = this.arenas[k];
    const fx = Math.sin(walker.psi);
    const fz = Math.cos(walker.psi);
    const y = FLOOR + 0.5;
    this.eyeCam.layers.set(0);
    this.eyeCam.layers.enable(k + 1);
    this.eyeCam.aspect = Math.max(0.5, (this.eyeCanvas.clientWidth || 340) / (this.eyeCanvas.clientHeight || 170));
    this.eyeCam.updateProjectionMatrix();
    const dxp = walker.prey.x - walker.x;
    const dzp = walker.prey.z - walker.z;
    const dlp = Math.hypot(dxp, dzp) || 1;
    this.eyeCam.position.set(a.x + walker.x + (dxp / dlp) * 0.45, y, a.z + walker.z + (dzp / dlp) * 0.45);
    this.eyeCam.lookAt(a.x + walker.prey.x, FLOOR + 0.18, a.z + walker.prey.z);
    this.eyeRenderer.render(this.scene, this.eyeCam);
  }

  pickFly(px, py) {
    const r = this.canvas.getBoundingClientRect();
    const x = (px - r.left) / r.width;
    const y = (py - r.top) / r.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return -1;
    const col = x < 0.5 ? 0 : 1;
    const row = y < 0.5 ? 0 : 1;
    return row * 2 + col;
  }

  orbit() {}
  zoom() {}
  setCampus() {}
  setFocus() {}
  updateCamera() {}
  render() {
    this.renderStage();
  }
}
