// Shared cartoon fly rig, extracted from drosophila/flycademy/src/scene.js
// (buildFly + updateFly + placeSeg) and extended for painting:
//   - six three-segment legs
//   - a paintbrush held by the front legs
//   - setGrip(quality) so a nervous beginner and a steady artist look different
//   - expression helpers for fail / joy / proud poses
//
// This module deliberately imports its own vendored three.js copy so flycore is
// self-contained when served from the repo root.

// Resolved by the host page's import map (flypaint maps "three" to its
// vendored r180 build), so the brush and the classroom share one three.js
// module instance.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _dir = new THREE.Vector3();

function cyl(r1, r2, h, mat, seg = 6) {
  const geo = new THREE.CylinderGeometry(r1, r2, h, seg, 1);
  geo.translate(0, h / 2, 0);
  return new THREE.Mesh(geo, mat);
}

function placeSeg(mesh, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
  mesh.position.set(a.x, a.y, a.z);
  mesh.scale.set(1, len, 1);
  _dir.set(dx / len, dy / len, dz / len);
  mesh.quaternion.setFromUnitVectors(UP, _dir);
}

function wingTexture() {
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
  g.fillStyle = 'rgba(230,242,248,0.34)';
  g.fill();
  g.strokeStyle = 'rgba(130,158,170,0.62)';
  g.lineWidth = 3;
  g.stroke();
  g.lineWidth = 1.6;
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
  return t;
}

export function makeBrush({ color = '#c9973f', tipColor = '#315a9a' } = {}) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.02 });
  const ferruleMat = new THREE.MeshStandardMaterial({ color: 0xb9b0a0, roughness: 0.35, metalness: 0.55 });
  const bristleMat = new THREE.MeshStandardMaterial({ color: 0xd7c8a8, roughness: 0.86 });
  const paintMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(tipColor), roughness: 0.48 });

  const handle = cyl(0.019, 0.014, 0.56, wood, 8);
  handle.rotation.x = Math.PI / 2;
  handle.position.set(0, 0, 0.0);
  g.add(handle);

  const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.018, 0.07, 8), ferruleMat);
  ferrule.rotation.x = Math.PI / 2;
  ferrule.position.set(0, 0, 0.56);
  g.add(ferrule);

  const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.12, 8), bristleMat);
  bristles.rotation.x = Math.PI / 2;
  bristles.position.set(0, 0, 0.65);
  g.add(bristles);

  const paint = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 8), paintMat);
  paint.scale.set(1, 0.8, 1.35);
  paint.position.set(0, 0, 0.715);
  g.add(paint);

  const tip = new THREE.Object3D();
  tip.position.set(0, 0, 0.735);
  g.add(tip);

  g.userData.paintMat = paintMat;
  g.userData.bristles = bristles;
  g.userData.paint = paint;
  g.userData.tip = tip;
  return g;
}

export function createFlyModel(opts = {}) {
  const {
    scale = 1.25,
    bodyColor = 0xd98a4f,
    accentColor = 0xe0705a,
    wingColor = '#f6c7a8',
    teacher = false,
    brushColor = '#c9973f',
    brushTip = '#315a9a',
    style = 'classic',
  } = opts;

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  body.scale.setScalar(scale);

  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.55, metalness: 0.03 });
  const body2 = new THREE.MeshStandardMaterial({
    color: new THREE.Color(bodyColor).multiplyScalar(0.78),
    roughness: 0.7,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: style === 'green' ? 0xa31414 : 0xc0151d,
    roughness: 0.28,
    metalness: 0.12,
    flatShading: true,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x241812, roughness: 0.85 });
  const black = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.5 });

  // Abdomen
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), bodyMat);
  abdomen.scale.set(0.12, 0.108, 0.185);
  abdomen.position.set(0, 0.155, -0.14);
  abdomen.castShadow = true;
  body.add(abdomen);
  for (const z of [-0.07, -0.145, -0.22]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 5, 26), body2);
    band.scale.set(0.113, 0.1, 1);
    band.position.set(0, 0.155, z);
    body.add(band);
  }

  // Thorax + bristles
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), bodyMat);
  thorax.scale.set(0.12, 0.112, 0.13);
  thorax.position.set(0, 0.17, 0.015);
  thorax.castShadow = true;
  body.add(thorax);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const bristle = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.03, 4), dark);
    bristle.position.set(Math.cos(a) * 0.072, 0.262, 0.015 + Math.sin(a) * 0.078);
    bristle.rotation.set(-0.35, 0, Math.cos(a) * 0.45);
    body.add(bristle);
  }

  // Head + compound eyes
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), bodyMat);
  head.scale.set(0.085, 0.082, 0.078);
  head.position.set(0, 0.178, 0.16);
  head.castShadow = true;
  body.add(head);
  const eyes = [];
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), eyeMat);
    eye.scale.set(0.06, 0.069, 0.06);
    eye.position.set(s * 0.05, 0.193, 0.184);
    body.add(eye);
    eyes.push(eye);
    const shine = new THREE.Mesh(
      new THREE.SphereGeometry(0.009, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd7cf }),
    );
    shine.position.set(s * 0.062, 0.212, 0.212);
    body.add(shine);
  }
  for (const [dx, dz] of [
    [-0.022, 0.16],
    [0, 0.17],
    [0.022, 0.16],
  ]) {
    const o = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), dark);
    o.position.set(dx, 0.247, dz);
    body.add(o);
  }

  // Antennae
  const antMat = new THREE.MeshStandardMaterial({ color: 0x3a2415, roughness: 0.8 });
  for (const s of [-1, 1]) {
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0035, 0.1, 5), antMat);
    a.position.set(s * 0.031, 0.224, 0.208);
    a.rotation.set(-1.0, 0, s * 0.35);
    body.add(a);
    const club = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), antMat);
    club.scale.set(1, 1.6, 1);
    club.position.set(s * 0.058, 0.244, 0.262);
    body.add(club);
  }

  // Proboscis
  const proboscis = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.007, 0.07, 6), dark);
  proboscis.position.set(0, 0.136, 0.19);
  proboscis.rotation.x = 1.1;
  proboscis.scale.y = 0.4;
  body.add(proboscis);

  // Wings
  const wingMat = new THREE.MeshBasicMaterial({
    map: wingTexture(),
    color: new THREE.Color(wingColor),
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
    body.add(w);
    wings.push(w);
  }

  // Legs: 18 segments (3 per leg).
  const legs = new THREE.Group();
  body.add(legs);
  const legMat = new THREE.MeshStandardMaterial({
    color: style === 'green' ? 0x87995a : 0xc07a44,
    roughness: 0.7,
  });
  const legSegs = [];
  for (let i = 0; i < 18; i++) {
    const m = cyl(0.0088, 0.0072, 1, legMat, 6);
    m.castShadow = false;
    legs.add(m);
    legSegs.push(m);
  }

  // Brush rig, held by the front legs.
  const brushPivot = new THREE.Group();
  brushPivot.position.set(0, 0.205, 0.22);
  body.add(brushPivot);
  const brush = makeBrush({ color: brushColor, tipColor: brushTip });
  brushPivot.add(brush);

  // Artist accessories
  if (teacher || style === 'teacher') {
    const beretMat = new THREE.MeshStandardMaterial({ color: 0x3b2b28, roughness: 0.9 });
    const beret = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), beretMat);
    beret.scale.set(1.15, 0.55, 1.1);
    beret.position.set(0, 0.244, 0.14);
    beret.rotation.z = -0.16;
    body.add(beret);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.035, 5), beretMat);
    stem.position.set(0.02, 0.282, 0.14);
    stem.rotation.z = -0.5;
    body.add(stem);
    for (const s of [-1, 1]) {
      const lens = new THREE.Mesh(
        new THREE.TorusGeometry(0.036, 0.005, 4, 16),
        new THREE.MeshStandardMaterial({ color: 0xc9a84c, roughness: 0.4, metalness: 0.4 }),
      );
      lens.position.set(s * 0.058, 0.195, 0.235);
      lens.rotation.y = s * 0.18;
      body.add(lens);
    }
    const bow = new THREE.Mesh(
      new THREE.BoxGeometry(0.075, 0.035, 0.025),
      new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.7 }),
    );
    bow.position.set(0, 0.145, 0.1);
    body.add(bow);
  } else {
    // A tiny paint smudge on the cheek — every art student has one.
    const smudge = new THREE.Mesh(
      new THREE.SphereGeometry(0.015, 8, 6),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(accentColor), roughness: 0.8 }),
    );
    smudge.scale.set(1.4, 0.7, 0.4);
    smudge.position.set(0.066, 0.172, 0.2);
    body.add(smudge);
  }

  const api = {
    group: root,
    body,
    head,
    eyes,
    wings,
    legSegs,
    brushPivot,
    brush,
    brushTip: brush.userData.tip,
    state: {
      grip: 0.55,
      expression: 'idle',
      flying: false,
      painting: false,
      tool: 'round',
      speed: 0,
      wobble: 0,
      t: 0,
    },
    setGrip(q) {
      this.state.grip = Math.max(0, Math.min(1, q));
    },
    setExpression(name) {
      this.state.expression = name;
      this.state.wobble = name === 'nervous' ? 1 : 0;
    },
    setBrushColor(hex) {
      brush.userData.paintMat.color.set(hex);
    },
    setTool(tool) {
      this.state.tool = tool;
      const b = brush.userData.bristles;
      const p = brush.userData.paint;
      if (tool === 'fan') {
        b.scale.set(2.2, 0.8, 0.6);
        p.scale.set(1.9, 0.5, 1.2);
      } else if (tool === 'flat') {
        b.scale.set(1.8, 0.7, 0.9);
        p.scale.set(1.7, 0.55, 1.25);
      } else if (tool === 'knife') {
        b.scale.set(0.55, 1.35, 0.4);
        p.scale.set(0.8, 0.5, 2.2);
      } else if (tool === 'sponge') {
        b.scale.set(1.6, 1.5, 1.4);
        p.scale.set(1.4, 1.1, 1.2);
      } else {
        b.scale.set(1, 1, 1);
        p.scale.set(1, 0.8, 1.35);
      }
    },
    getBrushTipWorld(out = new THREE.Vector3()) {
      root.updateMatrixWorld(true);
      return brush.userData.tip.getWorldPosition(out);
    },
    update(t, dt = 1 / 60) {
      this.state.t += dt;
      const s = this.state;
      s.grip = s.grip == null ? 0.55 : s.grip;
      const quality = s.grip;
      const nervous = s.expression === 'nervous' ? 1 : 0;
      const joy = s.expression === 'joy' ? 1 : 0;
      const proud = s.expression === 'proud' ? 1 : 0;
      const flutterSpeed = s.flying ? 62 : 22;
      const flutterAmp = s.flying ? 0.22 : 0.06;
      const flutter = Math.sin(t * flutterSpeed) * flutterAmp;
      wings[0].rotation.z = 0.34 + flutter - joy * 0.25 + proud * 0.2;
      wings[1].rotation.z = -0.34 - flutter + joy * 0.25 - proud * 0.2;

      const bob = Math.sin(t * 2.8) * 0.004 + Math.sin(t * 5.6) * 0.002;
      const shake = nervous * Math.sin(t * 34) * 0.012 * (1.2 - quality);
      body.position.set(shake, bob + joy * Math.abs(Math.sin(t * 7)) * 0.018, 0);
      body.rotation.z = nervous * Math.sin(t * 23) * 0.035 * (1.2 - quality) - proud * 0.05;
      body.rotation.y = proud * Math.sin(t * 0.8) * 0.08;
      body.rotation.x = s.painting ? 0.1 : -0.03 + proud * 0.04;

      // Brush grip: steady hand → brush nearly level; beginner → droops and wobbles.
      const wobble = (1 - quality) * (Math.sin(t * 13.7) * 0.06 + Math.sin(t * 7.1) * 0.03);
      brushPivot.rotation.x = THREE.MathUtils.lerp(0.96, 0.18, quality) + wobble;
      brushPivot.rotation.z = (1 - quality) * Math.sin(t * 9.3) * 0.09;
      brushPivot.position.set(
        (1 - quality) * Math.sin(t * 8.1) * 0.014,
        0.205 + (1 - quality) * Math.cos(t * 6.2) * 0.01,
        0.22 - (1 - quality) * 0.03,
      );

      // Legs. Hips are fixed to the thorax, feet tuck under; the front pair
      // reaches toward the brush handle and visibly changes with grip quality.
      const hipY = 0.145;
      for (let i = 0; i < 6; i++) {
        const side = i < 3 ? -1 : 1;
        const idx = i % 3;
        const z = 0.085 - idx * 0.085;
        const hip = _a.set(side * 0.075, hipY, z);
        let footX = side * (0.18 + idx * 0.018);
        let footZ = z + (idx - 1) * 0.03;
        let footY = 0.0;
        if (idx === 0) {
          // front legs hold the brush
          footX = side * THREE.MathUtils.lerp(0.082, 0.045, quality);
          footZ = THREE.MathUtils.lerp(0.11, 0.235, quality);
          footY = THREE.MathUtils.lerp(0.06, 0.19, quality);
        }
        const knee = _b.set(
          hip.x + (footX - hip.x) * 0.55,
          hipY + 0.075 - idx * 0.015,
          hip.z + (footZ - hip.z) * 0.5,
        );
        const foot = _c.set(footX, footY, footZ);
        placeSeg(legSegs[i * 3], hip, knee);
        placeSeg(legSegs[i * 3 + 1], knee, foot);
        placeSeg(
          legSegs[i * 3 + 2],
          foot,
          _dir.set(footX + side * 0.016, footY - 0.012, footZ + 0.024),
        );
      }

      // Head/antennae twitch when nervous.
      const twitch = nervous * Math.sin(t * 17) * 0.12;
      head.rotation.y = nervous * Math.sin(t * 2.3) * 0.12;
      head.rotation.z = nervous * Math.sin(t * 3.1) * 0.04 + twitch * 0.02;
    },
  };

  root.userData.fly = api;
  api.setTool('round');
  return api;
}

export { placeSeg };
