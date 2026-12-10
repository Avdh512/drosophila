// flymusic/studio/cameras.js — wide, close-up, top, follow, fly-eye, tour.
// Follow/first/top reuse flycore's CameraRig; the studio adds framed presets
// and a smooth blend between them.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { CameraRig } from '../../flycore/camera.js';
import { clamp, damp } from '../../flycore/math.js';

const _v = new THREE.Vector3();
const _look = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export class StudioCameras {
  constructor({ camera, dom, config, studio }) {
    this.camera = camera;
    this.dom = dom;
    this.config = config;
    this.studio = studio;
    this.mode = 'wide';
    this.rig = new CameraRig(camera, dom, {
      mode: 'follow', distance: config.cameras.follow.distance, minDist: 0.35, maxDist: 14,
      topHeight: 19,
    });
    this.rig.camera.fov = config.cameras.fov;
    this.rig.camera.near = config.cameras.near;
    this.rig.camera.far = config.cameras.far;
    this.rig.camera.updateProjectionMatrix();
    this.currentPos = new THREE.Vector3(...config.cameras.wide.pos);
    this.currentLook = new THREE.Vector3(...config.cameras.wide.look);
    this.desiredPos = this.currentPos.clone();
    this.desiredLook = this.currentLook.clone();
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.presetDistance = 1;
    this.tourT = 0;
    this.touring = false;
    this.lastMode = 'wide';
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.shake = 0;
  }

  setMode(mode, opts = {}) {
    if (mode === this.mode && !opts.force) return;
    if (this.mode === 'tour') this.touring = false;
    this.mode = mode;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.presetDistance = 1;
    if (mode === 'tour') {
      this.touring = true;
      this.tourT = 0;
    }
    if (mode === 'follow') {
      this.rig.setMode('follow');
      this.rig.smoothPos.copy(this.camera.position);
      this.rig.smoothTarget.copy(this.currentLook);
    } else if (mode === 'first') {
      this.camera.fov = this.config.cameras.eye.fov;
      this.camera.near = this.config.cameras.eye.near;
      this.camera.updateProjectionMatrix();
    } else {
      this.camera.fov = this.config.cameras.fov;
      this.camera.near = this.config.cameras.near;
      this.camera.updateProjectionMatrix();
    }
  }

  cycle() {
    const modes = ['wide', 'closeup', 'top', 'follow', 'first', 'tour'];
    const i = modes.indexOf(this.mode);
    this.setMode(modes[(i + 1) % modes.length]);
    return this.mode;
  }

  orbit(dx, dy) {
    if (this.mode === 'follow') {
      this.rig.orbit(dx, dy);
    } else if (this.mode === 'wide' || this.mode === 'closeup') {
      this.orbitYaw -= dx * 0.004;
      this.orbitPitch = clamp(this.orbitPitch + dy * 0.003, -0.5, 0.7);
    }
  }

  zoom(delta) {
    if (this.mode === 'follow') this.rig.zoom(delta);
    else if (this.mode === 'wide' || this.mode === 'closeup') {
      this.presetDistance = clamp(this.presetDistance * (1 + delta), 0.55, 2.4);
    } else if (this.mode === 'top') {
      this.rig.zoom(delta);
    }
  }

  update(dt, focus, input = {}) {
    const c = this.camera;
    if (this.mode === 'follow' && focus) {
      this.rig.setMode('follow');
      this.rig.update(dt, focus, input);
      this.currentPos.copy(c.position);
      this.currentLook.copy(this.rig.smoothTarget);
      return;
    }
    if (this.mode === 'first' && focus) {
      _e.set(-focus.pitch, focus.yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(0, 0.055, 0.30).applyQuaternion(_q);
      this.desiredPos.set(focus.pos.x + _v.x, focus.pos.y + _v.y, focus.pos.z + _v.z);
      _look.set(0, 0, 1).applyQuaternion(_q);
      this.desiredLook.set(this.desiredPos.x + _look.x * 2, this.desiredPos.y + _look.y * 2, this.desiredPos.z + _look.z * 2);
      c.position.lerp(this.desiredPos, 1 - Math.exp(-16 * dt));
      c.lookAt(this.desiredLook);
      this.currentPos.copy(c.position);
      this.currentLook.copy(this.desiredLook);
      return;
    }
    if (this.mode === 'tour') {
      this.tourT += dt;
      const t = (this.tourT / this.config.cameras.tourSeconds) % 1;
      const pose = this.studio.tourPose(t);
      this.desiredPos.copy(pose.pos);
      this.desiredLook.copy(pose.look);
    } else if (this.mode === 'top') {
      this.desiredPos.set(0, 19.5, 0.02);
      this.desiredLook.set(0, 0, 0);
    } else if (this.mode === 'closeup') {
      const base = new THREE.Vector3(...this.config.cameras.closeup.pos);
      const look = new THREE.Vector3(...this.config.cameras.closeup.look);
      const off = base.clone().sub(look);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.orbitYaw);
      off.y += this.orbitPitch * 2;
      this.desiredPos.copy(look).addScaledVector(off, this.presetDistance);
      this.desiredLook.copy(look);
    } else {
      const base = new THREE.Vector3(...this.config.cameras.wide.pos);
      const look = new THREE.Vector3(...this.config.cameras.wide.look);
      const off = base.clone().sub(look);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.orbitYaw);
      off.y += this.orbitPitch * 2;
      this.desiredPos.copy(look).addScaledVector(off, this.presetDistance);
      this.desiredLook.copy(look);
    }
    const k = this.mode === 'tour' ? 6 : 3.2;
    c.position.lerp(this.desiredPos, 1 - Math.exp(-k * dt));
    this.currentLook.lerp(this.desiredLook, 1 - Math.exp(-k * 1.4 * dt));
    c.lookAt(this.currentLook);
    this.currentPos.copy(c.position);
  }

  get yawForInput() {
    if (this.mode === 'follow') return this.rig.orbitYaw + (this._focusYaw || 0);
    const d = this.currentLook.clone().sub(this.currentPos);
    return Math.atan2(d.x, d.z);
  }

  setFocusYaw(yaw) {
    this._focusYaw = yaw;
  }
}
