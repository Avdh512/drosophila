// FLYHUNT — the bug.
// FLY_AROUND → LAND_AND_SIT → SPOOKED → FLEE → RETURN, plus perch memory.
// Three variants: fat bug, fast mosquito, decoy. The odour field is shared with
// the auto-pilot's smell channel.

import * as THREE from 'three';
import { PREY, ROOM } from '../config.js';
import { clamp, wrapPi } from './rng.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

function glowTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(150,255,200,0.5)');
  grd.addColorStop(1, 'rgba(80,220,150,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function wingTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 256);
  g.beginPath();
  g.moveTo(64, 10);
  g.bezierCurveTo(122, 74, 118, 202, 64, 246);
  g.bezierCurveTo(14, 202, 10, 74, 64, 10);
  g.closePath();
  g.fillStyle = 'rgba(210,255,235,0.20)';
  g.fill();
  g.strokeStyle = 'rgba(220,255,245,0.42)';
  g.lineWidth = 2;
  g.stroke();
  for (let i = 0; i < 5; i++) {
    g.strokeStyle = 'rgba(220,255,245,0.22)';
    g.beginPath();
    g.moveTo(64, 244);
    g.quadraticCurveTo(64 + (i - 2) * 10, 140, 18 + i * 23, 22);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let _wingTex = null;
let _glowTex = null;

export class OdourField {
  constructor(scene, max = PREY.odourMax) {
    this.max = max;
    this.pts = [];
    this.scene = scene;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uPix: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float aLife;
        attribute vec3 aColor;
        attribute float aSize;
        varying float vLife;
        varying vec3 vColor;
        uniform float uPix;
        void main(){
          vLife = aLife;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPix * (26.0 / max(0.2, -mv.z)) * (0.4 + aLife * 0.8);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying float vLife;
        varying vec3 vColor;
        void main(){
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = length(p);
          float a = smoothstep(1.0, 0.0, r) * 0.30 * vLife;
          if (a < 0.005) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.Points(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.geo = geo;
    for (let i = 0; i < max; i++) this.pts.push({ alive: false, life: 0, pos: new THREE.Vector3(), color: new THREE.Color(), size: 0.5 });
    this.cursor = 0;
  }

  emit(pos, color = 0x7fe0b0, life = PREY.odourLife, size = 0.7) {
    const p = this.pts[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.alive = true;
    p.life = life;
    p.maxLife = life;
    p.pos.copy(pos);
    p.color.setHex(color);
    p.size = size;
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.pts[i];
      if (p.alive) {
        p.life -= dt;
        if (p.life <= 0) p.alive = false;
      }
      this.life[i] = p.alive ? clamp(p.life / Math.max(0.001, p.maxLife), 0, 1) : 0;
      if (p.alive) {
        alive++;
        this.pos[i * 3] = p.pos.x;
        this.pos[i * 3 + 1] = p.pos.y + (1 - this.life[i]) * 0.25;
        this.pos[i * 3 + 2] = p.pos.z;
        this.col[i * 3] = p.color.r;
        this.col[i * 3 + 1] = p.color.g;
        this.col[i * 3 + 2] = p.color.b;
        this.size[i] = p.size;
      } else {
        this.size[i] = 0;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.mesh.visible = alive > 0;
  }

  gradientAt(pos, radius = 6) {
    const g = new THREE.Vector3();
    let w = 0;
    for (const p of this.pts) {
      if (!p.alive) continue;
      const d = p.pos.distanceTo(pos);
      if (d > radius) continue;
      const strength = (p.life / Math.max(0.001, p.maxLife)) / (1 + d * d * 0.4);
      g.addScaledVector(p.pos.clone().sub(pos).normalize(), strength);
      w += strength;
    }
    if (w > 1e-5) g.multiplyScalar(1 / w);
    return g;
  }

  clear() {
    for (const p of this.pts) p.alive = false;
  }
}

export class Bug {
  constructor(scene, cfg, world, id) {
    this.scene = scene;
    this.cfg = cfg;
    this.world = world;
    this.id = id;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.targetPerch = null;
    this.state = 'FLY_AROUND';
    this.timer = 1 + Math.random() * 2;
    this.sitTimer = 0;
    this.alert = 0;
    this.spook = 0;
    this.loom = 0;
    this.prevAng = 0;
    this.caught = false;
    this.respawn = 0;
    this.escapedFlag = false;
    this.collideCd = 0;
    this.fleePortal = null;
    this.fleeTime = 0;
    this.danger = new Float32Array(world.perches.length);
    this.visits = new Uint16Array(world.perches.length);
    this.odourClock = 0;
    this.stateTime = 0;
    this.wander = Math.random() * 100;
    this.bodyGlow = 0;
    this.build();
    this.pickPerch(true);
    this.pos.copy(this.targetPerch.pos).addScaledVector(this.targetPerch.normal, 0.25);
    this.vel.set(0, 0, 0);
  }

  build() {
    if (!_wingTex) _wingTex = wingTex();
    if (!_glowTex) _glowTex = glowTex();
    const s = this.cfg.scale;
    const g = new THREE.Group();
    g.scale.setScalar(s);
    this.scene.add(g);
    this.group = g;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: this.cfg.color,
      roughness: 0.46,
      metalness: 0.12,
      emissive: this.cfg.emissive,
      emissiveIntensity: 0.9,
    });
    this.bodyMat = bodyMat;
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c2622, roughness: 0.6 });

    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), bodyMat);
    abdomen.scale.set(0.085, 0.075, 0.13);
    abdomen.position.set(0, 0.02, -0.11);
    abdomen.castShadow = true;
    g.add(abdomen);
    const thorax = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bodyMat);
    thorax.scale.set(0.095, 0.09, 0.10);
    thorax.position.set(0, 0.03, 0.04);
    thorax.castShadow = true;
    g.add(thorax);
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), bodyMat);
    head.scale.set(0.07, 0.068, 0.07);
    head.position.set(0, 0.035, 0.14);
    g.add(head);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), dark);
      eye.position.set(side * 0.045, 0.05, 0.19);
      g.add(eye);
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.004, 0.18, 4), dark);
      ant.position.set(side * 0.03, 0.11, 0.21);
      ant.rotation.set(-0.7, 0, side * 0.4);
      g.add(ant);
    }
    const prob = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.006, 0.13, 5), dark);
    prob.position.set(0, -0.01, 0.20);
    prob.rotation.x = 1.2;
    g.add(prob);

    this.wings = [];
    for (const side of [-1, 1]) {
      for (const k of [0, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.06, 0.08, -0.01 - k * 0.035);
        g.add(pivot);
        const wing = new THREE.Mesh(
          new THREE.PlaneGeometry(0.20, 0.36),
          new THREE.MeshBasicMaterial({
            map: _wingTex,
            color: 0xd8fff0,
            transparent: true,
            opacity: 0.42,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        wing.position.set(side * 0.10, 0, -0.14);
        wing.rotation.x = -Math.PI / 2;
        wing.rotation.z = side * (k ? -0.5 : -0.2);
        pivot.add(wing);
        this.wings.push({ pivot, side, k });
      }
    }
    this.legs = [];
    for (let i = 0; i < 6; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.005, 0.16, 4), dark);
      const side = i % 2 ? 1 : -1;
      leg.position.set(side * 0.075, -0.07, -0.09 + Math.floor(i / 2) * 0.07);
      leg.rotation.z = side * 0.95;
      leg.rotation.x = -0.2;
      g.add(leg);
      this.legs.push(leg);
    }

    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: _glowTex,
        color: this.cfg.color,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.glow.scale.set(1.3, 1.3, 1);
    g.add(this.glow);

    // little warning ring while sitting
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.012, 4, 28),
      new THREE.MeshBasicMaterial({ color: this.cfg.color, transparent: true, opacity: 0.25, depthWrite: false }),
    );
    this.ring.rotation.x = Math.PI / 2;
    g.add(this.ring);
  }

  reset(flyPos) {
    this.caught = false;
    this.state = 'FLY_AROUND';
    this.stateTime = 0;
    this.spook = 0;
    this.loom = 0;
    this.alert = 0;
    this.escapedFlag = false;
    this.collideCd = 0;
    this.fleePortal = null;
    this.timer = 2;
    this.danger.fill(0);
    this.visits.fill(0);
    this.pickPerch(true);
    this.pos.copy(this.targetPerch.pos).addScaledVector(this.targetPerch.normal, 0.25);
    this.vel.set(0, 0, 0);
    this.group.visible = true;
  }

  pickPerch(initial = false, flyPos = null) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < this.world.perches.length; i++) {
      const p = this.world.perches[i];
      const df = flyPos ? p.pos.distanceTo(flyPos) : 8;
      const score =
        this.danger[i] * 2.4 +
        (this.visits[i] || 0) * 0.035 -
        Math.min(1.2, df * 0.05) +
        (initial ? 0 : Math.random() * 0.6);
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    this.targetPerch = best || this.world.perches[0];
    this.targetPerchIndex = best ? best.id : 0;
    if (!initial) this.visits[this.targetPerchIndex]++;
    return this.targetPerch;
  }

  spookNow(flyPos, reason = 'closer') {
    if (this.state === 'SPOOKED' || this.state === 'FLEE' || this.state === 'RETURN' || this.state === 'FLY_AROUND') {
      // already moving; just add energy
      this.danger[this.targetPerchIndex] = Math.min(1, this.danger[this.targetPerchIndex] + PREY.perchLearn * 0.5);
      return;
    }
    this.state = 'SPOOKED';
    this.stateTime = 0;
    this.alert = 0.18;
    const away = this.pos.clone().sub(flyPos);
    away.y = Math.max(0.2, away.y * 0.4);
    if (away.lengthSq() < 0.01) away.set(Math.random() - 0.5, 0.3, Math.random() - 0.5);
    away.normalize();
    this.vel.copy(away).multiplyScalar(this.cfg.speed * 2.1);
    this.vel.y += 1.4;
    this.danger[this.targetPerchIndex] = Math.min(1, this.danger[this.targetPerchIndex] + PREY.perchLearn);
    this.fleePortal = null;
    this.toast = reason;
  }

  update(dt, t, flyPos, flyVel, odour) {
    if (this.caught) {
      this.respawn -= dt;
      this.group.visible = false;
      if (this.respawn <= 0) this.respawnNow(flyPos);
      return;
    }
    this.group.visible = true;
    this.collideCd = Math.max(0, this.collideCd - dt);
    const dist = this.pos.distanceTo(flyPos);
    const closing = Math.max(0, -((dist - (this._lastDist ?? dist)) / Math.max(1e-3, dt)));
    this._lastDist = dist;
    const ang = Math.atan2(0.42, Math.max(0.35, dist));
    const loomRate = (ang - this.prevAng) / Math.max(1e-3, dt);
    this.prevAng = ang;
    this.loom += (clamp(loomRate * 1.5, 0, 1) - this.loom) * Math.min(1, dt * 10);

    const v = this.cfg;
    const risk =
      clamp(1 - dist / v.spookDist, 0, 1) * 0.55 +
      clamp(closing / v.spookSpeed, 0, 1) * 0.30 +
      clamp(this.loom * 1.4, 0, 1) * 0.23;
    this.spook += (risk - this.spook) * Math.min(1, dt * 10);

    // state timers
    this.timer -= dt;
    this.stateTime += dt;
    const isSitting = this.state === 'LAND_AND_SIT';

    if (isSitting) {
      this.sitTimer -= dt;
      const perch = this.targetPerch;
      this.pos.copy(perch.pos).addScaledVector(perch.normal, 0.2);
      this.pos.y += Math.sin(t * 2.4 + this.wander) * 0.018;
      this.vel.set(0, 0, 0);
      if (this.spook > 0.53 || dist < 1.15) {
        this.spookNow(flyPos, 'spooked');
      } else if (this.sitTimer <= 0) {
        this.state = 'FLY_AROUND';
        this.stateTime = 0;
        this.pickPerch(false, flyPos);
        this.timer = 6 + Math.random() * 4;
      }
    } else if (this.state === 'SPOOKED') {
      if (this.alert > 0) this.alert -= dt;
      // recoil before the zig-zag flee
      this.vel.multiplyScalar(1 - Math.min(1, dt * 2.2));
      this.pos.addScaledVector(this.vel, dt);
      if (this.stateTime > 0.20) {
        this.state = 'FLEE';
        this.stateTime = 0;
        this.timer = 1.5 + Math.random() * 1.5;
      }
    } else if (this.state === 'FLEE') {
      const away = this.pos.clone().sub(flyPos);
      if (away.lengthSq() < 0.02) away.set(1, 0.2, 0);
      away.normalize();
      const perp = new THREE.Vector3(-away.z, 0, away.x);
      const zig = Math.sin(t * 11 + this.wander) * 1.0;
      const target = this.pos.clone().addScaledVector(away, 5).addScaledVector(perp, zig * 2);
      this.seek(target, dt, v.speed * 2.5 + 1.2, 4.0);
      if (this.timer <= 0 || this.pos.distanceTo(flyPos) > 7.5) {
        // made it away without being caught: count an escape
        if (this.state === 'FLEE') this.escapedFlag = true;
        this.state = 'RETURN';
        this.stateTime = 0;
        this.pickPerch(false, flyPos);
        this.timer = 6;
      }
    } else if (this.state === 'RETURN' || this.state === 'FLY_AROUND') {
      if (!this.targetPerch) this.pickPerch(false, flyPos);
      const target = this.targetPerch;
      this.seek(target.pos.clone().addScaledVector(target.normal, 0.25), dt, v.speed, 2.4);
      if (this.pos.distanceTo(target.pos) < 0.42) {
        this.state = 'LAND_AND_SIT';
        this.stateTime = 0;
        this.sitTimer = v.sitTime[0] + Math.random() * (v.sitTime[1] - v.sitTime[0]);
        this.visits[this.targetPerchIndex]++;
      }
      if (this.timer <= 0) {
        this.pickPerch(false, flyPos);
        this.timer = 4 + Math.random() * 3;
      }
    }

    // room bounds
    const pad = 1.1;
    if (this.pos.x > ROOM.halfW - pad) {
      this.pos.x = ROOM.halfW - pad;
      this.vel.x *= -0.4;
    }
    if (this.pos.x < -ROOM.halfW + pad) {
      this.pos.x = -ROOM.halfW + pad;
      this.vel.x *= -0.4;
    }
    if (this.pos.z > ROOM.halfD - pad) {
      this.pos.z = ROOM.halfD - pad;
      this.vel.z *= -0.4;
    }
    if (this.pos.z < -ROOM.halfD + pad) {
      this.pos.z = -ROOM.halfD + pad;
      this.vel.z *= -0.4;
    }
    if (this.pos.y < 0.6) {
      this.pos.y = 0.6;
      this.vel.y = Math.abs(this.vel.y) * 0.5;
    }
    if (this.pos.y > ROOM.h - 1.0) {
      this.pos.y = ROOM.h - 1.0;
      this.vel.y = -Math.abs(this.vel.y) * 0.5;
    }

    // visuals
    this.group.position.copy(this.pos);
    const speed = this.vel.length();
    const yaw = Math.atan2(this.vel.x, this.vel.z);
    this.group.rotation.y = yaw;
    this.group.rotation.x = -clamp(Math.atan2(this.vel.y, Math.max(0.5, speed)), -0.8, 0.8) * 0.7;
    this.group.rotation.z = clamp(-this.vel.x * 0.03, -0.2, 0.2);
    this.flap = (this.flap || 0) + dt * (this.state === 'LAND_AND_SIT' ? 3.5 : 38);
    const sitting = this.state === 'LAND_AND_SIT';
    for (const w of this.wings) {
      const s = Math.sin(this.flap + w.k * 0.5);
      w.pivot.rotation.z = sitting ? w.side * (0.9 + Math.sin(this.flap * 0.4) * 0.06) : w.side * (0.25 + s * 0.65);
      w.pivot.rotation.y = sitting ? w.side * 0.5 : Math.sin(this.flap * 0.5) * 0.12;
    }
    this.ring.visible = sitting;
    this.ring.rotation.z = t * 0.8;
    this.ring.material.opacity = 0.14 + this.spook * 0.5;
    this.ring.scale.setScalar(1 + this.spook * 0.6);
    this.bodyMat.emissiveIntensity = sitting ? 0.8 : 1.1 + this.spook * 1.4;
    this.glow.material.opacity = (sitting ? 0.45 : 0.6) + this.spook * 0.35;
    this.glow.scale.setScalar(1.2 + this.spook * 0.7);
    if (this.alert > 0) {
      this.group.position.x += Math.sin(t * 80) * 0.02;
      this.bodyMat.emissive.setHex(0xff5a3c);
    } else {
      this.bodyMat.emissive.setHex(this.cfg.emissive);
    }

    // odour trail
    this.odourClock -= dt;
    if (this.odourClock <= 0) {
      this.odourClock = PREY.odourEvery;
      const c = this.state === 'LAND_AND_SIT' ? this.cfg.color : 0x9dffca;
      odour.emit(this.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.3, -0.1, (Math.random() - 0.5) * 0.3)), c, PREY.odourLife, 0.55);
    }
  }

  seek(target, dt, speed, turn) {
    const d = target.clone().sub(this.pos);
    const len = d.length();
    if (len < 1e-4) return;
    d.multiplyScalar(1 / len);
    const t = this.stateTime + this.wander;
    d.x += Math.sin(t * 3.1) * 0.12;
    d.y += Math.sin(t * 2.3 + 1.7) * 0.10;
    d.z += Math.cos(t * 2.7 + 0.4) * 0.12;
    d.normalize();
    const desired = d.multiplyScalar(speed);
    this.vel.lerp(desired, Math.min(1, dt * turn));
    this.pos.addScaledVector(this.vel, dt);
    const yaw = Math.atan2(this.vel.x, this.vel.z);
    this.lastYaw = yaw;
  }

  catchable(flyPos, flyVel) {
    if (this.caught) return false;
    const d = this.pos.distanceTo(flyPos);
    const rel = this.vel.clone().sub(flyVel).length();
    return d < this.cfg.grab && rel < 5.2;
  }

  grab(flyPos) {
    if (this.caught) return 0;
    this.caught = true;
    this.escapedFlag = false;
    this.respawn = PREY.catchCooldown;
    this.danger[this.targetPerchIndex] = 1;
    this.group.visible = false;
    return this.cfg.points;
  }

  respawnNow(flyPos) {
    this.caught = false;
    this.state = 'FLY_AROUND';
    this.stateTime = 0;
    this.spook = 0;
    this.loom = 0;
    this.alert = 0;
    this.escapedFlag = false;
    this.collideCd = 0;
    this.pickPerch(false, flyPos);
    this.pos.copy(this.targetPerch.pos).addScaledVector(this.targetPerch.normal, 0.3);
    this.vel.set(0, 0, 0);
    this.timer = 3;
    this.group.visible = true;
  }

  get stateLabel() {
    if (this.caught) return 'GONE';
    return this.state.replaceAll('_', ' ').toLowerCase();
  }

  memory() {
    return this.world.perches.map((p, i) => ({ label: p.label, danger: this.danger[i], visits: this.visits[i] }));
  }
}
