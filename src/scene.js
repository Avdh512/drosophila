import * as THREE from '../vendor/three.module.min.js';

const UP = new THREE.Vector3(0, 1, 0);
const FLOOR = 0.07;
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _dir = new THREE.Vector3();

export const FLY_COLORS = ['#ff7a59', '#79e0c0'];
export const ARENA_SLOTS = [
  [-2.75, 0],
  [2.75, 0],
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
      pitch: 0.7,
      dist: 8.8,
      target: new THREE.Vector3(0, 0, 0.1),
      wantYaw: 0,
      wantpitch: 0.7,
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
    const color = FLY_COLORS[i];
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.scene.add(group);

    const top = new THREE.CylinderGeometry(2.15, 2.2, 0.07, 56);
    const topMat = new THREE.MeshToonMaterial({ color: 0x2a3a2e, gradientMap: this.grad });
    const platform = new THREE.Mesh(top, topMat);
    platform.position.y = 0.035;
    platform.receiveShadow = true;
    group.add(platform);
    this.platforms.push(platform);

    const rimMat = new THREE.MeshBasicMaterial({ color: 0x5d7059 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.16, 0.022, 6, 72), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = FLOOR + 0.002;
    group.add(rim);

    const chalkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.5,
    });
    const chalk = new THREE.Mesh(new THREE.TorusGeometry(1.86, 0.008, 5, 80), chalkMat);
    chalk.rotation.x = Math.PI / 2;
    chalk.position.y = FLOOR + 0.003;
    group.add(chalk);

    const dotMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.75,
    });
    const dot = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.006, 4, 24), dotMat);
    dot.rotation.x = Math.PI / 2;
    dot.position.set(0, FLOOR + 0.003, 1.1);
    group.add(dot);

    const arena = {
      i,
      x,
      z,
      color,
      group,
      platform,
      chalkMat,
      labelEl: null,
      fly: null,
      legs: null,
      spider: null,
      spiderRing: null,
      trail: null,
      trailPts: [],
      eatT: -1,
      catchX: 0,
      catchZ: 0,
    };

    this.arenas.push(arena);
    this.buildFly(arena);
    this.buildSpider(arena);
    this.buildTrail(arena);
  }

  buildFly(arena) {
    const color = new THREE.Color(arena.color);
    const bodyMat = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
    const darkMat = new THREE.MeshToonMaterial({ color: 0x2a313b, gradientMap: this.grad });
    const eyeMat = new THREE.MeshToonMaterial({ color: 0x2b0f16, gradientMap: this.grad });

    const g = new THREE.Group();
    g.position.set(0, 0, 0);
    arena.group.add(g);

    const addOutlined = (mesh, scale = 1.09) => {
      const out = new THREE.Mesh(
        mesh.geometry,
        new THREE.MeshBasicMaterial({ color: 0x05080c, side: THREE.BackSide }),
      );
      out.position.copy(mesh.position);
      out.rotation.copy(mesh.rotation);
      out.scale.copy(mesh.scale).multiplyScalar(scale);
      mesh.parent.add(out);
      mesh.parent.add(mesh);
      out.castShadow = false;
      return mesh;
    };

    // abdomen
    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bodyMat);
    abdomen.scale.set(0.092, 0.082, 0.142);
    abdomen.position.set(0, 0.152, -0.105);
    abdomen.rotation.x = -0.16;
    abdomen.castShadow = true;
    g.add(abdomen);
    addOutlined(abdomen, 1.08);

    // thorax
    const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bodyMat);
    thorax.scale.set(0.101, 0.1, 0.115);
    thorax.position.set(0, 0.163, 0.026);
    thorax.castShadow = true;
    g.add(thorax);
    addOutlined(thorax, 1.09);

    // head
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bodyMat);
    head.scale.set(0.078, 0.075, 0.07);
    head.position.set(0, 0.174, 0.152);
    head.castShadow = true;
    g.add(head);
    addOutlined(head, 1.1);

    // eyes
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), eyeMat);
      eye.position.set(s * 0.047, 0.19, 0.178);
      eye.scale.set(0.9, 1.05, 0.8);
      g.add(eye);
      const shine = new THREE.Mesh(
        new THREE.SphereGeometry(0.008, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xffd9d0 }),
      );
      shine.position.set(s * 0.052, 0.201, 0.196);
      g.add(shine);
    }

    // wings, folded back
    const wingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(arena.color).lerp(new THREE.Color('#ffffff'), 0.55),
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wings = [];
    for (const s of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), wingMat);
      w.scale.set(0.05, 0.003, 0.12);
      w.position.set(s * 0.055, 0.235, -0.055);
      w.rotation.z = s * -0.6;
      w.rotation.x = -0.25;
      g.add(w);
      wings.push(w);
    }

    // antennae
    const antMat = new THREE.MeshBasicMaterial({ color: 0x1c222a });
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.07, 4), antMat);
      a.position.set(s * 0.022, 0.213, 0.175);
      a.rotation.x = -0.9;
      a.rotation.z = s * 0.4;
      g.add(a);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), antMat);
      tip.position.set(s * 0.036, 0.238, 0.196);
      g.add(tip);
    }

    // proboscis, extends when it eats
    const proboscis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.006, 0.06, 6),
      new THREE.MeshToonMaterial({ color: 0x38251f, gradientMap: this.grad }),
    );
    proboscis.position.set(0, 0.128, 0.17);
    proboscis.rotation.x = 1.15;
    proboscis.scale.y = 0.4;
    g.add(proboscis);

    // legs live in world space; feet are anchors
    const legs = new THREE.Group();
    arena.group.add(legs);
    const legMat = new THREE.MeshToonMaterial({ color: 0x2f3a30, gradientMap: this.grad });
    const segs = [];
    for (let k = 0; k < 12; k++) {
      const m = cyl(0.013, 1, legMat);
      m.castShadow = false;
      legs.add(m);
      segs.push(m);
    }

    arena.fly = g;
    arena.legs = legs;
    arena.legSegs = segs;
    arena.wings = wings;
    arena.proboscis = proboscis;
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

  buildTrail(arena) {
    const geo = new THREE.BufferGeometry();
    const n = 110;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr[i * 3 + 1] = -10;
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(arena.color).lerp(new THREE.Color('#ffffff'), 0.25),
      transparent: true,
      opacity: 0.28,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    arena.group.add(line);
    arena.trail = line;
    arena.trailArr = arr;
    arena.trailN = n;
    arena.trailPts = [];
  }

  pushTrail(arena, x, z) {
    const pts = arena.trailPts;
    pts.push(x, z);
    if (pts.length > arena.trailN * 2) {
      pts.splice(0, pts.length - arena.trailN * 2);
    }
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
    const S = 1.35;
    const bob =
      Math.sin(walker.gait * Math.PI * 2) * 0.006 + Math.sin(walker.gait * Math.PI * 4) * 0.003;
    g.position.set(walker.x, FLOOR + 0.018 + bob, walker.z);
    g.rotation.set(0, walker.psi, -walker.omega * 0.05);
    g.scale.setScalar(S);

    // wings flutter a little, more when moving
    const sp = Math.min(1, Math.hypot(walker.vx, walker.vz));
    const flutter = Math.sin(t * 42) * (0.1 + sp * 0.25);
    arena.wings[0].rotation.z = -0.6 - flutter;
    arena.wings[1].rotation.z = 0.6 + flutter;

    // proboscis breathing
    const eating = arena.eatT >= 0 && arena.eatT < 1.1;
    const ext = eating ? 1.6 + Math.sin(t * 22) * 0.25 : 0.4;
    arena.proboscis.scale.y += (ext - arena.proboscis.scale.y) * Math.min(1, dt * 14);

    // legs: hip -> knee -> foot, in world space, scaled with the body
    const segs = arena.legSegs;
    const hy = FLOOR + 0.152 * S + bob;
    for (let i = 0; i < 6; i++) {
      const hx = walker.x + (walker.hipX[i] - walker.x) * S;
      const hz = walker.z + (walker.hipZ[i] - walker.z) * S;
      const fx = walker.x + (walker.fx[i] - walker.x) * S;
      const fz = walker.z + (walker.fz[i] - walker.z) * S;
      const fy = FLOOR + walker.fy[i] * S + 0.01;

      _va.set(hx, hy, hz);
      _vb.set(
        (hx + fx) * 0.5,
        FLOOR + (0.225 + Math.sin(t * 3 + i) * 0.004) * S,
        (hz + fz) * 0.5,
      );
      _vc.set(fx, fy, fz);
      this.placeSeg(segs[i * 2], _va, _vb);
      this.placeSeg(segs[i * 2 + 1], _vb, _vc);
    }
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
    const distForWidth = 5.45 / (tan * aspect);
    const distForHeight = 3.1 / tan;
    this.cam.wantYaw = 0;
    this.cam.wantPitch = 0.7;
    this.cam.wantDist = Math.max(distForWidth, distForHeight);
    this.cam.wantTarget.set(0, 0.1, 0);
  }

  setFocus(i, shiftX = 0) {
    const a = this.arenas[i];
    this.cam.wantYaw = 0.06;
    this.cam.wantPitch = 0.55;
    this.cam.wantDist = 3.5;
    this.cam.wantTarget.set(a.x + shiftX, 0.26, a.z);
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

  project(x, y, z) {
    _va.set(x, y, z).project(this.camera);
    return {
      x: (_va.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_va.y * 0.5 + 0.5) * window.innerHeight,
      visible: _va.z < 1,
    };
  }

  pick(px, py) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.platforms, false);
    if (!hits.length) return -1;
    return this.platforms.indexOf(hits[0].object);
  }

  setEating(i, x, z) {
    this.arenas[i].eatT = 0;
    this.arenas[i].catchX = x;
    this.arenas[i].catchZ = z;
  }
}
