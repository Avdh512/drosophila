// FLYHUNT — high-definition CC0 room props from Poly Haven.
// The room itself is procedural; these real scanned/artist models add the
// close-up detail (wood grain, fabric, leaves) that the fly and eye cameras see.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';

const PROPS = [
  { asset: 'round_wooden_table_02', pos: [3.2, 0, 3.4], targetH: 2.55, rot: 0.35, ground: 0, collider: 'table' },
  { asset: 'dining_chair_02', pos: [5.9, 0, 3.6], targetH: 2.75, rot: -0.9, ground: 0 },
  { asset: 'potted_plant_02', pos: [-12.1, 0, 9.6], targetH: 4.4, rot: 0.5, ground: 0 },
  { asset: 'wooden_bowl_01', pos: [0, 2.88, -11.9], targetH: 0.52, rot: 0.2, ground: 2.88 },
  { asset: 'wine_bottles_01', pos: [8.4, 2.88, -11.9], targetH: 1.75, rot: 0.3, ground: 2.88 },
  { asset: 'carved_wooden_plate', pos: [3.2, 2.55, 3.4], targetH: 0.12, rot: 0.4, ground: 2.55 },
];

function urlFor(asset, file) {
  return new URL(`../assets/props/${asset}/${file}`, import.meta.url).href;
}

export class Props {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.loaded = [];
    this.loader = new GLTFLoader();
    this.tableTop = 2.55;
  }

  async loadAll() {
    for (const def of PROPS) {
      try {
        const gltf = await this.loader.loadAsync(urlFor(def.asset, `${def.asset}_1k.gltf`));
        this.place(gltf.scene, def);
      } catch (err) {
        console.warn('prop failed', def.asset, err);
      }
    }
    this.addBowlBerries();
  }

  place(root, def) {
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const scale = size.y > 1e-4 ? def.targetH / size.y : 1;
    root.scale.setScalar(scale);
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(root);
    const c = box2.getCenter(new THREE.Vector3());
    root.position.set(
      def.pos[0] - c.x,
      def.ground - box2.min.y,
      def.pos[2] - c.z,
    );
    root.rotation.y = def.rot || 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = true;
    });
    this.scene.add(root);
    this.loaded.push({ def, root, box: new THREE.Box3().setFromObject(root) });
    if (def.asset === 'round_wooden_table_02') this.tableTop = def.ground + def.targetH;
    if (def.collider === 'table') {
      this.world.props.push({ c: new THREE.Vector3(def.pos[0], def.targetH / 2, def.pos[2]), h: new THREE.Vector3(1.45, def.targetH / 2, 1.45) });
    }
  }

  addBowlBerries() {
    const bowl = this.loaded.find((p) => p.def.asset === 'wooden_bowl_01');
    if (!bowl) return;
    const g = new THREE.Group();
    const colors = [0x6b2442, 0x3f5530, 0x243b58, 0x7a4a2a, 0x5c3a5e];
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.34;
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.085 + Math.random() * 0.04, 10, 8),
        new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.45 }),
      );
      m.position.set(Math.cos(a) * r, 0.16 + Math.random() * 0.05, Math.sin(a) * r);
      m.castShadow = true;
      g.add(m);
    }
    g.position.set(0, 3.36, -11.9);
    this.scene.add(g);
    this.berries = g;
  }
}
