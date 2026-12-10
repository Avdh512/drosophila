// FLYHUNT — the big visitor.
// Every so often the kitchen door opens and a stylised person walks in, takes
// something off the counter and leaves. Different outfit / prop each visit.
// The fly should give them room.

import * as THREE from 'three';
import { ROOM } from '../config.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export class Visitor {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.active = false;
    this.event = null;
    this.timer = 7;
    this.state = 'idle';
    this.doorOpen = 0;
    this.walkPhase = 0;
    this.pickTimer = 0;
    this.walkIndex = 1;
    this.path = [];
    this.speed = 2.25;
    this.pos = V(16, 0, 8.5);
    this.variant = 0;
    this.swatEvent = null;
    this.swatCd = 0;
    this.swatAnim = 0;
    this.buildDoor();
    this.buildPerson();
    this.buildCounterProp();
  }

  buildDoor() {
    const g = new THREE.Group();
    this.scene.add(g);
    const dark = new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 0.78 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x6c5134, roughness: 0.55, metalness: 0.15 });
    // dark opening behind the door
    const opening = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 5.5),
      new THREE.MeshBasicMaterial({ color: 0x120f0b }),
    );
    opening.position.set(13.93, 2.75, 8.5);
    opening.rotation.y = -Math.PI / 2;
    g.add(opening);
    // frame
    const frameMat = trim;
    for (const z of [7.18, 9.82]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.9, 0.26), frameMat);
      side.position.set(13.78, 2.95, z);
      side.castShadow = true;
      g.add(side);
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 2.9), frameMat);
    top.position.set(13.78, 5.78, 8.5);
    g.add(top);
    // door panel on a hinge
    this.doorGroup = new THREE.Group();
    this.doorGroup.position.set(13.8, 0, 9.72);
    g.add(this.doorGroup);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.15, 5.2, 2.35), dark);
    panel.position.set(0, 2.6, -1.18);
    panel.castShadow = true;
    this.doorGroup.add(panel);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), new THREE.MeshStandardMaterial({ color: 0xc7a35c, metalness: 0.7, roughness: 0.25 }));
    knob.position.set(-0.1, 2.5, -2.15);
    this.doorGroup.add(knob);
    // warm light in the doorway
    const l = new THREE.PointLight(0xffd2a0, 0.8, 6, 2);
    l.position.set(13.5, 4.6, 8.5);
    g.add(l);
    this.doorLight = l;
  }

  buildPerson() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.scene.add(this.group);
    // feet on the floor: the whole body rig is lowered slightly
    this.rig = new THREE.Group();
    this.rig.position.y = -0.31;
    this.group.add(this.rig);

    this.skin = new THREE.MeshStandardMaterial({ color: 0xd8a47e, roughness: 0.65 });
    this.coat = new THREE.MeshStandardMaterial({ color: 0x53705e, roughness: 0.8 });
    this.apron = new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.8 });
    this.pants = new THREE.MeshStandardMaterial({ color: 0x3a3f4b, roughness: 0.9 });
    this.shoe = new THREE.MeshStandardMaterial({ color: 0x24201b, roughness: 0.7 });
    this.hair = new THREE.MeshStandardMaterial({ color: 0x4a3323, roughness: 0.8 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.78, 1.0, 8, 16), this.coat);
    torso.position.set(0, 3.12, 0);
    torso.scale.set(1.0, 1.05, 0.62);
    torso.castShadow = true;
    this.rig.add(torso);

    this.apronMesh = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.75, 0.1), this.apron);
    this.apronMesh.position.set(0, 2.95, 0.47);
    this.apronMesh.castShadow = true;
    this.rig.add(this.apronMesh);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.24, 8), this.skin);
    neck.position.set(0, 4.35, 0);
    this.rig.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 16), this.skin);
    head.scale.set(0.92, 1.05, 0.9);
    head.position.set(0, 5.06, 0);
    head.castShadow = true;
    this.rig.add(head);
    this.head = head;

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.57, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), this.hair);
    hair.position.set(0, 5.18, -0.02);
    hair.rotation.x = -0.15;
    this.rig.add(hair);
    this.hairMesh = hair;

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: 0x241a12 }));
      eye.position.set(side * 0.18, 5.12, 0.48);
      this.rig.add(eye);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.18, 6), this.skin);
    nose.position.set(0, 5.02, 0.53);
    nose.rotation.x = Math.PI / 2;
    this.rig.add(nose);

    // chef hat / cap (one variant)
    this.hat = new THREE.Group();
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.24, 14), new THREE.MeshStandardMaterial({ color: 0xf8f4ea, roughness: 0.8 }));
    band.position.set(0, 5.55, 0);
    this.hat.add(band);
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.48, 14, 10), new THREE.MeshStandardMaterial({ color: 0xfffdf7, roughness: 0.9 }));
    puff.scale.set(1.1, 0.8, 1.05);
    puff.position.set(0, 5.82, 0);
    this.hat.add(puff);
    this.rig.add(this.hat);

    // arms: pivot at the shoulder
    this.arms = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.98, 4.05, 0);
      this.rig.add(pivot);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.75, 4, 8), this.coat);
      upper.position.y = -0.48;
      upper.castShadow = true;
      pivot.add(upper);
      const lowerPivot = new THREE.Group();
      lowerPivot.position.y = -1.02;
      pivot.add(lowerPivot);
      const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.62, 4, 8), this.skin);
      lower.position.y = -0.42;
      lowerPivot.add(lower);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 8), this.skin);
      hand.position.y = -0.82;
      lowerPivot.add(hand);
      this.arms.push({ pivot, lowerPivot, side, hand });
    }

    // legs: pivot at the hip
    this.legs = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.42, 2.05, 0);
      this.rig.add(pivot);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.3, 4, 8), this.pants);
      leg.position.y = -0.78;
      leg.castShadow = true;
      pivot.add(leg);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.62), this.shoe);
      shoe.position.set(0, -1.62, 0.16);
      pivot.add(shoe);
      this.legs.push({ pivot, side });
    }

    // carried prop
    this.carry = new THREE.Group();
    this.carry.visible = false;
    this.rig.add(this.carry);
  }

  buildCounterProp() {
    const g = new THREE.Group();
    g.position.set(9.5, 3.28, -11.82);
    this.scene.add(g);
    this.counterProp = g;
    this.propKind = 'jar';
    this.setPropKind('jar');
  }

  makePropMesh(kind) {
    const m = new THREE.MeshStandardMaterial({
      color: kind === 'apple' ? 0xd95b4b : kind === 'bread' ? 0xd7aa70 : kind === 'cup' ? 0xe7e0cc : 0x6f8f7a,
      roughness: 0.55,
      metalness: kind === 'jar' ? 0.1 : 0.02,
    });
    let mesh;
    if (kind === 'apple') mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), m);
    else if (kind === 'bread') mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.55, 4, 8), m);
    else if (kind === 'cup') mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.42, 12), m);
    else mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.55, 10), m);
    mesh.castShadow = true;
    return mesh;
  }

  setPropKind(kind) {
    if (!this.counterProp) return;
    this.propKind = kind;
    this.counterProp.clear();
    this.counterProp.add(this.makePropMesh(kind));
    this.carry.clear();
    this.carry.add(this.makePropMesh(kind));
    this.carry.visible = false;
  }

  chooseVariant() {
    const v = Math.floor(Math.random() * 3);
    this.variant = v;
    this.coat.color.setHex([0x53705e, 0x5a4b63, 0x445f6b][v]);
    this.apron.visible = v === 0;
    this.apronMesh.visible = v === 0;
    this.hat.visible = v === 0;
    this.hairMesh.visible = v !== 0;
    if (v === 1) {
      // scarf
      this.coat.color.setHex(0x7b4d45);
    }
    this.setPropKind(['jar', 'apple', 'bread', 'cup'][Math.floor(Math.random() * 4)]);
  }

  startVisit() {
    if (this.active) return;
    this.chooseVariant();
    this.active = true;
    this.state = 'walk';
    this.walkIndex = 1;
    this.doorOpen = 0;
    this.group.visible = false;
    this.carry.visible = false;
    this.counterProp.visible = true;
    this.pos.set(15.4, 0, 8.5);
    this.group.position.copy(this.pos);
    this.group.rotation.y = -Math.PI / 2;
    // path: outside → door → mid room → counter
    this.path = [V(15.4, 0, 8.5), V(12.6, 0, 8.5), V(11.2, 0, 2.2), V(9.6, 0, -8.6), V(9.6, 0, -10.55)];
    this.event = 'a visitor comes in through the door';
  }

  update(dt, t, flyPos) {
    const targetDoor = this.state === 'idle' ? 0 : 1;
    this.doorOpen += (targetDoor - this.doorOpen) * Math.min(1, dt * 2.4);
    this.doorGroup.rotation.y = -this.doorOpen * 1.25;
    this.doorLight.intensity = 0.4 + this.doorOpen * 0.9;
    this.swatCd = Math.max(0, this.swatCd - dt);
    this.swatAnim = Math.max(0, this.swatAnim - dt);

    // the visitor swats at the fly if it flies into their personal space.
    // Use a vertical capsule, not the distance to the feet.
    const hd = Math.hypot(flyPos.x - this.pos.x, flyPos.z - this.pos.z);
    if (this.active && this.swatCd <= 0 && hd < 1.32 && flyPos.y < 5.8) {
      this.swatCd = 2.6;
      this.swatAnim = 0.42;
      this.swatEvent = {
        kind: 'visitor',
        damage: 20,
        knock: 10,
        dir: flyPos.clone().sub(this.pos).setY(0.35).normalize(),
        toast: 'the visitor swats the fly!',
      };
    }

    if (this.state === 'idle') {
      this.timer -= dt;
      if (this.timer <= 0) this.startVisit();
      return;
    }
    if (this.state === 'pick') {
      this.pickTimer += dt;
      this.pickArm(dt);
      if (this.pickTimer > 0.55 && !this.carry.visible) {
        this.carry.visible = true;
        this.counterProp.visible = false;
        this.event = `the visitor takes the ${this.propKind}`;
      }
      if (this.pickTimer > 1.35) {
        this.state = 'walk';
        this.walkIndex = 1;
        this.path = [V(9.6, 0, -10.55), V(9.6, 0, -8.6), V(11.2, 0, 2.2), V(12.6, 0, 8.5), V(15.4, 0, 8.5)];
        this.carry.visible = true;
      }
      return;
    }

    // walking
    const target = this.path[this.walkIndex];
    if (!target) {
      this.finishVisit();
      return;
    }
    const d = target.clone().sub(this.pos);
    d.y = 0;
    const dist = d.length();
    if (dist < 0.12) {
      this.walkIndex++;
      if (this.walkIndex >= this.path.length) {
        if (this.path.length <= 1) this.finishVisit();
        else {
          // reached the counter: pick
          this.state = 'pick';
          this.pickTimer = 0;
        }
      }
      return;
    }
    const step = Math.min(dist, this.speed * dt);
    this.pos.addScaledVector(d.normalize(), step);
    this.group.position.copy(this.pos);
    // stay hidden until the body is actually through the door opening, so it
    // never looks like a person walking through / up the wall
    this.group.visible = this.pos.x < 13.45;
    this.group.rotation.y = Math.atan2(d.x, d.z);
    this.walkPhase += dt * 8.5;
    this.animateWalk();
    if (this.carry.visible) this.updateCarry();
  }

  updateCarry() {
    const hand = this.arms[1].hand;
    const p = hand.getWorldPosition(new THREE.Vector3());
    this.rig.worldToLocal(p);
    this.carry.position.copy(p);
    this.carry.position.y += 0.12;
  }

  pickArm(dt) {
    const r = this.arms[1];
    r.pivot.rotation.x = THREE.MathUtils.lerp(r.pivot.rotation.x, -1.15, Math.min(1, dt * 8));
    r.lowerPivot.rotation.x = THREE.MathUtils.lerp(r.lowerPivot.rotation.x, -0.55, Math.min(1, dt * 8));
    // move the prop into the hand
    this.updateCarry();
  }

  animateWalk() {
    const s = Math.sin(this.walkPhase);
    for (const l of this.legs) {
      l.pivot.rotation.x = s * 0.55 * l.side;
    }
    for (const a of this.arms) {
      const swing = -s * 0.45 * a.side;
      a.pivot.rotation.x = swing;
      a.lowerPivot.rotation.x = Math.max(0, Math.sin(this.walkPhase + 0.8)) * 0.25;
    }
    if (this.swatAnim > 0) {
      // right arm swings across the body
      const p = 1 - this.swatAnim / 0.42;
      this.arms[1].pivot.rotation.x = -1.8 * Math.sin(p * Math.PI);
      this.arms[1].pivot.rotation.z = -0.6 * Math.sin(p * Math.PI);
    }
  }

  finishVisit() {
    this.active = false;
    this.state = 'idle';
    this.group.visible = false;
    this.carry.visible = false;
    this.counterProp.visible = true;
    this.timer = 24 + Math.random() * 22;
    this.event = 'the visitor leaves through the door';
  }

  reset() {
    this.active = false;
    this.state = 'idle';
    this.group.visible = false;
    this.timer = 8 + Math.random() * 8;
    this.doorOpen = 0;
    this.swatCd = 0;
    this.swatAnim = 0;
    this.swatEvent = null;
    this.counterProp.visible = true;
    this.carry.visible = false;
  }
}
