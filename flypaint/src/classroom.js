// The warm little art classroom: easel, canvas, paint table, teacher's desk,
// window light, chalkboard, gallery wall and two classmate easels.
// All geometry is procedural; only three.js and the fonts are vendored.

import * as THREE from '../vendor/three.module.min.js';
import { createFlyModel } from '../../flycore/fly-model.js';
import { createGlbFly, FLY_GLB } from './fly-glb.js';
import { mulberry32 } from '../../flycore/rng.js';
import { CONFIG } from '../config.js';
import { mixHexes, lightenHex, darkenHex } from './paint/color.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

function rng(seed) {
  return mulberry32(seed >>> 0);
}

function canvasTexture(w, h, draw, { colorSpace = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (colorSpace) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function woodTexture(seed = 3, light = false) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(seed);
    const base = light ? '#c49a68' : '#8a5f3d';
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const y = r() * h;
      const amp = 2 + r() * 9;
      g.strokeStyle = r() > 0.5 ? `rgba(60,35,20,${0.04 + r() * 0.08})` : `rgba(255,220,180,${0.03 + r() * 0.06})`;
      g.lineWidth = 0.6 + r() * 2.4;
      g.beginPath();
      for (let x = 0; x <= w; x += 16) {
        const yy = y + Math.sin(x * 0.016 + i) * amp + Math.sin(x * 0.05 + i * 2) * 1.2;
        if (x === 0) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.stroke();
    }
    for (let i = 0; i < 18; i++) {
      const x = r() * w;
      const y = r() * h;
      g.fillStyle = `rgba(55,30,15,${0.06 + r() * 0.08})`;
      g.beginPath();
      g.ellipse(x, y, 2 + r() * 5, 1 + r() * 2, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
}

function plasterTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(11);
    g.fillStyle = '#ead9bd';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4200; i++) {
      g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(120,90,55,0.045)';
      g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3);
    }
  });
}

function floorTexture() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = rng(21);
    g.fillStyle = '#6d4c36';
    g.fillRect(0, 0, w, h);
    const plankH = 128;
    for (let y = 0; y < h; y += plankH) {
      const off = ((y / plankH) & 1) * 90;
      for (let x = -off; x < w; x += 320) {
        const shade = 0.85 + r() * 0.25;
        g.fillStyle = `rgb(${Math.floor(112 * shade)},${Math.floor(78 * shade)},${Math.floor(54 * shade)})`;
        g.fillRect(x, y, 316, plankH - 3);
        g.strokeStyle = 'rgba(35,20,12,0.25)';
        g.lineWidth = 2;
        g.strokeRect(x, y, 316, plankH - 3);
        for (let k = 0; k < 7; k++) {
          g.strokeStyle = `rgba(40,22,12,${0.03 + r() * 0.06})`;
          g.beginPath();
          const yy = y + 10 + r() * (plankH - 20);
          g.moveTo(x, yy);
          g.bezierCurveTo(x + 80, yy + (r() - 0.5) * 12, x + 220, yy + (r() - 0.5) * 12, x + 316, yy);
          g.stroke();
        }
      }
    }
  });
}

function rugTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#8e4f43';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d9a45c';
    g.lineWidth = 10;
    g.strokeRect(24, 24, w - 48, h - 48);
    g.strokeStyle = '#6a3b35';
    g.lineWidth = 16;
    g.strokeRect(48, 48, w - 96, h - 96);
    g.strokeStyle = '#c98a5a';
    g.lineWidth = 4;
    for (let i = 0; i < 8; i++) {
      g.beginPath();
      g.moveTo(70, 90 + i * 48);
      g.lineTo(w - 70, 90 + i * 48);
      g.stroke();
    }
  });
}

function skyTexture() {
  return canvasTexture(1024, 640, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#8fb2cf');
    grd.addColorStop(0.55, '#e7c7a0');
    grd.addColorStop(1, '#f2ddb9');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    const r = rng(5);
    for (let i = 0; i < 18; i++) {
      const x = r() * w;
      const y = r() * h * 0.6;
      const rr = 30 + r() * 90;
      const gr = g.createRadialGradient(x, y, 0, x, y, rr);
      gr.addColorStop(0, 'rgba(255,246,226,0.35)');
      gr.addColorStop(1, 'rgba(255,246,226,0)');
      g.fillStyle = gr;
      g.fillRect(x - rr, y - rr, rr * 2, rr * 2);
    }
    // distant hills
    g.fillStyle = 'rgba(120,140,120,0.35)';
    g.beginPath();
    g.moveTo(0, h * 0.72);
    for (let x = 0; x <= w; x += 40) g.lineTo(x, h * 0.72 - Math.sin(x * 0.008) * 30 - Math.sin(x * 0.02) * 12);
    g.lineTo(w, h);
    g.lineTo(0, h);
    g.fill();
  });
}

function chalkboardTexture(stage = 1, passed = [], scores = {}) {
  return canvasTexture(1024, 560, (g, w, h) => {
    const r = rng(8);
    g.fillStyle = '#243b32';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.03)';
      g.fillRect(r() * w, r() * h, 1 + r() * 4, 1 + r() * 4);
    }
    g.strokeStyle = 'rgba(235,230,210,0.55)';
    g.lineWidth = 3;
    g.strokeRect(20, 20, w - 40, h - 40);
    g.fillStyle = 'rgba(245,238,218,0.92)';
    g.font = '600 36px "Bricolage Grotesque", "DM Sans", sans-serif';
    g.fillText('TODAY IN CLASS', 52, 86);
    g.font = '700 54px "Bricolage Grotesque", "DM Sans", sans-serif';
    const lesson = CONFIG.stages.find((s) => s.id === stage) || CONFIG.stages[0];
    g.fillText(`Lesson ${stage}: ${lesson.name}`, 52, 154);
    g.font = '400 27px "DM Sans", sans-serif';
    g.fillStyle = 'rgba(245,238,218,0.78)';
    g.fillText(`pass mark ${Math.round(lesson.pass * 100)}%  ·  no mistakes, just happy accidents`, 52, 200);
    // progress dots
    for (let i = 0; i < 6; i++) {
      const x = 70 + i * 145;
      const y = 300;
      const done = passed.includes(i + 1);
      const current = stage === i + 1;
      g.beginPath();
      g.arc(x, y, 34, 0, Math.PI * 2);
      g.fillStyle = done ? 'rgba(159,196,134,0.9)' : current ? 'rgba(232,190,102,0.9)' : 'rgba(245,238,218,0.12)';
      g.fill();
      g.strokeStyle = 'rgba(245,238,218,0.55)';
      g.lineWidth = 3;
      g.stroke();
      g.fillStyle = done ? '#233a2a' : current ? '#3b2c16' : 'rgba(245,238,218,0.7)';
      g.font = '700 28px "DM Mono", monospace';
      g.textAlign = 'center';
      g.fillText(done ? '✓' : String(i + 1), x, y + 10);
      g.textAlign = 'left';
    }
    // score
    g.fillStyle = 'rgba(245,238,218,0.92)';
    g.font = '600 32px "DM Mono", monospace';
    const sc = scores[stage];
    g.fillText(sc != null ? `report card  ${(sc * 100).toFixed(0)} / 100` : 'report card  —', 52, 440);
    g.fillStyle = 'rgba(245,238,218,0.55)';
    g.font = '400 24px "DM Sans", sans-serif';
    g.fillText('grip · line · colour · shape · composition · world', 52, 482);
    // chalk doodle
    g.strokeStyle = 'rgba(245,238,218,0.25)';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(760, 430);
    g.bezierCurveTo(800, 360, 870, 360, 900, 430);
    g.bezierCurveTo(930, 500, 980, 500, 1000, 440);
    g.stroke();
  });
}

function miniPaintingTexture(seed = 1, stage = 1) {
  return canvasTexture(512, 384, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = '#f3ead8';
    g.fillRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, 0, h * 0.6);
    grd.addColorStop(0, '#8fb2cf');
    grd.addColorStop(1, '#f0c59a');
    g.fillStyle = grd;
    g.fillRect(14, 14, w - 28, h * 0.56);
    g.fillStyle = '#5e7c6a';
    g.beginPath();
    g.moveTo(14, h * 0.58);
    g.lineTo(w * 0.28, h * 0.34);
    g.lineTo(w * 0.46, h * 0.58);
    g.fill();
    g.fillStyle = '#3f6b75';
    g.fillRect(14, h * 0.58, w - 28, h * 0.3);
    g.fillStyle = '#5b6a3c';
    g.beginPath();
    g.ellipse(w * 0.76, h * 0.9, w * 0.38, h * 0.2, 0, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 3; i++) {
      const x = 90 + i * 120 + r() * 30;
      const y = h * 0.7;
      g.fillStyle = '#2f4a32';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 28, y + 80);
      g.lineTo(x + 28, y + 80);
      g.fill();
    }
    if (stage >= 6) {
      g.fillStyle = '#6f4a33';
      g.fillRect(w * 0.66, h * 0.66, 48, 34);
      g.fillStyle = '#4a3228';
      g.beginPath();
      g.moveTo(w * 0.63, h * 0.66);
      g.lineTo(w * 0.7, h * 0.58);
      g.lineTo(w * 0.77, h * 0.66);
      g.fill();
      g.fillStyle = '#f2b45c';
      g.fillRect(w * 0.71, h * 0.7, 8, 8);
    }
    g.strokeStyle = 'rgba(80,55,35,0.35)';
    g.lineWidth = 3;
    g.strokeRect(14, 14, w - 28, h - 28);
  });
}

function frameMesh(aspect = 1.25) {
  const group = new THREE.Group();
  const w = 1.12;
  const h = w / aspect;
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.6 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xb08a4a, roughness: 0.4, metalness: 0.25 });
  const bar = 0.065;
  const parts = [
    [w + bar * 2, bar, 0.07, 0, h / 2 + bar / 2],
    [w + bar * 2, bar, 0.07, 0, -h / 2 - bar / 2],
    [bar, h, 0.07, -w / 2 - bar / 2, 0],
    [bar, h, 0.07, w / 2 + bar / 2, 0],
  ];
  for (const [bw, bh, bd, x, y] of parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), wood);
    m.position.set(x, y, 0.01);
    m.castShadow = true;
    group.add(m);
  }
  const inner = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.02, h + 0.02, 0.01),
    new THREE.MeshStandardMaterial({ color: 0xe7d9bf, roughness: 0.9 }),
  );
  inner.position.z = -0.01;
  group.add(inner);
  const art = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: miniPaintingTexture(1, 1), roughness: 0.86 }),
  );
  art.position.z = 0.012;
  group.add(art);
  group.userData.art = art;
  group.userData.size = { w, h };
  group.userData.setTexture = (tex) => {
    art.material.map = tex;
    art.material.needsUpdate = true;
  };
  return group;
}

function makePalette() {
  const g = new THREE.Group();
  const board = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.36, 0.035, 40),
    new THREE.MeshStandardMaterial({ color: 0xb98b56, roughness: 0.65 }),
  );
  board.scale.z = 0.72;
  board.rotation.x = Math.PI / 2;
  board.position.y = 0.02;
  g.add(board);
  const r = rng(31);
  const colors = CONFIG.palette.map((p) => p.hex);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const blob = new THREE.Mesh(
      new THREE.SphereGeometry(0.038 + r() * 0.012, 10, 8),
      new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.4 }),
    );
    blob.scale.y = 0.35;
    blob.position.set(Math.cos(a) * 0.22, 0.045, Math.sin(a) * 0.16);
    g.add(blob);
  }
  const thumb = new THREE.Mesh(
    new THREE.TorusGeometry(0.06, 0.02, 6, 16),
    new THREE.MeshStandardMaterial({ color: 0xb98b56, roughness: 0.65 }),
  );
  thumb.rotation.x = Math.PI / 2;
  thumb.position.set(0.3, 0.02, 0);
  g.add(thumb);
  return g;
}

function makeBrushJar() {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.12, 0.38, 18, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xbfd6d2, roughness: 0.15, metalness: 0.05, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
  );
  glass.position.y = 0.19;
  g.add(glass);
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.13, 0.012, 5, 20),
    new THREE.MeshStandardMaterial({ color: 0xd8e8e4, roughness: 0.2, transparent: true, opacity: 0.7 }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.38;
  g.add(rim);
  const r = rng(44);
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2;
    const b = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.005, 0.55 + r() * 0.2, 5),
      new THREE.MeshStandardMaterial({ color: i % 3 === 0 ? 0xc9973f : 0x8a5f3d, roughness: 0.7 }),
    );
    b.position.set(Math.cos(a) * 0.06, 0.5, Math.sin(a) * 0.06);
    b.rotation.set((r() - 0.5) * 0.22, 0, (r() - 0.5) * 0.22);
    g.add(b);
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 6, 5),
      new THREE.MeshStandardMaterial({ color: CONFIG.palette[i % CONFIG.palette.length].hex, roughness: 0.5 }),
    );
    tip.position.set(b.position.x + Math.sin(b.rotation.z) * 0.28, 0.8, b.position.z - Math.sin(b.rotation.x) * 0.28);
    g.add(tip);
  }
  return g;
}

function makePaintTube(color, seed = 1) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 0.18, 10),
    new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.5, metalness: 0.1 }),
  );
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.035;
  g.add(body);
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.05, 10),
    new THREE.MeshStandardMaterial({ color, roughness: 0.5 }),
  );
  band.rotation.z = Math.PI / 2;
  band.position.set(0.02, 0.035, 0);
  g.add(band);
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.026, 0.03, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.4 }),
  );
  cap.rotation.z = Math.PI / 2;
  cap.position.set(-0.105, 0.035, 0);
  g.add(cap);
  return g;
}

export class Classroom {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#d9c4a5');
    this.scene.fog = new THREE.Fog('#d9c4a5', 14, 32);

    this.camera = new THREE.PerspectiveCamera(46, 1, 0.05, 80);
    this.mode = 'wide';
    this.camPos = new THREE.Vector3(...CONFIG.camera.presets.wide.pos);
    this.camLook = new THREE.Vector3(...CONFIG.camera.presets.wide.look);
    this.camFov = CONFIG.camera.presets.wide.fov;
    this.targetPos = this.camPos.clone();
    this.targetLook = this.camLook.clone();
    this.targetFov = this.camFov;
    this.flyMode = false;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.eyeRenderer = null;
    this.eyeCamera = null;
    this._eyeFrame = 0;

    this.buildRoom();
    this.buildLights();
    this.buildEasel();
    this.buildFurniture();
    this.buildGallery();
    this.buildClassmates();
    this.buildDust();
    this.buildFly();
    this.buildTeacher();
    this.resize();
    this.setMode('wide', true);
  }

  // ------------------------------------------------------------------ room ---
  buildRoom() {
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.86 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(15, 13), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 0);
    floor.receiveShadow = true;
    this.scene.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ map: plasterTexture(), roughness: 0.94 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc6, roughness: 0.95 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(15, 7.4), wallMat);
    back.position.set(0, 3.7, -6.4);
    back.receiveShadow = true;
    this.scene.add(back);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(13, 7.4), wallMat);
    left.rotation.y = Math.PI / 2;
    left.position.set(-7.5, 3.7, 0);
    left.receiveShadow = true;
    this.scene.add(left);
    const right = new THREE.Mesh(new THREE.PlaneGeometry(13, 7.4), wallMat);
    right.rotation.y = -Math.PI / 2;
    right.position.set(7.5, 3.7, 0);
    right.receiveShadow = true;
    this.scene.add(right);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(15, 7.4), wallMat);
    front.rotation.y = Math.PI;
    front.position.set(0, 3.7, 6.5);
    this.scene.add(front);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(15, 13), ceilMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, 7.4, 0);
    this.scene.add(ceil);

    // skirting boards
    const skirting = new THREE.MeshStandardMaterial({ color: 0x8a6646, roughness: 0.7 });
    for (const [w, x, z, ry] of [[15, 0, -6.38, 0], [13, -7.48, 0, Math.PI / 2], [13, 7.48, 0, -Math.PI / 2]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, 0.08), skirting);
      m.position.set(x, 0.09, z);
      m.rotation.y = ry;
      this.scene.add(m);
    }

    // rug under the easel
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 3.3),
      new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.012, -2.4);
    rug.receiveShadow = true;
    this.scene.add(rug);
  }

  buildLights() {
    const hemi = new THREE.HemisphereLight(0xcfe0e8, 0x5a412c, 1.25);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe0b5, 2.7);
    key.position.set(-6.5, 6.5, 3.5);
    key.target.position.set(0, 1.4, -2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 24;
    key.shadow.bias = -0.0005;
    key.shadow.radius = 2.4;
    this.scene.add(key);
    this.scene.add(key.target);

    const fill = new THREE.DirectionalLight(0xa8c2d8, 0.85);
    fill.position.set(5, 4.5, 4);
    fill.target.position.set(0, 2, -3);
    this.scene.add(fill);
    this.scene.add(fill.target);

    const easelLight = new THREE.PointLight(0xffd9a0, 18, 9, 2);
    easelLight.position.set(0.4, 4.4, -1.4);
    this.scene.add(easelLight);

    const lampLight = new THREE.PointLight(0xffc27a, 8, 5, 2);
    lampLight.position.set(-2.7, 1.7, -0.4);
    this.scene.add(lampLight);
    this.lampLight = lampLight;
  }

  // ----------------------------------------------------------------- easel ---
  buildEasel() {
    this.easel = new THREE.Group();
    this.scene.add(this.easel);
    const wood = new THREE.MeshStandardMaterial({ map: woodTexture(4), roughness: 0.7 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.72 });

    const legGeo = new THREE.BoxGeometry(0.12, 3.4, 0.12);
    for (const [x, z, rz] of [[-0.92, 0.3, 0.12], [0.92, 0.3, -0.12], [0, -0.55, 0]]) {
      const leg = new THREE.Mesh(legGeo, wood);
      leg.position.set(x, 1.7, z);
      leg.rotation.z = rz;
      leg.castShadow = true;
      this.easel.add(leg);
    }
    // back leg brace
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.1, 0.08), woodDark);
    brace.position.set(0, 1.05, -0.95);
    brace.rotation.x = -0.22;
    brace.castShadow = true;
    this.easel.add(brace);
    // crossbars
    for (const [y, w] of [[0.8, 2.0], [1.9, 1.55]]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.11, 0.1), woodDark);
      bar.position.set(0, y, 0.16);
      bar.castShadow = true;
      this.easel.add(bar);
    }
    // canvas tray
    const tray = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.11, 0.34), woodDark);
    tray.position.set(0, 1.22, 0.1);
    tray.castShadow = true;
    this.easel.add(tray);

    // tilted canvas group
    this.canvasGroup = new THREE.Group();
    this.canvasGroup.position.set(0, 2.32, -3.72);
    this.canvasGroup.rotation.x = -0.11;
    this.easel.add(this.canvasGroup);
    // The easel group itself sits at world origin; undo that for the canvas
    this.canvasGroup.position.set(0, 2.32, -3.72);

    this.canvasW = 2.72;
    this.canvasH = 2.04;
    this.canvasTexture = canvasTexture(1024, 768, (g, w, h) => {
      g.fillStyle = CONFIG.canvas.paper;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(120,90,55,0.25)';
      g.font = 'italic 38px "Bricolage Grotesque", sans-serif';
      g.fillText('a fresh canvas', 60, 380);
    });
    this.canvasTexture.flipY = true;
    const canvasMat = new THREE.MeshStandardMaterial({ map: this.canvasTexture, roughness: 0.9, metalness: 0 });
    this.canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(this.canvasW, this.canvasH), canvasMat);
    this.canvasMesh.position.z = 0.02;
    this.canvasMesh.castShadow = false;
    this.canvasMesh.receiveShadow = true;
    this.canvasMesh.userData.isCanvas = true;
    this.canvasGroup.add(this.canvasMesh);

    // A faint reference/ghost layer sits just in front of the real canvas.
    this.targetMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(this.canvasW, this.canvasH),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    this.targetMesh.position.z = 0.035;
    this.targetMesh.visible = false;
    this.canvasGroup.add(this.targetMesh);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x8b603b, roughness: 0.65 });
    const bar = 0.075;
    for (const [w, h, x, y] of [
      [this.canvasW + bar * 2, bar, 0, this.canvasH / 2 + bar / 2],
      [this.canvasW + bar * 2, bar, 0, -this.canvasH / 2 - bar / 2],
      [bar, this.canvasH, -this.canvasW / 2 - bar / 2, 0],
      [bar, this.canvasH, this.canvasW / 2 + bar / 2, 0],
    ]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.075), frameMat);
      m.position.set(x, y, 0.015);
      m.castShadow = true;
      this.canvasGroup.add(m);
    }
    // little lip at the bottom of the canvas
    const lip = new THREE.Mesh(new THREE.BoxGeometry(this.canvasW + 0.18, 0.06, 0.16), frameMat);
    lip.position.set(0, -this.canvasH / 2 - 0.07, 0.08);
    this.canvasGroup.add(lip);
  }

  // -------------------------------------------------------------- furniture ---
  buildFurniture() {
    const wood = new THREE.MeshStandardMaterial({ map: woodTexture(9, true), roughness: 0.7 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x765133, roughness: 0.72 });

    // paint table (right-front)
    const table = new THREE.Group();
    table.position.set(2.65, 0, -1.35);
    table.rotation.y = -0.28;
    this.scene.add(table);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 1.25), wood);
    top.position.y = 1.02;
    top.castShadow = true;
    top.receiveShadow = true;
    table.add(top);
    for (const [x, z] of [[-0.95, -0.48], [0.95, -0.48], [-0.95, 0.48], [0.95, 0.48]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 1.0, 8), dark);
      leg.position.set(x, 0.5, z);
      leg.castShadow = true;
      table.add(leg);
    }
    const palette = makePalette();
    palette.position.set(-0.4, 1.09, 0.06);
    table.add(palette);
    const jar = makeBrushJar();
    jar.position.set(0.65, 1.08, -0.16);
    table.add(jar);
    for (let i = 0; i < 5; i++) {
      const tube = makePaintTube(CONFIG.palette[i + 2].hex, i);
      tube.position.set(-0.8 + i * 0.22, 1.14, 0.36 + (i % 2) * 0.05);
      tube.rotation.y = i * 0.5;
      table.add(tube);
    }
    // rag
    const rag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.75, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xd8cbb4, roughness: 1, side: THREE.DoubleSide }),
    );
    rag.rotation.x = -Math.PI / 2;
    rag.position.set(0.25, 1.085, 0.38);
    rag.rotation.z = 0.4;
    table.add(rag);

    // teacher desk (left-back)
    const desk = new THREE.Group();
    desk.position.set(-3.05, 0, -0.9);
    desk.rotation.y = 0.18;
    this.scene.add(desk);
    const dt = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 1.25), wood);
    dt.position.y = 1.0;
    dt.castShadow = true;
    desk.add(dt);
    for (const [x, z] of [[-1.05, -0.5], [1.05, -0.5], [-1.05, 0.5], [1.05, 0.5]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0, 0.12), dark);
      leg.position.set(x, 0.5, z);
      leg.castShadow = true;
      desk.add(leg);
    }
    // books
    const bookColors = [0x7c4b3b, 0x486b63, 0x9a7a3f, 0x5a4b72];
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.07, 0.3),
        new THREE.MeshStandardMaterial({ color: bookColors[i % bookColors.length], roughness: 0.8 }),
      );
      b.position.set(-0.7 + i * 0.04, 1.1 + i * 0.075, 0.18);
      b.rotation.y = 0.1 + i * 0.03;
      b.castShadow = true;
      desk.add(b);
    }
    // lamp
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.06, 14), new THREE.MeshStandardMaterial({ color: 0x3a3530, roughness: 0.4, metalness: 0.4 }));
    lampBase.position.set(0.7, 1.1, -0.2);
    desk.add(lampBase);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6), new THREE.MeshStandardMaterial({ color: 0x3a3530, roughness: 0.4, metalness: 0.4 }));
    arm.position.set(0.7, 1.42, -0.2);
    arm.rotation.z = 0.3;
    desk.add(arm);
    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.24, 16, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xe0b45a, roughness: 0.55, side: THREE.DoubleSide, emissive: 0x6b4a20, emissiveIntensity: 0.4 }),
    );
    shade.position.set(0.55, 1.76, -0.2);
    shade.rotation.z = 0.12;
    desk.add(shade);
    // apple
    const apple = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 14, 12),
      new THREE.MeshStandardMaterial({ color: 0xb83a32, roughness: 0.45 }),
    );
    apple.position.set(-0.2, 1.12, -0.15);
    apple.castShadow = true;
    desk.add(apple);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.07, 5), new THREE.MeshStandardMaterial({ color: 0x4a3522, roughness: 0.9 }));
    stem.position.set(-0.2, 1.2, -0.15);
    desk.add(stem);
    this.teacherDesk = desk;

    // shelves on the right wall
    const shelf = new THREE.Group();
    shelf.position.set(7.22, 0, -3.4);
    shelf.rotation.y = -Math.PI / 2;
    this.scene.add(shelf);
    for (let i = 0; i < 3; i++) {
      const sh = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.09, 0.38), dark);
      sh.position.set(0, 1.3 + i * 0.72, 0);
      sh.castShadow = true;
      shelf.add(sh);
      for (let j = 0; j < 5; j++) {
        const tube = makePaintTube(CONFIG.palette[(i * 5 + j) % CONFIG.palette.length].hex, i + j);
        tube.position.set(-1.05 + j * 0.5, 1.39 + i * 0.72, 0.02);
        tube.rotation.y = Math.PI / 2 + (j % 2) * 0.1;
        shelf.add(tube);
      }
    }

    // window on the back-left wall
    const windowGroup = new THREE.Group();
    windowGroup.position.set(-4.4, 3.55, -6.36);
    this.scene.add(windowGroup);
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(3.0, 2.3),
      new THREE.MeshBasicMaterial({ map: skyTexture() }),
    );
    sky.position.z = 0.02;
    windowGroup.add(sky);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x7a5638, roughness: 0.6 });
    for (const [w, h, x, y] of [[3.24, 0.13, 0, 1.2], [3.24, 0.13, 0, -1.2], [0.13, 2.5, -1.56, 0], [0.13, 2.5, 1.56, 0], [0.08, 2.3, 0, 0], [3.0, 0.08, 0, 0]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), frameMat);
      m.position.set(x, y, 0.06);
      m.castShadow = true;
      windowGroup.add(m);
    }
    // curtains
    const curtainMat = new THREE.MeshStandardMaterial({ color: 0xc98a72, roughness: 0.95, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const curtain = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 2.8, 8, 8), curtainMat);
      const pos = curtain.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setZ(i, Math.sin(x * 9) * 0.05);
      }
      pos.needsUpdate = true;
      curtain.position.set(s * 2.0, 0, 0.15);
      windowGroup.add(curtain);
    }
    // a potted plant by the window
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.34, 12), new THREE.MeshStandardMaterial({ color: 0xa85f45, roughness: 0.8 }));
    pot.position.set(-6.6, 0.17, -5.5);
    this.scene.add(pot);
    const plantMat = new THREE.MeshStandardMaterial({ color: 0x4f7a45, roughness: 0.8 });
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), plantMat);
      leaf.scale.set(0.45, 1.5, 0.35);
      leaf.position.set(-6.6 + (i - 3) * 0.07, 0.45 + i * 0.08, -5.5 + (i % 2) * 0.06);
      leaf.rotation.z = (i - 3) * 0.18;
      this.scene.add(leaf);
    }

    // chalkboard on the left wall
    const boardGroup = new THREE.Group();
    boardGroup.position.set(-7.42, 3.1, -1.5);
    boardGroup.rotation.y = Math.PI / 2;
    this.scene.add(boardGroup);
    this.chalkboardTexture = chalkboardTexture(1, [], {});
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 1.9),
      new THREE.MeshBasicMaterial({ map: this.chalkboardTexture }),
    );
    boardGroup.add(board);
    const bf = new THREE.MeshStandardMaterial({ color: 0x7a5638, roughness: 0.65 });
    for (const [w, h, x, y] of [[3.6, 0.1, 0, 1.0], [3.6, 0.1, 0, -1.0], [0.1, 2.0, -1.75, 0], [0.1, 2.0, 1.75, 0]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), bf);
      m.position.set(x, y, 0.02);
      boardGroup.add(m);
    }
    this.chalkboard = board;
  }

  // ---------------------------------------------------------------- gallery ---
  buildGallery() {
    this.galleryFrames = [];
    this.galleryItems = [];
    const positions = [
      { pos: [7.42, 2.75, -4.6], rot: -Math.PI / 2, aspect: 1.25 },
      { pos: [7.42, 2.75, -2.9], rot: -Math.PI / 2, aspect: 1.25 },
      { pos: [7.42, 2.75, -1.2], rot: -Math.PI / 2, aspect: 1.25 },
      { pos: [7.42, 2.75, 0.5], rot: -Math.PI / 2, aspect: 1.25 },
      { pos: [2.7, 2.8, -6.36], rot: 0, aspect: 1.25 },
      { pos: [4.15, 2.8, -6.36], rot: 0, aspect: 1.25 },
      { pos: [5.6, 2.8, -6.36], rot: 0, aspect: 1.25 },
      { pos: [1.25, 2.8, -6.36], rot: 0, aspect: 1.25 },
    ];
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const frame = frameMesh(p.aspect);
      frame.position.set(...p.pos);
      frame.rotation.y = p.rot;
      frame.userData.galleryIndex = i;
      frame.userData.isFrame = true;
      frame.children.forEach((c) => {
        c.userData.galleryIndex = i;
      });
      this.scene.add(frame);
      // label plaque
      const labelTex = canvasTexture(256, 64, (g, w, h) => {
        g.fillStyle = '#efe3ce';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#5a4632';
        g.font = '500 22px "DM Mono", monospace';
        g.textAlign = 'center';
        g.fillText('gallery', w / 2, 40);
      });
      const label = new THREE.Mesh(
        new THREE.PlaneGeometry(0.5, 0.125),
        new THREE.MeshBasicMaterial({ map: labelTex }),
      );
      label.position.set(0, -0.72, 0.02);
      frame.add(label);
      this.galleryFrames.push(frame);
    }
    this.setGallery([]);
  }

  setGallery(items = []) {
    this.galleryItems = items;
    for (let i = 0; i < this.galleryFrames.length; i++) {
      const frame = this.galleryFrames[i];
      const item = items[i];
      if (item && (item.url || item.dataURL)) {
        const url = item.url || item.dataURL;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const tex = new THREE.Texture(img);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          tex.anisotropy = 4;
          frame.userData.setTexture(tex);
        };
        img.src = url;
        frame.userData.galleryItem = item;
      } else {
        const tex = miniPaintingTexture(100 + i * 17, i >= 5 ? 6 : 3);
        frame.userData.setTexture(tex);
        frame.userData.galleryItem = null;
      }
    }
  }

  // -------------------------------------------------------------- classmates ---
  buildClassmates() {
    this.classmates = [];
    const spots = [
      { pos: [-3.6, 0, -2.7], rot: 0.3, color: 0x6f9fe0, seed: 4, stage: 3 },
      { pos: [3.55, 0, -3.0], rot: -0.32, color: 0x9dbb95, seed: 9, stage: 5 },
    ];
    for (const spot of spots) {
      const group = new THREE.Group();
      group.position.set(...spot.pos);
      group.rotation.y = spot.rot;
      this.scene.add(group);
      const wood = new THREE.MeshStandardMaterial({ color: 0x7a5536, roughness: 0.75 });
      for (const [x, z, rz] of [[-0.32, 0.16, 0.1], [0.32, 0.16, -0.1], [0, -0.28, 0]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.45, 0.055), wood);
        leg.position.set(x, 0.72, z);
        leg.rotation.z = rz;
        leg.castShadow = true;
        group.add(leg);
      }
      const easel = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.08), wood);
      easel.position.set(0, 0.55, 0.1);
      group.add(easel);
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 384;
      const g = c.getContext('2d');
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.85, 0.64),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }),
      );
      mesh.position.set(0, 1.02, -0.02);
      mesh.rotation.x = -0.14;
      group.add(mesh);
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.7 });
      for (const [w, h, x, y] of [[0.94, 0.05, 0, 1.35], [0.94, 0.05, 0, 0.69], [0.05, 0.7, -0.45, 1.02], [0.05, 0.7, 0.45, 1.02]]) {
        const f = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), frameMat);
        f.position.set(x, y, 0);
        group.add(f);
      }
      const fly = createFlyModel({ scale: 0.7, bodyColor: spot.color, accentColor: 0xd98b7e });
      fly.group.position.set(0, 1.2, 0.55);
      fly.group.rotation.y = Math.PI;
      group.add(fly.group);
      const item = { group, canvas: c, ctx: g, texture: tex, fly, spot, seed: spot.seed, stage: spot.stage };
      this.drawClassmate(item, spot.stage);
      this.classmates.push(item);
    }
  }

  drawClassmate(item, stage = 3) {
    const g = item.ctx;
    const w = item.canvas.width;
    const h = item.canvas.height;
    const tex = miniPaintingTexture(item.seed + stage * 10, stage);
    g.clearRect(0, 0, w, h);
    if (tex.image) g.drawImage(tex.image, 0, 0, w, h);
    else {
      g.fillStyle = '#f3ead8';
      g.fillRect(0, 0, w, h);
    }
    item.texture.needsUpdate = true;
  }

  // ------------------------------------------------------------------- dust ---
  buildDust() {
    const n = 220;
    const pos = new Float32Array(n * 3);
    const r = rng(77);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (r() - 0.5) * 12;
      pos[i * 3 + 1] = 0.4 + r() * 6;
      pos[i * 3 + 2] = (r() - 0.5) * 10;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xffe8c0, size: 0.02, transparent: true, opacity: 0.5, depthWrite: false });
    this.dust = new THREE.Points(geo, mat);
    this.scene.add(this.dust);
    this.dustPos = pos;
  }

  // -------------------------------------------------------------------- fly ---
  buildFly() {
    // Show the procedural fly immediately, then swap in the repo's realistic
    // Drosophila GLB (same asset/size as the vision session: scale 0.46).
    this.fly = createFlyModel({ scale: 1.25, bodyColor: 0xd98a4f, accentColor: 0xe0705a });
    this.fly.group.position.set(-0.85, 2.02, -2.62);
    this.fly.group.rotation.y = Math.PI;
    this.scene.add(this.fly.group);
    this.flyHome = new THREE.Vector3(-0.85, 2.02, -2.62);
    this.flyReady = createGlbFly({
      scale: FLY_GLB.scale,
      brushColor: '#c9973f',
      brushTip: '#315a9a',
    })
      .then((fly) => {
        const old = this.fly;
        this.scene.remove(old.group);
        old.dispose?.();
        this.fly = fly;
        this.scene.add(fly.group);
        fly.group.position.copy(this.flyHome);
        fly.group.rotation.set(0, Math.PI, 0);
        fly.setGrip(0.7);
        fly.setExpression('idle');
        fly.setBrushColor('#315a9a');
        fly.setTool('round');
        this.flyHome = fly.group.position.clone();
        console.info(`[fly] using Drosophila GLB — scale ${FLY_GLB.scale}, bodyLength ${FLY_GLB.bodyLength}`);
      })
      .catch((err) => {
        console.warn('[fly] GLB unavailable, keeping procedural fly', err);
      });
  }

  buildTeacher() {
    this.teacher = createFlyModel({
      scale: 1.35,
      bodyColor: 0xc08a55,
      accentColor: 0x8f2d45,
      teacher: true,
      style: 'teacher',
    });
    this.teacher.group.position.set(-3.0, 1.55, -0.7);
    this.teacher.group.rotation.y = 0.35;
    this.scene.add(this.teacher.group);
    this.teacher.setExpression('proud');
    this.teacher.setGrip(0.95);
  }

  // ------------------------------------------------------------------ camera ---
  setMode(mode, instant = false) {
    const p = CONFIG.camera.presets[mode];
    if (!p) return;
    this.mode = mode;
    this.flyMode = !!p.fly;
    this.targetPos.set(...p.pos);
    this.targetLook.set(...p.look);
    this.targetFov = p.fov;
    if (instant) {
      this.camPos.copy(this.targetPos);
      this.camLook.copy(this.targetLook);
      this.camFov = this.targetFov;
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  updateCamera(dt) {
    if (this.flyMode) {
      const flyPos = this.fly.group.position;
      if (this.mode === 'follow') {
        this.targetPos.set(flyPos.x * 0.3 + 0.01, flyPos.y + 0.5, flyPos.z + 1.9);
        this.targetLook.set(0, 2.25, -3.75);
      } else if (this.mode === 'eye') {
        const head = this.fly.head.getWorldPosition(_v);
        this.targetPos.copy(head).add(new THREE.Vector3(0, 0.02, -0.05));
        this.targetLook.set(0, 2.25, -3.75);
        this.targetFov = 88;
      }
    }
    const k = 1 - Math.exp(-dt * 5.5);
    this.camPos.lerp(this.targetPos, k);
    this.camLook.lerp(this.targetLook, k);
    this.camFov += (this.targetFov - this.camFov) * k;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - this.camFov) > 0.001) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  // --------------------------------------------------------------- painting ---
  canvasPointToWorld(u, v, lift = 0.015, out = new THREE.Vector3()) {
    const x = (u - 0.5) * this.canvasW;
    const y = (0.5 - v) * this.canvasH;
    out.set(x, y, lift);
    this.canvasMesh.localToWorld(out);
    return out;
  }

  screenToCanvas(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.pointer.set(x, y);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.canvasMesh, false);
    if (!hits.length) return { hit: false };
    const uv = hits[0].uv;
    if (!uv) return { hit: false };
    return { hit: true, u: uv.x, v: 1 - uv.y, point: hits[0].point };
  }

  placeFlyAtCanvas(u, v, opts = {}) {
    const target = this.canvasPointToWorld(u, v, 0.13, _v2);
    const fly = this.fly;
    fly.group.rotation.set(0, Math.PI + (opts.angle || 0), 0);
    fly.group.position.set(target.x, target.y, target.z + 0.95);
    fly.setGrip(opts.grip ?? 0.72);
    fly.state.painting = !!opts.painting;
    if (opts.expression) fly.setExpression(opts.expression);
    if (opts.tool) fly.setTool(opts.tool);
    if (opts.color) fly.setBrushColor(opts.color);
    // Pose the grip first, then solve the body offset so the brush tip lands
    // exactly on the canvas point.
    fly.update(performance.now() / 1000, 1 / 60);
    fly.group.updateMatrixWorld(true);
    const tip = fly.getBrushTipWorld(_v);
    fly.group.position.x += target.x - tip.x;
    fly.group.position.y += target.y - tip.y;
    fly.group.position.z += target.z - tip.z;
    fly.group.updateMatrixWorld(true);
  }

  flyIdle(t = 0) {
    const fly = this.fly;
    fly.state.painting = false;
    fly.group.position.set(-0.88 + Math.sin(t * 0.6) * 0.1, 2.02 + Math.sin(t * 1.4) * 0.045, -2.62);
    fly.group.rotation.set(0, Math.PI + Math.sin(t * 0.4) * 0.1, 0);
    fly.setGrip(0.7);
  }

  flyProud(t = 0) {
    const fly = this.fly;
    fly.state.painting = false;
    fly.group.position.set(0.95 + Math.sin(t * 1.6) * 0.03, 2.0, -2.3);
    fly.group.rotation.set(0, Math.PI - 0.7, 0);
    fly.setGrip(0.95);
    fly.setExpression('proud');
  }

  setChalkboard(stage, passed, scores) {
    if (this.chalkboardTexture) this.chalkboardTexture.dispose();
    this.chalkboardTexture = chalkboardTexture(stage, passed, scores);
    this.chalkboard.material.map = this.chalkboardTexture;
    this.chalkboard.material.needsUpdate = true;
  }

  setCanvasTexture(texture) {
    this.canvasTexture = texture;
    this.canvasMesh.material.map = texture;
    this.canvasMesh.material.needsUpdate = true;
  }

  setCanvasCanvas(canvas) {
    if (this.paintTexture) this.paintTexture.dispose();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = true;
    tex.anisotropy = 4;
    this.paintTexture = tex;
    this.canvasMesh.material.map = tex;
    this.canvasMesh.material.needsUpdate = true;
  }

  setTargetCanvas(canvas, opacity = 0.16) {
    if (!canvas) {
      this.targetMesh.visible = false;
      return;
    }
    if (this.targetTexture) this.targetTexture.dispose();
    this.targetTexture = new THREE.CanvasTexture(canvas);
    this.targetTexture.colorSpace = THREE.SRGBColorSpace;
    this.targetTexture.flipY = true;
    this.targetMesh.material.map = this.targetTexture;
    this.targetMesh.material.opacity = opacity;
    this.targetMesh.material.needsUpdate = true;
    this.targetMesh.visible = opacity > 0.001;
  }

  setTargetVisible(on) {
    if (this.targetMesh) this.targetMesh.visible = !!on && !!this.targetMesh.material.map;
  }

  setClassmateImage(index, dataURL) {
    const c = this.classmates[index];
    if (!c || !dataURL) return;
    const img = new Image();
    img.onload = () => {
      const g = c.ctx;
      g.clearRect(0, 0, c.canvas.width, c.canvas.height);
      g.drawImage(img, 0, 0, c.canvas.width, c.canvas.height);
      c.texture.needsUpdate = true;
    };
    img.src = dataURL;
  }

  // ------------------------------------------------------------------- pick ---
  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const frames = this.galleryFrames;
    const hits = this.raycaster.intersectObjects(frames, true);
    if (hits.length) {
      let o = hits[0].object;
      while (o && o.userData.galleryIndex == null) o = o.parent;
      if (o) return { type: 'frame', index: o.userData.galleryIndex };
    }
    const c = this.raycaster.intersectObject(this.canvasMesh, false);
    if (c.length) return { type: 'canvas', u: c[0].uv?.x, v: 1 - (c[0].uv?.y ?? 0) };
    return null;
  }

  // ------------------------------------------------------------------ update ---
  update(t, dt) {
    this.fly.update(t, dt);
    this.teacher.update(t * 0.9, dt);
    for (const c of this.classmates) {
      c.fly.update(t + c.seed, dt);
      c.fly.group.position.y = 1.28 + Math.sin(t * 1.3 + c.seed) * 0.035;
    }
    // dust drift
    if (this.dust) {
      const arr = this.dustPos;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += Math.sin(t * 0.2 + i) * dt * 0.008;
        arr[i + 1] += Math.sin(t * 0.17 + i * 0.7) * dt * 0.006 + dt * 0.002;
        if (arr[i + 1] > 6.6) arr[i + 1] = 0.4;
      }
      this.dust.geometry.attributes.position.needsUpdate = true;
    }
    if (this.lampLight) this.lampLight.intensity = 7.5 + Math.sin(t * 2.1) * 0.4;
    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
    this._eyeFrame = (this._eyeFrame + 1) % 3;
    if (this._eyeFrame === 0) this.renderEyeView();
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.resizeEye();
  }

  // ------------------------------------------------------------- fly-eye pip --
  attachEyeView(canvas) {
    if (!canvas || this.eyeRenderer) return;
    this.eyeCanvas = canvas;
    this.eyeRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.eyeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.3));
    this.eyeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    this.eyeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.eyeRenderer.toneMappingExposure = 1.15;
    this.eyeCamera = new THREE.PerspectiveCamera(92, 1.6, 0.02, 24);
    this.resizeEye();
  }

  resizeEye() {
    if (!this.eyeRenderer || !this.eyeCanvas) return;
    const w = Math.max(2, this.eyeCanvas.clientWidth || 220);
    const h = Math.max(2, this.eyeCanvas.clientHeight || 130);
    this.eyeRenderer.setSize(w, h, false);
    if (this.eyeCamera) {
      this.eyeCamera.aspect = w / h;
      this.eyeCamera.updateProjectionMatrix();
    }
  }

  renderEyeView() {
    if (!this.eyeRenderer || !this.eyeCanvas) return;
    if (this.eyeCanvas.clientWidth < 2) return;
    const head = this.fly.head.getWorldPosition(new THREE.Vector3());
    const brush = this.fly.getBrushTipWorld(new THREE.Vector3());
    const centre = this.canvasPointToWorld(0.5, 0.5, 0.035, new THREE.Vector3());
    const look = this.fly.state.painting ? brush : centre;
    const dir = look.clone().sub(head).normalize();
    this.eyeCamera.position.copy(head).addScaledVector(dir, 0.075).add(new THREE.Vector3(0, 0.015, 0));
    this.eyeCamera.lookAt(look);
    this.eyeCamera.fov = 92;
    this.eyeCamera.updateProjectionMatrix();
    this.eyeRenderer.render(this.scene, this.eyeCamera);
    // The PiP is rebuilt every third frame by update(); this is enough for a
    // lively "what he sees" window without doubling the full frame cost.
  }
}
