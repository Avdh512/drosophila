// FLYHUNT — the fly.
// Reuses the repo's realistic Drosophila GLB (exoskeleton + wing_left + wing_right
// + halteres), adds hinge pivots, wing-blur ghosts, faceted compound eyes and
// eye anchor objects for the two eye cameras.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { FLY } from '../config.js';

const UP = new THREE.Vector3(0, 1, 0);

function wingTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 512);
  g.beginPath();
  g.moveTo(128, 12);
  g.bezierCurveTo(238, 96, 232, 392, 128, 498);
  g.bezierCurveTo(24, 392, 18, 96, 128, 12);
  g.closePath();
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, 'rgba(240,248,255,0.34)');
  grd.addColorStop(1, 'rgba(190,220,235,0.10)');
  g.fillStyle = grd;
  g.fill();
  g.strokeStyle = 'rgba(230,245,255,0.55)';
  g.lineWidth = 2.5;
  g.stroke();
  g.lineWidth = 1.2;
  g.strokeStyle = 'rgba(220,240,255,0.35)';
  for (let i = 0; i < 10; i++) {
    const x = 18 + i * 24;
    g.beginPath();
    g.moveTo(128, 496);
    g.quadraticCurveTo(128 + (x - 128) * 0.5, 280, x, 28 + Math.abs(i - 4.5) * 10);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

let _eyeTex = null;

/**
 * A 700-ommatidia compound-eye texture. This replaces ~700 instanced facet
 * meshes per eye with a single texture lookup: same look, ~1/10 the draw cost.
 */
function eyeFacetTexture() {
  if (_eyeTex) return _eyeTex;
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#2a0306';
  g.fillRect(0, 0, W, H);
  const R = 7.6;
  const dx = R * 1.5;
  const dy = R * Math.sqrt(3);
  let count = 0;
  for (let row = -1; row < H / dy + 1; row++) {
    for (let col = -1; col < W / dx + 1; col++) {
      const cx = col * dx + (row % 2 ? dx * 0.5 : 0);
      const cy = row * dy;
      const v = 0.55 + 0.45 * Math.random();
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + (i / 6) * Math.PI * 2;
        const x = cx + Math.cos(a) * R * 0.93;
        const y = cy + Math.sin(a) * R * 0.93;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.fillStyle = `rgba(${Math.round(120 + v * 95)},${Math.round(10 + v * 22)},${Math.round(16 + v * 22)},1)`;
      g.fill();
      g.strokeStyle = 'rgba(38,2,5,0.95)';
      g.lineWidth = 1.4;
      g.stroke();
      // a tiny specular glint on a few lenses
      if (Math.random() < 0.08) {
        g.beginPath();
        g.arc(cx - R * 0.22, cy - R * 0.22, R * 0.22, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255,190,190,0.55)';
        g.fill();
      }
      count++;
      if (count > 900) break;
    }
    if (count > 900) break;
  }
  // radial darkening at the rim
  const grd = g.createRadialGradient(W / 2, H / 2, H * 0.18, W / 2, H / 2, H * 0.72);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(0.8, 'rgba(18,0,2,0.25)');
  grd.addColorStop(1, 'rgba(12,0,2,0.75)');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  _eyeTex = t;
  return t;
}

function buildCompoundEye(side) {
  // The red eye colour is baked into the actual GLB head vertices (see
  // tintExoskeleton). This group only adds a wet, glossy cornea so the eye
  // reads as a lens without looking like a red ball stuck on the head.
  const group = new THREE.Group();
  const cornea = new THREE.Mesh(
    new THREE.SphereGeometry(1, 26, 20),
    new THREE.MeshPhysicalMaterial({
      color: 0xffb8b8,
      transparent: true,
      opacity: 0.13,
      roughness: 0.04,
      metalness: 0.35,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      side: THREE.FrontSide,
      depthWrite: false,
    }),
  );
  cornea.scale.set(0.155, 0.208, 0.155);
  group.add(cornea);
  group.userData.cornea = cornea;
  return group;
}

/**
 * Bake body + red compound-eye colours into the exoskeleton vertices. The
 * head is at +X; the eyes are the side lobes around x 0.65–0.95, |z| > 0.13.
 */
function tintExoskeleton(geometry) {
  const pos = geometry.attributes.position;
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
    // eye lobes: forward half of the head, on both sides, above the mouth
    const onHead = x > 0.58 && x < 1.04 && y > 0.88 && y < 1.28;
    const eyeZone = onHead && side > 0.13 && side < 0.43;
    let c;
    if (eyeZone) {
      const t = Math.min(1, Math.max(0, (side - 0.13) / 0.18));
      c = eyeDark.clone().lerp(eye, t);
      // tiny facet glints
      const g = 0.55 + 0.45 * Math.sin(x * 90 + Math.abs(z) * 70 + y * 50);
      c.multiplyScalar(0.72 + g * 0.28);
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

function makeEyeAnchor(x, y, z) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  return o;
}

export class FlyModel {
  constructor(gltf) {
    this.root = new THREE.Group();
    this.root.name = 'flyRoot';
    this.body = gltf.scene;
    this.body.rotation.y = -Math.PI / 2; // GLB nose is +X → our forward is +Z
    this.root.add(this.body);
    this.root.scale.setScalar(FLY.scale);
    this.root.traverse((o) => o.layers.set(1));

    this.wings = [];
    this.halteres = null;
    this.panic = 0;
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
        // The GLB wing already carries its own membrane geometry. A canvas map
        // here used to multiply the whole membrane away; keep the geometry and
        // make the membrane readable with a soft iridescent material instead.
        mat.map = null;
        mat.transparent = true;
        mat.opacity = 0.52;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        mat.color.set(0xe2f2f4);
        mat.roughness = 0.16;
        mat.metalness = 0.22;
        mat.emissive = new THREE.Color(0x3a5660);
        mat.emissiveIntensity = 0.85;
      } else {
        if (o.name === 'exoskeleton') {
          tintExoskeleton(o.geometry);
          mat.vertexColors = true;
          mat.color.set(0xffffff);
        } else {
          mat.color.set(0xc48345);
        }
        mat.roughness = 0.5;
        mat.metalness = 0.1;
        mat.emissive = new THREE.Color(0x1a0d05);
        mat.emissiveIntensity = 0.9;
      }
      o.material = mat;
    });

    // Wing hinge groups: rotate around the body-forward (X) axis.
    for (const name of ['wing_left', 'wing_right']) {
      const wing = this.body.getObjectByName(name);
      if (!wing) continue;
      // The GLB stores wing geometry with an identity node transform, so the
      // geometry box is already in body-local coordinates — unlike
      // setFromObject(), which would include the body's −90° yaw.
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
      this.wings.push({ hinge, wing, isLeft, baseY: wing.rotation.y });

      // vein / edge highlight so the membrane reads at chase distance
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(wing.geometry, 28),
        new THREE.LineBasicMaterial({
          color: 0xeaf8ff,
          transparent: true,
          opacity: 0.18,
          depthWrite: false,
        }),
      );
      edges.scale.setScalar(1.002);
      wing.add(edges);

    }

    const halteres = this.body.getObjectByName('halteres');
    if (halteres) {
      this.halteres = halteres;
      halteres.geometry.computeBoundingBox();
      const box = halteres.geometry.boundingBox.clone();
      const c = box.getCenter(new THREE.Vector3());
      halteres.position.sub(c);
      const g = new THREE.Group();
      g.position.copy(c);
      this.body.add(g);
      g.add(halteres);
      this.halteres = g;
    }

    // The red compound eyes are baked into the head vertices. A separate
    // transparent cornea used to float in front of the eye and read as a third
    // wing from some angles, so there is no extra eye sphere in this build.
    this.eyes = [];

    // Camera anchors at the eye surface, looking forward.
    this.eyeAnchors = {
      left: makeEyeAnchor(0.92, 1.08, -0.24),
      right: makeEyeAnchor(0.92, 1.08, 0.24),
    };
    this.body.add(this.eyeAnchors.left, this.eyeAnchors.right);

    // A tiny warm rim light travelling with the fly so the model reads in the
    // dark kitchen. Low intensity, no shadows.
    // A small forward headlight: it makes the compound-eye view readable in
    // the dim kitchen without lifting the whole room like a studio light.
    this.rim = new THREE.PointLight(0xffd2a0, 2.4, 8, 2);
    this.rim.position.set(0, 0.35, 0.55);
    this.root.add(this.rim);

    this.root.traverse((o) => {
      if (o.isMesh) o.layers.set(1);
    });
    this.eyeAnchors.left.layers.set(1);
    this.eyeAnchors.right.layers.set(1);
  }

  static async load(scene) {
    const loader = new GLTFLoader();
    const url = new URL('../assets/drosophila.glb', import.meta.url).href;
    const gltf = await loader.loadAsync(url);
    const model = new FlyModel(gltf);
    model.setVisible(scene, true);
    return model;
  }

  setVisible(scene, visible) {
    if (!this.root.parent) scene.add(this.root);
    this.root.visible = visible;
  }

  setTransform(pos, yaw, pitch, roll, speed, dt, t) {
    this.root.position.copy(pos);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(-pitch, yaw, roll);
    this.speed = speed;
    this.flapHz = 176 + Math.min(60, speed * 7) + (this.panic || 0) * 50;
    const flapAmp = this.landed ? 0.06 : 0.58 + Math.min(0.25, speed * 0.025);
    this.flap = t * 2.0 * Math.PI * 12.5; // visual alias of the 180 Hz beat
    const s = Math.sin(this.flap);
    const c = Math.cos(this.flap);
    for (const w of this.wings) {
      const sgn = w.isLeft ? 1 : -1;
      w.hinge.rotation.x = sgn * (this.landed ? -0.18 : s * flapAmp);
      w.hinge.rotation.y = w.isLeft ? -0.10 - c * 0.04 : 0.10 + c * 0.04;
      w.hinge.rotation.z = sgn * 0.04;
    }
    if (this.halteres) {
      this.halteres.rotation.x = Math.sin(this.flap * 0.5) * 0.22;
      this.halteres.rotation.z = Math.cos(this.flap * 0.5) * 0.12;
    }
    // no separate eye meshes to animate; the head colour is the eye
  }

  get eyeWorld() {
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    this.root.updateMatrixWorld(true);
    return {
      left: this.eyeAnchors.left.getWorldPosition(p.clone()),
      right: this.eyeAnchors.right.getWorldPosition(p.clone()),
      quat: this.root.getWorldQuaternion(q),
    };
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

// A small fallback if the GLB cannot be fetched (file:// without server, or a
// corrupt copy). Keeps the app alive with the repo's primitive silhouette.
export function buildFallbackFly() {
  const root = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: 0xc48345, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.8 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xa51620, roughness: 0.25, metalness: 0.3 });
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), body);
  abdomen.scale.set(0.20, 0.18, 0.30);
  abdomen.position.set(0, 0, -0.18);
  root.add(abdomen);
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), body);
  thorax.scale.set(0.21, 0.20, 0.24);
  thorax.position.set(0, 0.02, 0.02);
  root.add(thorax);
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), body);
  head.scale.set(0.16, 0.15, 0.15);
  head.position.set(0, 0.04, 0.24);
  root.add(head);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), eyeMat);
    eye.scale.set(0.11, 0.13, 0.10);
    eye.position.set(0, 0.06, 0.31);
    eye.position.x = s * 0.10;
    root.add(eye);
    const wing = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.16),
      new THREE.MeshBasicMaterial({ color: 0xd9eef3, transparent: true, opacity: 0.28, side: THREE.DoubleSide }),
    );
    wing.position.set(s * 0.36, 0.12, -0.10);
    wing.rotation.x = -Math.PI / 2;
    root.add(wing);
  }
  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.12, 5), dark);
  spike.position.set(0, 0.02, 0.40);
  spike.rotation.x = Math.PI / 2;
  root.add(spike);
  root.scale.setScalar(FLY.scale * 2.0);
  root.traverse((o) => o.layers.set(1));
  return root;
}
