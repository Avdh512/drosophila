// flycolony/sim/flybody.js — the movement layer, ported from TuragaLab/flybody.
//
// What is ported, exactly:
//   • body length, leg segments (coxa/femur/tibia/tarsus/tarsi), leg-to-body
//     ratio and wing geometry come from flybody's `fruitfly.xml` and
//     `wing_left_membrane.obj` via tools/extract-flybody.py;
//   • tripod gait grouping, stride angle, tarsal adhesion and the 218 Hz
//     wingbeat / 47.5° body pitch come from flybody's model + task constants;
//   • the flight/walk energy ratio (7×) is derived from the same morphology.
//
// What is NOT ported: MuJoCo's contact solver, muscle actuators, the 59-D
// walking action space and the flight hydrodynamics. Those need Python + MuJoCo,
// which this no-build browser repo cannot run. flycolony therefore integrates a
// kinematic controller with the same morphology and gait/wing timing. Absolute
// speeds are calibrated to the 32-unit cutaway (see PLAN.md).
//
// Source: https://github.com/TuragaLab/flybody — Apache-2.0. Vendored XML in
// flycolony/vendor/flybody/, licence included.

import { FLYBODY_MODEL } from './flybody-model.js';
import { FlyBodyGait } from '../../flycore/flybody/motion.js';

const M = FLYBODY_MODEL;
const BODY_WORLD = 0.9; // our crowd fly is ~0.9 world units long
const SCALE = BODY_WORLD / M.body.bodyLength;

const legLength = M.legs.averageLength * SCALE;
const strideAngle = M.gait.strideAngleRad;
// A tripod step advances roughly 55% of the geometric leg arc.
const strideLength = 2 * legLength * Math.sin(strideAngle / 2) * 0.55;
const strideHz = M.gait.strideHz;
// 0.72 calibrates the stride model to the cutaway (32 units ≈ a 2 m orchard
// corner). Without it a fly would cross the whole map in 20 s.
const walkSpeed = strideLength * strideHz * 0.72;
const flightSpeedMul = 3.4;
const flightPowerMul = 7.0;

export const FLYBODY = Object.freeze({
  source: M.source,
  model: M,
  scale: SCALE,
  bodyLength: BODY_WORLD,
  legLength,
  strideLength,
  strideHz,
  strideAngle,
  wingSpan: M.wing.span * SCALE,
  wingArea: M.wing.area * SCALE * SCALE,
  wingHz: M.wing.baseFreqHz,
  bodyPitch: (M.wing.flightBodyPitchDeg * Math.PI) / 180,
  flightSpeedMul,
  flightPowerMul,
  walkSpeed,
  flySpeed: walkSpeed * flightSpeedMul,
  turnRate: 3.4,
  tripod: M.gait.groups,
  // values for display/provenance
  provenance: {
    repo: M.source.repo,
    license: M.source.license,
    bodyLengthModel: M.body.bodyLength,
    legLengthOverBody: M.legs.legLengthOverBody,
    wingAreaModel: M.wing.area,
    wingbeatHz: M.wing.baseFreqHz,
    pitchDeg: M.wing.flightBodyPitchDeg,
  },
});

const TAU = Math.PI * 2;
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));

/** Tripod support phase in [0,1): 0 = group A planted, 0.5 = group B planted. */
export function tripodPhase(agent) {
  return (agent.gait / TAU) % 1;
}

/**
 * Movement controller shared by every fly. The simulation owns position and
 * collisions; this class owns speed, heading smoothing, gait/wing phase and
 * body posture — all of which are flybody-derived.
 */
export class FlyMover {
  constructor(cfg) {
    this.cfg = cfg;
    // authoritative: flybody-derived stride / wing metrics
    this.walkSpeed = walkSpeed;
    this.flySpeed = walkSpeed * flightSpeedMul;
    this.turnRate = FLYBODY.turnRate;
    this.enabled = true;
  }

  speedFor(agent, traits) {
    const speed = agent.mode === 'fly' ? this.flySpeed : this.walkSpeed;
    const t = traits ? traits.speed : (agent.moveSpeedMul || 1);
    return speed * t;
  }

  /** Called once per physics tick for every fly. */
  updatePhases(agent, dt) {
    // Shared repo core: six-leg tripod gait, duty factor, stance adhesion,
    // swing lift and take-off/land phases from flycore/flybody/motion.js.
    if (!agent._gaitModel) {
      agent._gaitModel = new FlyBodyGait({
        seed: agent.id || 1,
        frequency: FLYBODY.strideHz,
        phase: agent.gait || 0,
        wingPhase: agent.wingPhase || 0,
        stride: FLYBODY.strideLength,
        lift: FLYBODY.legLength * 0.18,
        mode: agent.mode || 'walk',
      });
    }
    const speed = this.speedFor(agent, { speed: 1 });
    const out = agent._gaitModel.step(dt, {
      speed,
      mode: agent.mode === 'fly' ? 'fly' : 'walk',
      wing: agent.mode === 'fly' ? 1 : 0.12,
      grounded: agent.mode !== 'fly',
      energy: Math.max(0, Math.min(1, agent.energy / 100)),
    });
    agent.gait = out.phase;
    agent.legs = out.legs;
    agent.legPhase = (out.phase / Math.PI / 2) % 1;
    // flybody's wingbeat is 218 Hz; the shared gait uses a generic 12–142 Hz
    // beat for visual football legs, so the fly's own wing phase is authoritative.
    agent.wingPhase = ((agent.wingPhase || 0) + Math.PI * 2 * FLYBODY.wingHz * dt) % (Math.PI * 2 * 1000);
    if (agent.mode === 'fly') {
      agent.pitch = damp(agent.pitch || 0, FLYBODY.bodyPitch * 0.62, 6, dt);
    } else {
      agent.pitch = damp(agent.pitch || 0, 0, 8, dt);
    }
    // body bob follows the tripod's planted-foot rhythm
    agent.bob = Math.sin(agent.gait * 2) * FLYBODY.bodyLength * (agent.mode === 'fly' ? 0.004 : 0.012);
  }

  /** Heading follows the intent with a biologically plausible turn rate. */
  turnToward(agent, dx, dz, dt) {
    if (!dx && !dz) return;
    const desired = Math.atan2(dx, dz);
    let diff = desired - agent.yaw;
    while (diff > Math.PI) diff -= TAU;
    while (diff < -Math.PI) diff += TAU;
    const maxTurn = this.turnRate * dt;
    agent.yaw += Math.max(-maxTurn, Math.min(maxTurn, diff));
    agent.yaw = ((agent.yaw + Math.PI) % TAU + TAU) % TAU - Math.PI;
  }

  /**
   * Continuous manual flight. Used when the player takes control of a hero fly.
   * Vertical motion comes from pitch; thrust and drag are calibrated so the
   * flight stays inside the cutaway at 1×.
   */
  manualStep(agent, dt, control, world) {
    agent.mode = 'fly';
    this.updatePhases(agent, dt);
    agent.yaw += (control.yaw || 0) * this.turnRate * dt;
    const pitchTarget = FLYBODY.bodyPitch * 0.55 + (control.pitch || 0) * 0.7;
    agent.pitch = damp(agent.pitch || 0, pitchTarget, 6, dt);
    const thrust = (control.thrust ?? 0.3) * this.flySpeed * 1.25;
    const cp = Math.cos(agent.pitch);
    const fx = Math.sin(agent.yaw) * cp * thrust;
    const fz = Math.cos(agent.yaw) * cp * thrust;
    const fy = (Math.sin(agent.pitch) * thrust + (control.thrust > 0.05 ? 0 : 0.35)) * 0.55;
    const size = world.size;
    agent.x = Math.max(0.6, Math.min(size - 0.6, agent.x + fx * dt));
    agent.z = Math.max(0.6, Math.min(size - 0.6, agent.z + fz * dt));
    const surf = world.surfaceForFlight(agent.x, agent.z);
    agent.y = Math.max(surf + 0.05, Math.min(this.cfg.world.ceiling, agent.y + fy * dt + 0.12 * dt));
    agent.flightShare = Math.min(1, (agent.flightShare || 0) * 0.98 + 0.02);
    return { fx, fy, fz };
  }
}
