// FLYHUNT — the room.
// A warm kitchen / fruit market at dusk: tiled floor, counter and fruit bowl,
// shelves, a moonlit window, a hanging lamp, a ceiling fan, crates, flypaper,
// a spider web, fruit bowl, warm lamps and a big open fly space.

import * as THREE from 'three';
import { ROOM, PERCHES, WIND, LIGHT, HAZARDS } from '../config.js';
import { Props } from './props.js';
import { Visitor } from './visitor.js';
import { Hazards } from './hazards.js';
import { clamp } from './rng.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function canvasTex(w, h, draw, repeat = null) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

function makeFloorTex() {
  return canvasTex(
    512,
    512,
    (g) => {
      g.fillStyle = '#4d4b3d';
      g.fillRect(0, 0, 512, 512);
      const n = 4;
      const s = 512 / n;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          g.fillStyle = (x + y) % 2 ? '#666453' : '#5d5b4b';
          g.fillRect(x * s + 3, y * s + 3, s - 6, s - 6);
          for (let i = 0; i < 26; i++) {
            g.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`;
            g.fillRect(x * s + Math.random() * s, y * s + Math.random() * s, 2, 2);
          }
        }
      }
      g.strokeStyle = 'rgba(46,44,34,0.9)';
      g.lineWidth = 5;
      for (let i = 0; i <= n; i++) {
        g.beginPath();
        g.moveTo(i * s, 0);
        g.lineTo(i * s, 512);
        g.stroke();
        g.beginPath();
        g.moveTo(0, i * s);
        g.lineTo(512, i * s);
        g.stroke();
      }
      g.strokeStyle = 'rgba(232,178,92,0.045)';
      g.lineWidth = 1;
      for (let i = 0; i <= n; i++) {
        g.beginPath();
        g.moveTo(i * s + 3, 0);
        g.lineTo(i * s + 3, 512);
        g.stroke();
      }
    },
    [7, 7],
  );
}

function makeWoodTex() {
  return canvasTex(
    256,
    256,
    (g) => {
      g.fillStyle = '#3a2a1b';
      g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 20; i++) {
        g.strokeStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.08})`;
        g.lineWidth = 1 + Math.random() * 2;
        g.beginPath();
        const y = Math.random() * 256;
        g.moveTo(0, y);
        g.bezierCurveTo(80, y + Math.random() * 14 - 7, 180, y + Math.random() * 14 - 7, 256, y);
        g.stroke();
      }
      for (let i = 0; i < 8; i++) {
        g.fillStyle = 'rgba(255,220,170,0.03)';
        g.fillRect(0, Math.random() * 256, 256, 1);
      }
    },
    [3, 1],
  );
}

function makeWallTex() {
  return canvasTex(
    512,
    256,
    (g) => {
      g.fillStyle = '#85806d';
      g.fillRect(0, 0, 512, 256);
      for (let i = 0; i < 120; i++) {
        g.fillStyle = `rgba(255,245,220,${Math.random() * 0.03})`;
        g.fillRect(Math.random() * 512, Math.random() * 256, 2, 2);
      }
      for (let i = 0; i < 6; i++) {
        const x = i * 86;
        g.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(60,50,38,0.04)';
        g.fillRect(x, 0, 86, 256);
        g.strokeStyle = 'rgba(80,68,52,0.12)';
        g.strokeRect(x + 4, 4, 78, 248);
      }
      g.fillStyle = 'rgba(120,95,65,0.16)';
      g.fillRect(0, 180, 512, 2);
    },
    [3, 1],
  );
}

function makeRugTex(inner = '#8a5b46', outer = '#47675a') {
  return canvasTex(512, 512, (g) => {
    g.clearRect(0, 0, 512, 512);
    g.fillStyle = inner;
    g.beginPath();
    g.arc(256, 256, 252, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = outer;
    g.lineWidth = 18;
    g.beginPath();
    g.arc(256, 256, 238, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(255,245,220,0.28)';
    g.lineWidth = 3;
    for (const r of [188, 150, 112]) {
      g.beginPath();
      g.arc(256, 256, r, 0, Math.PI * 2);
      g.stroke();
    }
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      g.fillStyle = 'rgba(255,245,220,0.22)';
      g.beginPath();
      g.arc(256 + Math.cos(a) * 168, 256 + Math.sin(a) * 168, 5, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = outer;
    g.beginPath();
    g.arc(256, 256, 48, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,245,220,0.5)';
    g.beginPath();
    g.arc(256, 256, 18, 0, Math.PI * 2);
    g.fill();
  });
}

function makeWindowTex() {
  return canvasTex(512, 384, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 384);
    grad.addColorStop(0, '#0d1a2f');
    grad.addColorStop(0.55, '#1d3b5c');
    grad.addColorStop(1, '#c58b5e');
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 384);
    for (let i = 0; i < 80; i++) {
      g.fillStyle = `rgba(220,240,255,${0.15 + Math.random() * 0.5})`;
      g.fillRect(Math.random() * 512, Math.random() * 200, 1.2, 1.2);
    }
    g.fillStyle = 'rgba(230,240,255,0.78)';
    g.beginPath();
    g.arc(380, 92, 34, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(230,240,255,0.12)';
    g.beginPath();
    g.arc(380, 92, 62, 0, Math.PI * 2);
    g.fill();
    // distant rooftops
    g.fillStyle = '#0b141d';
    for (let i = 0; i < 9; i++) {
      const x = i * 64 - 20;
      const h = 40 + Math.random() * 60;
      g.fillRect(x, 384 - h, 56, h);
    }
  });
}

function labelTex(text, color, sub = '') {
  return canvasTex(512, 192, (g) => {
    g.clearRect(0, 0, 512, 192);
    g.fillStyle = 'rgba(8,12,10,0.78)';
    g.beginPath();
    g.roundRect(10, 10, 492, 172, 34);
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = color;
    g.font = '700 74px "Bricolage Grotesque", sans-serif';
    g.textAlign = 'center';
    g.fillText(text, 256, 94);
    if (sub) {
      g.fillStyle = 'rgba(236,232,216,0.66)';
      g.font = '500 28px "DM Mono", monospace';
      g.fillText(sub, 256, 143);
    }
  });
}

function glowTex() {
  return canvasTex(128, 128, (g) => {
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.25, 'rgba(255,220,170,0.55)');
    grd.addColorStop(1, 'rgba(255,180,100,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  });
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.perches = PERCHES.map((p, i) => ({ ...p, id: i, pos: V(...p.pos), normal: V(...p.normal), danger: 0, visits: 0 }));
    // no big fruit balls in this build: the high-definition bowl + berries are
    // the fruit bowl, and the fly never lands on / wedges into a sphere.
    this.foods = [];
    this.props = [];
    this.wind = { dir: V(1, 0, 0.4).normalize(), strength: WIND.strength, gust: 0, nextGust: 4, gustLeft: 0, gustDir: V(1, 0, 0.4) };
    this.dayT = LIGHT.start * LIGHT.dayLength;
    this.night = 0;
    this.time = 0;
    this.dust = null;
    this.crates = [];
    this.counterBox = null;

    this.buildLights();
    this.buildRoom();
    this.buildDust();
    this.hazards = new Hazards(scene, this);
    this.propsLoader = new Props(scene, this);
    this.propsLoader.loadAll();
    this.visitor = new Visitor(scene, this);
  }

  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xdde6d8, 0x5c4d3a, 1.05);
    this.scene.add(this.hemi);

    this.key = new THREE.DirectionalLight(0xfff0d8, 2.0);
    this.key.position.set(8, 16, 10);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.camera.left = -18;
    this.key.shadow.camera.right = 18;
    this.key.shadow.camera.top = 18;
    this.key.shadow.camera.bottom = -18;
    this.key.shadow.camera.near = 1;
    this.key.shadow.camera.far = 60;
    this.key.shadow.bias = -0.0008;
    this.key.shadow.radius = 2.5;
    this.scene.add(this.key);

    this.moon = new THREE.DirectionalLight(0x9fc4ff, 1.1);
    this.moon.position.set(14, 9, 0);
    this.scene.add(this.moon);

    this.lampLight = new THREE.PointLight(0xffc06c, 3.0, 20, 2);
    this.lampLight.position.set(-5.4, 8.75, 1.9);
    // one shadow-casting key light is enough; the lamp is a soft fill
    this.lampLight.castShadow = false;
    this.scene.add(this.lampLight);

    this.windowLight = new THREE.PointLight(0xbcd8ff, 1.0, 20, 2);
    this.windowLight.position.set(11.5, 5.0, 0);
    this.scene.add(this.windowLight);

    this.fill = new THREE.AmbientLight(0xffd2a0, 0.12);
    this.scene.add(this.fill);

    // two ceiling work-lights: enough to read the kitchen, cheap to render
    this.ceilingLights = [];
    for (const [x, z] of [[-5, -4], [6, 7]]) {
      const l = new THREE.PointLight(0xffd7a0, 1.0, 18, 2);
      l.position.set(x, 9.3, z);
      this.scene.add(l);
      this.ceilingLights.push(l);
    }

    this.scene.background = new THREE.Color('#3f3c33');
    this.scene.fog = new THREE.FogExp2('#3f3c33', 0.013);
  }

  buildRoom() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM.w, ROOM.d),
      new THREE.MeshStandardMaterial({ map: makeFloorTex(), roughness: 0.86, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // circular rug under the table + a round doormat at the visitor door
    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(3.15, 64),
      new THREE.MeshStandardMaterial({ map: makeRugTex(), roughness: 0.96 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(3.2, 0.018, 3.4);
    rug.receiveShadow = true;
    this.scene.add(rug);
    const mat = new THREE.Mesh(
      new THREE.CircleGeometry(1.25, 48),
      new THREE.MeshStandardMaterial({ map: makeRugTex('#6f5b43', '#3f5548'), roughness: 1 }),
    );
    mat.rotation.x = -Math.PI / 2;
    mat.position.set(12.6, 0.02, 8.5);
    mat.receiveShadow = true;
    this.scene.add(mat);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM.w, ROOM.d),
      new THREE.MeshStandardMaterial({ color: 0x736e5e, roughness: 1 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = ROOM.h;
    ceiling.receiveShadow = true;
    this.scene.add(ceiling);

    // glowing ceiling panels
    const panelMat = new THREE.MeshBasicMaterial({ color: 0xfff0cf, toneMapped: false });
    for (const [x, z, w, d] of [[0, -4, 9, 2.2], [0, 8, 9, 2.2], [-8, 2, 2.2, 9], [8, 2, 2.2, 9]]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), panelMat);
      panel.position.set(x, ROOM.h - 0.08, z);
      this.scene.add(panel);
    }

    // beams
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x221d16, roughness: 0.9 });
    for (const z of [-9, 0, 9]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(ROOM.w, 0.28, 0.5), beamMat);
      b.position.set(0, ROOM.h - 0.15, z);
      b.castShadow = true;
      this.scene.add(b);
    }

    const wallTex = makeWallTex();
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.94 });
    const wallGeo = new THREE.PlaneGeometry(ROOM.w, ROOM.h);
    for (const [x, z, ry] of [
      [0, -ROOM.halfD, 0],
      [0, ROOM.halfD, Math.PI],
      [-ROOM.halfW, 0, Math.PI / 2],
      [ROOM.halfW, 0, -Math.PI / 2],
    ]) {
      const m = new THREE.Mesh(wallGeo, wallMat.clone());
      m.position.set(x, ROOM.h / 2, z);
      m.rotation.y = ry;
      m.receiveShadow = true;
      this.scene.add(m);
    }

    // baseboard + trim
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x2b2419, roughness: 0.7 });
    for (const [x, z, w, ry] of [
      [0, -ROOM.halfD + 0.2, ROOM.w, 0],
      [0, ROOM.halfD - 0.2, ROOM.w, 0],
      [-ROOM.halfW + 0.2, 0, ROOM.d, Math.PI / 2],
      [ROOM.halfW - 0.2, 0, ROOM.d, Math.PI / 2],
    ]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.28, 0.18), trimMat);
      b.position.set(x, 0.14, z);
      b.rotation.y = ry;
      b.receiveShadow = true;
      this.scene.add(b);
    }

    // counter along the back wall
    const wood = makeWoodTex();
    const counterMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.64, metalness: 0.06 });
    const counter = new THREE.Mesh(new THREE.BoxGeometry(26, 2.7, 2.2), counterMat);
    counter.position.set(0, 1.35, -12.7);
    counter.castShadow = true;
    counter.receiveShadow = true;
    this.scene.add(counter);
    this.counterBox = { c: new THREE.Vector3(0, 1.35, -12.7), h: new THREE.Vector3(13.0, 1.35, 1.1) };
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(26.4, 0.18, 2.5),
      new THREE.MeshStandardMaterial({ color: 0x7b5c39, roughness: 0.38, metalness: 0.1 }),
    );
    top.position.set(0, 2.79, -12.66);
    top.castShadow = true;
    top.receiveShadow = true;
    this.scene.add(top);

    // cabinet doors + handles
    for (let i = 0; i < 7; i++) {
      const x = -11.4 + i * 3.8;
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(3.35, 2.1, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x2d2217, roughness: 0.78 }),
      );
      door.position.set(x, 1.3, -11.56);
      door.receiveShadow = true;
      this.scene.add(door);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6), new THREE.MeshStandardMaterial({ color: 0xb6925e, metalness: 0.7, roughness: 0.3 }));
      handle.position.set(x + 1.2, 1.3, -11.48);
      this.scene.add(handle);
    }

    // shelves on the left wall
    const shelfMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.7 });
    for (const y of [3.8, 6.5]) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 17), shelfMat);
      shelf.position.set(-13.6, y, -1);
      shelf.castShadow = true;
      shelf.receiveShadow = true;
      this.scene.add(shelf);
      // brackets
      for (const z of [-7, 0, 7]) {
        const br = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.12), shelfMat);
        br.position.set(-13.35, y - 0.2, z);
        this.scene.add(br);
      }
    }
    // jars on shelves
    for (let i = 0; i < 10; i++) {
      const side = i % 2;
      const y = side ? 6.5 : 3.8;
      const z = -8 + i * 1.6;
      const h = 0.55 + (i % 3) * 0.18;
      const jar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.23, 0.22, h, 12),
        new THREE.MeshStandardMaterial({
          color: ['#5c3f2a', '#3c4a35', '#5a2e2a', '#4a4130'][i % 4],
          roughness: 0.34,
          metalness: 0.12,
          transparent: true,
          opacity: 0.9,
        }),
      );
      jar.position.set(-13.35, y + 0.08 + h / 2, z);
      jar.castShadow = true;
      this.scene.add(jar);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 12), new THREE.MeshStandardMaterial({ color: 0xb6925e, metalness: 0.6, roughness: 0.3 }));
      lid.position.set(-13.35, y + 0.08 + h + 0.03, z);
      this.scene.add(lid);
    }

    // window on the right wall
    const win = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 4.6),
      new THREE.MeshBasicMaterial({ map: makeWindowTex(), color: 0xbcd8ff, toneMapped: false }),
    );
    win.position.set(13.86, 5.25, 0);
    win.rotation.y = -Math.PI / 2;
    this.scene.add(win);
    this.windowMat = win.material;

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b2117, roughness: 0.75 });
    for (const [y, h] of [[5.25, 0.16], [2.95, 0.18], [7.55, 0.18]]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.22, h, 6.9), frameMat);
      f.position.set(13.72, y, 0);
      this.scene.add(f);
    }
    for (const z of [-3.15, 0, 3.15]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.8, 0.14), frameMat);
      f.position.set(13.72, 5.25, z);
      this.scene.add(f);
    }
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.22, 7.2), frameMat);
    sill.position.set(13.4, 2.85, 0);
    sill.castShadow = true;
    this.scene.add(sill);

    // moon glow sprite on the window
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex(), color: 0xbfd8ff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    moon.scale.set(4.0, 4.0, 1);
    moon.position.set(13.55, 6.0, 0.4);
    this.scene.add(moon);
    this.moonSprite = moon;

    // hanging lamp
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.1, 6), new THREE.MeshStandardMaterial({ color: 0x0d0d0d }));
    cable.position.set(-5.4, 9.95, 1.9);
    this.scene.add(cable);
    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(1.05, 0.7, 24, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x3a2a1b, metalness: 0.35, roughness: 0.5, side: THREE.DoubleSide }),
    );
    shade.position.set(-5.4, 8.72, 1.9);
    shade.rotation.x = Math.PI;
    shade.castShadow = true;
    this.scene.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }));
    bulb.position.set(-5.4, 8.44, 1.9);
    this.scene.add(bulb);
    this.bulb = bulb;
    const lampGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: 0xffc070, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    lampGlow.scale.set(2.8, 2.8, 1);
    lampGlow.position.copy(bulb.position);
    this.scene.add(lampGlow);
    this.lampGlow = lampGlow;

    // light shafts
    const shaftMat = new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0.035, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(2.6, 7.2, 20, 1, true), shaftMat);
    shaft.position.set(-5.4, 5.0, 1.9);
    this.scene.add(shaft);
    const moonShaftMat = shaftMat.clone();
    moonShaftMat.color.set(0x8fb6ff);
    moonShaftMat.opacity = 0.028;
    const moonShaft = new THREE.Mesh(new THREE.ConeGeometry(3.0, 11, 20, 1, true), moonShaftMat);
    moonShaft.position.set(10.2, 5.4, 0);
    moonShaft.rotation.z = -0.55;
    this.scene.add(moonShaft);

    // crates
    const crateTex = makeWoodTex();
    for (const [x, z, s, y] of [
      [6.8, 8.4, 1.7, 0],
      [8.3, 7.3, 1.15, 0],
      [-2.0, 9.7, 1.35, 0],
      [10.8, -10.2, 1.5, 0],
    ]) {
      const c = new THREE.Mesh(
        new THREE.BoxGeometry(s, s, s),
        new THREE.MeshStandardMaterial({ map: crateTex, color: 0x6a4a2c, roughness: 0.85 }),
      );
      c.position.set(x, y + s / 2, z);
      c.rotation.y = Math.random() * 0.3;
      c.castShadow = true;
      c.receiveShadow = true;
      this.scene.add(c);
      this.crates.push({
        c: new THREE.Vector3(x, y + s / 2, z),
        h: new THREE.Vector3(s / 2, s / 2, s / 2),
        ry: c.rotation.y,
      });
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(c.geometry),
        new THREE.LineBasicMaterial({ color: 0x1b120a, transparent: true, opacity: 0.6 }),
      );
      edge.position.copy(c.position);
      edge.rotation.copy(c.rotation);
      this.scene.add(edge);
    }

    // pipe details on the back wall
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x4b4438, metalness: 0.55, roughness: 0.4 });
    for (const [x, y, len, axis] of [[-11.4, 8.7, 4.3, 'y'], [12.0, 8.1, 5.0, 'y']]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, len, 8), pipeMat);
      p.position.set(x, y, -13.5);
      this.scene.add(p);
    }
    for (const y of [6.2, 7.4]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 23, 8), pipeMat);
      p.rotation.z = Math.PI / 2;
      p.position.set(0, y, -13.6);
      this.scene.add(p);
    }

    // small counter props
    const propMat = new THREE.MeshStandardMaterial({ color: 0x3f4b3e, roughness: 0.6, metalness: 0.2 });
    for (let i = 0; i < 3; i++) {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.55, 12), propMat);
      can.position.set(9.4 + i * 0.7, 3.13, -12.0);
      can.castShadow = true;
      this.scene.add(can);
    }
  }

  buildDust() {
    const n = 360;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * ROOM.w;
      pos[i * 3 + 1] = 0.5 + Math.random() * (ROOM.h - 1);
      pos[i * 3 + 2] = (Math.random() - 0.5) * ROOM.d;
      seed[i] = Math.random() * 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffd7a0,
      size: 0.035,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.dust = { points: pts, pos, seed, n };
  }

  /**
   * Keep the fly out of the solid props. The big fruit spheres are the classic
   * "stuck in a ball" trap; crates and the counter are here too. Returns true
   * if a correction happened so the flight model can scrub speed.
   */
  resolveCollisions(pos, radius = 0.48, vel = null) {
    let hit = false;
    // fruit spheres (treat them as solid balls, with a little forgiveness on top
    // so the fly can still land and feed)
    for (const f of this.foods) {
      const dx = pos.x - f.pos.x;
      const dy = pos.y - f.pos.y;
      const dz = pos.z - f.pos.z;
      const rr = f.r + radius * 0.62;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > rr * rr || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      const n = new THREE.Vector3(dx / d, dy / d, dz / d);
      pos.copy(f.pos).addScaledVector(n, rr + 0.002);
      if (vel) {
        const vn = vel.dot(n);
        if (vn < 0) vel.addScaledVector(n, -vn * 1.5);
      }
      hit = true;
    }
    // the big visitor is a solid cylinder
    if (this.visitor?.active) {
      const dx = pos.x - this.visitor.pos.x;
      const dz = pos.z - this.visitor.pos.z;
      const rd = Math.hypot(dx, dz);
      if (rd < 1.05 && pos.y < 5.7) {
        const n = new THREE.Vector3(dx / (rd || 1), 0, dz / (rd || 1));
        pos.x = this.visitor.pos.x + n.x * 1.05;
        pos.z = this.visitor.pos.z + n.z * 1.05;
        if (vel) vel.addScaledVector(n, 1.5);
        hit = true;
      }
    }

    // high-def table / furniture colliders
    for (const c of this.props) {
      const dx = pos.x - c.c.x;
      const dy = pos.y - c.c.y;
      const dz = pos.z - c.c.z;
      if (Math.abs(dx) < c.h.x + radius && Math.abs(dy) < c.h.y + radius && Math.abs(dz) < c.h.z + radius) {
        const px = c.h.x + radius - Math.abs(dx);
        const py = c.h.y + radius - Math.abs(dy);
        const pz = c.h.z + radius - Math.abs(dz);
        if (py <= px && py <= pz) pos.y = c.c.y + Math.sign(dy || 1) * (c.h.y + radius);
        else if (px <= pz) pos.x = c.c.x + Math.sign(dx || 1) * (c.h.x + radius);
        else pos.z = c.c.z + Math.sign(dz || 1) * (c.h.z + radius);
        hit = true;
      }
    }
    // counter (axis-aligned enough)
    if (this.counterBox) {
      const b = this.counterBox;
      const dx = pos.x - b.c.x;
      const dy = pos.y - b.c.y;
      const dz = pos.z - b.c.z;
      if (Math.abs(dx) < b.h.x + radius && Math.abs(dy) < b.h.y + radius && Math.abs(dz) < b.h.z + radius) {
        const px = b.h.x + radius - Math.abs(dx);
        const py = b.h.y + radius - Math.abs(dy);
        const pz = b.h.z + radius - Math.abs(dz);
        if (py <= px && py <= pz) {
          pos.y = b.c.y + Math.sign(dy || 1) * (b.h.y + radius);
          if (vel && Math.sign(vel.y) !== Math.sign(dy || 1)) vel.y *= -0.2;
        } else if (px <= pz) {
          pos.x = b.c.x + Math.sign(dx || 1) * (b.h.x + radius);
          if (vel && Math.sign(vel.x) !== Math.sign(dx || 1)) vel.x *= -0.2;
        } else {
          pos.z = b.c.z + Math.sign(dz || 1) * (b.h.z + radius);
          if (vel && Math.sign(vel.z) !== Math.sign(dz || 1)) vel.z *= -0.2;
        }
        hit = true;
      }
    }
    // crates
    for (const c of this.crates) {
      const dx = pos.x - c.c.x;
      const dy = pos.y - c.c.y;
      const dz = pos.z - c.c.z;
      if (Math.abs(dx) < c.h.x + radius && Math.abs(dy) < c.h.y + radius && Math.abs(dz) < c.h.z + radius) {
        const px = c.h.x + radius - Math.abs(dx);
        const py = c.h.y + radius - Math.abs(dy);
        const pz = c.h.z + radius - Math.abs(dz);
        if (py <= px && py <= pz) {
          pos.y = c.c.y + Math.sign(dy || 1) * (c.h.y + radius);
          if (vel && Math.sign(vel.y) !== Math.sign(dy || 1)) vel.y *= -0.2;
        } else if (px <= pz) {
          pos.x = c.c.x + Math.sign(dx || 1) * (c.h.x + radius);
          if (vel && Math.sign(vel.x) !== Math.sign(dx || 1)) vel.x *= -0.2;
        } else {
          pos.z = c.c.z + Math.sign(dz || 1) * (c.h.z + radius);
          if (vel && Math.sign(vel.z) !== Math.sign(dz || 1)) vel.z *= -0.2;
        }
        hit = true;
      }
    }
    return hit;
  }

  /**
   * Keep the chase camera out of fruit / crates / the counter. Without this the
   * camera can sit inside an apple when the fly hunts around the fruit bowl.
   */
  cameraSafe(desired, focus) {
    const p = desired.clone();
    for (let pass = 0; pass < 3; pass++) {
      for (const f of this.foods) {
        const min = f.r + 0.55;
        const d = p.distanceTo(f.pos);
        if (d < min && d > 1e-4) {
          p.copy(f.pos).addScaledVector(p.clone().sub(f.pos).normalize(), min);
          // lift over the fruit instead of letting it fill the lens
          p.y = Math.max(p.y, f.pos.y + f.r + 0.95);
        }
      }
      if (this.counterBox) {
        const b = this.counterBox;
        const pad = 0.6;
        if (
          Math.abs(p.x - b.c.x) < b.h.x + pad &&
          Math.abs(p.y - b.c.y) < b.h.y + pad &&
          Math.abs(p.z - b.c.z) < b.h.z + pad
        ) {
          const px = b.h.x + pad - Math.abs(p.x - b.c.x);
          const py = b.h.y + pad - Math.abs(p.y - b.c.y);
          const pz = b.h.z + pad - Math.abs(p.z - b.c.z);
          if (py <= px && py <= pz) p.y = b.c.y + Math.sign(p.y - b.c.y || 1) * (b.h.y + pad);
          else if (px <= pz) p.x = b.c.x + Math.sign(p.x - b.c.x || 1) * (b.h.x + pad);
          else p.z = b.c.z + Math.sign(p.z - b.c.z || 1) * (b.h.z + pad);
        }
      }
      for (const c of this.props) {
        // lift the chase camera over the high-def table instead of clipping it
        if (
          Math.abs(p.x - c.c.x) < c.h.x + 0.9 &&
          Math.abs(p.z - c.c.z) < c.h.z + 0.9 &&
          p.y < c.c.y + c.h.y + 0.8
        ) {
          p.y = c.c.y + c.h.y + 0.8;
        }
      }
      if (this.visitor?.active && p.y < 5.9) {
        const dv = Math.hypot(p.x - this.visitor.pos.x, p.z - this.visitor.pos.z);
        if (dv < 1.45) {
          p.x = this.visitor.pos.x + ((p.x - this.visitor.pos.x) / (dv || 1)) * 1.45;
          p.z = this.visitor.pos.z + ((p.z - this.visitor.pos.z) / (dv || 1)) * 1.45;
        }
      }
      for (const c of this.crates) {
        const pad = 0.6;
        if (
          Math.abs(p.x - c.c.x) < c.h.x + pad &&
          Math.abs(p.y - c.c.y) < c.h.y + pad &&
          Math.abs(p.z - c.c.z) < c.h.z + pad
        ) {
          const px = c.h.x + pad - Math.abs(p.x - c.c.x);
          const py = c.h.y + pad - Math.abs(p.y - c.c.y);
          const pz = c.h.z + pad - Math.abs(p.z - c.c.z);
          if (py <= px && py <= pz) p.y = c.c.y + Math.sign(p.y - c.c.y || 1) * (c.h.y + pad);
          else if (px <= pz) p.x = c.c.x + Math.sign(p.x - c.c.x || 1) * (c.h.x + pad);
          else p.z = c.c.z + Math.sign(p.z - c.c.z || 1) * (c.h.z + pad);
        }
      }
    }
    p.x = Math.max(-ROOM.halfW + 0.6, Math.min(ROOM.halfW - 0.6, p.x));
    p.z = Math.max(-ROOM.halfD + 0.6, Math.min(ROOM.halfD - 0.6, p.z));
    p.y = Math.max(0.65, Math.min(ROOM.h - 0.55, p.y));
    const fd = p.distanceTo(focus);
    if (fd < 1.1) {
      p.addScaledVector(p.clone().sub(focus).normalize(), 1.1 - fd);
      p.y += 0.5;
    }
    return p;
  }

  /** Return the current wind acceleration for the fly. */
  windAccel() {
    if (this.windEnabled === false) return new THREE.Vector3();
    const w = this.wind;
    const s = w.strength + w.gust;
    return w.dir.clone().multiplyScalar(s);
  }

  update(dt, t, flyPos) {
    this.time = t;
    this.hazards.update(dt, t, flyPos);
    this.visitor?.update(dt, t, flyPos);

    // day / night cycle
    this.dayT += dt;
    const phase = (this.dayT % LIGHT.dayLength) / LIGHT.dayLength;
    const night = (clamp((phase - 0.62) / 0.18, 0, 1) * clamp((0.96 - phase) / 0.10, 0, 1)) * 0.55;
    this.night += (night - this.night) * Math.min(1, dt * 0.8);
    const d = this.night;
    this.hemi.intensity = 1.05 - d * 0.25;
    this.key.intensity = 2.0 - d * 0.7;
    this.key.color.setHex(d > 0.28 ? 0xffd6b0 : 0xfff0d8);
    this.moon.intensity = 0.8 + d * 1.1;
    this.windowLight.intensity = 1.0 + d * 0.5;
    this.lampLight.intensity = 3.0 + d * 0.9;
    this.fill.intensity = 0.12 - d * 0.04;
    for (const l of this.ceilingLights || []) l.intensity = 0.85 - d * 0.2;
    this.lampGlow.material.opacity = 0.45 + d * 0.25;
    this.bulb.material.color.setHex(d > 0.4 ? 0xffc070 : 0xffe2b0);
    this.windowMat.color.setHex(d > 0.4 ? 0x9fc4ff : 0xffd9a0);
    this.moonSprite.material.opacity = 0.2 + d * 0.6;
    this.scene.background.setHex(d > 0.28 ? 0x2f3030 : 0x3f3c33);
    this.scene.fog.color.copy(this.scene.background);

    // wind gusts
    const w = this.wind;
    w.nextGust -= dt;
    if (w.nextGust <= 0) {
      w.nextGust = WIND.gustEvery[0] + Math.random() * (WIND.gustEvery[1] - WIND.gustEvery[0]);
      w.gustLeft = WIND.gustTime[0] + Math.random() * (WIND.gustTime[1] - WIND.gustTime[0]);
      const a = Math.random() * Math.PI * 2;
      w.gustDir.set(Math.cos(a), (Math.random() - 0.5) * 0.25, Math.sin(a)).normalize();
      this.gustBurst?.();
    }
    if (w.gustLeft > 0) {
      w.gustLeft -= dt;
      w.gust += (WIND.gustStrength - w.gust) * Math.min(1, dt * 3.5);
      w.dir.lerp(w.gustDir, Math.min(1, dt * 2)).normalize();
    } else {
      w.gust += (0 - w.gust) * Math.min(1, dt * 1.5);
      const a = t * 0.08;
      w.dir.lerp(V(Math.cos(a), 0.05, Math.sin(a)).normalize(), Math.min(1, dt * 0.1)).normalize();
    }

    // dust drift
    if (this.dust) {
      const { pos, seed, n } = this.dust;
      const wa = w.dir;
      const gust = w.strength + w.gust;
      for (let i = 0; i < n; i++) {
        const k = i * 3;
        pos[k] += (wa.x * gust * 0.09 + Math.sin(t * 0.4 + seed[i]) * 0.002) * dt * 60;
        pos[k + 1] += (Math.sin(t * 0.7 + seed[i] * 2) * 0.0025 + wa.y * gust * 0.03) * dt * 60;
        pos[k + 2] += (wa.z * gust * 0.09 + Math.cos(t * 0.33 + seed[i]) * 0.002) * dt * 60;
        if (pos[k] > ROOM.halfW) pos[k] = -ROOM.halfW;
        if (pos[k] < -ROOM.halfW) pos[k] = ROOM.halfW;
        if (pos[k + 1] > ROOM.h - 0.4) pos[k + 1] = 0.4;
        if (pos[k + 1] < 0.4) pos[k + 1] = ROOM.h - 0.4;
        if (pos[k + 2] > ROOM.halfD) pos[k + 2] = -ROOM.halfD;
        if (pos[k + 2] < -ROOM.halfD) pos[k + 2] = ROOM.halfD;
      }
      this.dust.points.geometry.attributes.position.needsUpdate = true;
    }

  }

  perch(i) {
    return this.perches[i % this.perches.length];
  }

  reset() {
    this.hazards.reset();
  }
}
