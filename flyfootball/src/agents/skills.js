// flyfootball/src/agents/skills.js — a small hierarchical skill library.
//
// The learned policy is the main controller. These primitives are a readable
// baseline and the "skills" panel's real implementation: take off, hover,
// land, chase, dribble, shoot. The coordinator is reactive and uses only the
// 64-dim egocentric observation, so it can be dropped into the same env.

import { clamp } from '../core/vec.js';

export const SKILLS = ['chase', 'dribble', 'shoot', 'takeOff', 'hover', 'land', 'recover'];

export class SkillPolicy {
  constructor(cfg) {
    this.cfg = cfg;
  }

  act(obs) {
    const a = new Float32Array(9);
    const energy = obs[4];
    const flying = obs[5] > 0.5;
    const ballRight = obs[10] * 40;
    const ballUp = obs[11] * 40;
    const ballFwd = obs[12] * 40;
    const dist = Math.hypot(ballRight, ballFwd);
    const oppFwd = obs[24] * 60; // opponent goal forward component
    const oppRight = obs[22] * 60;

    // turn toward the ball (or the goal when very close)
    const aimRight = dist < 2.2 ? oppRight * 0.08 : ballRight;
    a[2] = clamp(aimRight * 0.55, -1, 1);

    // chase / dribble
    if (ballFwd > -0.3) a[0] = dist > 1.6 ? 1 : 0.35;
    else a[0] = -0.2;

    // shoot when the ball is in front and the goal is roughly ahead
    if (dist < 1.8 && ballFwd > 0 && Math.abs(oppRight) < 24) a[7] = 1;

    // flight primitives
    if (dist > 12 && energy > 0.35) {
      a[3] = 0.85;
      a[8] = 1;
      a[6] = clamp((8 - obs[3] * 8) * 0.15, -0.3, 0.7);
    } else if (flying && (dist < 5 || energy < 0.18)) {
      a[3] = 0.1;
      a[8] = -1;
      a[6] = -0.6;
    } else if (flying) {
      a[3] = 0.7;
      a[6] = clamp((4 - obs[3] * 8) * 0.2, -0.4, 0.4);
    }

    // keep a little altitude control when the ball is high
    if (ballUp > 1.5 && flying) a[6] = 0.8;
    return a;
  }

  actBatch(obsList) {
    return obsList.map((o) => this.act(o));
  }
}

/** Which skill the coordinator is currently using (for the UI). */
export function currentSkill(obs) {
  const energy = obs[4];
  const flying = obs[5] > 0.5;
  const dist = Math.hypot(obs[10], obs[12]) * 40;
  if (energy < 0.18) return 'recover';
  if (flying && dist < 5) return 'land';
  if (dist > 12) return 'takeOff';
  if (flying) return 'hover';
  if (dist < 1.8) return 'shoot';
  if (dist < 4.5) return 'dribble';
  return 'chase';
}
