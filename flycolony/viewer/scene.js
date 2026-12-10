// flycolony/viewer/scene.js — the 3D cutaway. Builds the orchard, compost dome,
// kitchen shelf, garden wall and branch procedurally, draws the crowd with two
// InstancedMeshes, gives up to three "hero" flies the real flycore GLB, and
// renders pheromones, roles, heat and predators.
//
// Reuses flycore: three r180, DetailedFly/GLB, CameraRig, BufferGeometryUtils.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { mergeGeometries } from '../../flycore/vendor/BufferGeometryUtils.js';
import { CameraRig } from '../../flycore/camera.js';
import { loadFlyTemplate, cloneFlyModel, buildFallbackFly } from '../../flycore/fly.js';

const ROLE_COLORS = ['#e0a34a', '#7fc8a9', '#8fa8e0', '#e0705a', '#c58fe0', '#8fd6e0', '#d7c25a', '#b0b0b0', '#8b7f6c'];
const STRUCTURE_COLORS = { nursery: '#6fae6a', storage: '#d7a85a', wall: '#9b9488', farm: '#8fae5a' };

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function zoneColor(id, cfg) {
  return cfg.viewer.zoneTint[id] || '#4a3a26';
}

export class ColonyViewer {
  constructor(canvas, sim, cfg) {
    this.canvas = canvas;
    this.sim = sim;
    this.cfg = cfg;
    this.renderer = new THREE.WebGLRenderer({
      canvas, alpha: false, powerPreference: 'high-performance',
      antialias: (window.devicePixelRatio || 1) < 1.5,
    });
    this.renderer.setPixelRatio(Math.min(this.cfg.viewer.pixelRatioMax || 1.25, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = !!this.cfg.viewer.shadow;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(cfg.theme.bg);
    this.scene.fog = new THREE.Fog(cfg.theme.bg, cfg.viewer.fog * 0.7, cfg.viewer.fog * 2.4);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 240);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.05, 240);
    this.rig = new CameraRig(this.camera, canvas, {
      mode: 'follow', distance: 3.1, minDist: 1.0, maxDist: 22,
      topHeight: cfg.viewer.camera.topHeight,
      collide: null,
    });

    this.mode = 'god';
    this.zone = 'orchard';
    this.god = { yaw: 0.82, pitch: 0.66, dist: 34, target: new THREE.Vector3(sim.world.size * 0.5, 2.6, sim.world.size * 0.5) };
    this.zoneView = { yaw: 0.4, pitch: 0.85, dist: 19, target: new THREE.Vector3() };
    this.antHeight = 14;
    this.sizes = { w: 1, h: 1 };
    this.overlays = { pheromone: true, roles: false, heat: false, labels: true, zones: true };
    this.heat = new Float32Array(sim.world.n * sim.world.n);
    this.heatDecay = 0.995;
    this.selectedId = null;
    this.heroIds = new Set();
    this.quality = 2;
    this.heroes = new Map();
    this.heroTemplate = null;
    this.heroFallback = false;
    this.heroReady = false;
    this.time = 0;
    this.flyOrder = [];
    this.flap = 0;
    this.rainPoints = null;
    this.lastPhero = 0;
    this.lastHeat = 0;
    this.fruitDirty = true;
    this.structureDirty = true;
    this._v = new THREE.Vector3();
    this._scale = new THREE.Vector3();
    this._euler = new THREE.Euler();
    this._q = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
    this._color = new THREE.Color();
    this.flyIds = [];
  }

  async init() {
    this._buildLights();
    this._buildGround();
    this._buildCompost();
    this._buildShelf();
    this._buildGarden();
    this._buildBranch();
    this._buildFrame();
    this._buildFruit();
    this._buildStructures();
    this._buildBrood();
    this._buildFlies();
    this._buildPredators();
    this._buildPheromone();
    this._buildLabels();
    this._buildSelection();
    this.resize();
    this.setCameraMode('god');
    // Start rendering immediately; the detailed GLB is a progressive upgrade.
    this._loadHeroes();
    return this;
  }

  async _loadHeroes() {
    try {
      this.heroTemplate = await loadFlyTemplate();
      for (let i = 0; i < this.cfg.viewer.maxDetailedFlies; i++) {
        const f = cloneFlyModel(this.heroTemplate, { scale: 0.44, eyeFacets: 60, color: 0xb5763a });
        if (f.setColor) f.setColor(0xb5763a);
        f.root.visible = false;
        this.scene.add(f.root);
        this.heroes.set(i, f);
      }
      this.heroReady = true;
    } catch (err) {
      console.warn('[viewer] GLB unavailable, using fallback flies', err);
      this.heroFallback = true;
      for (let i = 0; i < this.cfg.viewer.maxDetailedFlies; i++) {
        const root = buildFallbackFly({ scale: 0.44, color: 0xb5763a });
        root.visible = false;
        this.scene.add(root);
        this.heroes.set(i, { root, setTransform: (p, yaw) => { root.position.copy(p); root.rotation.y = yaw; }, setColor: () => {} });
      }
      this.heroReady = true;
    }
  }

  // --------------------------------------------------------------- build -----

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xffe4b8, 0x3a2c1e, 1.55);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff0cf, 2.5);
    key.position.set(18, 30, 12);
    key.castShadow = !!this.cfg.viewer.shadow;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -22;
    key.shadow.camera.right = 22;
    key.shadow.camera.top = 22;
    key.shadow.camera.bottom = -22;
    key.shadow.camera.far = 80;
    key.shadow.bias = -0.0008;
    this.scene.add(key);
    const warm = new THREE.PointLight(0xffb06a, 30, 26, 2);
    warm.position.set(this.sim.world.size * 0.79, 5.4, 4.8);
    this.scene.add(warm);
    const cool = new THREE.PointLight(0x7fb4d8, 18, 30, 2);
    cool.position.set(3, 4.2, this.sim.world.size * 0.78);
    this.scene.add(cool);
    const fill = new THREE.DirectionalLight(0xffd9a8, 1.6);
    fill.position.set(-14, 12, -16);
    this.scene.add(fill);
  }

  _buildGround() {
    const size = this.sim.world.size;
    const cell = this.sim.world.cell;
    const tex = canvasTexture(768, 768, (g, w, h) => {
      g.fillStyle = '#2c2319';
      g.fillRect(0, 0, w, h);
      for (const z of this.sim.world.zoneRects) {
        const x0 = (z.wx0 / size) * w;
        const x1 = (z.wx1 / size) * w;
        const y0 = (z.wz0 / size) * h;
        const y1 = (z.wz1 / size) * h;
        g.fillStyle = zoneColor(z.id, this.cfg);
        g.globalAlpha = 0.92;
        g.fillRect(x0, y0, x1 - x0, y1 - y0);
        g.globalAlpha = 1;
        // furrows / compost speckle
        g.strokeStyle = 'rgba(0,0,0,0.16)';
        g.lineWidth = 2;
        for (let y = y0 + 12; y < y1; y += 18) {
          g.beginPath();
          g.moveTo(x0 + 6, y);
          for (let x = x0 + 6; x < x1 - 6; x += 12) g.lineTo(x, y + Math.sin(x * 0.05) * 3);
          g.stroke();
        }
        g.fillStyle = 'rgba(255,240,210,0.55)';
        g.font = '600 16px "DM Sans", sans-serif';
        g.fillText(z.label, x0 + 12, y0 + 24);
      }
      // random stones / leaf litter
      for (let i = 0; i < 900; i++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,170,0.06)';
        g.fillRect(x, y, 1 + Math.random() * 3, 1 + Math.random() * 3);
      }
      // border
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.lineWidth = 8;
      g.strokeRect(0, 0, w, h);
    });
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0.02 });
    const ground = new THREE.Mesh(geo, mat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(size / 2, 0.005, size / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);
    // soil slab
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(size + 0.4, 0.5, size + 0.4),
      new THREE.MeshStandardMaterial({ color: 0x241c14, roughness: 1 }),
    );
    slab.position.set(size / 2, -0.26, size / 2);
    slab.receiveShadow = true;
    this.scene.add(slab);

    // scatter: rocks, dry grass and a few mushrooms in the open ground
    const open = this.sim.world.zoneRects.find((z) => z.id === 'open');
    if (open) {
      for (let i = 0; i < 10; i++) {
        const x = open.wx0 + 1 + Math.random() * (open.wx1 - open.wx0 - 2);
        const z = open.wz0 + 1 + Math.random() * (open.wz1 - open.wz0 - 2);
        if (i % 3 === 0) {          const s = 0.12 + Math.random() * 0.3;
          const rock = new THREE.Mesh(
            new THREE.IcosahedronGeometry(s, 0),
            new THREE.MeshStandardMaterial({ color: i % 2 ? 0x584d3f : 0x6a5d4a, roughness: 1, flatShading: true }),
          );
          rock.position.set(x, s * 0.5, z);
          rock.rotation.set(Math.random(), Math.random(), Math.random());
          rock.castShadow = true;
          this.scene.add(rock);
        } else {
          const tuft = new THREE.Mesh(
            new THREE.ConeGeometry(0.08, 0.42 + Math.random() * 0.3, 4),
            new THREE.MeshStandardMaterial({ color: 0x7d7442, roughness: 1, flatShading: true }),
          );
          tuft.position.set(x, 0.2, z);
          tuft.rotation.z = (Math.random() - 0.5) * 0.4;
          this.scene.add(tuft);
        }
      }
    }
  }

  _buildCompost() {
    const cfg = this.cfg.world.heap;
    const cell = this.sim.world.cell;
    const cx = cfg.cx * cell;
    const cz = cfg.cz * cell;
    const r = cfg.radius * cell;
    const geo = new THREE.SphereGeometry(r, 22, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4b3521, roughness: 1, flatShading: true });
    const dome = new THREE.Mesh(geo, mat);
    dome.scale.y = cfg.peak / r;
    dome.position.set(cx, 0.02, cz);
    dome.castShadow = true;
    dome.receiveShadow = true;
    this.scene.add(dome);
    // dark inner rings and debris
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r * 0.9;
      const s = 0.08 + Math.random() * 0.22;
      const m = new THREE.Mesh(
        new THREE.IcosahedronGeometry(s, 0),
        new THREE.MeshStandardMaterial({ color: i % 3 ? 0x3a2a19 : 0x5a4327, roughness: 1, flatShading: true }),
      );
      const h = Math.max(0, cfg.peak * (1 - (d / r) ** 2));
      m.position.set(cx + Math.cos(a) * d, h + s * 0.35, cz + Math.sin(a) * d);
      m.castShadow = true;
      this.scene.add(m);
    }
  }

  _buildShelf() {
    const s = this.cfg.world.shelf;
    const cell = this.sim.world.cell;
    const w = (s.x1 - s.x0) * cell;
    const d = (s.z1 - s.z0) * cell;
    const x = (s.x0 * cell + s.x1 * cell) / 2;
    const z = (s.z0 * cell + s.z1 * cell) / 2;
    const h = s.height;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: 0x6a4e32, roughness: 0.82 }),
    );
    body.position.set(x, h / 2, z);
    body.castShadow = true;
    body.receiveShadow = true;
    this.scene.add(body);
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.2, 0.14, d + 0.2),
      new THREE.MeshStandardMaterial({ color: 0x9a7548, roughness: 0.6 }),
    );
    top.position.set(x, h - 0.04, z);
    top.receiveShadow = true;
    this.scene.add(top);
    // jam jars
    for (let i = 0; i < 2; i++) {
      const jar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.6, 1.4, 16, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x9fc4c0, transparent: true, opacity: 0.24, roughness: 0.05, metalness: 0.2, side: THREE.DoubleSide }),
      );
      jar.position.set(x - w * 0.28 + i * 1.5, h + 0.75, z + (i % 2 ? 1.1 : -0.9));
      this.scene.add(jar);
      const jam = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 12, 10),
        new THREE.MeshStandardMaterial({ color: i === 1 ? 0x8a3a22 : 0xa85a26, roughness: 0.4 }),
      );
      jam.scale.set(1, 0.55, 1);
      jam.position.set(jar.position.x, h + 0.34, jar.position.z);
      this.scene.add(jam);
    }
  }

  _buildGarden() {
    const w = this.cfg.world.gardenWall;
    const cell = this.sim.world.cell;
    const x = (w.x0 * cell + w.x1 * cell) / 2;
    const z = (w.z0 * cell + w.z1 * cell) / 2;
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry((w.x1 - w.x0) * cell, w.height, (w.z1 - w.z0) * cell),
      new THREE.MeshStandardMaterial({ color: 0x6b5a44, roughness: 0.95 }),
    );
    wall.position.set(x, w.height / 2, z);
    wall.castShadow = true;
    wall.receiveShadow = true;
    this.scene.add(wall);
    for (let i = 0; i < 6; i++) {
      const ivy = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.4 + Math.random() * 0.3, 0),
        new THREE.MeshStandardMaterial({ color: i % 2 ? 0x3f5a35 : 0x4f6b3a, roughness: 1, flatShading: true }),
      );
      ivy.position.set(x - 0.7, 0.5 + Math.random() * 1.9, z - 9 + i * 2.3);
      this.scene.add(ivy);
    }
  }

  _buildBranch() {
    const b = this.cfg.world.branch;
    const cell = this.sim.world.cell;
    const len = b.length * cell;
    const x0 = b.x * cell;
    const z = b.z * cell;
    const geo = new THREE.CylinderGeometry(0.13, 0.18, len, 10);
    geo.rotateZ(Math.PI / 2);
    const branch = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x5a4029, roughness: 1 }));
    branch.position.set(x0 + len / 2, b.y, z);
    branch.castShadow = true;
    this.scene.add(branch);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.24 + Math.random() * 0.16, 0),
        new THREE.MeshStandardMaterial({ color: 0x4e6a37, roughness: 1, flatShading: true }),
      );
      leaf.position.set(x0 + 0.5 + Math.random() * len, b.y + 0.15 + Math.random() * 0.3, z + (Math.random() - 0.5) * 0.6);
      this.scene.add(leaf);
    }
  }

  _buildFrame() {
    const size = this.sim.world.size;
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c1711, roughness: 0.98 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(size + 1, 7.4, 0.35), mat);
    back.position.set(size / 2, 3.6, size + 0.2);
    back.receiveShadow = true;
    this.scene.add(back);
    for (const x of [-0.2, size + 0.2]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.35, 7.4, size + 1), mat);
      side.position.set(x, 3.6, size / 2);
      side.receiveShadow = true;
      this.scene.add(side);
    }
    // cutaway edge highlight along the front
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(size + 1, 0.12, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x3a2e21 }),
    );
    edge.position.set(size / 2, 0.06, -0.2);
    this.scene.add(edge);
  }

  _buildFruit() {
    const max = 220;
    const geo = new THREE.SphereGeometry(0.24, 9, 7);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02 });
    this.fruitMesh = new THREE.InstancedMesh(geo, mat, max);
    this.fruitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fruitMesh.castShadow = true;
    this.fruitMesh.receiveShadow = true;
    this.fruitMesh.count = 0;
    this.scene.add(this.fruitMesh);
  }

  _buildStructures() {
    const max = 320;
    this.structureMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.02 }),
      max,
    );
    this.structureMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.structureMesh.castShadow = true;
    this.structureMesh.receiveShadow = true;
    this.structureMesh.count = 0;
    this.scene.add(this.structureMesh);
  }

  _buildBrood() {
    const max = 500;
    this.broodMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.09, 6, 5),
      new THREE.MeshStandardMaterial({ roughness: 0.7 }),
      max,
    );
    this.broodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.broodMesh.count = 0;
    this.scene.add(this.broodMesh);
    this.broodData = [];
  }

  _buildFlies() {
    // body: merged ellipsoid + head
    const body = new THREE.SphereGeometry(0.5, 8, 6);
    body.scale(0.34, 0.28, 0.56);
    const head = new THREE.SphereGeometry(0.5, 6, 5);
    head.scale(0.24, 0.24, 0.24);
    head.translate(0, 0.03, 0.44);
    const abdomen = new THREE.SphereGeometry(0.5, 6, 5);
    abdomen.scale(0.3, 0.24, 0.4);
    abdomen.translate(0, 0, -0.34);
    const geo = mergeGeometries([body, head, abdomen], false);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.02, emissive: 0x1a0f06, emissiveIntensity: 0.25 });
    this.flyMesh = new THREE.InstancedMesh(geo, mat, this.cfg.viewer.crowdMax);
    this.flyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flyMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cfg.viewer.crowdMax * 3), 3);
    this.flyMesh.count = 0;
    this.flyMesh.frustumCulled = false;
    this.scene.add(this.flyMesh);

    // wings: two thin planes, pale, only drawn while airborne
    const w1 = new THREE.PlaneGeometry(0.4, 0.16);
    w1.translate(0.29, 0.1, -0.04);
    w1.rotateZ(-0.25);
    const w2 = new THREE.PlaneGeometry(0.4, 0.16);
    w2.translate(-0.29, 0.1, -0.04);
    w2.rotateZ(0.25);
    const wg = mergeGeometries([w1, w2], false);
    const wm = new THREE.MeshBasicMaterial({ color: 0xdfeef4, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    this.wingMesh = new THREE.InstancedMesh(wg, wm, this.cfg.viewer.crowdMax);
    this.wingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wingMesh.count = 0;
    this.wingMesh.frustumCulled = false;
    this.scene.add(this.wingMesh);

    // role markers: tiny glowing dots so a 1000-fly crowd is legible from god view
    this.dotMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.04, 6, 5),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false }),
      this.cfg.viewer.crowdMax,
    );
    this.dotMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cfg.viewer.crowdMax * 3), 3);
    this.dotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dotMesh.count = 0;
    this.dotMesh.frustumCulled = false;
    this.scene.add(this.dotMesh);
  }

  _buildPredators() {
    this.predatorMeshes = new Map();
    const makeSpider = () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.34, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x3a2a24, roughness: 0.7 }),
      );
      body.position.y = 0.3;
      g.add(body);
      for (let i = 0; i < 8; i++) {
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.02, 0.55, 5),
          new THREE.MeshStandardMaterial({ color: 0x241a16 }),
        );
        const a = (i / 8) * Math.PI * 2;
        leg.position.set(Math.cos(a) * 0.22, 0.22, Math.sin(a) * 0.22);
        leg.rotation.z = Math.PI / 2 - 0.5;
        leg.rotation.y = -a;
        g.add(leg);
      }
      return g;
    };
    const makeFrog = () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.8 }),
      );
      body.scale.set(1, 0.72, 1.2);
      body.position.y = 0.34;
      g.add(body);
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(
          new THREE.SphereGeometry(0.12, 8, 6),
          new THREE.MeshStandardMaterial({ color: 0xe8d27a, roughness: 0.3 }),
        );
        eye.position.set(s * 0.2, 0.58, 0.34);
        g.add(eye);
      }
      return g;
    };
    const makeWasp = () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xd7b23a, roughness: 0.4 }),
      );
      body.scale.set(0.9, 0.8, 1.7);
      body.position.y = 0.55;
      g.add(body);
      const stripe = new THREE.Mesh(
        new THREE.SphereGeometry(0.225, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x1c1711, roughness: 0.5 }),
      );
      stripe.scale.set(0.92, 0.82, 0.5);
      stripe.position.set(0, 0.55, -0.1);
      g.add(stripe);
      for (const s of [-1, 1]) {
        const wing = new THREE.Mesh(
          new THREE.PlaneGeometry(0.5, 0.18),
          new THREE.MeshBasicMaterial({ color: 0xe8f4f8, transparent: true, opacity: 0.3, side: THREE.DoubleSide }),
        );
        wing.position.set(s * 0.28, 0.68, 0);
        wing.rotation.z = s * 0.4;
        g.add(wing);
      }
      return g;
    };
    for (let i = 0; i < 8; i++) {
      this.predatorMeshes.set(`spider${i}`, makeSpider());
      this.predatorMeshes.set(`frog${i}`, makeFrog());
      this.predatorMeshes.set(`wasp${i}`, makeWasp());
    }
    for (const g of this.predatorMeshes.values()) {
      g.visible = false;
      this.scene.add(g);
    }
  }

  _buildPheromone() {
    const n = this.sim.world.n;
    this.pheroData = new Uint8Array(n * n * 4);
    this.pheroTex = new THREE.DataTexture(this.pheroData, n, n, THREE.RGBAFormat);
    this.pheroTex.magFilter = THREE.LinearFilter;
    this.pheroTex.minFilter = THREE.LinearFilter;
    this.pheroTex.needsUpdate = true;
    const size = this.sim.world.size;
    const mat = new THREE.MeshBasicMaterial({
      map: this.pheroTex, transparent: true, opacity: this.cfg.viewer.pheromoneOpacity,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.pheroPlane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    this.pheroPlane.rotation.x = -Math.PI / 2;
    this.pheroPlane.position.set(size / 2, 0.06, size / 2);
    this.pheroPlane.renderOrder = 3;
    this.scene.add(this.pheroPlane);

    this.heatData = new Uint8Array(n * n * 4);
    this.heatTex = new THREE.DataTexture(this.heatData, n, n, THREE.RGBAFormat);
    this.heatTex.magFilter = THREE.LinearFilter;
    this.heatTex.minFilter = THREE.LinearFilter;
    this.heatTex.needsUpdate = true;
    this.heatPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: this.heatTex, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.heatPlane.rotation.x = -Math.PI / 2;
    this.heatPlane.position.set(size / 2, 0.07, size / 2);
    this.heatPlane.visible = false;
    this.scene.add(this.heatPlane);
  }

  _buildLabels() {
    this.labels = [];
    for (const z of this.sim.world.zoneRects) {
      const tex = canvasTexture(512, 96, (g, w, h) => {
        g.clearRect(0, 0, w, h);
        g.fillStyle = 'rgba(12,10,8,0.55)';
        g.beginPath();
        g.roundRect(4, 18, w - 8, 60, 30);
        g.fill();
        g.fillStyle = '#f2e3c8';
        g.font = '600 34px "DM Sans", sans-serif';
        g.textAlign = 'center';
        g.fillText(z.label, w / 2, 60);
      });
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.set(4.2, 0.78, 1);
      sp.position.set((z.wx0 + z.wx1) / 2, z.id === 'kitchen' ? 6.6 : 2.6, (z.wz0 + z.wz1) / 2);
      this.scene.add(sp);
      this.labels.push(sp);
    }
  }

  _buildSelection() {
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.52, 0.04, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.9 }),
    );
    this.ring.rotation.x = Math.PI / 2;
    this.ring.visible = false;
    this.scene.add(this.ring);
  }

  // ---------------------------------------------------------------- camera ---

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width));
    const h = Math.max(1, Math.floor(r.height));
    this.sizes = { w, h };
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    const fh = 14;
    this.ortho.left = (-fh * aspect) / 2;
    this.ortho.right = (fh * aspect) / 2;
    this.ortho.top = fh / 2;
    this.ortho.bottom = -fh / 2;
    this.ortho.updateProjectionMatrix();
    this._applyCamera(0);
  }

  setCameraMode(mode) {
    this.mode = mode;
    if (mode === 'zone') {
      const z = this.sim.world.zoneRects.find((r) => r.id === this.zone) || this.sim.world.zoneRects[0];
      this.zoneView.target.set((z.wx0 + z.wx1) / 2, z.id === 'kitchen' ? 5 : 1.2, (z.wz0 + z.wz1) / 2);
    }
    if (mode === 'ant') {
      this.ortho.position.set(this.sim.world.size * 0.55, 4.0, -12);
      this.ortho.lookAt(this.sim.world.size * 0.55, 4.0, this.sim.world.size / 2);
    }
    this._applyCamera(0);
  }

  setZone(id) {
    this.zone = id;
    if (this.mode === 'zone') this.setCameraMode('zone');
  }

  /** Jump the chase camera to the fly instead of easing across the map. */
  snapFollow(a) {
    if (!a) return;
    const target = this._v.set(a.x, a.y + 0.12, a.z);
    this.rig.smoothTarget.copy(target);
    const yaw = a.yaw + this.rig.orbitYaw;
    this.rig.followYaw = yaw;
    const cp = Math.cos(this.rig.orbitPitch);
    this.rig.smoothPos.set(
      target.x - Math.sin(yaw) * cp * this.rig.distance,
      target.y + Math.sin(this.rig.orbitPitch) * this.rig.distance + 0.55,
      target.z - Math.cos(yaw) * cp * this.rig.distance,
    );
  }

  orbit(dx, dy) {
    if (this.mode === 'god') {
      this.god.yaw -= dx * 0.006;
      this.god.pitch = THREE.MathUtils.clamp(this.god.pitch + dy * 0.005, 0.08, 1.45);
    } else if (this.mode === 'zone') {
      this.zoneView.yaw -= dx * 0.006;
      this.zoneView.pitch = THREE.MathUtils.clamp(this.zoneView.pitch + dy * 0.005, 0.2, 1.4);
    } else {
      this.rig.orbit(dx, dy);
    }
  }

  zoom(delta) {
    if (this.mode === 'god') this.god.dist = THREE.MathUtils.clamp(this.god.dist * (1 + delta), 10, 90);
    else if (this.mode === 'zone') this.zoneView.dist = THREE.MathUtils.clamp(this.zoneView.dist * (1 + delta), 6, 45);
    else if (this.mode === 'ant') this.antHeight = THREE.MathUtils.clamp(this.antHeight * (1 + delta), 4, 26);
    else this.rig.zoom(delta);
  }

  _applyCamera(dt) {
    if (this.mode === 'ant') {
      const aspect = this.sizes.w / this.sizes.h;
      const fh = this.antHeight;
      this.ortho.left = (-fh * aspect) / 2;
      this.ortho.right = (fh * aspect) / 2;
      this.ortho.top = fh / 2;
      this.ortho.bottom = -fh / 2;
      this.ortho.updateProjectionMatrix();
      return;
    }
    const v = this.mode === 'god' ? this.god : this.mode === 'zone' ? this.zoneView : null;
    if (!v) return;
    const cp = Math.cos(v.pitch);
    this.camera.position.set(
      v.target.x + Math.sin(v.yaw) * cp * v.dist,
      v.target.y + Math.sin(v.pitch) * v.dist,
      v.target.z + Math.cos(v.yaw) * cp * v.dist,
    );
    this.camera.lookAt(v.target);
    this.camera.updateProjectionMatrix();
  }

  activeCamera() {
    return this.mode === 'ant' ? this.ortho : this.camera;
  }

  // ------------------------------------------------------------------ pick ---

  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.activeCamera());
    const hits = ray.intersectObject(this.flyMesh, false);
    if (hits.length) {
      const id = this.flyIds[hits[0].instanceId];
      return id ?? null;
    }
    // fall back to nearest projected fly (helps with hero GLBs)
    let best = null;
    let bd = 40;
    const p = new THREE.Vector3();
    for (const a of this.sim.agents) {
      p.set(a.x, a.y + 0.16, a.z).project(this.activeCamera());
      const sx = rect.left + ((p.x + 1) / 2) * rect.width;
      const sy = rect.top + ((-p.y + 1) / 2) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bd) { bd = d; best = a.id; }
    }
    return best;
  }

  /** Ray to the ground for god-mode placement. */
  groundPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, hit) ? hit : null;
  }

  // ----------------------------------------------------------------- update --

  update(dt, selectedAgent) {
    this.time += dt;
    this.flap += dt * 26;
    const sim = this.sim;
    const t = this.time;
    const h = sim.heroIds;
    this.heroIds = h;

    // flies
    const bodyMesh = this.flyMesh;
    const wingMesh = this.wingMesh;
    let n = 0;
    let dn = 0;
    this.flyOrder.length = 0;
    this.flyIds.length = 0;
    const m = this._m;
    const q = this._q;
    const col = this._color;
    const roleMode = this.overlays.roles;
    const roleIndex = (role) => ['Forager', 'Carrier', 'Nurse', 'Builder', 'Scout', 'Guard', 'Farmer', 'Researcher'].indexOf(role);
    for (const a of sim.agents) {
      if (!a.alive) continue;
      const ri = roleIndex(a.role);
      const dotColor = roleMode ? ROLE_COLORS[ri >= 0 ? ri : 8] : (sim.colonies[a.colony]?.color || '#c48345');
      if (dn < this.cfg.viewer.crowdMax) {
        m.compose(this._v.set(a.x, a.y + 0.3, a.z), q.identity(), this._scale.set(1, 1, 1));
        this.dotMesh.setMatrixAt(dn, m);
        col.set(dotColor);
        this.dotMesh.setColorAt(dn, col);
        dn++;
      }
      if (n >= this.cfg.viewer.crowdMax) continue;
      if (this.heroReady && h.has(a.id)) { this.flyOrder.push(a.id); continue; }
      this._euler.set(-(a.pitch || 0), a.yaw, a.mode === 'fly' ? 0.18 : 0, 'YXZ');
      q.setFromEuler(this._euler);
      const sc = a.mode === 'fly' ? 1.8 : 1.6;
      this._scale.set(sc, sc, sc);
      m.compose(this._v.set(a.x, a.y + 0.06 + (a.bob || 0), a.z), q, this._scale);
      bodyMesh.setMatrixAt(n, m);
      // wings only while airborne; hidden flies get an invisible instance
      const ws = a.mode === 'fly' ? sc : 0.001;
      this._scale.set(ws, ws, ws);
      this._euler.z += Math.sin(a.wingPhase || 0) * 0.3;
      q.setFromEuler(this._euler);
      m.compose(this._v.set(a.x, a.y + 0.09 + (a.bob || 0), a.z), q, this._scale);
      wingMesh.setMatrixAt(n, m);
      col.set(dotColor);
      const e = Math.max(0.35, Math.min(1, a.energy / 70));
      col.multiplyScalar(0.7 + 0.4 * e);
      bodyMesh.setColorAt(n, col);
      this.flyOrder.push(a.id);
      this.flyIds.push(a.id);
      n++;
    }
    this.dotMesh.count = dn;
    this.dotMesh.instanceMatrix.needsUpdate = true;
    if (this.dotMesh.instanceColor) this.dotMesh.instanceColor.needsUpdate = true;
    bodyMesh.count = n;
    wingMesh.count = n;
    bodyMesh.instanceMatrix.needsUpdate = true;
    wingMesh.instanceMatrix.needsUpdate = true;
    if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;

    // hero GLBs (loaded progressively; crowd stands in until ready)
    let hi = 0;
    if (this.heroReady) {
      for (const f of this.heroes.values()) f.root.visible = false;
      for (const id of h) {
        const a = sim.agents.find((x) => x.id === id && x.alive);
        if (!a) continue;
        const hero = this.heroes.get(hi++);
        if (!hero) break;
        hero.root.visible = true;
        const pos = this._v.set(a.x, a.y + 0.05 + (a.bob || 0), a.z);
        const heroT = (a.wingPhase || 0) / (Math.PI * 2 * 18);
        hero.setTransform(pos, a.yaw, a.pitch || 0, 0, a.mode === 'fly' ? 3 : 0.2, dt, heroT, a.mode !== 'fly');
      }
    }

    // selection ring
    if (selectedAgent && selectedAgent.alive) {
      this.ring.visible = true;
      this.ring.position.set(selectedAgent.x, selectedAgent.y + 0.07, selectedAgent.z);
      this.ring.scale.setScalar(1 + Math.sin(t * 3) * 0.06);
      this.ring.material.opacity = 0.55 + Math.sin(t * 3) * 0.2;
    } else {
      this.ring.visible = false;
    }

    // world objects change slowly; 10 Hz is plenty and saves matrix work
    this.syncClock = (this.syncClock || 0) + dt;
    if (this.syncClock >= 0.1) {
      this.syncClock = 0;
      this._syncFruit();
      this._syncStructures();
      this._syncBrood();
      this._syncPredators();
    }
    // pheromones only when visible, at ~3 Hz
    if (this.overlays.pheromone && t - this.lastPhero > 0.33) {
      this.lastPhero = t;
      this._updatePheromone();
    }
    if (this.overlays.heat && t - this.lastHeat > 0.5) {
      this.lastHeat = t;
      this._updateHeat();
    }

    // camera
    if (this.mode === 'follow' || this.mode === 'eye') {
      this.rig.setMode(this.mode === 'eye' ? 'first' : 'follow');
      const focus = selectedAgent
        ? { pos: { x: selectedAgent.x, y: selectedAgent.y, z: selectedAgent.z }, yaw: selectedAgent.yaw, pitch: selectedAgent.mode === 'fly' ? 0.12 : 0 }
        : { pos: { x: sim.world.size / 2, y: 1, z: sim.world.size / 2 }, yaw: 0, pitch: 0 };
      this.rig.update(dt, focus, { keys: this.keys || new Set() });
      // keep the chase camera out of the compost dome and the shelf
      const p = this.camera.position;
      const surf = this.sim.world.surfaceHeight(p.x, p.z);
      if (p.y < surf + 0.3) p.y = surf + 0.3;
      if (p.x < 0.4 || p.x > this.sim.world.size - 0.4 || p.z < 0.4 || p.z > this.sim.world.size - 0.4) {
        p.x = THREE.MathUtils.clamp(p.x, 0.4, this.sim.world.size - 0.4);
        p.z = THREE.MathUtils.clamp(p.z, 0.4, this.sim.world.size - 0.4);
      }
    } else {
      this._applyCamera(dt);
    }

    this.renderer.render(this.scene, this.activeCamera());
  }

  _syncFruit() {
    const mesh = this.fruitMesh;
    const fruit = this.sim.world.fruit;
    const m = this._m;
    const q = this._q.identity();
    const col = this._color;
    let n = 0;
    for (const f of fruit) {
      if (n >= 220) break;
      const s = 0.62 + Math.min(1.4, f.mass) * 0.34;
      this._scale.set(s, s * 0.88, s);
      m.compose(this._v.set(f.x, (f.y || 0.06) + 0.14 * s, f.z), q, this._scale);
      mesh.setMatrixAt(n, m);
      // unripe green → ripe amber → rotten brown → mould grey
      const rot = Math.min(1, f.rot);
      const ripe = Math.max(0, 1 - rot * 1.25);
      col.setRGB(
        0.52 + 0.42 * ripe - f.mold * 0.1,
        0.34 + 0.24 * ripe - f.mold * 0.08,
        0.12 + 0.08 * ripe + f.mold * 0.06,
      );
      mesh.setColorAt(n, col);
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  _syncStructures() {
    const mesh = this.structureMesh;
    const m = this._m;
    const q = this._q.identity();
    const col = this._color;
    let n = 0;
    for (const key of Object.keys(this.sim.colonies)) {
      const c = this.sim.colonies[key];
      for (const s of c.structures) {
        if (n >= 320) break;
        const isWall = s.type === 'wall';
        const sx = isWall ? 0.9 : s.type === 'farm' ? 1.1 : 0.72;
        const sy = isWall ? 0.9 : s.type === 'storage' ? 0.55 : 0.42;
        const sz = isWall ? 0.22 : s.type === 'farm' ? 1.0 : 0.72;
        m.compose(this._v.set(s.x, (s.y || 0) + sy / 2 + 0.02, s.z), q, this._scale.set(sx, sy, sz));
        mesh.setMatrixAt(n, m);
        col.set(STRUCTURE_COLORS[s.type] || '#a08760');
        if (key === 'B') col.lerp(new THREE.Color('#7fa8c8'), 0.35);
        mesh.setColorAt(n, col);
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  _syncBrood() {
    const mesh = this.broodMesh;
    const m = this._m;
    const q = this._q.identity();
    const col = this._color;
    let n = 0;
    const data = this.broodData;
    data.length = 0;
    for (const key of Object.keys(this.sim.colonies)) {
      const c = this.sim.colonies[key];
      for (const b of c.broods) {
        if (n >= 500) break;
        const egg = b.stage === 'egg';
        const pupa = b.stage === 'pupa';
        const s = egg ? 0.45 : pupa ? 1.7 : 0.8 + Math.min(1.4, b.timer / 0.5) * 0.5;
        const y = (b.y || 0.1) + (egg ? 0.06 : pupa ? 0.2 : 0.12);
        m.compose(this._v.set(b.x, y, b.z), q, this._scale.set(s, s * 0.75, s));
        mesh.setMatrixAt(n, m);
        if (egg) col.set('#f4ead5');
        else if (pupa) col.set('#8a5a33');
        else col.set('#e8d9b8').lerp(new THREE.Color('#b7a077'), Math.min(1, b.timer / 1.2));
        if (b.parasitized) col.set('#c2543f');
        mesh.setColorAt(n, col);
        data.push({ id: b.id, stage: b.stage, colony: key });
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  _syncPredators() {
    const used = new Map();
    for (const p of this.sim.predators) {
      if (p.dead) continue;
      const idx = used.get(p.kind) || 0;
      used.set(p.kind, idx + 1);
      const g = this.predatorMeshes.get(`${p.kind}${idx}`);
      if (!g) continue;
      g.visible = true;
      g.position.set(p.x, p.y ?? 0, p.z);
      g.rotation.y = Math.atan2(p.x - (p.prevX ?? p.x), p.z - (p.prevZ ?? p.z)) || 0;
      if (p.kind === 'wasp') g.position.y = 0.5 + Math.sin(this.time * 4) * 0.12;
      p.prevX = p.x;
      p.prevZ = p.z;
    }
    for (const [key, g] of this.predatorMeshes) {
      const kind = key.replace(/\d+$/, '');
      const idx = Number(key.replace(/^\D+/, ''));
      if ((used.get(kind) || 0) <= idx) g.visible = false;
    }
  }

  _updatePheromone() {
    const sim = this.sim;
    const n = sim.world.n;
    const d = this.pheroData;
    const fa = sim.world.fields.trailA;
    const fb = sim.world.fields.trailB;
    const al = sim.world.fields.alarm;
    const food = sim.world.fields.food;
    const cap = sim.cfg.fields.cap;
    for (let i = 0; i < n * n; i++) {
      const tr = Math.max(fa[i], fb[i]) / cap;
      const a = al[i] / cap;
      const f = Math.min(1, food[i] / 3.4);
      const r = Math.min(255, (tr * 190 + a * 230) * 255);
      const g = Math.min(255, (tr * 120 + f * 210) * 255);
      const b = Math.min(255, (a * 70 + f * 120) * 255);
      const alpha = Math.min(210, (tr * 0.9 + a * 1.1 + f * 0.55) * 160);
      d[i * 4] = r;
      d[i * 4 + 1] = g;
      d[i * 4 + 2] = b;
      d[i * 4 + 3] = alpha;
    }
    this.pheroTex.needsUpdate = true;
    this.pheroPlane.visible = this.overlays.pheromone;
  }

  _updateHeat() {
    if (!this.overlays.heat) { this.heatPlane.visible = false; return; }
    this.heatPlane.visible = true;
    const sim = this.sim;
    const n = sim.world.n;
    for (let i = 0; i < this.heat.length; i++) this.heat[i] *= 0.999;
    for (const a of sim.agents) {
      if (!a.alive) continue;
      const idx = sim.world.idx(a.x, a.z);
      this.heat[idx] = Math.min(4, this.heat[idx] + 0.06);
    }
    let max = 0.2;
    for (let i = 0; i < this.heat.length; i++) if (this.heat[i] > max) max = this.heat[i];
    const d = this.heatData;
    for (let i = 0; i < n * n; i++) {
      const v = this.heat[i] / max;
      d[i * 4] = Math.min(255, v * 255 * 1.2);
      d[i * 4 + 1] = Math.min(255, v * 120);
      d[i * 4 + 2] = 30;
      d[i * 4 + 3] = Math.min(170, v * 190);
    }
    this.heatTex.needsUpdate = true;
  }

  /** Adaptive quality: 2 = full, 1 = 1× pixels, 0 = 0.75× and no overlays. */
  setQuality(level) {
    this.quality = Math.max(0, Math.min(2, level));
    const pr = this.quality >= 2 ? (this.cfg.viewer.pixelRatioMax || 1.25) : this.quality === 1 ? 1 : 0.75;
    this.renderer.setPixelRatio(Math.min(pr, window.devicePixelRatio || 1));
    this.resize();
    if (this.quality === 0) {
      this.setOverlay('pheromone', false);
      this.setOverlay('labels', false);
    }
    for (const l of this.labels) l.visible = this.overlays.labels;
  }

  setOverlay(key, on) {
    this.overlays[key] = on;
    if (key === 'pheromone') this.pheroPlane.visible = on;
    if (key === 'heat') this.heatPlane.visible = on;
    if (key === 'labels') for (const l of this.labels) l.visible = on;
  }

  dispose() {
    this.renderer.dispose();
    this.scene.traverse((o) => {
      if (o.isMesh || o.isInstancedMesh) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
  }
}
