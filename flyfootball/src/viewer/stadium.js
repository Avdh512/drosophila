// flyfootball/src/viewer/stadium.js — procedural fly-scale stadium.
// Grass, lines, goals + nets, advertising boards, stands, crowd, floodlights,
// corner flags, ball and the repo's real Drosophila GLB via flycore/flymodel.
// No downloaded assets; everything here is original MIT code.

import * as THREE from '../../../flycore/vendor/three.module.min.js';
import { createFlyRenderer } from '../../../flycore/flymodel.js';
import { FlybodyHero } from './flybody_hero.js';
import { legsAt } from '../../../flycore/flybody/motion.js';

const HOME_COLORS = [0xff2d3a, 0xff3f30, 0xff5640, 0xff2448, 0xff6a3a, 0xff3344, 0xff4d2d, 0xff2f55, 0xff6040, 0xff3a2a, 0xff7040, 0xff4050];
const AWAY_COLORS = [0x2f6bff, 0x2f8bff, 0x3f7dff, 0x2f5bff, 0x4d8cff, 0x2f9dff, 0x3a6fff, 0x2f7bff, 0x4a63ff, 0x2f8fff, 0x3d75ff, 0x2f6bff];

export class Stadium {
  constructor(canvas, cfg) {
    this.cfg = cfg;
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1410);
    this.scene.fog = new THREE.Fog(0x0a1410, 170, 340);
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: cfg.viewer.quality !== 'low', powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = !!cfg.viewer.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.15, 700);
    this.camera.position.set(95, 55, 0);
    this.flyRenderer = null;
    this.hero = null;
    this.heroIndex = -1;
    this.ballMesh = null;
    this.highlight = null;
    this.ballSpin = { x: 0, z: 0 };
    this._dir = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._buildLights();
    this._buildGround();
    this._buildLines();
    this._buildGoals();
    this._buildStands();
    this._buildFloodlights();
    this._buildFlags();
    this._buildBall();
    this._buildSelection();
    this.resize();
  }

  async initFlies(count = 40) {
    const url = new URL('../../../flycore/assets/drosophila.glb', import.meta.url).href;
    this.flyRenderer = await createFlyRenderer({
      url, count, targetLength: 1.15, scene: this.scene,
      onWarn: (m) => console.warn('[flyfootball]', m),
    });
    this.flyCount = count;
    this.flyTeams = new Uint8Array(count);
    this._buildTeamMarkers(count);
    this._buildShoes(count);
    this.hero = new FlybodyHero(this.scene);
    this.hero.load().catch((e) => console.warn('[flyfootball] flybody hero unavailable', e.message));
  }

  _buildTeamMarkers(count) {
    const geo = new THREE.RingGeometry(0.32, 0.44, 24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.66, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.teamMarkers = new THREE.InstancedMesh(geo, mat, count);
    this.teamMarkers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.teamMarkers.frustumCulled = false;
    this.teamMarkers.renderOrder = 3;
    this.scene.add(this.teamMarkers);
    this._markerDummy = new THREE.Object3D();
  }

  _buildShoes(count) {
    // six small shoes per fly, one per leg (visible in follow camera)
    const geo = new THREE.BoxGeometry(0.14, 0.06, 0.20);
    const mat = new THREE.MeshStandardMaterial({ color: 0xfffdf4, roughness: 0.32, metalness: 0.03 });
    this.shoes = new THREE.InstancedMesh(geo, mat, count * 6);
    this.shoes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shoes.frustumCulled = false;
    this.shoes.castShadow = true;
    this.scene.add(this.shoes);

    const soleGeo = new THREE.BoxGeometry(0.15, 0.025, 0.21);
    const soleMat = new THREE.MeshStandardMaterial({ color: 0x1a1f1c, roughness: 0.7 });
    this.soles = new THREE.InstancedMesh(soleGeo, soleMat, count * 6);
    this.soles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.soles.frustumCulled = false;
    this.scene.add(this.soles);

    this._shoeDummy = new THREE.Object3D();
    this._shoeOffsets = [];
    for (const zx of [-0.78, 0, 0.78]) {
      for (const xx of [-0.50, 0.50]) this._shoeOffsets.push([xx, -0.19, zx]);
    }
    // tripod gait: L1, R2, L3 swing together; R1, L2, R3 together
    this._tripod = [0, Math.PI, Math.PI, 0, 0, Math.PI];
  }

  configureFlies(nHome, nAway) {
    if (!this.flyRenderer) return;
    for (let i = 0; i < this.flyCount; i++) {
      let color = 0x55605a;
      let team = 2;
      if (i < nHome) { color = HOME_COLORS[i % HOME_COLORS.length]; team = 0; }
      else if (i < nHome + nAway) { color = AWAY_COLORS[(i - nHome) % AWAY_COLORS.length]; team = 1; }
      this.flyTeams[i] = team;
      this.flyRenderer.setColor(i, color);
      if (this.teamMarkers) this.teamMarkers.setColorAt(i, new THREE.Color(color));
    }
    if (this.teamMarkers?.instanceColor) this.teamMarkers.instanceColor.needsUpdate = true;
    this.flyRenderer.hideFrom(nHome + nAway);
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xbfd8c4, 0x1a2a20, 1.15);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff2d0, 2.2);
    key.position.set(-55, 90, 35);
    key.castShadow = !!this.cfg.viewer.shadows;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -95;
    key.shadow.camera.right = 95;
    key.shadow.camera.top = 95;
    key.shadow.camera.bottom = -95;
    key.shadow.camera.near = 10;
    key.shadow.camera.far = 260;
    key.shadow.bias = -0.0006;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x8fb6ff, 0.55);
    fill.position.set(60, 50, -70);
    this.scene.add(fill);
    const warm = new THREE.PointLight(0xffd9a0, 900, 180, 2);
    warm.position.set(0, 46, 0);
    this.scene.add(warm);
  }

  _grassTexture() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 1024;
    const g = c.getContext('2d');
    const base = g.createLinearGradient(0, 0, 0, 1024);
    base.addColorStop(0, '#2c6a3c');
    base.addColorStop(0.5, '#347a45');
    base.addColorStop(1, '#2b6539');
    g.fillStyle = base;
    g.fillRect(0, 0, 1024, 1024);
    // mowing stripes across the length
    for (let i = 0; i < 16; i++) {
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.045)';
      g.fillRect(0, (i / 16) * 1024, 1024, 1024 / 16);
    }
    // grass noise
    for (let i = 0; i < 26000; i++) {
      const x = Math.random() * 1024;
      const y = Math.random() * 1024;
      const a = Math.random() * 0.09;
      g.fillStyle = Math.random() < 0.5 ? `rgba(220,255,200,${a})` : `rgba(0,40,10,${a})`;
      g.fillRect(x, y, 1.5, 2.5);
    }
    // worn centre + goalmouths
    const wear = (x, y, r) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(120,95,55,0.28)');
      gr.addColorStop(1, 'rgba(120,95,55,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    wear(512, 512, 90);
    wear(512, 40, 85);
    wear(512, 984, 85);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  _buildGround() {
    const p = this.cfg.pitch;
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(p.length, p.width),
      new THREE.MeshStandardMaterial({ map: this._grassTexture(), roughness: 0.92, metalness: 0.02 }),
    );
    grass.rotation.x = -Math.PI / 2;
    grass.receiveShadow = true;
    this.scene.add(grass);
    // run-off
    const run = new THREE.Mesh(
      new THREE.PlaneGeometry(p.length + 42, p.width + 42),
      new THREE.MeshStandardMaterial({ color: 0x1f4a2b, roughness: 1 }),
    );
    run.rotation.x = -Math.PI / 2;
    run.position.y = -0.012;
    run.receiveShadow = true;
    this.scene.add(run);
    // dark earth outside the boards
    const earth = new THREE.Mesh(
      new THREE.PlaneGeometry(520, 380),
      new THREE.MeshStandardMaterial({ color: 0x142018, roughness: 1 }),
    );
    earth.rotation.x = -Math.PI / 2;
    earth.position.y = -0.04;
    this.scene.add(earth);
  }

  _lineMat() {
    return new THREE.MeshBasicMaterial({
      color: 0xf2f0df, transparent: true, opacity: 0.82, depthWrite: false,
    });
  }

  _buildLines() {
    const p = this.cfg.pitch;
    const mat = this._lineMat();
    const g = new THREE.Group();
    const lw = 0.22;
    const y = 0.016;
    const box = (w, d, x, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.012, d), mat);
      m.position.set(x, y, z);
      g.add(m);
    };
    const hw = p.width / 2;
    const hl = p.length / 2;
    box(p.width, lw, 0, -hl);
    box(p.width, lw, 0, hl);
    box(lw, p.length, -hw, 0);
    box(lw, p.length, hw, 0);
    box(p.width, lw, 0, 0);
    // centre circle + spot
    const ring = new THREE.Mesh(new THREE.RingGeometry(p.centerCircle - lw / 2, p.centerCircle + lw / 2, 96), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = y;
    g.add(ring);
    const spot = new THREE.Mesh(new THREE.CircleGeometry(0.35, 16), mat);
    spot.rotation.x = -Math.PI / 2; spot.position.y = y;
    g.add(spot);
    // boxes at both ends
    for (const s of [-1, 1]) {
      const z = s * hl;
      const pa = Math.min(p.penaltyAreaWidth, p.width - 6);
      const pd = p.penaltyAreaDepth;
      box(pa, lw, 0, z - s * pd);
      box(lw, pd, -pa / 2, z - s * pd / 2);
      box(lw, pd, pa / 2, z - s * pd / 2);
      const ga = Math.min(26, p.width * 0.4);
      const gd = 6.5;
      box(ga, lw, 0, z - s * gd);
      box(lw, gd, -ga / 2, z - s * gd / 2);
      box(lw, gd, ga / 2, z - s * gd / 2);
      const ps = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), mat);
      ps.rotation.x = -Math.PI / 2; ps.position.set(0, y, z - s * 11);
      g.add(ps);
      // corner arcs
      for (const sx of [-1, 1]) {
        const arc = new THREE.Mesh(
          new THREE.RingGeometry(p.cornerArc - lw / 2, p.cornerArc + lw / 2, 26, 1, 0, Math.PI / 2),
          mat,
        );
        arc.rotation.x = -Math.PI / 2;
        arc.rotation.z = sx > 0 ? (s > 0 ? Math.PI : -Math.PI / 2) : (s > 0 ? Math.PI / 2 : 0);
        arc.position.set(sx * hw, y, s * hl);
        g.add(arc);
      }
    }
    this.scene.add(g);
  }

  _buildGoals() {
    const p = this.cfg.pitch;
    const mat = new THREE.MeshStandardMaterial({ color: 0xf4f0e4, roughness: 0.45, metalness: 0.2 });
    const netMat = new THREE.LineBasicMaterial({ color: 0xdfe8e2, transparent: true, opacity: 0.35 });
    const postR = p.postRadius;
    const gh = p.goalHeight;
    const gw = p.goalWidth;
    for (const s of [-1, 1]) {
      const z = s * (p.length / 2);
      for (const sx of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(postR, postR, gh, 14), mat);
        post.position.set(sx * gw / 2, gh / 2, z);
        post.castShadow = true;
        this.scene.add(post);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(postR, postR, gw, 14), mat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, gh, z);
      bar.castShadow = true;
      this.scene.add(bar);
      // net: back + sides + top, drawn as a grid
      const backZ = z + s * p.goalDepth;
      const verts = [];
      const step = 0.62;
      for (let x = -gw / 2; x <= gw / 2 + 1e-6; x += step) {
        verts.push(x, 0, backZ, x, gh, backZ);
        verts.push(x, gh, z, x, gh, backZ);
      }
      for (let y = 0; y <= gh + 1e-6; y += step) {
        verts.push(-gw / 2, y, backZ, gw / 2, y, backZ);
        for (const sx of [-1, 1]) verts.push(sx * gw / 2, y, z, sx * gw / 2, y, backZ);
      }
      for (let zz = z; s > 0 ? zz <= backZ : zz >= backZ; zz += s * step) {
        verts.push(-gw / 2, gh, zz, gw / 2, gh, zz);
        for (const sx of [-1, 1]) verts.push(sx * gw / 2, 0, zz, sx * gw / 2, gh, zz);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      this.scene.add(new THREE.LineSegments(geo, netMat));
    }
  }

  _adTexture(text) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#101b16';
    g.fillRect(0, 0, 1024, 128);
    g.strokeStyle = 'rgba(224,178,58,.8)';
    g.lineWidth = 5;
    g.strokeRect(4, 4, 1016, 120);
    g.fillStyle = '#e0b23a';
    g.font = '700 58px "DM Sans", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 512, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildStands() {
    const p = this.cfg.pitch;
    const m = 18;
    const mat = new THREE.MeshStandardMaterial({ color: 0x243c31, roughness: 0.92 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x3d4c46, roughness: 0.7, metalness: 0.4 });
    const crowdGeo = new THREE.BoxGeometry(0.55, 1.25, 0.55);
    const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: false });
    const total = 1800;
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, total);
    const dummy = new THREE.Object3D();
    const cols = [0xe0705a, 0x6f9fe0, 0xd9bd7f, 0xf3ead3, 0x9dbb95, 0xc78fe0, 0x5ad0c0];
    let ci = 0;
    const addStand = (cx, cz, w, d, rot) => {
      const base = new THREE.Mesh(new THREE.BoxGeometry(w, 5, d), mat);
      base.position.set(cx, 2.5, cz);
      base.rotation.y = rot;
      base.receiveShadow = true;
      base.castShadow = true;
      this.scene.add(base);
      const tiers = 5;
      for (let t = 0; t < tiers; t++) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(w, 1.15, d * 0.9), steel);
        tier.position.set(cx, 5.2 + t * 1.05, cz);
        tier.rotation.y = rot;
        tier.castShadow = true;
        this.scene.add(tier);
        for (let i = 0; i < 70 && ci < total; i++) {
          const u = (Math.random() - 0.5) * w * 0.92;
          const v = (Math.random() - 0.5) * d * 0.6;
          dummy.position.set(
            cx + Math.cos(rot) * u + Math.sin(rot) * v,
            6.1 + t * 1.05,
            cz - Math.sin(rot) * u + Math.cos(rot) * v,
          );
          dummy.rotation.set(0, Math.random() * 0.6, 0);
          dummy.updateMatrix();
          crowd.setMatrixAt(ci, dummy.matrix);
          crowd.setColorAt(ci, new THREE.Color(cols[(Math.random() * cols.length) | 0]));
          ci++;
        }
      }
      // roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 3, 0.5, d + 3), steel);
      roof.position.set(cx, 12.6, cz);
      roof.rotation.y = rot;
      roof.castShadow = true;
      this.scene.add(roof);
    };
    addStand(0, -(p.length / 2 + m + 8), p.width + 26, 18, 0);
    addStand(0, p.length / 2 + m + 8, p.width + 26, 18, 0);
    addStand(-(p.width / 2 + m + 10), 0, p.length + 24, 18, Math.PI / 2);
    addStand(p.width / 2 + m + 10, 0, p.length + 24, 18, Math.PI / 2);
    crowd.count = ci;
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    this.scene.add(crowd);

    // advertising boards
    const texts = ['HIVE LEAGUE', 'FLY FOOTBALL', 'DROSOPHILA', 'WALK · FLY · SCORE'];
    let ti = 0;
    const boardMat = (text) => new THREE.MeshBasicMaterial({ map: this._adTexture(text) });
    for (const s of [-1, 1]) {
      const x = s * (p.width / 2 + 6.5);
      for (let z = -p.length / 2 + 8; z < p.length / 2; z += 26) {
        const b = new THREE.Mesh(new THREE.PlaneGeometry(24, 2.4), boardMat(texts[ti++ % texts.length]));
        b.position.set(x, 1.2, z);
        b.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
        this.scene.add(b);
      }
    }
    for (const s of [-1, 1]) {
      const z = s * (p.length / 2 + 6.5);
      for (let x = -p.width / 2 + 8; x < p.width / 2; x += 26) {
        const b = new THREE.Mesh(new THREE.PlaneGeometry(24, 2.4), boardMat(texts[ti++ % texts.length]));
        b.position.set(x, 1.2, z);
        b.rotation.y = s > 0 ? Math.PI : 0;
        this.scene.add(b);
      }
    }
  }

  _buildFloodlights() {
    const p = this.cfg.pitch;
    const steel = new THREE.MeshStandardMaterial({ color: 0x47534d, roughness: 0.6, metalness: 0.55 });
    const glow = new THREE.MeshStandardMaterial({
      color: 0xfff2cc, emissive: 0xffe7a8, emissiveIntensity: 2.4, roughness: 0.4,
    });
    const spots = [
      [-(p.width / 2 + 34), -(p.length / 2 + 34)],
      [p.width / 2 + 34, -(p.length / 2 + 34)],
      [-(p.width / 2 + 34), p.length / 2 + 34],
      [p.width / 2 + 34, p.length / 2 + 34],
    ];
    for (const [x, z] of spots) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 36, 10), steel);
      pole.position.set(x, 18, z);
      this.scene.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(8, 4.2, 0.5), steel);
      head.position.set(x, 36, z);
      head.lookAt(0, 0, 0);
      this.scene.add(head);
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.4, 0.18), glow);
          lamp.position.set((c - 1) * 2.2, r * 1.7 - 0.8, 0.35);
          lamp.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-x, -z));
          head.add(lamp);
        }
      }
    }
  }

  _buildFlags() {
    const p = this.cfg.pitch;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.7 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), poleMat);
        pole.position.set(sx * p.width / 2, 1.6, sz * p.length / 2);
        this.scene.add(pole);
        const flag = new THREE.Mesh(
          new THREE.PlaneGeometry(1.3, 0.8),
          new THREE.MeshStandardMaterial({ color: sx * sz > 0 ? 0xe0705a : 0x6f9fe0, side: THREE.DoubleSide }),
        );
        flag.position.set(sx * p.width / 2 + 0.68, 2.85, sz * p.length / 2);
        this.scene.add(flag);
      }
    }
  }

  _ballTexture() {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#f5f1e4';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#17201b';
    for (let i = 0; i < 14; i++) {
      const x = (i * 91) % 512;
      const y = 30 + ((i * 57) % 196);
      g.beginPath();
      g.arc(x, y, 13, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(23,32,27,.35)';
    g.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      g.beginPath();
      g.moveTo(0, i * 32);
      g.bezierCurveTo(170, i * 32 + 20, 340, i * 32 - 20, 512, i * 32);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildBall() {
    const r = this.cfg.pitch.ballRadius * (this.cfg.viewer.ballScale || 1);
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 24, 16),
      new THREE.MeshStandardMaterial({ map: this._ballTexture(), roughness: 0.55, metalness: 0.05 }),
    );
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, r, 0);
    this.scene.add(this.ballMesh);
  }

  _buildSelection() {
    const geo = new THREE.RingGeometry(0.42, 0.58, 24);
    geo.rotateX(-Math.PI / 2);
    this.highlight = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0xe0b23a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /**
   * @param {Array<{p:number[],yaw:number,pitch:number,roll:number,mode:string,wing:number,team:number}>} flies
   */
  setFlies(flies, selected = 0, time = 0, heroIndex = -1) {
    if (!this.flyRenderer) return;
    const useHero = heroIndex >= 0 && heroIndex < flies.length && this.hero?.loaded;
    if (this.heroIndex >= 0 && this.heroIndex !== heroIndex) this.flyRenderer.setHidden(this.heroIndex, false);
    this.heroIndex = useHero ? heroIndex : -1;
    const q = this._flyQ || (this._flyQ = new THREE.Quaternion());
    const e = this._flyE || (this._flyE = new THREE.Euler());
    const v = this._flyV || (this._flyV = new THREE.Vector3());
    const scale = this.cfg.viewer.flyScale;
    for (let i = 0; i < flies.length; i++) {
      const f = flies[i];
      const isHero = useHero && i === heroIndex;
      this.flyRenderer.setHidden(i, isHero);
      const flap = f.mode === 'fly' ? time * 95 + i * 1.7 : 0;
      this.flyRenderer.setFly(
        i,
        { x: f.p[0], y: f.p[1], z: f.p[2] },
        f.yaw, f.pitch, f.roll, flap,
        scale,
      );
      // bright team marker on the turf
      if (this.teamMarkers) {
        const d = this._markerDummy;
        d.position.set(f.p[0], 0.035, f.p[2]);
        d.rotation.set(0, f.yaw, 0);
        d.scale.setScalar(scale * 0.9);
        d.updateMatrix();
        this.teamMarkers.setMatrixAt(i, d.matrix);
      }
      // six small shoes, one per leg, with a tripod walking gait
      if (this.shoes && !isHero) {
        e.set(-f.pitch, f.yaw, f.roll, 'YXZ');
        q.setFromEuler(e);
        const gait = f.gait || time * 8;
        const speed = Math.hypot(f.vel?.[0] || 0, f.vel?.[2] || 0);
        const stride = Math.min(0.12, 0.03 + speed * 0.035);
        // flybody-derived tripod gait (flycore/flybody/motion.js). Shoe order is
        // front/mid/back × left/right; legsAt is all-left then all-right.
        const legs = legsAt(gait, {
          stride: stride * 1.2,
          lift: Math.min(0.05, speed * 0.02),
          mode: f.mode === 'fly' ? 'fly' : 'walk',
        });
        const legMap = [0, 3, 1, 4, 2, 5];
        for (let k = 0; k < 6; k++) {
          const off = this._shoeOffsets[k];
          const leg = legs[legMap[k]];
          v.set(off[0], off[1] + leg.up, off[2] + leg.fore).applyQuaternion(q);
          const d = this._shoeDummy;
          d.position.set(f.p[0] + v.x, f.p[1] + v.y, f.p[2] + v.z);
          d.quaternion.copy(q);
          d.scale.setScalar(scale);
          d.updateMatrix();
          this.shoes.setMatrixAt(i * 6 + k, d.matrix);
          if (this.soles) this.soles.setMatrixAt(i * 6 + k, d.matrix);
        }
      }
    }
    if (useHero) {
      const f = flies[heroIndex];
      this.hero.setTransform({ x: f.p[0], y: f.p[1], z: f.p[2] }, f.yaw, f.pitch, f.roll, f.gait || time * 8);
      this.hero.setVisible(true);
      this._shoeDummy.scale.setScalar(0);
      this._shoeDummy.position.set(0, -10, 0);
      this._shoeDummy.updateMatrix();
      for (let k = 0; k < 6; k++) {
        this.shoes.setMatrixAt(heroIndex * 6 + k, this._shoeDummy.matrix);
        if (this.soles) this.soles.setMatrixAt(heroIndex * 6 + k, this._shoeDummy.matrix);
      }
    } else if (this.hero) {
      this.hero.setVisible(false);
    }
    this.flyRenderer.hideFrom(flies.length);
    for (let i = flies.length; i < this.flyCount; i++) {
      if (this.teamMarkers) {
        this._markerDummy.scale.setScalar(0);
        this._markerDummy.position.set(0, -10, 0);
        this._markerDummy.updateMatrix();
        this.teamMarkers.setMatrixAt(i, this._markerDummy.matrix);
      }
      if (this.shoes) {
        this._shoeDummy.scale.setScalar(0);
        this._shoeDummy.position.set(0, -10, 0);
        this._shoeDummy.updateMatrix();
        for (let k = 0; k < 6; k++) {
          this.shoes.setMatrixAt(i * 6 + k, this._shoeDummy.matrix);
          if (this.soles) this.soles.setMatrixAt(i * 6 + k, this._shoeDummy.matrix);
        }
      }
    }
    this.flyRenderer.finish();
    if (this.teamMarkers) this.teamMarkers.instanceMatrix.needsUpdate = true;
    if (this.shoes) this.shoes.instanceMatrix.needsUpdate = true;
    if (this.soles) this.soles.instanceMatrix.needsUpdate = true;
    const sf = flies[selected];
    if (sf) {
      this.highlight.visible = true;
      this.highlight.position.set(sf.p[0], 0.03, sf.p[2]);
      const pulse = 1 + Math.sin(time * 4) * 0.08;
      this.highlight.scale.setScalar(pulse);
    } else {
      this.highlight.visible = false;
    }
  }

  setBall(pos, vel, dt = 1 / 60) {
    const r = this.cfg.pitch.ballRadius * (this.cfg.viewer.ballScale || 1);
    this.ballMesh.position.set(pos[0], Math.max(r, pos[1]), pos[2]);
    if (vel) {
      this.ballSpin.x += (vel[2] * dt) / r;
      this.ballSpin.z -= (vel[0] * dt) / r;
      this.ballMesh.rotation.x = this.ballSpin.x;
      this.ballMesh.rotation.z = this.ballSpin.z;
    }
  }

  /** Camera presets. Returns the look target. */
  setCamera(mode, focus, ballPos, dt, rig) {
    const cam = this.camera;
    if (rig) {
      if (mode === 'fly') rig.mode = 'follow';
      else if (mode === 'top') rig.mode = 'top';
      else if (mode === 'first') rig.mode = 'first';
    }
    if (mode === 'broadcast') {
      const cz = THREE.MathUtils.clamp(ballPos[2] * 0.25, -12, 12) + 14;
      const desired = new THREE.Vector3(95, 55, cz);
      cam.position.lerp(desired, 1 - Math.exp(-4 * dt));
      cam.lookAt(0, 1.5, cz);
    } else if (mode === 'ball') {
      const desired = new THREE.Vector3(ballPos[0] + 15, 7.5, ballPos[2] - 13);
      cam.position.lerp(desired, 1 - Math.exp(-6 * dt));
      cam.lookAt(ballPos[0], 1.2, ballPos[2] + 2.5);
    } else if (mode === 'fly' && rig) {
      rig.update(dt, { pos: { x: focus.p[0], y: focus.p[1], z: focus.p[2] }, yaw: focus.yaw, pitch: focus.pitch }, { keys: new Set() });
    } else if (mode === 'top' && rig) {
      rig.update(dt, null, { keys: new Set() });
    } else if (mode === 'first' && focus) {
      const cp = Math.cos(focus.pitch);
      const fx = Math.sin(focus.yaw) * cp;
      const fy = Math.sin(focus.pitch);
      const fz = Math.cos(focus.yaw) * cp;
      cam.position.set(focus.p[0] + fx * 1.05, focus.p[1] + 0.28, focus.p[2] + fz * 1.05);
      cam.lookAt(cam.position.x + fx * 8, cam.position.y + fy * 8, cam.position.z + fz * 8);
    }
    if (mode !== 'broadcast' && mode !== 'top' && mode !== 'first') {
      // keep the camera inside the advertising boards / above the turf
      const p = this.cfg.pitch;
      cam.position.x = Math.max(-p.width / 2 + 1, Math.min(p.width / 2 - 1, cam.position.x));
      cam.position.z = Math.max(-p.length / 2 + 1, Math.min(p.length / 2 - 1, cam.position.z));
      cam.position.y = Math.max(2.4, cam.position.y);
    }
    // Near a goal/touchline the follow rig would be squeezed against the boards
    // and render a giant close-up. Lift it over the action and look back in.
    if (mode === 'fly' && focus) {
      const p = this.cfg.pitch;
      const nearEnd = Math.abs(focus.p[2]) > p.length / 2 - 10;
      const nearSide = Math.abs(focus.p[0]) > p.width / 2 - 8;
      if (nearEnd || nearSide) {
        const dz = nearEnd ? (focus.p[2] > 0 ? -9 : 9) : 0;
        const dx = nearSide ? (focus.p[0] > 0 ? -9 : 9) : 0;
        cam.position.set(focus.p[0] + dx, focus.p[1] + 7, focus.p[2] + dz);
        cam.lookAt(focus.p[0], focus.p[1] + 0.2, focus.p[2]);
      }
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
