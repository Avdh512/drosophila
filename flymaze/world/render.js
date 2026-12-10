// flymaze/world/render.js — three.js view of the generated maze.
// Instanced boxes for the shell (by level), instanced props, hazard rigs,
// glowing shafts/exit, the GLB fly instances and a real 32x32-per-eye render.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { createFlyRenderer, FLY_PALETTE } from '../../flycore/flymodel.js';
import { clamp } from '../../flycore/math.js';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();

function glowTexture(inner = '#fff', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function hazardGlowTexture(text = 'EXIT', color = '#8fffc4') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 128);
  g.font = 'bold 84px DM Sans, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = 24;
  g.fillStyle = color;
  g.fillText(text, 256, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeBoxInstances(items, material, level = 0) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.frustumCulled = false;
  for (let i = 0; i < items.length; i++) {
    const b = items[i].b || items[i];
    _dummy.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    _dummy.scale.set(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    _dummy.rotation.set(0, 0, 0);
    _dummy.updateMatrix();
    mesh.setMatrixAt(i, _dummy.matrix);
    const seed = (b[0] * 13.7 + b[2] * 7.1 + level * 3.3) % 1;
    _color.set(items[i].color || material.userData.color || '#ffffff');
    _color.offsetHSL(0, 0, (seed - 0.5) * 0.045);
    mesh.setColorAt(i, _color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export class MazeView {
  constructor(canvas, maze, cfg) {
    this.canvas = canvas;
    this.maze = maze;
    this.cfg = cfg;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(cfg.theme.bg);
    this.scene.fog = new THREE.FogExp2(cfg.theme.fog, 0.008);

    this.camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1, 0.06, 260);
    this.camera.position.set(0, 8, 16);

    this.levelGroups = [];
    this.levelParts = [];
    this.eyeRenderer = null;
    this.eyeCanvas = null;
    this.eyeCamL = null;
    this.eyeCamR = null;
    this.flyRenderer = null;
    this.doorMeshes = [];
    this.switchMeshes = [];
    this.hazardRigs = [];
    this.fanRigs = [];
    this.handRigs = [];
    this.windRigs = [];
    this.clock = 0;
    this.viewMode = 'follow';
    this.viewLevel = 0;
    this.xray = false;

    this.buildLights();
    this.buildWorld();
    this.buildEffects();
    this.buildGhost();
    this.buildTrail();
    this.ready = this.buildFlies();
    this.resize();
  }

  buildLights() {
    const hemi = new THREE.HemisphereLight(0xcfe2d4, 0x0b110d, 1.9);
    this.scene.add(hemi);
    const amb = new THREE.AmbientLight(0x9fb8a8, 0.35);
    this.scene.add(amb);
    const key = new THREE.DirectionalLight(0xffe2c0, 2.0);
    key.position.set(12, 30, 16);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const s = Math.max(this.maze.width, this.maze.depth) * this.maze.cell * 0.7;
    key.shadow.camera.left = -s;
    key.shadow.camera.right = s;
    key.shadow.camera.top = s;
    key.shadow.camera.bottom = -s;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 120;
    key.shadow.bias = -0.0005;
    key.shadow.radius = 1.5;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fa8ff, 0.7);
    rim.position.set(-10, 14, -14);
    this.scene.add(rim);

    // a soft lamp on the camera keeps close-up walls readable
    const head = new THREE.PointLight(0xffe8c8, 1.15, 5, 2);
    this.scene.add(head);
    this.headLight = head;

    const exitLight = new THREE.PointLight(0x8fffc4, 30, 22, 2);
    exitLight.position.set(this.maze.exit.pos.x, this.maze.exit.pos.y + 0.8, this.maze.exit.pos.z);
    this.scene.add(exitLight);
    this.exitLight = exitLight;
    const startLight = new THREE.PointLight(0x7fd0ff, 10, 10, 2);
    startLight.position.set(this.maze.start.pos.x, this.maze.start.pos.y + 1, this.maze.start.pos.z);
    this.scene.add(startLight);
  }

  buildWorld() {
    const cfg = this.cfg;
    const L = this.maze.levels;
    const wallMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
    });
    wallMat.userData.color = cfg.theme.wall;
    const floorMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
    });
    floorMat.userData.color = cfg.theme.floor;
    const ceilMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
    });
    ceilMat.userData.color = '#111a15';
    this.wallMat = wallMat;
    this.floorMat = floorMat;
    this.ceilMat = ceilMat;

    for (let l = 0; l < L; l++) {
      const group = new THREE.Group();
      group.name = `level-${l}`;
      this.scene.add(group);

      const floors = this.maze.floors.filter((f) => f.level === l);
      const ceils = this.maze.ceilings.filter((f) => f.level === l);
      const walls = this.maze.walls.filter((f) => f.level === l);

      const floorMesh = makeBoxInstances(floors, floorMat, l);
      if (floorMesh) {
        floorMesh.receiveShadow = true;
        group.add(floorMesh);
      }
      const ceilMesh = makeBoxInstances(ceils, ceilMat, l);
      if (ceilMesh) group.add(ceilMesh);
      const wallMesh = makeBoxInstances(walls, wallMat, l);
      if (wallMesh) {
        wallMesh.receiveShadow = true;
        wallMesh.castShadow = false;
        group.add(wallMesh);
      }

      // vent grille bars
      const bars = this.maze.colliders.filter(
        (c) => c.payload && c.payload.kind === 'vent-bar' && c.payload.level === l,
      );
      if (bars.length) {
        const barMesh = makeBoxInstances(bars, new THREE.MeshLambertMaterial({ color: 0x8a9a92 }), l);
        group.add(barMesh);
      }

      this.levelGroups.push(group);
      this.levelParts.push({ group, floorMesh, ceilMesh, wallMesh });
      this.buildPropsForLevel(group, l);
    }
  }

  buildPropsForLevel(group, l) {
    const props = this.maze.props.filter((p) => p.level === l);
    const crates = props.filter((p) => p.type === 'crate');
    const barrels = props.filter((p) => p.type === 'barrel');
    const shelves = props.filter((p) => p.type === 'shelf');
    const pipes = props.filter((p) => p.type === 'pipe');
    const lamps = props.filter((p) => p.type === 'lamp');

    const crateMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    crateMat.userData.color = '#7b5a3a';
    const crateMesh = makeBoxInstances(crates.map((p) => ({ b: p.b })), crateMat, l);
    if (crateMesh) {
      crateMesh.castShadow = false;
      crateMesh.receiveShadow = true;
      group.add(crateMesh);
    }

    if (shelves.length) {
      const shelfMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      shelfMat.userData.color = '#6b4f36';
      const sm = makeBoxInstances(shelves.map((p) => ({ b: p.b })), shelfMat, l);
      if (sm) {
        sm.castShadow = false;
        group.add(sm);
      }
    }

    if (barrels.length) {
      const geo = new THREE.CylinderGeometry(0.36, 0.33, 0.9, 12);
      const mat = new THREE.MeshLambertMaterial({ color: 0x6f8266 });
      const mesh = new THREE.InstancedMesh(geo, mat, barrels.length);
      mesh.frustumCulled = false;
      for (let i = 0; i < barrels.length; i++) {
        const p = barrels[i];
        _dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        _dummy.rotation.set(0, (p.pos[0] + p.pos[2]) * 0.7, 0);
        _dummy.scale.set(1, p.size[1] / 0.9, 1);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      group.add(mesh);
    }

    if (pipes.length) {
      const geo = new THREE.CylinderGeometry(0.1, 0.1, 1, 8);
      geo.rotateX(Math.PI / 2);
      const mat = new THREE.MeshLambertMaterial({ color: 0x6a7b72 });
      const mesh = new THREE.InstancedMesh(geo, mat, pipes.length);
      mesh.frustumCulled = false;
      for (let i = 0; i < pipes.length; i++) {
        const p = pipes[i];
        _dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, p.size[2]);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }

    if (lamps.length) {
      const geo = new THREE.SphereGeometry(0.12, 8, 6);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
      const mesh = new THREE.InstancedMesh(geo, mat, lamps.length);
      mesh.frustumCulled = false;
      for (let i = 0; i < lamps.length; i++) {
        const p = lamps[i];
        _dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }
  }

  buildEffects() {
    const cfg = this.cfg;
    // ------- shafts: glow rings + faint vertical beams
    const ringGeo = new THREE.TorusGeometry(1, 0.035, 5, 26);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6fb8ff,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rings = [];
    for (const s of this.maze.shafts) {
      const radius = Math.max(0.3, s.radius);
      const cx = (s.x + 0.5) * this.maze.cell;
      const cz = (s.z + 0.5) * this.maze.cell;
      for (let l = s.from; l <= s.to; l++) {
        const y = l * this.maze.levelHeight;
        rings.push({ x: cx, y: y + 0.03, z: cz, r: radius, h: l });
        if (l < s.to) {
          rings.push({
            x: cx,
            y: y + this.maze.wallHeight - 0.03,
            z: cz,
            r: radius,
            h: l,
          });
        }
      }
    }
    if (rings.length) {
      const byLevel = new Map();
      for (const r of rings) {
        if (!byLevel.has(r.h)) byLevel.set(r.h, []);
        byLevel.get(r.h).push(r);
      }
      for (const [lv, list] of byLevel) {
        const mesh = new THREE.InstancedMesh(ringGeo, ringMat, list.length);
        mesh.frustumCulled = false;
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          _dummy.position.set(r.x, r.y, r.z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.set(r.r, 1, r.r);
          _dummy.updateMatrix();
          mesh.setMatrixAt(i, _dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        const group = this.levelGroups[lv];
        if (group) group.add(mesh);
        else this.scene.add(mesh);
      }
    }

    // ------- start pads (four entrances)
    const padGeo = new THREE.RingGeometry(0.85, 1.05, 40);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x7fd0ff,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.startPads = [];
    for (const st of this.maze.starts || [this.maze.start]) {
      const pad = new THREE.Mesh(padGeo, padMat.clone());
      pad.position.set(st.pos.x, st.floorY + 0.04, st.pos.z);
      const grp = this.levelGroups[st.level];
      if (grp) grp.add(pad);
      else this.scene.add(pad);
      this.startPads.push(pad);
    }
    this.startPad = this.startPads[0];

    // ------- central hub: the colony's first objective
    const hub = this.maze.hub;
    const hg = new THREE.Group();
    hg.position.set(hub.pos.x, hub.floorY + 0.04, hub.pos.z);
    const hubRingGeo = new THREE.RingGeometry(0.72, 1.0, 44);
    hubRingGeo.rotateX(-Math.PI / 2);
    const hubRing = new THREE.Mesh(
      hubRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd46a,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    hg.add(hubRing);
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.3, 30),
      new THREE.MeshBasicMaterial({
        color: 0xd12a22,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.015;
    hg.add(inner);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.72, 2.2, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffd46a,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beam.position.y = 1.1;
    hg.add(beam);
    const hubSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: hazardGlowTexture('GATHER', '#ffe08a'),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    hubSprite.scale.set(2.3, 0.58, 1);
    hubSprite.position.y = 1.55;
    hg.add(hubSprite);
    const hubLevelGroup = this.levelGroups[hub.level] || this.scene;
    hubLevelGroup.add(hg);
    this.hubGroup = hg;
    this.hubRing = hubRing;
    this.hubInner = inner;
    this.hubBeam = beam;
    this.hubSprite = hubSprite;

    // ------- exit portal
    const exit = new THREE.Group();
    exit.position.set(this.maze.exit.pos.x, this.maze.exit.pos.y, this.maze.exit.pos.z);
    const glowTex = glowTexture('#d8ffe9', 'rgba(120,255,190,0)');
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 2.6),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    exit.add(plane);
    const torusMat = new THREE.MeshBasicMaterial({
      color: cfg.theme.exit,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.65 + i * 0.18, 0.035, 6, 48), torusMat);
      t.rotation.y = 0;
      exit.add(t);
    }
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: hazardGlowTexture('EXIT', '#b8ffd9'),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sprite.scale.set(2.6, 0.65, 1);
    sprite.position.y = 1.15;
    exit.add(sprite);
    // particles
    const pGeo = new THREE.BufferGeometry();
    const pN = 90;
    const pArr = new Float32Array(pN * 3);
    for (let i = 0; i < pN; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.2 + Math.random() * 1.3;
      pArr[i * 3] = Math.cos(a) * r;
      pArr[i * 3 + 1] = (Math.random() - 0.5) * 2.4;
      pArr[i * 3 + 2] = Math.sin(a) * r;
    }
    pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    const points = new THREE.Points(
      pGeo,
      new THREE.PointsMaterial({
        color: 0xa0ffd0,
        size: 0.06,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    exit.add(points);
    this.scene.add(exit);
    this.exitGroup = exit;
    this.exitParts = { plane, points, pArr, pN };

    this.buildHazards();

    // ------- atmosphere dust
    const dustGeo = new THREE.BufferGeometry();
    const dustN = 520;
    const dust = new Float32Array(dustN * 3);
    const ws = this.maze.worldSize;
    for (let i = 0; i < dustN; i++) {
      dust[i * 3] = Math.random() * ws.w;
      dust[i * 3 + 1] = Math.random() * ws.h;
      dust[i * 3 + 2] = Math.random() * ws.d;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    const dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        color: 0xbdd0c0,
        size: 0.035,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );
    this.scene.add(dustPoints);
    this.dust = dustPoints;
  }

  buildHazards() {    const cfg = this.cfg;
    const L = this.maze.levels;
    for (let l = 0; l < L; l++) {
      const group = this.levelGroups[l];
      const list = this.maze.hazards.filter((h) => h.level === l);
      for (const h of list) {
        if (h.type === 'fan') this.buildFan(group, h);
        else if (h.type === 'paper') this.buildPaper(group, h);
        else if (h.type === 'web') this.buildWeb(group, h);
        else if (h.type === 'hand') this.buildHand(group, h);
        else if (h.type === 'wind') this.buildWind(group, h);
      }
    }
    // doors
    for (const d of this.maze.doors) {
      const geo = new THREE.BoxGeometry(
        d.axis === 'W' ? this.maze.wallThickness * 1.8 : this.maze.cell * 0.94,
        this.maze.wallHeight,
        d.axis === 'W' ? this.maze.cell * 0.94 : this.maze.wallThickness * 1.8,
      );
      const mat = new THREE.MeshStandardMaterial({
        color: d.mode === 'switch' ? 0x5a6b7a : 0x6a5a3a,
        roughness: 0.55,
        metalness: 0.45,
        emissive: d.mode === 'switch' ? 0x1a2a3a : 0x2a1a0a,
        emissiveIntensity: 0.5,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(d.pos[0], d.pos[1], d.pos[2]);
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.doorMeshes.push({ mesh, door: d, baseY: d.pos[1] });
    }
    // switches
    for (const s of this.maze.switches) {
      const g = new THREE.Group();
      g.position.set(s.pos[0], s.pos[1], s.pos[2]);
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.44, 0.16, 14),
        new THREE.MeshStandardMaterial({ color: 0x263a35, roughness: 0.5, metalness: 0.4 }),
      );
      g.add(base);
      const orbMat = new THREE.MeshBasicMaterial({ color: 0xffb45a });
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), orbMat);
      orb.position.y = 0.24;
      g.add(orb);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.5, 0.025, 5, 26),
        new THREE.MeshBasicMaterial({
          color: 0xffb45a,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      g.add(ring);
      this.scene.add(g);
      this.switchMeshes.push({ group: g, orb, ring, sw: s });
    }
  }

  buildFan(group, h) {
    const g = new THREE.Group();
    g.position.set(h.center[0], h.center[1], h.center[2]);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 0.2, 10),
      new THREE.MeshStandardMaterial({ color: 0x2c3a36, metalness: 0.7, roughness: 0.35 }),
    );
    g.add(hub);
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0x8a9a90,
      metalness: 0.55,
      roughness: 0.35,
      transparent: true,
      opacity: 0.85,
    });
    const blades = [];
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.035, 0.28), bladeMat);
      b.position.set(Math.cos((i / 4) * Math.PI * 2) * 0.72, 0, Math.sin((i / 4) * Math.PI * 2) * 0.72);
      b.rotation.y = (i / 4) * Math.PI * 2;
      g.add(b);
      blades.push(b);
    }
    const guard = new THREE.Mesh(
      new THREE.TorusGeometry(h.radius, 0.02, 4, 32),
      new THREE.MeshBasicMaterial({ color: 0xd9a05a, transparent: true, opacity: 0.4 }),
    );
    guard.rotation.x = Math.PI / 2;
    g.add(guard);
    group.add(g);
    this.fanRigs.push({ group: g, blades, hazard: h });
  }

  buildPaper(group, h) {
    const geo = new THREE.BoxGeometry(h.size[0], h.size[1], h.size[2]);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xe8d27a,
      transparent: true,
      opacity: 0.55,
      roughness: 0.9,
      emissive: 0x3a2f00,
      emissiveIntensity: 0.45,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(h.pos[0], h.pos[1], h.pos[2]);
    group.add(mesh);
    const stripes = new THREE.Group();
    for (let i = -2; i <= 2; i++) {
      const s = new THREE.Mesh(
        new THREE.BoxGeometry(h.size[0] * 1.02, 0.02, 0.06),
        new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, opacity: 0.5 }),
      );
      s.position.set(0, i * 0.27, 0);
      stripes.add(s);
    }
    stripes.position.copy(mesh.position);
    group.add(stripes);
  }

  buildWeb(group, h) {
    const g = new THREE.Group();
    g.position.set(h.pos[0], h.pos[1], h.pos[2]);
    const mat = new THREE.LineBasicMaterial({ color: 0xcbd8d4, transparent: true, opacity: 0.35 });
    for (let ring = 1; ring <= 3; ring++) {
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * ring * 0.42, Math.sin(a) * ring * 0.42, 0));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      g.add(new THREE.Line(geo, mat));
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.cos(a) * 1.28, Math.sin(a) * 1.28, 0),
      ]);
      g.add(new THREE.Line(geo, mat));
    }
    g.rotation.y = (h.cell[0] * 1.3 + h.cell[1]) % Math.PI;
    group.add(g);
  }

  buildHand(group, h) {
    const g = new THREE.Group();
    const palmMat = new THREE.MeshStandardMaterial({
      color: 0xd7a07e,
      roughness: 0.7,
      emissive: 0x2a0f08,
      emissiveIntensity: 0.25,
    });
    const palm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.4, 0.9), palmMat);
    palm.castShadow = true;
    g.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.7), palmMat);
      f.position.set(-0.42 + i * 0.28, -0.1, 0.65);
      f.rotation.x = 0.25;
      g.add(f);
    }
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.42), palmMat);
    thumb.position.set(-0.66, -0.05, 0.3);
    thumb.rotation.y = 0.6;
    g.add(thumb);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(h.radius * 0.7, h.radius, 32),
      new THREE.MeshBasicMaterial({
        color: 0xff6a4a,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = h.floorY + 0.04 - h.pos[1];
    g.add(ring);
    g.position.set(h.pos[0], h.pos[1], h.pos[2]);
    group.add(g);
    this.handRigs.push({ group: g, ring, hazard: h, baseY: h.pos[1] });
  }

  buildWind(group, h) {
    const g = new THREE.Group();
    g.position.set(h.pos[0], h.pos[1], h.pos[2]);
    const dir = new THREE.Vector3(h.dir[0], 0.05, h.dir[2]).normalize();
    const mat = new THREE.MeshBasicMaterial({
      color: 0x8fb6ff,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arrows = [];
    for (let i = 0; i < 5; i++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 6), mat);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      cone.position.set((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.4);
      g.add(cone);
      arrows.push({ mesh: cone, phase: Math.random() * 6.28, base: cone.position.clone() });
    }
    group.add(g);
    this.windRigs.push({ group: g, arrows, hazard: h, dir });
  }

  async buildFlies() {
    const count = this.cfg.fly.count;
    this.flyRenderer = await createFlyRenderer({
      url: './assets/drosophila.glb',
      count,
      targetLength: this.cfg.fly.bodyLength,
      scene: this.scene,
      onWarn: (m) => console.warn(`[flymaze] ${m}`),
    });
    this.flyRenderer.hideFrom(0);
    for (let i = 0; i < count; i++) {
      this.flyRenderer.setColor(i, FLY_PALETTE[i % FLY_PALETTE.length]);
    }
    this.flyRenderer.finish();
    this.flyCount = count;
  }

  /** Second renderer: two 32x32 compound-eye views, only for the followed fly. */
  createEyeView(canvas) {
    this.eyeCanvas = canvas;
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    r.setPixelRatio(1);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;
    r.setSize(this.cfg.camera.eyeSize * 2, this.cfg.camera.eyeSize, false);
    r.setScissorTest(true);
    this.eyeRenderer = r;
    this.eyeCamL = new THREE.PerspectiveCamera(118, 1, 0.05, 48);
    this.eyeCamR = new THREE.PerspectiveCamera(118, 1, 0.05, 48);
    this.eyeCamL.position.set(0, 0, 0);
    this.eyeCamR.position.set(0, 0, 0);
  }

  renderEye(fly) {
    if (!this.eyeRenderer || !fly) return;
    const size = this.cfg.camera.eyeSize;
    // temporarily show the followed fly's floor only, so the 32x32 eye pass is
    // six times cheaper than rendering the whole tower
    const eyeLevel = this.maze.cellAt(fly.pos.x, fly.pos.y, fly.pos.z).l;
    const saved = this.levelParts.map((p) => ({
      group: p.group.visible,
      floor: p.floorMesh ? p.floorMesh.visible : false,
    }));
    for (let i = 0; i < this.levelParts.length; i++) {
      const p = this.levelParts[i];
      p.group.visible = i === eyeLevel;
      if (p.floorMesh) p.floorMesh.visible = i === eyeLevel;
    }
    const fliesVisible = this.flyRenderer ? this.flyRenderer.parts.group.visible : false;
    if (this.flyRenderer) this.flyRenderer.parts.group.visible = false;
    const yawL = fly.yaw - 0.24;
    const yawR = fly.yaw + 0.24;
    const p = fly.pitch * 0.8;
    const place = (cam, yaw) => {
      const cp = Math.cos(p);
      const dx = Math.sin(yaw) * cp;
      const dy = Math.sin(p);
      const dz = Math.cos(yaw) * cp;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const off = 0.045;
      cam.position.set(
        fly.pos.x + dx * 0.16 + rightX * off,
        fly.pos.y + 0.08,
        fly.pos.z + dz * 0.16 + rightZ * off,
      );
      cam.lookAt(cam.position.x + dx * 8, cam.position.y + dy * 8, cam.position.z + dz * 8);
    };
    place(this.eyeCamL, yawL);
    place(this.eyeCamR, yawR);
    const r = this.eyeRenderer;
    r.clear(true, true, true);
    r.setViewport(0, 0, size, size);
    r.setScissor(0, 0, size, size);
    r.render(this.scene, this.eyeCamL);
    r.setViewport(size, 0, size, size);
    r.setScissor(size, 0, size, size);
    r.render(this.scene, this.eyeCamR);
    for (let i = 0; i < this.levelParts.length; i++) {
      this.levelParts[i].group.visible = saved[i].group;
      if (this.levelParts[i].floorMesh) this.levelParts[i].floorMesh.visible = saved[i].floor;
    }
    if (this.flyRenderer) this.flyRenderer.parts.group.visible = fliesVisible;
  }

  setView(mode, level = 0, xray = false) {
    this.viewMode = mode;
    this.viewLevel = level;
    this.xray = xray;
    // The tower is shown one floor at a time. That keeps the camera inside the
    // maze, makes shafts readable, and lets the same scene support many levels.
    for (let l = 0; l < this.levelGroups.length; l++) {
      const parts = this.levelParts[l];
      parts.group.visible = l === level;
      if (parts.ceilMesh) parts.ceilMesh.visible = false;
      if (parts.floorMesh) parts.floorMesh.visible = l === level;
    }
    const wallOpacity = xray ? 0.16 : mode === 'follow' ? 0.34 : 1;
    this.wallMat.transparent = xray || mode === 'follow';
    this.wallMat.opacity = wallOpacity;
    this.wallMat.depthWrite = !(xray || mode === 'follow');
    this.wallMat.needsUpdate = true;
    document.body.classList.toggle('xray', xray);
  }

  /**
   * @param {object} sim  simulation with flies, doors, time
   * @param {number} dt
   */
  update(sim, dt) {
    const t = sim.genTime ?? sim.time;
    this.clock += dt;
    if (this.flyRenderer) {
      const n = Math.min(sim.flies.length, this.flyCount);
      for (let i = 0; i < n; i++) {
        const f = sim.flies[i];
        const lvl = this.maze.cellAt(f.body.pos.x, f.body.pos.y, f.body.pos.z).l;
        const scale = f.escaped || lvl !== this.viewLevel ? 0.001 : 1;
        this.flyRenderer.setFly(i, f.body.pos, f.body.yaw, f.body.pitch, f.body.roll, f.body.wingPhase, scale);
      }
      this.flyRenderer.hideFrom(n);
      this.flyRenderer.finish();
    }

    // hazards
    for (const r of this.fanRigs) {
      r.group.rotation.y = t * r.hazard.speed;
      r.blades.forEach((b, i) => {
        b.position.y = Math.sin(t * 9 + i) * 0.015;
      });
    }
    for (const r of this.windRigs) {
      const dir = r.dir;
      for (const a of r.arrows) {
        const k = ((t * 1.9 + a.phase) % 2) - 1;
        a.mesh.position.copy(a.base).addScaledVector(dir, k * 1.1);
        a.mesh.material.opacity = 0.18 + 0.3 * (1 - Math.abs(k));
      }
    }
    for (const r of this.handRigs) {
      const st = this.maze.hazardAtTime(r.hazard, t);
      const h = r.hazard;
      if (st.active) {
        const k = Math.sin(Math.min(1, st.t) * Math.PI);
        r.group.position.y = h.floorY + 0.8 + (r.baseY - h.floorY - 0.8) * (1 - k * 1.05);
        r.ring.material.opacity = 0.9;
      } else {
        r.group.position.y = r.baseY;
        const phase = (t + h.phase) % h.period;
        const tele = phase > h.period - h.telegraph;
        r.ring.material.opacity = tele ? 0.35 + 0.35 * Math.sin(t * 24) : 0.12;
      }
    }

    // doors: animate vertical slide, and drive the collider from sim state
    for (const d of this.doorMeshes) {
      const open = d.door.open;
      const target = open ? this.maze.wallHeight : 0;
      d.mesh.position.y += (d.baseY + target - d.mesh.position.y) * Math.min(1, 7 * dt);
    }
    for (const s of this.switchMeshes) {
      const pressed = s.sw.pressed;
      s.orb.material.color.set(pressed ? 0x8fffc4 : 0xffb45a);
      s.ring.material.color.set(pressed ? 0x8fffc4 : 0xffb45a);
      s.orb.position.y = 0.24 + (pressed ? 0 : Math.sin(t * 3 + s.sw.id) * 0.03);
      s.ring.scale.setScalar(1 + Math.sin(t * 3.4 + s.sw.id) * 0.05);
    }

    // exit pulse
    if (this.exitGroup) {
      const pulse = 1 + Math.sin(this.clock * 2.2) * 0.06;
      this.exitGroup.scale.setScalar(pulse);
      this.exitLight.intensity = 26 + Math.sin(this.clock * 3.1) * 7;
      const pa = this.exitParts.pArr;
      for (let i = 0; i < this.exitParts.pN; i++) {
        pa[i * 3 + 1] += dt * (0.35 + (i % 5) * 0.08);
        if (pa[i * 3 + 1] > 1.3) pa[i * 3 + 1] = -1.2;
      }
      this.exitParts.points.geometry.attributes.position.needsUpdate = true;
    }
    // hub pulse
    if (this.hubGroup) {
      const reached = !!sim.hubState?.reached;
      const c = reached ? 0x8fffc4 : 0xffd46a;
      this.hubRing.material.color.set(c);
      this.hubInner.material.color.set(reached ? 0x8fffc4 : 0xd12a22);
      this.hubBeam.material.color.set(c);
      const pulse = 1 + Math.sin(this.clock * 2.6) * 0.06;
      this.hubGroup.scale.setScalar(pulse);
      this.hubBeam.material.opacity = (reached ? 0.2 : 0.11) + Math.sin(this.clock * 3) * 0.03;
      this.hubSprite.material.opacity = reached ? 0.55 : 0.9;
      this.hubGroup.visible = this.viewLevel === this.maze.hub.level;
    }
    if (this.startPads) {
      for (const pad of this.startPads) {
        pad.material.opacity = 0.55 + Math.sin(this.clock * 2.4) * 0.2;
        pad.rotation.y += dt * 0.25;
      }
    }
    if (this.dust) {
      this.dust.rotation.y += dt * 0.006;
    }
    this.updateGhost(dt);
    this.updateSelectedTrail();
    if (this.headLight) this.headLight.position.copy(this.camera.position);
  }

  buildGhost() {    const g = new THREE.Group();
    g.visible = false;
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 14, 10),
      new THREE.MeshBasicMaterial({
        color: 0xb8ffd9,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    g.add(orb);
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.018, 5, 28),
      new THREE.MeshBasicMaterial({
        color: 0x8fffc4,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    halo.rotation.x = -Math.PI / 2;
    g.add(halo);
    const geo = new THREE.BufferGeometry();
    const max = 1200;
    const arr = new Float32Array(max * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    geo.setDrawRange(0, 0);
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({
        color: 0x8fffc4,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    line.frustumCulled = false;
    this.scene.add(line);
    this.scene.add(g);
    this.ghost = { group: g, orb, halo, line, arr, geo, active: false, clock: 0, frames: [] };
  }

  playGhost(frames) {
    if (!this.ghost || !frames || !frames.length) return;
    const gh = this.ghost;
    gh.frames = frames.slice(0, 1200);
    gh.active = true;
    gh.clock = 0;
    gh.group.visible = true;
    gh.line.visible = true;
    const arr = gh.arr;
    for (let i = 0; i < gh.frames.length; i++) {
      arr[i * 3] = gh.frames[i].x;
      arr[i * 3 + 1] = gh.frames[i].y;
      arr[i * 3 + 2] = gh.frames[i].z;
    }
    gh.line.geometry.setDrawRange(0, 1);
    gh.line.geometry.attributes.position.needsUpdate = true;
    this.updateGhost(0);
  }

  updateGhost(dt) {
    const gh = this.ghost;
    if (!gh || !gh.active) return;
    gh.clock += dt;
    const start = gh.frames[0]?.t ?? 0;
    const end = gh.frames[gh.frames.length - 1]?.t ?? 0;
    const t = start + gh.clock;
    let idx = 0;
    while (idx < gh.frames.length - 1 && gh.frames[idx + 1].t < t) idx++;
    const a = gh.frames[idx];
    const b = gh.frames[Math.min(gh.frames.length - 1, idx + 1)];
    const span = Math.max(0.001, b.t - a.t);
    const k = clamp((t - a.t) / span, 0, 1);
    gh.orb.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
    gh.halo.position.copy(gh.orb.position);
    gh.halo.position.y -= 0.2;
    gh.halo.rotation.z += dt * 1.6;
    gh.orb.material.opacity = 0.55 + Math.sin(gh.clock * 5) * 0.18;
    gh.line.geometry.setDrawRange(0, idx + 1);
    if (t >= end) {
      gh.active = false;
      gh.group.visible = false;
      gh.line.visible = false;
    }
  }

  buildTrail() {
    const geo = new THREE.BufferGeometry();
    const max = 1200;
    const arr = new Float32Array(max * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      color: 0xffe07a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.renderOrder = 3;
    this.scene.add(line);
    this.trail = { line, geo, arr, max };
  }

  updateSelectedTrail() {
    const f = this.lastFlies && this.lastFlies[this.selectedFly];
    if (!f || !this.trail) {
      if (this.trail) this.trail.line.visible = false;
      return;
    }
    const frames = f.trail || [];
    const arr = this.trail.arr;
    let n = 0;
    const start = Math.max(0, frames.length - 420);
    for (let i = start; i < frames.length && n < this.trail.max; i++) {
      const p = frames[i];
      const c = this.maze.cellAt(p.x, p.y, p.z);
      if (c.l !== this.viewLevel) continue;
      arr[n * 3] = p.x;
      arr[n * 3 + 1] = p.y - 0.08;
      arr[n * 3 + 2] = p.z;
      n++;
    }
    this.trail.geo.setDrawRange(0, n);
    this.trail.geo.attributes.position.needsUpdate = true;
    this.trail.line.visible = n > 1 && (this.viewMode === 'top' || this.viewMode === 'free');
  }

  pickFly(clientX, clientY) {
    if (!this.flyRenderer) return -1;
    const r = this.canvas.getBoundingClientRect();
    _ndc.x = ((clientX - r.left) / r.width) * 2 - 1;
    _ndc.y = -((clientY - r.top) / r.height) * 2 + 1;
    _ray.setFromCamera(_ndc, this.camera);
    const hits = _ray.intersectObject(this.flyRenderer.parts.body, false);
    if (hits.length) return hits[0].instanceId ?? -1;
    // fall back to nearest projected fly, which helps clicking tiny flies
    let best = -1;
    let bestD = 0.06;
    const w = r.width;
    const h = r.height;
    for (let i = 0; i < this.flyCount; i++) {
      const f = this.lastFlies && this.lastFlies[i];
      if (!f) continue;
      _v3.set(f.body.pos.x, f.body.pos.y, f.body.pos.z).project(this.camera);
      if (_v3.z > 1) continue;
      const px = (_v3.x * 0.5 + 0.5) * w;
      const py = (-_v3.y * 0.5 + 0.5) * h;
      const d = Math.hypot(px - (clientX - r.left), py - (clientY - r.top));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  screenPos(index) {
    const f = this.lastFlies && this.lastFlies[index];
    if (!f) return null;
    const r = this.canvas.getBoundingClientRect();
    _v3.set(f.body.pos.x, f.body.pos.y, f.body.pos.z).project(this.camera);
    if (_v3.z > 1) return null;
    return {
      x: (_v3.x * 0.5 + 0.5) * r.width,
      y: (-_v3.y * 0.5 + 0.5) * r.height,
      visible: _v3.x > -1 && _v3.x < 1 && _v3.y > -1 && _v3.y < 1,
    };
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setFlies(flies) {
    this.lastFlies = flies;
  }

  setSelectedFly(i) {
    this.selectedFly = i;
    if (this.flyRenderer) this.flyRenderer.setSelectedDetail(i);
    if (this.trail) {
      this.trail.line.material.color.set(FLY_PALETTE[i % FLY_PALETTE.length]);
    }
  }

  setHiddenFly(i, hidden) {
    if (this.flyRenderer) this.flyRenderer.setHidden(i, hidden);
  }
}
