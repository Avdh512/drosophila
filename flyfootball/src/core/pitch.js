// flyfootball/src/core/pitch.js — geometry, goals, formations and role anchors.
// The pitch is 120 × 72 world units with goals on z = ±60. Home (team 0)
// defends z = -60 and attacks +z by default; away (team 1) is mirrored. Teams
// swap ends at half time, so always ask the match for attackDir().

export const TEAM_HOME = 0;
export const TEAM_AWAY = 1;

export const ROLE_GK = 'GK';
export const ROLE_DEF = 'DEF';
export const ROLE_MID = 'MID';
export const ROLE_FWD = 'FWD';

export function roleClass(role) {
  if (role === ROLE_GK) return 0;
  if (role === ROLE_DEF) return 1;
  return 2;
}

export class Pitch {
  constructor(cfg) {
    this.cfg = cfg;
    this.halfL = cfg.length / 2;
    this.halfW = cfg.width / 2;
    this.gw = cfg.goalWidth;
    this.gh = cfg.goalHeight;
    this.gd = cfg.goalDepth;
    this.postR = cfg.postRadius;
    this.ballR = cfg.ballRadius;
  }

  /** +1 if the team attacks toward +z, -1 otherwise. `swapped` = second half. */
  attackDir(team, swapped = false) {
    const base = team === TEAM_HOME ? 1 : -1;
    return swapped ? -base : base;
  }

  /** Goal line z this team defends. */
  ownGoalZ(team, swapped = false) {
    return -this.attackDir(team, swapped) * this.halfL;
  }

  oppGoalZ(team, swapped = false) {
    return this.attackDir(team, swapped) * this.halfL;
  }

  ownGoal(team, swapped = false) {
    const z = this.ownGoalZ(team, swapped);
    return { x: 0, y: this.gh * 0.5, z, side: Math.sign(z) };
  }

  oppGoal(team, swapped = false) {
    const z = this.oppGoalZ(team, swapped);
    return { x: 0, y: this.gh * 0.5, z, side: Math.sign(z) };
  }

  inBounds(x, z, pad = 0) {
    return Math.abs(x) <= this.halfW + pad && Math.abs(z) <= this.halfL + pad;
  }

  /** Which goal line a z coordinate is beyond, or 0. */
  overGoalLine(z) {
    if (z > this.halfL) return 1;
    if (z < -this.halfL) return -1;
    return 0;
  }

  /** Is (x,y,z) inside the goal mouth (used after a line crossing)? */
  inGoalMouth(x, y, side) {
    return Math.abs(x) <= this.gw / 2 && y >= 0 && y <= this.gh;
  }

  /** Team defending the goal line with sign `side`. */
  defendingTeam(side) {
    return side < 0 ? TEAM_HOME : TEAM_AWAY;
  }

  goalCentre(side) {
    return { x: 0, y: this.gh * 0.5, z: side * this.halfL };
  }

  /** Kickoff / restart formation for a team. Positions are in own half. */
  formation(team, teamSize, attackDir) {
    const a = attackDir;
    const n = Math.max(1, Math.min(12, teamSize));
    const roles = [];
    if (n === 1) {
      roles.push({ role: ROLE_FWD, x: 0, z: -a * 5 });
    } else if (n === 2) {
      roles.push({ role: ROLE_DEF, x: -this.halfW * 0.2, z: -a * 26 });
      roles.push({ role: ROLE_FWD, x: 0, z: -a * 5 });
    } else {
      roles.push({ role: ROLE_GK, x: 0, z: -a * (this.halfL - 4) });
      if (n === 3) {
        roles.push({ role: ROLE_DEF, x: -this.halfW * 0.18, z: -a * 29 });
        roles.push({ role: ROLE_FWD, x: 0, z: -a * 5 });
        return roles.map((p, i) => ({ ...p, team, index: i, x: p.x + (team === TEAM_HOME ? -2 : 2), z: p.z }));
      }
      const outfield = n - 1;
      let defCount = Math.max(1, Math.round(outfield * 0.36));
      let midCount = Math.max(1, Math.round(outfield * 0.33));
      let fwdCount = outfield - defCount - midCount;
      if (fwdCount < 1) { fwdCount = 1; midCount = Math.max(1, outfield - defCount - 1); }
      if (midCount < 1) { midCount = 1; defCount = outfield - midCount - fwdCount; }
      const spread = (i, count, width) => (count <= 1 ? 0 : ((i / (count - 1)) - 0.5) * width);
      for (let i = 0; i < defCount; i++) {
        roles.push({ role: ROLE_DEF, x: spread(i, defCount, this.halfW * 0.82), z: -a * 29 });
      }
      for (let i = 0; i < midCount; i++) {
        roles.push({ role: ROLE_MID, x: spread(i, midCount, this.halfW * 0.76), z: -a * 15 });
      }
      for (let i = 0; i < fwdCount; i++) {
        roles.push({ role: ROLE_FWD, x: spread(i, fwdCount, this.halfW * 0.55), z: -a * 4 });
      }
    }
    return roles.map((p, i) => ({
      ...p,
      team,
      index: i,
      x: p.x + (team === TEAM_HOME ? -2 : 2),
      z: p.z,
    }));
  }

  /** Where a role should hover, shifted by the ball's z position (team shape). */
  roleAnchor(team, role, index, attackDir, ball, teamSize, roleIndex = 0, roleCount = 1) {
    const a = attackDir;
    const ballShift = Math.max(-18, Math.min(18, (ball.z * a) * 0.28)) * a;
    const spread = (i, count, width) => (count <= 1 ? 0 : ((i / (count - 1)) - 0.5) * width);
    let x = 0;
    let z = -a * 12;
    if (role === ROLE_GK) {
      x = Math.max(-this.gw * 0.45, Math.min(this.gw * 0.45, ball.x * 0.35));
      z = -a * (this.halfL - 4.5);
    } else if (role === ROLE_DEF) {
      x = spread(roleIndex, roleCount, this.halfW * 0.82);
      z = -a * 27 + ballShift * 0.35;
    } else if (role === ROLE_MID) {
      x = spread(roleIndex, roleCount, this.halfW * 0.76);
      z = -a * 12 + ballShift * 0.6;
    } else {
      x = spread(roleIndex, roleCount, this.halfW * 0.55);
      z = a * 8 + ballShift * 0.8;
    }
    // stay inside the pitch
    x = Math.max(-this.halfW + 3, Math.min(this.halfW - 3, x));
    z = Math.max(-this.halfL + 2, Math.min(this.halfL - 2, z));
    return { x, z };
  }

  /** Where a role should hover, shifted by the ball's z position (team shape). */
  roleAnchor(team, role, index, attackDir, ball, teamSize) {
    const a = attackDir;
    const ballShift = Math.max(-18, Math.min(18, (ball.z * a) * 0.28)) * a;
    let x = 0;
    let z = -a * 12;
    if (role === ROLE_GK) {
      x = Math.max(-this.gw * 0.45, Math.min(this.gw * 0.45, ball.x * 0.35));
      z = -a * (this.halfL - 4.5);
    } else if (role === ROLE_DEF) {
      x = (index % 2 === 0 ? -1 : 1) * this.halfW * 0.3;
      z = -a * 26 + ballShift * 0.35;
    } else if (role === ROLE_MID) {
      x = (index % 2 === 0 ? -1 : 1) * this.halfW * 0.2;
      z = -a * 8 + ballShift * 0.6;
    } else {
      x = (index % 2 === 0 ? -1 : 1) * this.halfW * 0.18;
      z = a * 14 + ballShift * 0.8;
    }
    // stay inside the pitch
    x = Math.max(-this.halfW + 3, Math.min(this.halfW - 3, x));
    z = Math.max(-this.halfL + 2, Math.min(this.halfL - 2, z));
    return { x, z };
  }

  /**
   * Static net / board boxes as [minX,minY,minZ,maxX,maxY,maxZ].
   * Posts and the crossbar are cylinders/capsules handled in ball.js.
   */
  colliders() {
    const boxes = [];
    const { halfL, halfW, gw, gh, gd } = this;
    for (const side of [-1, 1]) {
      const line = side * halfL;
      const back = side * (halfL + gd);
      // back net
      boxes.push({ b: minMax(-gw / 2, 0, back, gw / 2, gh + 0.4, back + side * 0.08), kind: 'net' });
      // side nets
      boxes.push({ b: minMax(-gw / 2 - 0.08, 0, line, -gw / 2, gh + 0.4, back), kind: 'net' });
      boxes.push({ b: minMax(gw / 2, 0, line, gw / 2 + 0.08, gh + 0.4, back), kind: 'net' });
      // top net (thin, behind the line)
      boxes.push({ b: minMax(-gw / 2, gh, Math.min(line, back), gw / 2, gh + 0.08, Math.max(line, back)), kind: 'net' });
    }
    // advertising boards around the run-off, so a wild ball comes back
    const m = 10;
    const bh = 2.4;
    boxes.push({ b: minMax(-halfW - m, 0, -halfL - m - 1, halfW + m, bh, -halfL - m), kind: 'board' });
    boxes.push({ b: minMax(-halfW - m, 0, halfL + m, halfW + m, bh, halfL + m + 1), kind: 'board' });
    boxes.push({ b: minMax(-halfW - m - 1, 0, -halfL - m, -halfW - m, bh, halfL + m), kind: 'board' });
    boxes.push({ b: minMax(halfW + m, 0, -halfL - m, halfW + m + 1, bh, halfL + m), kind: 'board' });
    return boxes;
  }
}

function minMax(x0, y0, z0, x1, y1, z1) {
  return [
    Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1),
    Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1),
  ];
}
