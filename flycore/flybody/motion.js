// flycore/flybody/motion.js — dependency-free locomotion core derived from the
// moving-logic contract of TuragaLab/flybody (Apache-2.0).
//
// flybody itself is an anatomically detailed MuJoCo model: 6 legs with
// coxa/femur/tibia/tarsus chains, 2 × 3 wing DoF, adhesion actuators and a
// learned whole-body controller. MuJoCo cannot run in this no-build browser
// repo, so this file implements the *movement contract* that the repo can use
// everywhere: a deterministic six-leg tripod gait, stance adhesion, swing lift,
// wing beat and take-off/land phases. It is not a port of the learned policy.
//
// The Python bridge in bridge.py can run the real flybody environments where
// MuJoCo is available and export a `flybody.trace/1` clip; trace.js plays it.

export const LEG_NAMES = ['T1_left', 'T2_left', 'T3_left', 'T1_right', 'T2_right', 'T3_right'];

// Tripod gait: L1+L3+R2 swing/stance together, the other tripod opposes.
const PHASE_OFFSET = [0, 0.5, 0, 0.5, 0, 0.5];
const DUTY = 0.62; // fraction of the cycle a foot is planted

export const BODY = {
  length: 1,
  width: 0.46,
  legBase: [
    [-0.19, 0.0, 0.30], [0.02, 0.0, 0.34], [0.21, 0.0, 0.31],
    [0.19, 0.0, 0.30], [-0.02, 0.0, 0.34], [-0.21, 0.0, 0.31],
  ],
};

/**
 * Foot targets for a gait phase. `phase` is in radians.
 * Returns body-frame offsets: +z forward, +x right, +y up.
 */
export function legsAt(phase, { stride = 0.32, lift = 0.11, mode = 'walk' } = {}) {
  const cycle = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  return LEG_NAMES.map((name, i) => {
    let u = (cycle + PHASE_OFFSET[i]) % 1;
    const base = BODY.legBase[i];
    let fore = 0;
    let up = 0;
    let adhesion = 0;
    let stance = false;
    if (mode === 'walk') {
      stance = u < DUTY;
      if (stance) {
        const s = u / DUTY;
        fore = stride * (0.5 - s); // planted foot travels backwards
        adhesion = 1;
      } else {
        const s = (u - DUTY) / (1 - DUTY);
        fore = stride * (-0.5 + s); // swing returns to the front
        up = Math.sin(Math.PI * s) * lift;
      }
    } else {
      // flight / take-off: legs tuck and trail slightly
      fore = -0.06 - 0.035 * Math.sin(u * Math.PI * 2);
      up = 0.045 + 0.012 * Math.cos(u * Math.PI * 2);
    }
    return {
      name,
      u,
      stance,
      adhesion,
      fore,
      up,
      foot: [base[0], base[1] + up, base[2] + fore],
    };
  });
}

export class FlyBodyGait {
  /**
   * @param {{seed?:number, frequency?:number, stride?:number, lift?:number}} opts
   */
  constructor(opts = {}) {
    this.seed = (opts.seed ?? 1) >>> 0;
    this.frequency = opts.frequency ?? 2.2; // cycles/sec at rest, rises with speed
    this.stride = opts.stride ?? 0.32;
    this.lift = opts.lift ?? 0.11;
    this.phase = (opts.phase ?? 0) % (Math.PI * 2);
    this.wingPhase = opts.wingPhase ?? 0;
    this.mode = opts.mode ?? 'walk';
    this.speed = 0;
    this.energy = opts.energy ?? 1;
    this.altitude = 0;
    this.takeoffT = 0;
    this.landT = 0;
    this.legs = legsAt(this.phase, { stride: this.stride, lift: this.lift, mode: this.mode });
  }

  /**
   * Advance the gait. `cmd` is intentionally small and model-agnostic:
   *   speed      horizontal speed (world units/s)
   *   mode       'walk' | 'fly' | 'takeoff' | 'land'
   *   wing       0..1 wing power (used by the beat frequency)
   *   grounded   whether the body is on a surface
   *   turn       -1..1 (only used to bias the tripod slightly)
   */
  step(dt, cmd = {}) {
    dt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    const speed = Math.max(0, Number(cmd.speed) || 0);
    const wing = Math.max(0, Math.min(1, Number(cmd.wing) || 0));
    const grounded = cmd.grounded !== false;
    if (cmd.mode) this.mode = cmd.mode;
    this.speed = speed;
    this.energy = Math.max(0, Math.min(1, cmd.energy ?? this.energy));

    if (this.mode === 'takeoff') {
      this.takeoffT += dt;
      if (this.takeoffT > 0.18) { this.mode = 'fly'; this.takeoffT = 0; }
    } else if (this.mode === 'land') {
      this.landT += dt;
      this.altitude = Math.max(0, this.altitude - dt * 2.2);
      if (this.landT > 0.35 || this.altitude <= 0) { this.mode = 'walk'; this.landT = 0; this.altitude = 0; }
    }

    const walking = this.mode === 'walk' && grounded;
    const rate = walking
      ? this.frequency + speed * 0.9
      : this.mode === 'fly' ? 0.6 : 1.4;
    this.phase = (this.phase + dt * rate * Math.PI * 2) % (Math.PI * 2);
    this.wingPhase = (this.wingPhase + dt * (12 + 130 * wing) * Math.PI * 2) % (Math.PI * 2);
    this.legs = legsAt(this.phase, {
      stride: this.stride * (walking ? 1 : 0.6),
      lift: this.lift,
      mode: walking ? 'walk' : 'fly',
    });
    return {
      phase: this.phase,
      wingPhase: this.wingPhase,
      mode: this.mode,
      legs: this.legs,
      altitude: this.altitude,
      walking,
    };
  }

  toJSON() {
    return {
      format: 'flybody.gait/1',
      seed: this.seed,
      frequency: this.frequency,
      stride: this.stride,
      lift: this.lift,
      phase: this.phase,
      wingPhase: this.wingPhase,
      mode: this.mode,
      speed: this.speed,
      energy: this.energy,
      altitude: this.altitude,
    };
  }

  loadJSON(j) {
    if (!j || j.format !== 'flybody.gait/1') return false;
    this.seed = j.seed >>> 0;
    this.frequency = j.frequency ?? this.frequency;
    this.stride = j.stride ?? this.stride;
    this.lift = j.lift ?? this.lift;
    this.phase = j.phase ?? this.phase;
    this.wingPhase = j.wingPhase ?? this.wingPhase;
    this.mode = j.mode ?? this.mode;
    this.speed = j.speed ?? 0;
    this.energy = j.energy ?? 1;
    this.altitude = j.altitude ?? 0;
    this.legs = legsAt(this.phase, { stride: this.stride, lift: this.lift, mode: this.mode });
    return true;
  }
}
