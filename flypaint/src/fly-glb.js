// The painting fly uses the repo's realistic Drosophila GLB — the same asset
// and world size as the vision session (flyhunt): FLY.scale = 0.46,
// bodyLength ≈ 1.0. The GLB supplies the exoskeleton, wings and halteres; this
// wrapper adds the shared paintbrush rig, grip/expression animation and a tiny
// artist beret. If the GLB cannot load, it falls back to flycore's procedural
// fly so the classroom never dies.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { createFlyModel, makeBrush } from '../../flycore/fly-model.js';

export const FLY_GLB = {
  modelUrl: new URL('../assets/drosophila.glb', import.meta.url).href,
  scale: 0.46,
  bodyLength: 1.0,
};

function tintExoskeleton(geometry) {
  const pos = geometry.attributes.position;
  if (!pos) return;
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const body = new THREE.Color(0xc48345);
  const thorax = new THREE.Color(0xb3743d);
  const eye = new THREE.Color(0x8f1018);
  const eyeDark = new THREE.Color(0x5a070c);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const side = Math.abs(z);
    const onHead = x > 0.58 && x < 1.04 && y > 0.88 && y < 1.28;
    const eyeZone = onHead && side > 0.13 && side < 0.43;
    let c;
    if (eyeZone) {
      const t = Math.min(1, Math.max(0, (side - 0.13) / 0.18));
      c = eyeDark.clone().lerp(eye, t);
      const glint = 0.55 + 0.45 * Math.sin(x * 90 + side * 70 + y * 50);
      c.multiplyScalar(0.72 + glint * 0.28);
    } else if (y > 0.82 && x > 0.3 && x < 0.85 && side < 0.42) {
      c = thorax.clone().multiplyScalar(0.95 + 0.1 * Math.sin(x * 40 + y * 20));
    } else {
      c = body.clone().multiplyScalar(0.92 + 0.12 * Math.sin(x * 22 + y * 13 + z * 17));
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function buildCornea() {
  const group = new THREE.Group();
  const cornea = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 18),
    new THREE.MeshPhysicalMaterial({
      color: 0xffb8b8,
      transparent: true,
      opacity: 0.12,
      roughness: 0.04,
      metalness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    }),
  );
  cornea.scale.set(0.155, 0.208, 0.155);
  group.add(cornea);
  group.userData.cornea = cornea;
  return group;
}

function addBeret(body) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x3b2b28, roughness: 0.9 });
  const beret = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    mat,
  );
  beret.scale.set(1.2, 0.45, 1.1);
  beret.position.set(0.62, 1.36, 0);
  beret.rotation.z = -0.18;
  body.add(beret);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 5), mat);
  stem.position.set(0.72, 1.44, 0);
  stem.rotation.z = -0.45;
  body.add(stem);
}

export class GlbFly {
  constructor(gltf, opts = {}) {
    this.group = new THREE.Group();
    this.root = this.group;
    this.body = gltf.scene;
    this.body.rotation.y = -Math.PI / 2; // GLB nose +X → forward +Z
    this.group.add(this.body);
    this.group.scale.setScalar(opts.scale ?? FLY_GLB.scale);

    this.wings = [];
    this.eyes = [];
    this.state = {
      grip: 0.55,
      expression: 'idle',
      painting: false,
      flying: false,
      tool: 'round',
      speed: 0,
      t: 0,
    };
    this.flap = 0;
    this.landed = false;

    this.body.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = !/wing/i.test(o.name);
      o.receiveShadow = true;
      o.frustumCulled = false;
      const mat = o.material.clone();
      const isWing = /wing/i.test(o.name);
      if (isWing) {
        mat.map = null;
        mat.transparent = true;
        mat.opacity = 0.5;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        mat.color.set(0xe2f2f4);
        mat.roughness = 0.16;
        mat.metalness = 0.22;
        mat.emissive = new THREE.Color(0x3a5660);
        mat.emissiveIntensity = 0.7;
      } else {
        if (o.name === 'exoskeleton') {
          tintExoskeleton(o.geometry);
          mat.vertexColors = true;
          mat.color.set(0xffffff);
        } else {
          mat.color.set(0xc48345);
        }
        mat.roughness = 0.5;
        mat.metalness = 0.08;
        mat.emissive = new THREE.Color(0x1a0d05);
        mat.emissiveIntensity = 0.55;
      }
      o.material = mat;
    });

    // Wing hinges (same construction as the vision session).
    for (const name of ['wing_left', 'wing_right']) {
      const wing = this.body.getObjectByName(name);
      if (!wing) continue;
      wing.geometry.computeBoundingBox();
      const box = wing.geometry.boundingBox.clone();
      const isLeft = /left/i.test(name);
      const pivot = new THREE.Vector3(
        box.max.x * 0.91,
        THREE.MathUtils.lerp(box.min.y, box.max.y, 0.62),
        isLeft ? box.max.z * 0.92 : box.min.z * 0.92,
      );
      const hinge = new THREE.Group();
      hinge.name = `${name}_hinge`;
      hinge.position.copy(pivot);
      this.body.add(hinge);
      wing.position.sub(pivot);
      hinge.add(wing);
      this.wings.push({ hinge, wing, isLeft });
    }

    // Wet cornea over the baked red eye lobes.
    for (const side of [-1, 1]) {
      const eye = buildCornea();
      eye.position.set(0.785, 1.075, side * 0.225);
      eye.rotation.set(0.06, side * -0.32, side * 0.05);
      this.body.add(eye);
      this.eyes.push(eye);
    }

    // A camera/eye anchor at the head.
    this.head = new THREE.Object3D();
    this.head.position.set(0.92, 1.08, 0);
    this.body.add(this.head);

    // Shared brush rig. Coordinates are GLB-local; the whole root is scaled by
    // 0.46, so the brush reaches out in front of the head.
    this.brushPivot = new THREE.Group();
    this.brushPivot.position.set(0, 1.03, 0.55);
    this.brushPivot.scale.setScalar(1.5);
    this.group.add(this.brushPivot);
    this.brush = makeBrush({
      color: opts.brushColor || '#c9973f',
      tipColor: opts.brushTip || '#315a9a',
    });
    this.brushPivot.add(this.brush);
    this.brushTip = this.brush.userData.tip;

    // A tiny beret so this realistic fly is still unmistakably an art student.
    addBeret(this.body);

    this.root.userData.fly = this;
    this.setTool('round');
  }

  setGrip(q) {
    this.state.grip = Math.max(0, Math.min(1, q));
  }

  setExpression(name) {
    this.state.expression = name;
  }

  setBrushColor(hex) {
    this.brush.userData.paintMat.color.set(hex);
  }

  setTool(tool) {
    this.state.tool = tool;
    const b = this.brush.userData.bristles;
    const p = this.brush.userData.paint;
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
  }

  getBrushTipWorld(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.brushTip.getWorldPosition(out);
  }

  update(t, dt = 1 / 60) {
    this.state.t += dt;
    const s = this.state;
    const quality = s.grip;
    const nervous = s.expression === 'nervous' ? 1 : 0;
    const joy = s.expression === 'joy' ? 1 : 0;
    const proud = s.expression === 'proud' ? 1 : 0;
    const speed = s.flying ? 1 : 0;

    this.flap += dt * (14 + speed * 22);
    for (const w of this.wings) {
      const sgn = w.isLeft ? 1 : -1;
      const amp = s.landed ? 0.06 : 0.42 + speed * 0.12;
      w.hinge.rotation.x = sgn * Math.sin(this.flap) * amp;
      w.hinge.rotation.y = (w.isLeft ? -0.1 : 0.1) + Math.cos(this.flap) * 0.035;
      w.hinge.rotation.z = sgn * 0.04;
    }
    for (const e of this.eyes) {
      e.userData.cornea.material.opacity = 0.1 + Math.min(0.1, nervous * 0.06);
    }

    const bob = Math.sin(t * 2.6) * 0.025 + Math.sin(t * 5.1) * 0.01;
    const shake = nervous * Math.sin(t * 30) * 0.02 * (1.2 - quality);
    this.body.position.set(0, bob + joy * Math.abs(Math.sin(t * 7)) * 0.04, 0);
    this.body.rotation.z = shake + proud * 0.04;
    this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, s.painting ? 0.08 : 0, 0.1);
    this.body.rotation.y = -Math.PI / 2 + proud * Math.sin(t * 0.8) * 0.06;

    const wobble = (1 - quality) * (Math.sin(t * 13.7) * 0.1 + Math.sin(t * 7.1) * 0.05);
    this.brushPivot.rotation.x = THREE.MathUtils.lerp(0.85, 0.12, quality) + wobble;
    this.brushPivot.rotation.z = (1 - quality) * Math.sin(t * 9.3) * 0.12;
    this.brushPivot.position.set(
      (1 - quality) * Math.sin(t * 8.1) * 0.03,
      1.03 + (1 - quality) * Math.cos(t * 6.2) * 0.014,
      0.55 - (1 - quality) * 0.035,
    );
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
  }
}

export async function createGlbFly(opts = {}) {
  try {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(FLY_GLB.modelUrl);
    return new GlbFly(gltf, opts);
  } catch (err) {
    console.warn('[fly] GLB load failed — using the procedural flycore fallback.', err);
    const fallback = createFlyModel({
      scale: opts.fallbackScale || 1.25,
      bodyColor: opts.bodyColor || 0xd98a4f,
      accentColor: opts.accentColor || 0xe0705a,
      brushColor: opts.brushColor,
      brushTip: opts.brushTip,
    });
    fallback.isFallback = true;
    return fallback;
  }
}
