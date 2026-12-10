// FLYHUNT — compound vision.
// Two real scene renders (left/right eye) at 128², snapped to ~34×24 hex
// ommatidia in a fragment shader. Also exposes the shared 4×4 retinal mosaic
// used by the auto-pilot and the 720-neuron brain panel, plus looming and
// optical-flow signals.

import * as THREE from 'three';
import { VISION } from '../config.js';
import { clamp, wrapPi } from './rng.js';

const VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FS = /* glsl */ `
precision highp float;
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uHex;
uniform float uTime;
uniform vec3 uTint;
uniform float uPower;
varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec2 hexCenter(vec2 p, float size) {
  const float SQ3 = 1.7320508075688772;
  float q = (SQ3 / 3.0 * p.x - p.y / 3.0) / size;
  float r = (2.0 / 3.0 * p.y) / size;
  float x = q;
  float z = r;
  float y = -x - z;
  float rx = floor(x + 0.5);
  float ry = floor(y + 0.5);
  float rz = floor(z + 0.5);
  float dx = abs(rx - x);
  float dy = abs(ry - y);
  float dz = abs(rz - z);
  if (dx > dy && dx > dz) { rx = -ry - rz; }
  else if (dy > dz) { ry = -rx - rz; }
  else { rz = -rx - ry; }
  return vec2(size * SQ3 * (rx + rz * 0.5), size * 1.5 * rz);
}

void main() {
  vec2 p = vUv * uRes;
  vec2 c = hexCenter(p, uHex);
  vec2 uv = clamp(c / uRes, vec2(0.001), vec2(0.999));
  float d = length(p - c) / uHex;

  vec3 col = texture2D(uScene, uv).rgb;
  // per-ommatidium gain, as if each lens has its own pigment
  float cell = hash(floor(c / max(1.0, uHex)));
  col *= 0.78 + 0.30 * cell;

  // lens rim + glassy centre
  float rim = smoothstep(0.66, 1.0, d);
  col *= 1.0 - rim * 0.58;
  col += vec3(0.045, 0.036, 0.028) * smoothstep(0.40, 0.0, d);

  // a whisper of chromatic aberration at the lens edge
  vec2 ca = normalize(p - c + vec2(0.001)) * (d * 0.55 / uRes);
  col.r = mix(col.r, texture2D(uScene, clamp(uv + ca, 0.001, 0.999)).r, 0.55);
  col.b = mix(col.b, texture2D(uScene, clamp(uv - ca, 0.001, 0.999)).b, 0.45);

  // lift the deep shadows so the eye actually shows the room at night
  col = pow(max(col, 0.0), vec3(0.66));
  col += vec3(0.055, 0.046, 0.032);

  // compound-eye field falloff + fine scan
  vec2 q = vUv * 2.0 - 1.0;
  float rr = length(q);
  col *= smoothstep(1.18, 0.28, rr);
  col *= 0.965 + 0.035 * sin(uTime * 5.0 + vUv.y * 96.0);
  col = mix(col * uTint * 1.24, col, 0.48) * uPower;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Vision {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.cols = VISION.retinaCols;
    this.rows = VISION.retinaRows;
    this.retina = new Float32Array(this.cols * this.rows);
    this.retinaSmooth = new Float32Array(this.cols * this.rows);
    this.flow = [];
    this.time = 0;
    this.loom = 0;
    this.lastTarget = null;
    this.lastAng = 0;
    this.eyeWorld = { left: new THREE.Vector3(), right: new THREE.Vector3() };
    this.quat = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._m = new THREE.Matrix4();

    const size = VISION.eyeRts;
    const opts = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    this.targets = {
      left: new THREE.WebGLRenderTarget(size, size, opts),
      right: new THREE.WebGLRenderTarget(size, size, opts),
    };
    this.targets.left.texture.colorSpace = THREE.SRGBColorSpace;
    this.targets.right.texture.colorSpace = THREE.SRGBColorSpace;

    this.cameras = {
      left: new THREE.PerspectiveCamera(VISION.fov, 1, VISION.near, VISION.far),
      right: new THREE.PerspectiveCamera(VISION.fov, 1, VISION.near, VISION.far),
    };
    for (const c of Object.values(this.cameras)) {
      c.layers.set(0); // world only; the fly body (layer 1) is not in its own view
    }

    this.material = new THREE.ShaderMaterial({
      vertexShader: VS,
      fragmentShader: FS,
      uniforms: {
        uScene: { value: this.targets.left.texture },
        uRes: { value: new THREE.Vector2(size, size) },
        uHex: { value: size / VISION.hexCols },
        uTime: { value: 0 },
        uTint: { value: new THREE.Color(0xffcf9a) },
        uPower: { value: 1.0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  setSize(w, h) {
    this.canvasW = w;
    this.canvasH = h;
  }

  /** Position both eye cameras using the fly's eye anchors + orientation. */
  updateCameras(eyeWorld, quat) {
    this.quat.copy(quat);
    this._v.set(0, 0, 1).applyQuaternion(quat); // forward
    const fwd = this._v.clone();
    this._v.set(1, 0, 0).applyQuaternion(quat); // right
    const right = this._v.clone();
    this._v.set(0, 1, 0).applyQuaternion(quat); // up
    const up = this._v.clone();
    for (const side of ['left', 'right']) {
      const cam = this.cameras[side];
      const s = side === 'left' ? -1 : 1;
      this.eyeWorld[side].copy(eyeWorld[side]).addScaledVector(fwd, 0.015);
      cam.position.copy(this.eyeWorld[side]);
      cam.up.copy(up);
      const target = this.eyeWorld[side]
        .clone()
        .addScaledVector(fwd, 12)
        .addScaledVector(right, s * 0.6)
        .addScaledVector(up, 0.15);
      cam.lookAt(target);
      cam.updateMatrixWorld(true);
    }
  }

  /**
   * Render one or both eyes. Passing a single side lets the caller alternate
   * eyes, so each eye updates at 30 Hz and the vertex load is halved.
   */
  renderEyes(sides = ['left', 'right']) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    for (const side of sides) {
      r.setRenderTarget(this.targets[side]);
      r.setViewport(0, 0, VISION.eyeRts, VISION.eyeRts);
      r.setScissorTest(false);
      r.clear(true, true, true);
      r.render(this.scene, this.cameras[side]);
    }
    r.setRenderTarget(prev);
  }

  bind(side) {
    this.material.uniforms.uScene.value = this.targets[side].texture;
  }

  drawFull(side, time, tint = 1) {
    this.bind(side);
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uTint.value.setHex(side === 'left' ? 0xffcda0 : 0xffd8b4);
    this.material.uniforms.uPower.value = 1.55 * tint;
    // a finer mosaic on the full-screen view so the room reads clearly
    this.material.uniforms.uHex.value = VISION.eyeRts / 64;
    const r = this.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.canvasW, this.canvasH);
    r.clearDepth();
    r.render(this.quadScene, this.quadCam);
  }

  drawSplit(side, x, y, w, h, time) {
    this.bind(side);
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uTint.value.setHex(0xffd0a2);
    this.material.uniforms.uPower.value = 1.5;
    this.material.uniforms.uHex.value = VISION.eyeRts / 64;
    const r = this.renderer;
    r.setViewport(x, y, w, h);
    r.setScissor(x, y, w, h);
    r.setScissorTest(true);
    r.clearDepth();
    r.render(this.quadScene, this.quadCam);
    r.setScissorTest(false);
  }

  clearRect(rect, color = 0x050806) {
    if (!rect || rect.w < 2 || rect.h < 2) return;
    const y = this.canvasH - rect.top - rect.h;
    const r = this.renderer;
    const prev = r.getClearColor(new THREE.Color());
    const prevA = r.getClearAlpha();
    r.setViewport(rect.left, y, rect.w, rect.h);
    r.setScissor(rect.left, y, rect.w, rect.h);
    r.setScissorTest(true);
    r.setClearColor(color, 1);
    r.clear(true, false, false);
    r.setClearColor(prev, prevA);
    r.setScissorTest(false);
  }

  drawInsetDark(side, rect, time) {
    this.clearRect(rect, 0x050806);
  }

  drawFullDark(time) {
    const r = this.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.canvasW, this.canvasH);
    const prev = r.getClearColor(new THREE.Color());
    const prevA = r.getClearAlpha();
    r.setClearColor(0x050806, 1);
    r.clear(true, false, false);
    r.setClearColor(prev, prevA);
  }

  drawInset(side, rect, time) {
    if (!rect || rect.w < 2 || rect.h < 2) return;
    const y = this.canvasH - rect.top - rect.h;
    this.bind(side);
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uTint.value.setHex(side === 'left' ? 0xffcda0 : 0xffd8b4);
    this.material.uniforms.uPower.value = 1.55;
    this.material.uniforms.uHex.value = VISION.eyeRts / VISION.hexCols;
    const r = this.renderer;
    r.setViewport(rect.left, y, rect.w, rect.h);
    r.setScissor(rect.left, y, rect.w, rect.h);
    r.setScissorTest(true);
    r.clearDepth();
    r.render(this.quadScene, this.quadCam);
    r.setScissorTest(false);
  }

  /**
   * The shared 4×4 retina. Targets are {id,pos,radius} — the bug or a
   * predator. We only use the target's angular position; this is
   * exactly what the corresponding pixels of the 32×32 eye buffer show.
   */
  updateRetina(flyPos, target, dt) {
    const q = this.quat;
    this._q.copy(q).invert();
    const retina = this.retina;
    retina.fill(0);
    let best = null;
    if (target) {
      const dir = this._v.copy(target.pos).sub(flyPos);
      const dist = dir.length();
      if (dist > 1e-4) {
        dir.multiplyScalar(1 / dist).applyQuaternion(this._q);
        const az = Math.atan2(dir.x, dir.z);
        const el = Math.asin(clamp(dir.y, -1, 1));
        const halfH = (VISION.fov * Math.PI) / 360;
        const halfV = halfH;
        if (dir.z > 0 && Math.abs(az) < halfH && Math.abs(el) < halfV) {
          const cx = ((az + halfH) / (2 * halfH)) * this.cols - 0.5;
          const cy = ((el + halfV) / (2 * halfV)) * this.rows - 0.5;
          const x0 = Math.floor(cx);
          const y0 = Math.floor(cy);
          const fx = cx - x0;
          const fy = cy - y0;
          for (let yy = 0; yy < 2; yy++) {
            for (let xx = 0; xx < 2; xx++) {
              const gx = x0 + xx;
              const gy = y0 + yy;
              if (gx < 0 || gy < 0 || gx >= this.cols || gy >= this.rows) continue;
              const w = (xx ? fx : 1 - fx) * (yy ? fy : 1 - fy);
              retina[gy * this.cols + gx] += w;
            }
          }
          best = { az, el, dist };
        }
      }
      // looming / time-to-contact from the change in angular size
      const ang = Math.atan2(target.radius || 0.5, Math.max(0.35, dist));
      if (this.lastTarget === target.id) {
        const rate = (ang - this.lastAng) / Math.max(1e-3, dt);
        this.loom += (clamp(rate * VISION.loomingGain, 0, 1.4) - this.loom) * Math.min(1, dt * 12);
      } else {
        this.loom *= 1 - Math.min(1, dt * 3);
      }
      this.lastTarget = target.id;
      this.lastAng = ang;
    } else {
      this.loom *= 1 - Math.min(1, dt * 3);
      this.lastTarget = null;
    }
    // experimental blindness: kill one half of the retinal field
    if (this.blind?.left) {
      for (let y = 0; y < this.rows; y++) {
        retina[y * this.cols] = 0;
        retina[y * this.cols + 1] = 0;
      }
    }
    if (this.blind?.right) {
      for (let y = 0; y < this.rows; y++) {
        retina[y * this.cols + this.cols - 1] = 0;
        retina[y * this.cols + this.cols - 2] = 0;
      }
    }
    for (let i = 0; i < retina.length; i++) {
      this.retinaSmooth[i] += (retina[i] - this.retinaSmooth[i]) * Math.min(1, dt * 18);
    }
    this.visible = !!best;
    this.bearing = best;
    return best;
  }

  retinaCentroid() {
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const v = this.retinaSmooth[y * this.cols + x];
        if (v <= 0.02) continue;
        sx += ((x + 0.5) / this.cols - 0.5) * v;
        sy += ((y + 0.5) / this.rows - 0.5) * v;
        sw += v;
      }
    }
    if (sw < 1e-4) return null;
    return { x: sx / sw, y: sy / sw, strength: clamp(sw / 2.2, 0, 1) };
  }

  /** Project a world point into one eye's low-res buffer (for flow markers). */
  project(side, worldPos) {
    const cam = this.cameras[side];
    const v = this._v.copy(worldPos).project(cam);
    if (v.z < -1 || v.z > 1) return null;
    if (Math.abs(v.x) > 1.15 || Math.abs(v.y) > 1.15) return null;
    return { x: (v.x + 1) * 0.5, y: (1 - v.y) * 0.5, z: v.z };
  }

  /** Build a plausible optical-flow field from fly motion + looming. */
  flowField(speed, yawRate, pitchRate, rollRate, loom) {
    const pts = [];
    const n = 5;
    const k = 0.11;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = (x + 0.5) / n;
        const v = (y + 0.5) / n;
        const rx = u - 0.5;
        const ry = v - 0.5;
        // radial expansion from forward motion + rotational sweep
        const radial = speed * 0.055 * (0.25 + Math.hypot(rx, ry) * 1.8);
        let fx = rx * radial + yawRate * 0.13;
        let fy = ry * radial - pitchRate * 0.13 + rollRate * rx * 0.05;
        if (loom > 0.02) {
          const m = Math.hypot(rx, ry) + 0.003;
          fx += (rx / m) * loom * 0.20;
          fy += (ry / m) * loom * 0.20;
        }
        const mag = Math.hypot(fx, fy);
        fx *= k;
        fy *= k;
        if (mag * k < 0.004) continue;
        pts.push({ x: u, y: v, dx: fx, dy: fy, mag });
      }
    }
    return pts;
  }

  dispose() {
    for (const t of Object.values(this.targets)) t.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
