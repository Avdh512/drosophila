// flycore/camera.js — reusable camera rigs: follow, free-fly, top-down cutaway
// and first-person. The game feeds it a "focus" object with pos/yaw/pitch.

import * as THREE from './vendor/three.module.min.js';
import { clamp, damp, wrapPi } from './math.js';

const _v = new THREE.Vector3();
const _look = new THREE.Vector3();

export class CameraRig {
  constructor(camera, dom, opts = {}) {
    this.camera = camera;
    this.dom = dom;
    this.mode = opts.mode || 'follow';
    this.distance = opts.distance || 3.2;
    this.minDist = opts.minDist || 0.5;
    this.maxDist = opts.maxDist || 18;
    this.orbitYaw = 0;
    this.orbitPitch = 0.38;
    this.followYaw = 0;
    this.collide = opts.collide || null;
    this.freeYaw = 0;
    this.freePitch = -0.12;
    this.topHeight = opts.topHeight || 46;
    this.topCenter = new THREE.Vector3(0, 0, 0);
    this.freePos = new THREE.Vector3(0, 8, 14);
    this.smoothPos = new THREE.Vector3();
    this.smoothTarget = new THREE.Vector3();
    this.shake = 0;
    this._first = false;
  }

  setMode(mode) {
    this.mode = mode;
    this.followYaw = this.smoothYaw ?? this.followYaw;
  }

  setTop(center, height) {
    this.topCenter.copy(center);
    if (height) this.topHeight = height;
  }

  zoom(delta) {
    if (this.mode === 'follow') {
      this.distance = clamp(this.distance * (1 + delta), this.minDist, this.maxDist);
    } else if (this.mode === 'top') {
      this.topHeight = clamp(this.topHeight * (1 + delta), 8, 140);
    }
  }

  orbit(dx, dy) {
    if (this.mode === 'follow') {
      this.orbitYaw -= dx * 0.006;
      this.orbitPitch = clamp(this.orbitPitch + dy * 0.005, -0.9, 1.25);
    } else if (this.mode === 'free') {
      this.freeYaw -= dx * 0.005;
      this.freePitch = clamp(this.freePitch - dy * 0.0045, -1.45, 1.45);
    }
  }

  /**
   * @param {number} dt
   * @param {{pos:{x:number,y:number,z:number},yaw:number,pitch:number}} focus
   * @param {{keys:Set<string>, boost?:boolean}} input
   */
  update(dt, focus, input = { keys: new Set() }) {
    const cam = this.camera;
    const k = input.keys || new Set();
    if (this.mode === 'follow' && focus) {
      const target = _v.set(focus.pos.x, focus.pos.y + 0.12, focus.pos.z);
      this.smoothTarget.lerp(target, 1 - Math.exp(-12 * dt));
      const yawTarget = focus.yaw + this.orbitYaw;
      this.followYaw += wrapPi(yawTarget - this.followYaw) * (1 - Math.exp(-4.2 * dt));
      const yaw = this.followYaw;
      const cp = Math.cos(this.orbitPitch);
      const off = _look.set(
        -Math.sin(yaw) * cp * this.distance,
        Math.sin(this.orbitPitch) * this.distance + 0.55,
        -Math.cos(yaw) * cp * this.distance,
      );
      let desired = target.clone().add(off);
      if (this.collide) {
        const dx = desired.x - target.x;
        const dy = desired.y - target.y;
        const dz = desired.z - target.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        const hit = this.collide(target.x, target.y, target.z, dx / len, dy / len, dz / len, len);
        if (hit < len - 0.15) {
          const d = Math.max(0.6, hit - 0.28);
          desired = target.clone().addScaledVector(new THREE.Vector3(dx / len, dy / len, dz / len), d);
        }
      }
      // never let the live camera sink through the floor or ceiling
      desired.y = Math.max(target.y + 0.25, desired.y);
      this.smoothPos.lerp(desired, 1 - Math.exp(-10 * dt));
      cam.position.copy(this.smoothPos);
      cam.lookAt(this.smoothTarget);
    } else if (this.mode === 'free') {
      const speed = (input.boost ? 26 : 10) * dt;
      const cp = Math.cos(this.freePitch);
      const f = _look.set(
        Math.sin(this.freeYaw) * cp,
        Math.sin(this.freePitch),
        Math.cos(this.freeYaw) * cp,
      );
      const r = _v.set(Math.cos(this.freeYaw), 0, -Math.sin(this.freeYaw));
      if (k.has('KeyW')) this.freePos.addScaledVector(f, speed);
      if (k.has('KeyS')) this.freePos.addScaledVector(f, -speed);
      if (k.has('KeyD')) this.freePos.addScaledVector(r, speed);
      if (k.has('KeyA')) this.freePos.addScaledVector(r, -speed);
      if (k.has('KeyE')) this.freePos.y += speed;
      if (k.has('KeyQ')) this.freePos.y -= speed;
      cam.position.copy(this.freePos);
      cam.lookAt(
        this.freePos.x + Math.sin(this.freeYaw) * cp,
        this.freePos.y + Math.sin(this.freePitch),
        this.freePos.z + Math.cos(this.freeYaw) * cp,
      );
    } else if (this.mode === 'top') {
      cam.position.set(this.topCenter.x, this.topHeight, this.topCenter.z + 0.001);
      cam.lookAt(this.topCenter.x, 0, this.topCenter.z);
    } else if (this.mode === 'first' && focus) {
      const cp = Math.cos(focus.pitch);
      cam.position.set(
        focus.pos.x + Math.sin(focus.yaw) * 0.22,
        focus.pos.y + 0.12,
        focus.pos.z + Math.cos(focus.yaw) * 0.22,
      );
      const f = _look.set(
        Math.sin(focus.yaw) * cp,
        Math.sin(focus.pitch),
        Math.cos(focus.yaw) * cp,
      );
      cam.lookAt(cam.position.x + f.x * 4, cam.position.y + f.y * 4, cam.position.z + f.z * 4);
      this.smoothTarget.set(focus.pos.x, focus.pos.y, focus.pos.z);
    }
  }
}
