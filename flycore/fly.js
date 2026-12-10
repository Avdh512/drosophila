// flycore/fly.js — the detailed fly model used by the flyhunt session.
// Source: flyhunt/src/fly.js (same repo asset: drosophila.glb). The GLB has a
// realistic exoskeleton, separate wing_left/wing_right and halteres meshes.
// Size convention from that session: FLY.scale = 0.46 -> body length ~1.0.
//
// This module keeps the reusable parts: GLB loading, wing hinges, motion-blur
// ghosts, faceted compound eyes, halteres, eye anchors and a cartoon fallback.

import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';

export const FLY_DEFAULTS = Object.freeze({
  modelUrl: new URL('./assets/drosophila.glb', import.meta.url).href,
  scale: 0.46, // same as flyhunt/config.js
  bodyLength: 1.0,
  radius: 0.19,
  eyeFacets: 280, // optimized from 700 for six flies at 60 fps
});

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();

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

function buildCompoundEye(side, facets = FLY_DEFAULTS.eyeFacets) {
  const group = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 18),
    new THREE.MeshStandardMaterial({
      color: 0x4a070c, roughness: 0.26, metalness: 0.32,
      emissive: 0x240104, emissiveIntensity: 1.0,
    }),
  );
  dome.scale.set(0.2, 0.29, 0.2);
  group.add(dome);
  const facetMat = new THREE.MeshStandardMaterial({
    color: 0xa51620, roughness: 0.28, metalness: 0.2,
    emissive: 0x3c0409, emissiveIntensity: 0.9, side: THREE.DoubleSide,
  });
  const inst = new THREE.InstancedMesh(new THREE.CircleGeometry(0.0145, 6), facetMat, facets);
  inst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const z = new THREE.Vector3(0, 0, 1);
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let k = 0;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < facets * 4 && k < facets; i++) {
    const y = 1 - (i / (facets * 4 - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = golden * i;
    tmp.set(Math.cos(th) * r, y, Math.sin(th) * r);
    const outward = side * 0.56 + 0.3;
    if (tmp.x < -0.15 || tmp.x * 0.9 + tmp.z * side * 0.9 < outward) continue;
    n.copy(tmp).normalize();
    p.set(n.x * 0.2, n.y * 0.29, n.z * 0.2);
    q.setFromUnitVectors(z, n);
    m.compose(p, q, new THREE.Vector3(1, 1, 1));
    inst.setMatrixAt(k++, m);
  }
  inst.count = k;
  inst.instanceMatrix.needsUpdate = true;
  group.add(inst);
  const cornea = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 14),
    new THREE.MeshStandardMaterial({
      color: 0xff6e6e, transparent: true, opacity: 0.13,
      roughness: 0.04, metalness: 0.45, side: THREE.FrontSide, depthWrite: false,
    }),
  );
  cornea.scale.set(0.212, 0.302, 0.212);
  group.add(cornea);
  group.userData.facets = inst;
  group.userData.cornea = cornea;
  return group;
}

function makeAnchor(x, y, z) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  return o;
}

export class DetailedFly {
  constructor(gltfScene, opts = {}) {
    this.root = new THREE.Group();
    this.root.name = 'flyRoot';
    this.body = gltfScene;
    this.body.rotation.y = -Math.PI / 2; // GLB nose +X -> forward +Z
    this.root.add(this.body);
    this.scale = opts.scale ?? FLY_DEFAULTS.scale;
    this.root.scale.setScalar(this.scale);
    this.color = new THREE.Color(opts.color || 0xc48345);
    this.eyeFacets = opts.eyeFacets ?? FLY_DEFAULTS.eyeFacets;
    this.wings = [];
    this.wingGhosts = [];
    this.halteres = null;
    this.panic = 0;
    this.flap = 0;
    this.landed = false;
    this.selected = false;
    this._tint();
    this._rigWings();
    this._rigHalteres();
    this._addEyes();
    this._center();
  }

  _tint() {
    this.body.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = !/wing/i.test(o.name);
      o.receiveShadow = true;
      o.frustumCulled = false;
      const mat = o.material.clone();
      const isWing = /wing/i.test(o.name);
      if (isWing) {
        mat.map = wingTexture();
        mat.transparent = true;
        mat.opacity = 0.3;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        mat.color.set(0xd9eef3);
        mat.roughness = 0.18;
        mat.metalness = 0.18;
        mat.emissive = new THREE.Color(0x1a2c30);
        mat.emissiveIntensity = 0.7;
      } else {
        mat.color.copy(this.color);
        mat.roughness = 0.5;
        mat.metalness = 0.1;
        mat.emissive = new THREE.Color(0x1a0d05);
        mat.emissiveIntensity = 0.9;
      }
      o.material = mat;
    });
  }

  _rigWings() {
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
      this.wings.push({ hinge, wing, isLeft, baseY: wing.rotation.y });
      // one subtle ghost per wing (not two, saves fill rate)
      const ghost = wing.clone();
      ghost.material = wing.material.clone();
      ghost.material.opacity = 0.07;
      ghost.material.depthWrite = false;
      ghost.renderOrder = 2;
      const gh = new THREE.Group();
      gh.position.copy(pivot);
      ghost.position.sub(pivot);
      gh.add(ghost);
      this.body.add(gh);
      this.wingGhosts.push({ group: gh, off: 0.55, isLeft });
    }
  }

  _rigHalteres() {
    const halteres = this.body.getObjectByName('halteres');
    if (!halteres) return;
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

  _addEyes() {
    this.eyes = [];
    for (const side of [-1, 1]) {
      const eye = buildCompoundEye(side, this.eyeFacets);
      eye.position.set(0.8, 1.05, side * 0.285);
      eye.rotation.set(0.05, side * -0.28, 0);
      this.body.add(eye);
      this.eyes.push(eye);
    }
    this.eyeAnchors = {
      left: makeAnchor(0.94, 1.06, -0.31),
      right: makeAnchor(0.94, 1.06, 0.31),
    };
    this.body.add(this.eyeAnchors.left, this.eyeAnchors.right);
  }

  _center() {
    // Center the glTF body on the root so flight pos / perches / accessories
    // all share one origin.
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.body);
    const center = box.getCenter(new THREE.Vector3());
    // undo root scale: body is a child of root
    this.body.position.sub(center.divideScalar(this.scale));
  }

  setVisible(scene, visible = true) {
    if (!this.root.parent) scene.add(this.root);
    this.root.visible = visible;
  }

  setColor(color) {
    this.color.set(color);
    this.body.traverse((o) => {
      if (o.isMesh && !/wing|haltere/i.test(o.name) && o.material?.color) o.material.color.copy(this.color);
    });
  }

  setSelected(v) {
    this.selected = !!v;
  }

  setTransform(pos, yaw, pitch, roll, speed = 0, dt = 0.016, t = 0, landed = false) {
    this.root.position.copy(pos);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(-pitch, yaw, roll);
    this.root.scale.setScalar(this.scale * (this.selected ? 1.08 : 1));
    this.speed = speed;
    this.landed = landed;
    this.flapHz = 176 + Math.min(60, speed * 7) + (this.panic || 0) * 50;
    const flapAmp = landed ? 0.06 : 0.58 + Math.min(0.25, speed * 0.025);
    this.flap = t * 2 * Math.PI * 18;
    const s = Math.sin(this.flap);
    const c = Math.cos(this.flap);
    for (const w of this.wings) {
      const sgn = w.isLeft ? 1 : -1;
      w.hinge.rotation.x = sgn * (landed ? -0.18 : s * flapAmp);
      w.hinge.rotation.y = w.isLeft ? -0.1 - c * 0.04 : 0.1 + c * 0.04;
      w.hinge.rotation.z = sgn * 0.04;
    }
    for (const g of this.wingGhosts) {
      const sgn = g.isLeft ? 1 : -1;
      g.group.rotation.x = sgn * (g.off + s * 0.1);
      g.group.rotation.y = g.isLeft ? -0.1 : 0.1;
    }
    if (this.halteres) {
      this.halteres.rotation.x = Math.sin(this.flap * 0.5) * 0.22;
      this.halteres.rotation.z = Math.cos(this.flap * 0.5) * 0.12;
    }
    for (const e of this.eyes) {
      const glow = 0.75 + Math.min(0.8, (this.panic || 0) * 0.8);
      e.userData.cornea.material.opacity = 0.11 + Math.min(0.1, (this.panic || 0) * 0.1);
      e.userData.facets.material.emissiveIntensity = glow;
    }
  }

  get eyeWorld() {
    this.root.updateMatrixWorld(true);
    return {
      left: this.eyeAnchors.left.getWorldPosition(_p.clone()),
      right: this.eyeAnchors.right.getWorldPosition(_p.clone()),
      quat: this.root.getWorldQuaternion(_q),
    };
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh || o.isInstancedMesh) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
    this.root.removeFromParent();
  }
}

/** Load the GLB once, then clone it for each fly. */
export async function loadFlyTemplate(url = FLY_DEFAULTS.modelUrl) {
  const loader = new GLTFLoader();
  const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
  return gltf;
}

export function cloneFlyModel(template, opts = {}) {
  const scene = template.scene.clone(true);
  return new DetailedFly(scene, opts);
}

export function buildFallbackFly(opts = {}) {
  const root = new THREE.Group();
  root.name = 'fallbackFly';
  const scale = opts.scale ?? FLY_DEFAULTS.scale;
  const bodyMat = new THREE.MeshStandardMaterial({ color: opts.color || 0xc48345, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.8 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xa51620, roughness: 0.25, metalness: 0.3 });
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), bodyMat);
  abdomen.scale.set(0.22, 0.2, 0.34);
  abdomen.position.set(0, 0, -0.22);
  root.add(abdomen);
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), bodyMat);
  thorax.scale.set(0.23, 0.22, 0.26);
  thorax.position.set(0, 0.02, 0.02);
  root.add(thorax);
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bodyMat);
  head.scale.set(0.17, 0.16, 0.16);
  head.position.set(0, 0.04, 0.28);
  root.add(head);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), eyeMat);
    eye.scale.set(0.11, 0.13, 0.1);
    eye.position.set(s * 0.1, 0.06, 0.35);
    root.add(eye);
    const wing = new THREE.Mesh(
      new THREE.PlaneGeometry(0.4, 0.17),
      new THREE.MeshBasicMaterial({ color: 0xd9eef3, transparent: true, opacity: 0.28, side: THREE.DoubleSide }),
    );
    wing.position.set(s * 0.38, 0.12, -0.12);
    wing.rotation.x = -Math.PI / 2;
    root.add(wing);
  }
  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.12, 5), dark);
  spike.position.set(0, 0.02, 0.44);
  spike.rotation.x = Math.PI / 2;
  root.add(spike);
  root.scale.setScalar(scale * 2.0);
  return root;
}
