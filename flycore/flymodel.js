// flycore/flymodel.js — the repo's Drosophila GLB, rendered with instancing.
//
// The GLB from fly-lab/projects/fly-academy/drosophila.glb has four meshes:
// exoskeleton, wing_left, wing_right, halteres (22,547 + 2,997 verts). We bake
// its node transforms, normalise it to a target body length, and draw every fly
// through a handful of InstancedMeshes. A cartoon fallback (the Flycademy rig)
// is built if the GLB cannot load, so the game still runs offline.
//
// The swarm uses a vertex-clustered copy of the SAME mesh (a few thousand tris);
// the followed fly gets the full 22k mesh. That keeps 100 flies affordable while
// preserving the repo's real model and its red compound eyes.

import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { clusterDecimate, mergePositions } from './decimate.js';

const UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _e2 = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _pivot = new THREE.Vector3();
const _rot = new THREE.Matrix4();
const _tmp = new THREE.Object3D();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

export const FLY_PALETTE = [
  '#e0705a', '#6f9fe0', '#d9bd7f', '#9dbb95',
  '#c78fe0', '#e0a95a', '#5ad0c0', '#e07fa8',
  '#8fb6ff', '#b0d060', '#e08a5a', '#7fd0a0',
];

function colorOf(i) {
  return new THREE.Color(FLY_PALETTE[i % FLY_PALETTE.length]);
}

/**
 * Bake the flyhunt look into the exoskeleton vertices: warm brown body, darker
 * thorax, deep red compound-eye lobes. Reused from the earlier flyhunt rig so
 * the same GLB reads as the same fly instead of a flat coloured ball.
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
    const onHead = x > 0.58 && x < 1.04 && y > 0.88 && y < 1.28;
    const eyeZone = onHead && side > 0.13 && side < 0.43;
    let c;
    if (eyeZone) {
      const t = Math.min(1, Math.max(0, (side - 0.13) / 0.18));
      c = eyeDark.clone().lerp(eye, t);
      const g = 0.55 + 0.45 * Math.sin(x * 90 + side * 70 + y * 50);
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

/**
 * Bake the GLB into normalised geometries facing +Z, centred on the origin.
 * Returns { body, wings:[l,r], halteres, bbox, wingPivots }.
 */
export function prepareFlyTemplate(gltf, targetLength = 1.0) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh && o.geometry) meshes.push(o);
  });
  if (!meshes.length) throw new Error('fly GLB has no meshes');

  const bbox = new THREE.Box3();
  for (const m of meshes) {
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    g.computeBoundingBox();
    bbox.union(g.boundingBox);
  }
  const size = new THREE.Vector3();
  bbox.getSize(size);
  const center = new THREE.Vector3();
  bbox.getCenter(center);
  const longest = Math.max(size.x, size.y, size.z);
  const scale = targetLength / Math.max(0.0001, longest);
  const rotate = size.x >= size.z; // body axis is X in this GLB

  const bake = (geometry, tint = false) => {
    const g = geometry.clone();
    if (tint) tintExoskeleton(g);
    g.translate(-center.x, -center.y, -center.z);
    if (rotate) g.rotateY(-Math.PI / 2);
    g.scale(scale, scale, scale);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  };
  // transform raw GLB coordinates into our normalised fly space
  const transform = new THREE.Matrix4()
    .makeScale(scale, scale, scale)
    .multiply(new THREE.Matrix4().makeRotationY(rotate ? -Math.PI / 2 : 0))
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));

  const byName = {};
  for (const m of meshes) byName[m.name] = m;

  const bodySrc =
    byName.exoskeleton || meshes.find((m) => /exo|body/i.test(m.name)) || meshes[0];
  const wingSrc = meshes.filter((m) => /wing/i.test(m.name));
  const haltereSrc = meshes.find((m) => /haltere/i.test(m.name)) || null;

  const body = bake(bodySrc.geometry, true);
  const wings = wingSrc.map((m) => bake(m.geometry));
  const halteres = haltereSrc ? bake(haltereSrc.geometry) : null;

  // Hinges: use the GLB's own wing root (as flyhunt does), then transform it
  // into the normalised fly space. The wing geometry itself stays untouched.
  const wingPivots = wingSrc.map((m) => {
    m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox;
    const isLeft = /left/i.test(m.name);
    const p = new THREE.Vector3(
      bb.max.x * 0.91,
      THREE.MathUtils.lerp(bb.min.y, bb.max.y, 0.62),
      isLeft ? bb.max.z * 0.92 : bb.min.z * 0.92,
    );
    return p.applyMatrix4(transform);
  });

  return {
    body,
    wings,
    halteres,
    scale,
    bbox: body.boundingBox.clone(),
    wingPivots,
    bodyCenter: new THREE.Vector3(
      (body.boundingBox.min.x + body.boundingBox.max.x) / 2,
      (body.boundingBox.min.y + body.boundingBox.max.y) / 2,
      (body.boundingBox.min.z + body.boundingBox.max.z) / 2,
    ),
  };
}

/** Cartoon fallback: three instanced ellipsoids + two wings, Flycademy style. */
function cartoonTemplate(targetLength = 1.0) {
  const s = targetLength / 1.0;
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xd98a4f, roughness: 0.58 });

  const bodyParts = [];
  const abdomen = new THREE.SphereGeometry(0.5, 18, 12);
  abdomen.scale(0.28 * s, 0.24 * s, 0.44 * s);
  abdomen.translate(0, 0, -0.3 * s);
  bodyParts.push(abdomen);
  const thorax = new THREE.SphereGeometry(0.5, 18, 12);
  thorax.scale(0.27 * s, 0.25 * s, 0.29 * s);
  thorax.translate(0, 0.02 * s, 0.04 * s);
  bodyParts.push(thorax);
  const head = new THREE.SphereGeometry(0.5, 16, 12);
  head.scale(0.19 * s, 0.18 * s, 0.18 * s);
  head.translate(0, 0.03 * s, 0.36 * s);
  bodyParts.push(head);

  const merged = mergeSimple(bodyParts);
  const wing = new THREE.CircleGeometry(0.42 * s, 12);
  wing.scale(1, 0.42, 1);
  wing.rotateX(-Math.PI / 2);
  wing.translate(0.22 * s, 0.14 * s, -0.05 * s);
  const wingR = wing.clone();
  wingR.scale(-1, 1, 1);

  return {
    body: merged,
    wings: [wing, wingR],
    halteres: null,
    scale: 1,
    bbox: merged.boundingBox,
    wingPivots: [new THREE.Vector3(0, 0.11, 0), new THREE.Vector3(0, 0.11, 0)],
    bodyCenter: new THREE.Vector3(),
    cartoon: true,
    bodyMat,
  };
}

/** Minimal merge for position/normal/index (no external dependency). */
function mergeSimple(geos) {
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vo * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, vo * 3);
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + vo;
      io += g.index.count;
    } else {
      for (let i = 0; i < g.attributes.position.count; i++) idx[io + i] = vo + i;
      io += g.attributes.position.count;
    }
    vo += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function eyePairGeometry(template) {
  const bb = template.body.boundingBox;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const r = Math.max(0.035, size.y * 0.13);
  const z = bb.max.z - size.z * 0.15;
  const y = (bb.min.y + bb.max.y) * 0.56;
  const x = size.x * 0.24;
  const geos = [];
  for (const s of [-1, 1]) {
    const g = new THREE.SphereGeometry(r, 8, 6);
    g.translate(s * x, y, z);
    geos.push(g);
  }
  return mergePositions(geos);
}

/** Build a mesh group containing the instanced fly parts + hero detail. */
function buildInstances(template, count) {
  const group = new THREE.Group();
  group.name = 'flies';

  const bodyGeo = template.cartoon ? template.body : clusterDecimate(template.body, 24);
  const wingGeos = template.cartoon ? template.wings : template.wings.map((g) => clusterDecimate(g, 14));

  const bodyMat = template.cartoon
    ? template.bodyMat
    : new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.55,
        metalness: 0.06,
        flatShading: false,
        emissive: new THREE.Color(0x120903),
        emissiveIntensity: 0.35,
      });
  const body = new THREE.InstancedMesh(bodyGeo, bodyMat, count);
  body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  body.castShadow = true;
  body.frustumCulled = false;
  body.name = 'fly-bodies';
  group.add(body);

  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xe2f2f4,
    roughness: 0.18,
    metalness: 0.18,
    emissive: new THREE.Color(0x2c424a),
    emissiveIntensity: 0.55,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wings = wingGeos.map((g, i) => {
    const m = new THREE.InstancedMesh(g, wingMat, count);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.name = `fly-wings-${i}`;
    group.add(m);
    return m;
  });

  let eyes = null;
  if (!template.cartoon) {
    eyes = new THREE.InstancedMesh(
      eyePairGeometry(template),
      new THREE.MeshStandardMaterial({
        color: 0x8f1018,
        roughness: 0.24,
        metalness: 0.28,
        emissive: 0x2a0205,
        emissiveIntensity: 0.45,
      }),
      count,
    );
    eyes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    eyes.frustumCulled = false;
    eyes.name = 'fly-eyes';
    group.add(eyes);
  }

  // colour halo, always drawn under the fly
  const ringGeo = new THREE.RingGeometry(0.11, 0.16, 16);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.4,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: 0xffffff,
  });
  const rings = new THREE.InstancedMesh(ringGeo, ringMat, count);
  rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rings.frustumCulled = false;
  rings.renderOrder = 2;
  rings.name = 'fly-rings';
  group.add(rings);

  for (let i = 0; i < count; i++) {
    const c = colorOf(i);
    body.setColorAt(i, c);
    rings.setColorAt(i, c);
  }
  if (body.instanceColor) body.instanceColor.needsUpdate = true;
  if (rings.instanceColor) rings.instanceColor.needsUpdate = true;

  // full-resolution hero fly for the followed individual
  let detail = null;
  if (!template.cartoon) {
    const g = new THREE.Group();
    g.visible = false;
    const dm = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0xffffff,
      roughness: 0.5,
      metalness: 0.1,
      emissive: new THREE.Color(0x1a0d05),
      emissiveIntensity: 0.65,
    });
    const bodyMesh = new THREE.Mesh(template.body, dm);
    bodyMesh.castShadow = true;
    g.add(bodyMesh);
    const dwings = template.wings.map((wg, i) => {
      const pivot = template.wingPivots[i] || new THREE.Vector3();
      const geo = wg.clone();
      geo.translate(-pivot.x, -pivot.y, -pivot.z);
      const mesh = new THREE.Mesh(geo, wingMat.clone());
      mesh.position.copy(pivot);
      g.add(mesh);
      return { mesh, sign: i === 0 ? 1 : -1 };
    });
    let dhalteres = null;
    if (template.halteres) {
      dhalteres = new THREE.Mesh(
        template.halteres,
        new THREE.MeshStandardMaterial({ color: 0x8a5b30, roughness: 0.7 }),
      );
      g.add(dhalteres);
    }
    group.add(g);
    detail = { group: g, bodyMesh, wings: dwings, halteres: dhalteres };
  }

  return { group, body, wings, eyes, rings, detail };
}

/**
 * Load the GLB once and return a FlyRenderer with setFly()/finish().
 * If loading fails it silently falls back to the cartoon rig.
 */
export async function createFlyRenderer({ url, count, targetLength, scene, onWarn }) {
  let template = null;
  try {
    const loader = new GLTFLoader();
    const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
    template = prepareFlyTemplate(gltf, targetLength);
  } catch (err) {
    if (onWarn) onWarn(`fly GLB unavailable (${err}); using cartoon fallback`);
    template = cartoonTemplate(targetLength);
  }
  const parts = buildInstances(template, count);
  scene.add(parts.group);
  return new FlyRenderer(parts, template, count);
}

export class FlyRenderer {
  constructor(parts, template, count) {
    this.parts = parts;
    this.template = template;
    this.count = count;
    this.visibleCount = count;
    this.selected = -1;
    this.hidden = new Set();
    this._m = new THREE.Matrix4();
    this._wing = new THREE.Matrix4();
    this._tmpM = new THREE.Matrix4();
  }

  setSelectedDetail(i) {
    this.selected = i;
    if (this.parts.detail && i < 0) this.parts.detail.group.visible = false;
  }

  setHidden(i, hidden) {
    if (hidden) this.hidden.add(i);
    else this.hidden.delete(i);
  }

  /**
   * @param {number} i
   * @param {{x:number,y:number,z:number}} pos
   * @param {number} yaw
   * @param {number} pitch
   * @param {number} roll
   * @param {number} wingPhase
   * @param {number} [scale]
   */
  setFly(i, pos, yaw, pitch, roll, wingPhase, scale = 1) {
    if (i < 0 || i >= this.count) return;
    _e.set(-pitch, yaw, roll, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(pos.x, pos.y, pos.z);
    const hidden = this.hidden.has(i);
    const vis = hidden ? 0 : scale;
    const flap = Math.sin(wingPhase) * 0.62 + Math.sin(wingPhase * 2.7) * 0.12;
    const hero = this.parts.detail && i === this.selected && !hidden && scale > 0.01;

    if (hero) {
      const d = this.parts.detail;
      d.group.visible = true;
      d.group.position.copy(_p);
      d.group.quaternion.copy(_q);
      d.group.scale.setScalar(scale);
      for (const w of d.wings) {
        w.mesh.quaternion.setFromAxisAngle(Z_AXIS, w.sign * flap * 0.85);
      }
      if (d.halteres) {
        d.halteres.rotation.x = Math.sin(wingPhase * 0.5) * 0.2;
        d.halteres.rotation.z = Math.cos(wingPhase * 0.5) * 0.1;
      }
      this.parts.body.setMatrixAt(i, _zero);
      for (const w of this.parts.wings) w.setMatrixAt(i, _zero);
      if (this.parts.eyes) this.parts.eyes.setMatrixAt(i, _zero);
    } else {
      if (this.parts.detail && i === this.selected) this.parts.detail.group.visible = false;
      _s.setScalar(vis);
      this._m.compose(_p, _q, _s);
      this.parts.body.setMatrixAt(i, this._m);
      if (this.parts.eyes) this.parts.eyes.setMatrixAt(i, this._m);
      for (let w = 0; w < this.parts.wings.length; w++) {
        const pivot = this.template.wingPivots[w] || _pivot.set(0, 0, 0);
        const sign = w === 0 ? 1 : -1;
        _rot.makeRotationZ(sign * flap * 0.85);
        this._tmpM.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
        this._wing.copy(_rot).multiply(this._tmpM);
        this._tmpM.makeTranslation(pivot.x, pivot.y, pivot.z);
        this._wing.premultiply(this._tmpM);
        this._wing.premultiply(this._m);
        this.parts.wings[w].setMatrixAt(i, this._wing);
      }
    }

    // halo ring sits just above the fly's back, scaled with the fly
    _tmp.position.set(pos.x, pos.y + 0.23 * scale, pos.z);
    _e2.set(0, yaw, 0);
    _tmp.quaternion.setFromEuler(_e2);
    _tmp.scale.setScalar(vis);
    _tmp.updateMatrix();
    this.parts.rings.setMatrixAt(i, _tmp.matrix);
  }

  hideFrom(startIndex) {
    for (let i = startIndex; i < this.count; i++) {
      this.parts.body.setMatrixAt(i, _zero);
      for (const w of this.parts.wings) w.setMatrixAt(i, _zero);
      if (this.parts.eyes) this.parts.eyes.setMatrixAt(i, _zero);
      this.parts.rings.setMatrixAt(i, _zero);
    }
  }

  finish() {
    this.parts.body.instanceMatrix.needsUpdate = true;
    for (const w of this.parts.wings) w.instanceMatrix.needsUpdate = true;
    if (this.parts.eyes) this.parts.eyes.instanceMatrix.needsUpdate = true;
    this.parts.rings.instanceMatrix.needsUpdate = true;
  }

  setColor(i, color) {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    this.parts.body.setColorAt(i, c);
    this.parts.rings.setColorAt(i, c);
    if (this.parts.body.instanceColor) this.parts.body.instanceColor.needsUpdate = true;
    if (this.parts.rings.instanceColor) this.parts.rings.instanceColor.needsUpdate = true;
  }
}
