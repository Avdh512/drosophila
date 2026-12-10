// flyfootball/src/viewer/flybody_hero.js — the actual TuragaLab/flybody mesh
// pack (Apache-2.0) assembled from the MJCF body hierarchy. The selected fly in
// follow / first-person view uses this detailed rig; the swarm keeps the cheap
// GLB. The 60+ DoF MuJoCo solver is not run in-browser; leg groups are animated
// with the six-leg tripod gait, and the same walk physics drives the body.

import * as THREE from '../../../flycore/vendor/three.module.min.js';

export class FlybodyHero {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.visible = false;
    this.root.name = 'flybody-hero';
    this.scene.add(this.root);
    this.inner = new THREE.Group();
    this.inner.rotation.y = -Math.PI / 2; // flybody head +X -> game forward +Z
    this.root.add(this.inner);
    this.loaded = false;
    this.legs = [];
    this.bodies = new Map();
  }

  async load() {
    if (this.loaded) return this;
    const [meta, bin, clip] = await Promise.all([
      fetch(new URL('../../assets/flybody-hero.json', import.meta.url)).then((r) => r.json()),
      fetch(new URL('../../assets/flybody-hero.bin', import.meta.url)).then((r) => r.arrayBuffer()),
      fetch(new URL('../../assets/flybody-walk-clip.json', import.meta.url)).then((r) => r.json()).catch(() => null),
    ]);
    this.clip = clip;
    this.clipIndex = new Map();
    if (clip?.bodies) clip.bodies.forEach((n, i) => this.clipIndex.set(n, i));
    const dv = new DataView(bin);
    if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'FFB1') {
      throw new Error('bad flybody hero binary');
    }
    const blobLen = dv.getUint32(4, true);
    const data = new Float32Array(bin, 8, blobLen / 4);
    const scale = meta.scale;
    // The raw flybody mesh pack is in a 0.1 mesh scale and the body hierarchy
    // spans ~0.1 of its authored units. Fit the whole rig to the game's 1.15 u
    // fly and shrink each mesh part to its real segment proportion.
    this.meshScale = 1;
    this.inner.scale.setScalar(2.37);
    this.inner.position.y = 0.247; // feet on the turf (MuJoCo bbox min y)

    for (const b of meta.bodies) {
      const g = new THREE.Group();
      g.name = b.name;
      g.position.fromArray(b.pos || [0, 0, 0]);
      const q = b.quat || [1, 0, 0, 0];
      g.quaternion.set(q[1], q[2], q[3], q[0]);
      g.userData.baseQuat = g.quaternion.clone();
      g.userData.axis = new THREE.Vector3(0, 1, 0);
      if (b.joints?.length) {
        const ax = b.joints[0].axis || [0, 1, 0];
        g.userData.axis.set(ax[0], ax[1], ax[2]).normalize();
      }
      this.bodies.set(b.name, g);
      const parent = b.parent ? this.bodies.get(b.parent) : null;
      // With a baked MuJoCo clip we keep every body as a sibling and write its
      // absolute flybody pose each frame; otherwise use the XML hierarchy.
      if (this.clip) this.inner.add(g);
      else (parent || this.inner).add(g);
    }

    for (const p of meta.parts) {
      const pos = data.subarray(p.offset / 4, p.offset / 4 + p.count * 3);
      if (!pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3));
      geo.computeVertexNormals();
      const color = new THREE.Color(p.color[0], p.color[1], p.color[2]);
      const mat = new THREE.MeshStandardMaterial({
        color, roughness: 0.55, metalness: 0.08,
        transparent: p.color.length > 3,
        opacity: p.color.length > 3 ? p.color[3] : 1,
        side: p.color.length > 3 ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: p.color.length <= 3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(this.meshScale);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      const body = this.bodies.get(p.body);
      if (body) body.add(mesh);
    }

    // tripod legs: T1/T3 left + T2 right swing together
    for (const b of meta.bodies) {
      const m = /^(coxa|femur|tibia|tarsus|claw)_(T[123])_(left|right)/.exec(b.name);
      if (!m) continue;
      const g = this.bodies.get(b.name);
      if (!g) continue;
      const phase = (m[2] === 'T2' ? (m[3] === 'left' ? Math.PI : 0) : (m[3] === 'left' ? 0 : Math.PI));
      const amp = m[1] === 'coxa' ? 0.18 : m[1] === 'femur' ? 0.32 : m[1] === 'tibia' ? 0.42 : 0.18;
      this.legs.push({ group: g, phase, amp, kind: m[1] });
    }

    // simple red compound-eye pair, anchored on the real head group
    const head = this.bodies.get('head');
    if (head) {
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0x8f1018, roughness: 0.3, metalness: 0.2, emissive: 0x2a0205, emissiveIntensity: 0.5 });
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), eyeMat);
        eye.position.set(0.02, sx * 0.032, 0.035);
        head.add(eye);
      }
    }
    this.loaded = true;
    return this;
  }

  setTransform(pos, yaw, pitch, roll, gait) {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.root.rotation.set(-pitch, yaw, roll, 'YXZ');
    if (this.clip) {
      const nf = this.clip.frames.length;
      const f = ((Math.floor((gait / (Math.PI * 2)) * nf) % nf) + nf) % nf;
      const frame = this.clip.frames[f];
      for (const [name, g] of this.bodies) {
        const bi = this.clipIndex.get(name);
        if (bi == null) continue;
        const o = bi * 7;
        g.position.set(frame[o], frame[o + 1], frame[o + 2]);
        g.quaternion.set(frame[o + 4], frame[o + 5], frame[o + 6], frame[o + 3]);
      }
      return;
    }
    for (const leg of this.legs) {
      const s = Math.sin(gait + leg.phase);
      const q = new THREE.Quaternion().setFromAxisAngle(leg.group.userData.axis, s * leg.amp);
      leg.group.quaternion.copy(leg.group.userData.baseQuat).multiply(q);
    }
  }

  setVisible(v) {
    this.root.visible = !!v;
  }
}
