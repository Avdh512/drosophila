// flyfootball/src/core/flybody_walk.js — the six-leg walking model used by the
// Hive League, adapted from the measured morphology/contact parameters in
// TuragaLab/flybody (Apache-2.0, fruitfly.xml).
//
// Exact flybody is a 60+ DoF MuJoCo MJCF with adhesion actuators; it cannot be
// executed in this browser/Node stack. We use its dimensionless gait and
// contact ideas: three leg pairs, tripod stance/swing, claw adhesion, friction
// 0.5, a low body and a short stride. The full MJCF is kept for reference in
// assets/flybody-fruitfly.xml.

export const FLYBODY_REFERENCE = Object.freeze({
  source: 'TuragaLab/flybody (Apache-2.0)',
  model: 'fruitfly.xml',
  units: 'cm at source; dimensionless here',
  legPairs: 3,
  gait: 'tripod',
  geometryFriction: 0.5,
  clawFriction: 0.6,
  bodyLengthMm: 2.5,
  massMg: 1.0,
  notes: 'leg joints: coxa yaw ±0.8, femur extend -0.15..2.0, tibia -1.35..1.3, tarsus chain; adhesion claw gain 0.985',
});

/** Tripod phase offset for the six shoes (L1,R1,L2,R2,L3,R3). */
export const TRIPOD = [0, Math.PI, Math.PI, 0, 0, Math.PI];

/** 0..1 fraction of a leg in swing (for visuals / future foot contacts). */
export function swingWeight(phase, leg) {
  return Math.max(0, Math.sin(phase + TRIPOD[leg]));
}

/** Small body bob from the alternating tripod, in body lengths. */
export function bodyBob(phase) {
  return Math.cos(phase * 2) * 0.006;
}

/** Traction multiplier: claws grip on stance, slip slightly in swing. */
export function tractionScale(phase) {
  return 0.92 + 0.08 * Math.abs(Math.sin(phase));
}
