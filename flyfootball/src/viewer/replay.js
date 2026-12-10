// flyfootball/src/viewer/replay.js — replay timeline, interpolation and goals.

import { wrapPi } from '../core/vec.js';

export class ReplayPlayer {
  constructor(replay) {
    this.replay = replay;
    this.frames = replay.frames || [];
    this.events = replay.events || [];
    this.duration = this.frames.length ? this.frames[this.frames.length - 1].t : 0;
    this.t = 0;
  }

  setTime(t) {
    this.t = Math.max(0, Math.min(this.duration, t));
    return this.snapshot();
  }

  snapshot() {
    if (!this.frames.length) {
      return { t: 0, flies: [], ball: { p: [0, 0.34, 0], v: [0, 0, 0] }, score: [0, 0], state: 'play' };
    }
    let i = 0;
    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid].t <= this.t) { i = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const a = this.frames[i];
    const b = this.frames[Math.min(this.frames.length - 1, i + 1)];
    const span = Math.max(1e-4, b.t - a.t);
    const u = Math.max(0, Math.min(1, (this.t - a.t) / span));
    const flies = a.flies.map((fa, k) => {
      const fb = b.flies[k] || fa;
      return {
        ...fa,
        p: [
          fa.p[0] + (fb.p[0] - fa.p[0]) * u,
          fa.p[1] + (fb.p[1] - fa.p[1]) * u,
          fa.p[2] + (fb.p[2] - fa.p[2]) * u,
        ],
        yaw: wrapPi(fa.yaw + wrapPi(fb.yaw - fa.yaw) * u),
        pitch: fa.pitch + (fb.pitch - fa.pitch) * u,
        roll: fa.roll + (fb.roll - fa.roll) * u,
        energy: fa.energy + (fb.energy - fa.energy) * u,
        wing: fa.wing + (fb.wing - fa.wing) * u,
        gait: (fa.gait || 0) + ((fb.gait || 0) - (fa.gait || 0)) * u,
        mode: u > 0.6 ? fb.mode : fa.mode,
      };
    });
    return {
      t: this.t,
      flies,
      ball: {
        p: [
          a.ball.p[0] + (b.ball.p[0] - a.ball.p[0]) * u,
          a.ball.p[1] + (b.ball.p[1] - a.ball.p[1]) * u,
          a.ball.p[2] + (b.ball.p[2] - a.ball.p[2]) * u,
        ],
        v: [
          a.ball.v[0] + (b.ball.v[0] - a.ball.v[0]) * u,
          a.ball.v[1] + (b.ball.v[1] - a.ball.v[1]) * u,
          a.ball.v[2] + (b.ball.v[2] - a.ball.v[2]) * u,
        ],
      },
      score: a.score || [0, 0],
      state: a.state || 'play',
      freeze: !!a.freeze,
    };
  }

  nextGoal(after = this.t) {
    const goals = this.events.filter((e) => e.type === 'goal');
    const next = goals.find((g) => g.t > after + 0.05);
    return next ? next.t : goals.length ? goals[0].t : null;
  }

  goalTimes() {
    return this.events.filter((e) => e.type === 'goal').map((e) => e.t);
  }

  latestEvent(t = this.t) {
    let out = null;
    for (const e of this.events) {
      if (e.t <= t + 0.01) out = e;
      else break;
    }
    return out;
  }

  eventsSince(t0, t1) {
    return this.events.filter((e) => e.t > t0 && e.t <= t1);
  }
}

/** Interpolate two live match snapshots (same shape as replay frames). */
export function mixSnapshots(a, b, u) {
  if (!a) return b;
  if (!b) return a;
  const flies = a.flies.map((fa, k) => {
    const fb = b.flies[k] || fa;
    return {
      ...fa,
      p: [
        fa.p[0] + (fb.p[0] - fa.p[0]) * u,
        fa.p[1] + (fb.p[1] - fa.p[1]) * u,
        fa.p[2] + (fb.p[2] - fa.p[2]) * u,
      ],
      yaw: wrapPi(fa.yaw + wrapPi(fb.yaw - fa.yaw) * u),
      pitch: fa.pitch + (fb.pitch - fa.pitch) * u,
      roll: fa.roll + (fb.roll - fa.roll) * u,
      energy: fa.energy + (fb.energy - fa.energy) * u,
      wing: fa.wing + (fb.wing - fa.wing) * u,
      gait: (fa.gait || 0) + ((fb.gait || 0) - (fa.gait || 0)) * u,
      mode: u > 0.6 ? fb.mode : fa.mode,
      vel: [
        (fa.vel?.[0] || 0) + ((fb.vel?.[0] || 0) - (fa.vel?.[0] || 0)) * u,
        0,
        (fa.vel?.[2] || 0) + ((fb.vel?.[2] || 0) - (fa.vel?.[2] || 0)) * u,
      ],
    };
  });
  return {
    t: a.t + (b.t - a.t) * u,
    flies,
    ball: {
      p: [a.ball.p[0] + (b.ball.p[0] - a.ball.p[0]) * u, a.ball.p[1] + (b.ball.p[1] - a.ball.p[1]) * u, a.ball.p[2] + (b.ball.p[2] - a.ball.p[2]) * u],
      v: [a.ball.v[0] + (b.ball.v[0] - a.ball.v[0]) * u, a.ball.v[1] + (b.ball.v[1] - a.ball.v[1]) * u, a.ball.v[2] + (b.ball.v[2] - a.ball.v[2]) * u],
    },
    score: a.score,
    state: u > 0.5 ? b.state : a.state,
    freeze: !!a.freeze || !!b.freeze,
  };
}
