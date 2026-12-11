// flyfootball/config.js — the one config file.
//
// Every tunable lives here: pitch, physics, hybrid fly model, rules, rewards,
// MAPPO, curriculum, league, persistence, viewer and UI. Modules import
// `CONFIG` and take an optional override object; nothing reads magic numbers
// from elsewhere. See PLAN.md §5 for the physical contract.

export const CONFIG = {
  meta: {
    name: 'Fly Football — Hive League',
    version: '1.0.0',
    seed: 20261210,
  },

  // ---------------------------------------------------------------- pitch ---
  pitch: {
    length: 90,             // goal line to goal line (z axis)
    width: 60,              // touchline to touchline (x axis)
    goalWidth: 18,
    goalHeight: 5,
    goalDepth: 4,
    postRadius: 0.24,
    cornerArc: 1.2,
    centerCircle: 8,
    penaltyAreaWidth: 30,
    penaltyAreaDepth: 12,
    outerMargin: 10,
    ballRadius: 0.34,
  },

  // -------------------------------------------------------------- physics ---
  physics: {
    dt: 1 / 120,            // fixed physics step
    decisionHz: 30,         // policy / observation rate
    gravity: 9.81,
    maxSubsteps: 6,
    wind: { x: 0, z: 0 },   // world acceleration, u/s^2
    rain: false,
    rainFrictionScale: 0.72,
    ball: {
      mass: 0.35,
      radius: 0.34,
      restitution: 0.55,
      rollingFriction: 0.10, // mu; rolling deceleration = mu * g
      airDrag: 0.030,        // quadratic drag coefficient / mass
      magnus: 0.018,         // optional Magnus coefficient (0 disables)
      spinDecay: 0.35,       // per second (exponential)
      maxSpeed: 30,
      sleepSpeed: 0.045,
    },
    fly: {
      radius: 0.19,
      mass: 1.0,
      bodyHeight: 0.21,      // centre height while standing
      walkAccel: 14,
      walkMaxSpeed: 2.6,
      walkFriction: 9,
      turnRate: 5.2,
      adhesion: 1.18,        // leg traction multiplier (flygym-inspired)
      flightEnabled: false,  // walk-only Hive League
      flightThrust: 13.0,
      flightLift: 12.0,
      flightDrag: 0.9,
      flightMaxSpeed: 9.0,
      flightTurnScale: 0.78,
      kickReach: 0.42,
      kickImpulse: 20.0,      // Δv (u/s); ≈43 u carry, centre circle to the far goal
      kickLift: 1.2,
      kickCooldown: 0.34,
      takeoffImpulse: 3.4,
      takeoffCost: 0.035,
      knockdownSpeed: 4.2,
      stunMin: 0.4,
      stunMax: 1.1,
      ceiling: 30,
      // flybody (TuragaLab) morphology / contact reference, used for the
      // six-leg walking gait. Real flybody is a MuJoCo MJCF and cannot run in
      // this browser stack; these are the dimensionless values we adopt.
      flybody: {
        legPairs: 3,
        gait: 'tripod',
        stride: 0.22,
        swingLift: 0.055,
        gaitHz: 7.5,
        friction: 0.5,
        adhesionFriction: 0.6,
        bodyLengthMm: 2.5,
        massMg: 1.0,
        source: 'TuragaLab/flybody, Apache-2.0 (fruitfly.xml)',
      },
    },
    energy: {
      max: 1,
      flightDrain: 0.09,     // per second × (0.55 + wing)
      walkRecover: 0.065,
      restRecover: 0.15,
      exhausted: 0.18,       // below this thrust is scaled down
      takeoffMin: 0.12,
    },
    contact: {
      flyRestitution: 0.3,
      flyFriction: 0.7,
      ballRestitution: 0.5,
      wallRestitution: 0.45,
      netDamping: 0.18,
    },
  },

  // ---------------------------------------------------------------- match ---
  match: {
    teamSize: 12,           // 12v12 by default (3v3/5v5 remain configurable)
    maxTeamSize: 12,        // observation padding / policy width
    halves: 2,
    halfSeconds: 60,        // training default; viewer demo uses 60
    kickoffFreeze: 1.2,
    goalFreeze: 2.0,
    restartFreeze: 0.8,
    offside: false,
    outOfPlay: true,
    corners: true,
    stoppage: 0,
    autoRoles: true,        // assign GK/DEF/MID/FWD labels; behaviour still learned
    roleMode: 'assigned',   // 'assigned' | 'emergent'
  },

  // ----------------------------------------------------------- observation ---
  obs: {
    visionRays: 0,          // 0 = off; 8 = 8 horizontal proximity rays
    visionRange: 18,
    maxTeamSize: 12,        // must match match.maxTeamSize
    normalize: true,
    includeSpin: true,
    includeRole: true,
  },

  // --------------------------------------------------------------- rewards ---
  // All shaping is in one place so the Reward Lab can edit it live.
  rewards: {
    teamMix: 0.65,          // λ: 0.65 team + 0.35 individual
    // team / match terms
    ballProgress: 0.12,     // per unit of ball progress toward their goal
    ballTowardGoal: 0.010,  // per (u/s) of ball velocity toward goal, per second
    possession: 0.06,       // per second for the team nearest the ball
    goal: 12.0,
    concede: -10.0,
    ownGoal: -14.0,
    // individual skill terms
    approach: 0.025,       // per unit closer to the ball (solo reach)
    touch: 0.12,
    pass: 1.1,
    passWindow: 4.0,
    passMinTravel: 5.0,
    shot: 0.7,
    shotSpeed: 6.5,
    shotRange: 38,
    assist: 3.0,
    save: 1.8,
    clearance: 0.35,
    intercept: 0.4,         // aerial body contact on a high ball
    // discipline / energy
    energyWaste: 0.02,      // per second flying
    collision: -0.22,
    outOfBounds: -0.2,
    spacing: 0.03,          // per second when teammates are too close
    spacingMin: 3.0,
    shape: 0.01,            // per second away from role anchor
    // curriculum shaping multipliers (stage index)
    shaping: [1.0, 0.8, 0.6, 0.35, 0.15],
    clampStep: 10.0,        // clamp per-decision reward (goals must survive!)
    clampEpisode: 0.0,      // 0 = no episode clamp
  },

  // ------------------------------------------------------------------ PPO ---
  ppo: {
    actorHidden: [128, 128],
    criticHidden: [128, 128],
    lr: 1.5e-4,
    criticLr: 3e-4,
    gamma: 0.99,
    gae: 0.95,
    clip: 0.2,
    epochs: 3,
    minibatch: 256,
    entropy: 0.002,
    valueCoef: 0.5,
    maxGradNorm: 0.5,
    rewardScale: 1.0,
    normalizeAdvantage: true,
    targetKl: 0.03,
  },

  // ----------------------------------------------------------- curriculum ---
  curriculum: {
    // `stage` is the id used by train.mjs --stage. `bot` is the scripted
    // opponent difficulty for stages 2-3 (0..1).
    stages: [
      { stage: 1, name: 'solo-ball', teamSize: 1, opponents: 0, bot: 0, maxDecisions: 450, minutes: 999 },
      { stage: 2, name: '1v1-bot', teamSize: 1, opponents: 1, bot: 0.02, maxDecisions: 900, minutes: 999 },
      { stage: 3, name: '12v12-bots', teamSize: 12, opponents: 12, bot: 0.25, maxDecisions: 1200, minutes: 999 },
      { stage: 4, name: 'self-play-pool', teamSize: 12, opponents: 12, bot: 0.65, maxDecisions: 1200, minutes: 999 },
      { stage: 5, name: 'league', teamSize: 12, opponents: 12, bot: 0.9, maxDecisions: 1200, minutes: 999 },
    ],
    autoAdvance: true,
    advanceWinRate: 0.55,    // vs scripted bot, evaluated every iteration
    evalEvery: 10,
    evalEpisodes: 4,
  },

  // --------------------------------------------------------------- league ---
  league: {
    eloK: 24,
    initialElo: 1200,
    poolSize: 12,
    exploiterCount: 1,
    seasonLength: 6,        // iterations per season in league play
    matchesPerPair: 2,
    winPoints: 3,
    drawPoints: 1,
    pbtKeep: 4,             // top policies kept each season
    pbtReplace: 2,          // worst replaced by mutated best
    mutationSigma: 0.02,
    maxSeasons: 30,
  },

  // ---------------------------------------------------------- persistence ---
  persistence: {
    root: 'flyfootball',
    checkpointDir: 'flyfootball/checkpoints',
    runDir: 'flyfootball/runs',
    replayDir: 'flyfootball/replays',
    leagueDir: 'flyfootball/league',
    autosaveSeconds: 30,    // viewer autosave
    saveEveryIters: 5,      // trainer
    evalEveryIters: 10,
    keepMilestones: 60,
    keepReplays: 40,
  },

  // --------------------------------------------------------------- viewer ---
  viewer: {
    flyScale: 2.15,
    ballScale: 1.25,
    camera: 'broadcast',    // broadcast | ball | fly | top | first
    cameraDistance: 12,
    broadcastHeight: 60,
    broadcastBack: 78,
    followLerp: 8,
    shadows: true,
    quality: 'high',        // high | medium | low
    speeds: [0.25, 0.5, 1, 2, 4],
    replayHz: 20,
    shoes: true,
    teamMarkers: true,
    flybodyHero: false,     // detailed MuJoCo mesh hero in follow view (heavy)
  },

  // ------------------------------------------------------------------ UI ---
  ui: {
    theme: {
      ink: '#0e1712',
      pitch: '#2e6b3f',
      home: '#ff3448',
      away: '#2f7bff',
      gold: '#e0b23a',
      cream: '#f3ead3',
      dim: '#9dab98',
    },
    commentary: true,
    heatmap: true,
    possessionBar: true,
    showElo: true,
  },

  // --------------------------------------------------- domain randomisation ---
  domainRandomization: {
    enabled: false,
    windMax: 1.2,
    frictionScale: [0.85, 1.15],
    ballMassScale: [0.85, 1.15],
    rainProbability: 0.15,
  },
};

/** Deep merge used by CLIs and the viewer (`?teamSize=5&wind=0.4`). */
export function withOverrides(base, overrides = {}) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = withOverrides(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export default CONFIG;
