// FLYHUNT — hazards / predators.
// Ceiling fan, swatting hand, sticky flypaper, spider web, frog tongue.
// Each returns contact effects; the flight model turns them into damage, knock,
// slow and stamina loss.

import * as THREE from 'three';
import { HAZARDS, ROOM } from '../config.js';
import { clamp } from './rng.js';

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.3, 'rgba(255,120,80,0.35)');
  grd.addColorStop(1, 'rgba(255,80,40,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function paperTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#c9b13e';
  g.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(255,240,120,${Math.random() * 0.18})`;
    g.beginPath();
    g.arc(Math.random() * 128, Math.random() * 512, 1 + Math.random() * 5, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(90,70,20,0.5)';
  g.lineWidth = 6;
  g.strokeRect(0, 0, 128, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Fan {
  constructor(scene, cfg) {
    this.cfg = cfg;
    this.center = new THREE.Vector3(...cfg.pos);
    this.cooldown = 0;
    const g = new THREE.Group();
    g.position.copy(this.center);
    scene.add(g);
    this.group = g;
    const metal = new THREE.MeshStandardMaterial({ color: 0x3b3b36, metalness: 0.6, roughness: 0.4 });
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.36, 16), metal);
    g.add(hub);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.0, 8), metal);
    rod.position.y = 0.65;
    g.add(rod);
    this.rotor = new THREE.Group();
    g.add(this.rotor);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x5a5246, metalness: 0.25, roughness: 0.6, side: THREE.DoubleSide });
    for (let i = 0; i < cfg.blades; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(cfg.radius, 0.05, 0.46), bladeMat);
      b.position.set(Math.cos((i / cfg.blades) * Math.PI * 2) * cfg.radius * 0.52, -0.02, Math.sin((i / cfg.blades) * Math.PI * 2) * cfg.radius * 0.52);
      b.rotation.y = (i / cfg.blades) * Math.PI * 2;
      b.rotation.x = 0.12;
      b.castShadow = true;
      this.rotor.add(b);
    }
    this.rotor.rotation.x = 0.06;
    const guard = new THREE.Mesh(
      new THREE.TorusGeometry(cfg.radius * 1.04, 0.03, 6, 64),
      new THREE.MeshStandardMaterial({ color: 0x2c2a26, metalness: 0.5, roughness: 0.5 }),
    );
    guard.rotation.x = Math.PI / 2;
    g.add(guard);
    // a faint danger disc under the blades
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(cfg.radius, 40),
      new THREE.MeshBasicMaterial({ color: 0xe0705a, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.2;
    g.add(disc);
    this.spin = 0;
  }

  update(dt) {
    this.spin += this.cfg.speed * dt;
    this.rotor.rotation.y = this.spin;
    this.cooldown = Math.max(0, this.cooldown - dt);
  }

  contact(p) {
    if (this.cooldown > 0) return null;
    const dx = p.x - this.center.x;
    const dz = p.z - this.center.z;
    const dy = p.y - this.center.y;
    const flat = Math.hypot(dx, dz);
    if (flat < this.cfg.radius + 0.35 && Math.abs(dy) < 0.52) {
      this.cooldown = 1.1;
      return {
        kind: 'fan',
        damage: this.cfg.damage,
        knock: this.cfg.knock,
        dir: new THREE.Vector3(dx, dy * 0.5, dz).normalize(),
        toast: 'Ceiling fan!',
      };
    }
    return null;
  }
}

class Hand {
  constructor(scene, cfg) {
    this.cfg = cfg;
    this.t = Math.random() * 3;
    this.phase = 'idle';
    this.target = new THREE.Vector3();
    this.strikeT = 0;
    this.cooldown = 0;
    const g = new THREE.Group();
    g.visible = false;
    scene.add(g);
    this.group = g;
    const skin = new THREE.MeshStandardMaterial({ color: 0xc98a68, roughness: 0.72 });
    const palm = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.28, 1.1), skin);
    palm.castShadow = true;
    g.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.78), skin);
      f.position.set(-0.49 + i * 0.325, 0.01, 0.82);
      f.castShadow = true;
      g.add(f);
    }
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.62), skin);
    thumb.position.set(-0.78, 0.01, 0.18);
    thumb.rotation.y = 0.55;
    g.add(thumb);
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 1.0, 12), new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.9 }));
    sleeve.position.set(0, 0, -0.92);
    sleeve.rotation.x = Math.PI / 2;
    g.add(sleeve);
    // telegraph ring on the floor / at the target height
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.2, 0.035, 5, 48),
      new THREE.MeshBasicMaterial({ color: 0xff6b5c, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.ring.rotation.x = Math.PI / 2;
    scene.add(this.ring);
    this.active = false;
  }

  reset() {
    this.phase = 'idle';
    this.t = 0;
    this.group.visible = false;
    this.ring.material.opacity = 0;
    this.active = false;
  }

  update(dt, flyPos) {
    this.t += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.phase === 'idle') {
      this.group.visible = false;
      this.ring.material.opacity *= 1 - Math.min(1, dt * 5);
      if (this.t > this.cfg.period) {
        this.t = 0;
        this.phase = 'telegraph';
        this.target.copy(flyPos);
        this.ring.position.copy(this.target);
        this.ring.position.y = Math.max(0.08, this.target.y);
        this.active = true;
      }
    } else if (this.phase === 'telegraph') {
      this.group.visible = true;
      const p = this.t / this.cfg.telegraph;
      this.ring.material.opacity = 0.22 + Math.sin(this.t * 22) * 0.18;
      this.ring.scale.setScalar(1 - p * 0.35);
      this.group.position.set(this.target.x, ROOM.h - 0.3 + Math.sin(this.t * 8) * 0.04, this.target.z);
      this.group.rotation.set(0, 0, 0);
      this.group.scale.setScalar(1);
      if (this.t > this.cfg.telegraph) {
        this.t = 0;
        this.phase = 'strike';
        this.strikeT = 0;
      }
    } else if (this.phase === 'strike') {
      this.strikeT += dt;
      const p = clamp(this.strikeT / 0.32, 0, 1);
      const ease = p < 0.5 ? p * 2 : (1 - p) * 2;
      this.group.position.set(this.target.x, THREE.MathUtils.lerp(ROOM.h - 0.3, Math.max(0.15, this.target.y), ease), this.target.z);
      this.group.rotation.x = -Math.PI / 2 + 0.25;
      this.ring.material.opacity = 0.3 * (1 - p);
      if (p >= 1) {
        this.phase = 'recover';
        this.t = 0;
      }
    } else {
      this.t += dt;
      this.group.visible = false;
      if (this.t > 1.4) {
        this.phase = 'idle';
        this.t = 0;
        this.active = false;
      }
    }
  }

  contact(p) {
    if (this.phase !== 'strike' || this.cooldown > 0) return null;
    const d = p.distanceTo(this.group.position);
    if (d < 1.55) {
      this.cooldown = 1.8;
      this.phase = 'recover';
      this.t = 0;
      this.group.visible = false;
      return {
        kind: 'hand',
        damage: this.cfg.damage,
        knock: this.cfg.knock,
        dir: new THREE.Vector3(p.x - this.group.position.x, 0, p.z - this.group.position.z).normalize(),
        toast: 'Swatted!',
      };
    }
    return null;
  }
}

class Flypaper {
  constructor(scene, cfg) {
    this.cfg = cfg;
    this.center = new THREE.Vector3(...cfg.pos);
    const g = new THREE.Group();
    g.position.copy(this.center);
    scene.add(g);
    const mat = new THREE.MeshStandardMaterial({ map: paperTex(), roughness: 0.35, metalness: 0.05, side: THREE.DoubleSide });
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(cfg.size[0], cfg.size[1], cfg.size[2]), mat);
    sheet.rotation.y = -0.35;
    g.add(sheet);
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, cfg.size[0] + 0.4, 5), new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.7, roughness: 0.4 }));
    wire.rotation.z = Math.PI / 2;
    wire.position.y = cfg.size[1] / 2 + 0.06;
    g.add(wire);
    this.sheet = sheet;
  }

  contact(p) {
    const dx = Math.abs(p.x - this.center.x);
    const dy = Math.abs(p.y - this.center.y);
    const dz = Math.abs(p.z - this.center.z);
    if (dx < this.cfg.size[0] / 2 + 0.35 && dy < this.cfg.size[1] / 2 + 0.25 && dz < 0.5) {
      return { kind: 'paper', slow: this.cfg.slow, toast: 'Flypaper!', damage: 2 };
    }
    return null;
  }
}

class Web {
  constructor(scene, cfg) {
    this.cfg = cfg;
    this.center = new THREE.Vector3(...cfg.pos);
    const g = new THREE.Group();
    g.position.copy(this.center);
    g.rotation.y = Math.PI / 4;
    scene.add(g);
    const mat = new THREE.LineBasicMaterial({ color: 0xbfd8d0, transparent: true, opacity: 0.36 });
    const spokes = 10;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * cfg.radius, Math.sin(a) * cfg.radius, 0)];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      g.add(new THREE.Line(geo, mat));
    }
    for (let r = 0.6; r < cfg.radius; r += 0.42) {
      const pts = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }
    const spider = new THREE.Group();
    const sm = new THREE.MeshStandardMaterial({ color: 0x2a1b26, roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), sm);
    spider.add(body);
    for (let i = 0; i < 8; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4), sm);
      const a = (i / 8) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.22, Math.sin(a) * 0.22, 0);
      leg.rotation.z = a + Math.PI / 2;
      spider.add(leg);
    }
    g.add(spider);
    this.spider = spider;
    this.g = g;
  }

  contact(p) {
    const d = p.distanceTo(this.center);
    if (d < this.cfg.radius) {
      return { kind: 'web', slow: this.cfg.slow, toast: 'Web!', damage: 1.5 };
    }
    return null;
  }

  update(dt, t) {
    this.spider.position.y = Math.sin(t * 0.9) * 0.12;
    this.g.rotation.z = Math.sin(t * 0.3) * 0.02;
  }
}

class Frog {
  constructor(scene, cfg) {
    this.cfg = cfg;
    this.center = new THREE.Vector3(...cfg.pos);
    this.t = 0;
    this.phase = 'idle';
    this.target = new THREE.Vector3();
    this.cooldown = 0;
    const g = new THREE.Group();
    g.position.copy(this.center);
    g.rotation.y = Math.PI;
    scene.add(g);
    this.group = g;
    const green = new THREE.MeshStandardMaterial({ color: 0x5c8a4a, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c3d22, roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), green);
    body.scale.set(1.0, 0.8, 1.15);
    body.position.y = 0.4;
    body.castShadow = true;
    g.add(body);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), green);
      eye.position.set(s * 0.3, 0.86, 0.2);
      g.add(eye);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), dark);
      pupil.position.set(s * 0.32, 0.9, 0.36);
      g.add(pupil);
      const leg = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), green);
      leg.scale.set(1.2, 0.55, 1.4);
      leg.position.set(s * 0.55, 0.18, 0.2);
      g.add(leg);
    }
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.03, 5, 20, Math.PI), dark);
    mouth.rotation.x = Math.PI / 2;
    mouth.rotation.z = Math.PI;
    mouth.position.set(0, 0.48, 0.55);
    g.add(mouth);
    this.mouth = mouth;
    this.tongue = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.03, 1, 8),
      new THREE.MeshStandardMaterial({ color: 0xd46a78, roughness: 0.5 }),
    );
    this.tongue.visible = false;
    scene.add(this.tongue);
    this.tongueTip = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), this.tongue.material);
    this.tongueTip.visible = false;
    scene.add(this.tongueTip);
  }

  reset() {
    this.phase = 'idle';
    this.t = 0;
    this.tongue.visible = false;
    this.tongueTip.visible = false;
  }

  update(dt, flyPos) {
    this.t += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.phase === 'idle') {
      this.tongue.visible = false;
      this.tongueTip.visible = false;
      if (this.t > this.cfg.period && this.center.distanceTo(flyPos) < this.cfg.range) {
        this.t = 0;
        this.phase = 'telegraph';
        this.target.copy(flyPos);
      }
    } else if (this.phase === 'telegraph') {
      this.mouth.scale.setScalar(1 + Math.sin(this.t * 30) * 0.12);
      if (this.t > 0.42) {
        this.t = 0;
        this.phase = 'strike';
        this.tongue.visible = true;
        this.tongueTip.visible = true;
      }
    } else if (this.phase === 'strike') {
      const p = clamp(this.t / 0.26, 0, 1);
      const start = this.center.clone().add(new THREE.Vector3(0, 0.55, 0.8));
      const end = this.target.clone();
      const tip = start.clone().lerp(end, p);
      const mid = start.clone().lerp(end, 0.5);
      this.tongue.position.copy(mid);
      const dir = end.clone().sub(start);
      const len = dir.length();
      this.tongue.scale.set(1, Math.max(0.1, len), 1);
      this.tongue.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      // cylinder is centred, so scale length is correct
      this.tongueTip.position.copy(tip);
      if (p >= 1) {
        this.phase = 'recover';
        this.t = 0;
      }
    } else {
      this.tongue.visible = false;
      this.tongueTip.visible = false;
      this.mouth.scale.setScalar(1);
      if (this.t > 0.8) {
        this.phase = 'idle';
        this.t = 0;
      }
    }
  }

  contact(p) {
    if (this.phase !== 'strike' || this.cooldown > 0) return null;
    if (p.distanceTo(this.tongueTip.position) < 0.9) {
      this.cooldown = 1.5;
      return {
        kind: 'frog',
        damage: this.cfg.damage,
        knock: this.cfg.knock,
        dir: new THREE.Vector3(p.x - this.center.x, 0.2, p.z - this.center.z).normalize(),
        toast: 'Frog tongue!',
      };
    }
    return null;
  }
}

export class Hazards {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.fan = new Fan(scene, HAZARDS.fan);
    this.hand = new Hand(scene, HAZARDS.hand);
    this.web = new Web(scene, HAZARDS.web);
    this.frog = new Frog(scene, HAZARDS.frog);
    // flypaper was a huge yellow slab in the chase camera; the room has enough
    // hazards without it, so it is not spawned in this build.
    this.list = [this.fan, this.hand, this.web, this.frog];
  }

  update(dt, t, flyPos) {
    this.fan.update(dt);
    this.hand.update(dt, flyPos);
    this.web.update(dt, t);
    this.frog.update(dt, flyPos);
  }

  contacts(p) {
    const out = [];
    for (const h of this.list) {
      const c = h.contact?.(p);
      if (c) out.push(c);
    }
    return out;
  }

  reset() {
    this.hand.reset();
    this.frog.reset();
  }
}
