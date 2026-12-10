// flyfootball/src/training/tactics.js — automatic tactic detection from a
// replay (events + 20 Hz frames). Used in eval replays, league reports and the
// viewer's Match tab.
//
// Detected: long balls, wall-pass combos, aerial duels/headers, high-press
// frames, positional spread, flight share.

export function analyzeTactics(replay) {
  const events = replay?.events || [];
  const frames = replay?.frames || [];
  const metrics = replay?.metrics || {};
  const kicks = events.filter((e) => e.type === 'kick' && e.team != null);
  const headers = events.filter((e) => e.type === 'header' || e.type === 'knockdown');
  const goals = events.filter((e) => e.type === 'goal');

  // long balls: kicks that send the ball at speed and travel far before the
  // next touch/kick
  let longBalls = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type !== 'kick' || !e.speed) continue;
    if (e.speed < 7.5) continue;
    const next = events.slice(i + 1).find((x) => x.type === 'kick' || x.type === 'goal' || x.type === 'save');
    const dt = next ? next.t - e.t : 2;
    if (dt > 0.9) longBalls++;
  }

  // wall-pass combo: >=2 same-team kicks within 3 s by different agents
  let wallPasses = 0;
  for (let i = 0; i < kicks.length - 1; i++) {
    const a = kicks[i];
    const b = kicks[i + 1];
    if (a.team === b.team && a.agent !== b.agent && b.t - a.t < 3.0) wallPasses++;
  }

  // high press: frames where >=2 players of one team are in the opponent half
  // and within 22 u of the ball
  let pressHome = 0;
  let pressAway = 0;
  for (const f of frames) {
    if (!f.flies?.length) continue;
    const bz = f.ball?.p?.[2] ?? 0;
    const bx = f.ball?.p?.[0] ?? 0;
    for (const team of [0, 1]) {
      const dir = team === 0 ? 1 : -1;
      const count = f.flies.filter((x) => x.team === team
        && x.p[2] * dir > 0
        && Math.hypot(x.p[0] - bx, x.p[2] - bz) < 22).length;
      if (count >= 2) { if (team === 0) pressHome++; else pressAway++; }
    }
  }

  const flight = metrics.flightTime || [0, 0];
  const flightTotal = flight[0] + flight[1];
  return {
    longBalls,
    wallPasses,
    aerial: headers.length,
    highPressFrames: [pressHome, pressAway],
    flightShare: flightTotal > 0 ? Math.round((flight[0] / flightTotal) * 100) : 0,
    spread: metrics.positionalSpread || [0, 0],
    goals: goals.length,
    kicks: kicks.length,
    tags: buildTags({ longBalls, wallPasses, aerial: headers.length, pressHome, pressAway, flight }),
  };
}

function buildTags(t) {
  const tags = [];
  if (t.longBalls >= 2) tags.push('AERIAL LONG BALLS');
  if (t.wallPasses >= 2) tags.push('WALL-PASS COMBO');
  if (t.pressHome > 80) tags.push('HIGH PRESS');
  if (t.aerial >= 2) tags.push('AERIAL DUELS');
  if (t.flight[0] > t.flight[1] * 1.5) tags.push('FLIGHT-FIRST');
  if (!tags.length) tags.push('BALANCED');
  return tags;
}
