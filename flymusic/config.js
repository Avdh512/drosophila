// flymusic/config.js — THE one config file.
// Every tunable in the studio lives here: music, band, learning, saves, cameras.
// The UI writes changes back into this object and checkpoints snapshot it.

export const CONFIG = {
  version: '1.0.0',
  app: 'The Fly Band Studio',
  seed: 20261210,

  music: {
    key: 'C', // C C# D ... B
    scale: 'majorPentatonic', // see audio/theory.js
    tempo: 92, // BPM
    beatsPerBar: 4,
    metronome: true,
    metronomeVolume: 0.16,
    masterVolume: 0.78,
    reverb: 0.24,
    quantize: true,
    swing: 0.0,
    clickSubdivision: 1,
  },

  fly: {
    // the repo's real drosophila.glb (same asset as the flyhunt session);
    // studio sizing is our own, not copied from that session
    scale: 0.4,
    targetLength: 1.0,
    radius: 0.19,
    eyeFacets: 260,
    accessoryScale: 1.12,
  },

  band: {
    count: 5, // 3..6
    flies: [
      {
        id: 'pipa', name: 'Pipa', role: 'lead', color: '#e0705a',
        accessory: 'beanie', personality: { rhythm: 0.62, creativity: 0.86, nervousness: 0.22, focus: 0.71 },
      },
      {
        id: 'momo', name: 'Momo', role: 'strummer', color: '#6f9fe0',
        accessory: 'bandana', personality: { rhythm: 0.78, creativity: 0.55, nervousness: 0.38, focus: 0.66 },
      },
      {
        id: 'bibi', name: 'Bibi', role: 'bass', color: '#d9bd7f',
        accessory: 'cap', personality: { rhythm: 0.84, creativity: 0.41, nervousness: 0.26, focus: 0.79 },
      },
      {
        id: 'nori', name: 'Nori', role: 'drummer', color: '#9dbb95',
        accessory: 'headphones', personality: { rhythm: 0.91, creativity: 0.48, nervousness: 0.18, focus: 0.88 },
      },
      {
        id: 'lulu', name: 'Lulu', role: 'singer', color: '#c58fff',
        accessory: 'bowtie', personality: { rhythm: 0.58, creativity: 0.92, nervousness: 0.44, focus: 0.53 },
      },
      {
        id: 'fifi', name: 'Fifi', role: 'percussion', color: '#e8b25c',
        accessory: 'flower', personality: { rhythm: 0.72, creativity: 0.66, nervousness: 0.31, focus: 0.62 },
      },
    ],
  },

  learning: {
    autosaveEveryEpisodes: 50, // checkpoint cadence
    autosaveSeconds: 45,
    maxAttemptsPerStage: 240,
    practiceAttemptsBeforeExam: 24,
    examTrials: 3,
    stagePass: [0, 0.62, 0.66, 0.68, 0.7, 0.72, 0.76, 0.77], // index = stage
    trainSpeed: 1, // 1..8 sim attempts per audible attempt
    epsilon: 0.22,
    learningRate: 0.14,
    cemPopulation: 14,
    cemElite: 4,
    cemSigma: 0.28,
    esSigma: 0.16,
    timingWindowMs: 110,
    checkpointEverySongs: 1,
  },

  cameras: {
    fov: 46,
    near: 0.02,
    far: 140,
    wide: { pos: [0.5, 8.6, 15.5], look: [0, 3.1, -0.4] },
    closeup: { pos: [-3.4, 4.35, 2.6], look: [-4.1, 3.45, -1.8] },
    top: { pos: [0, 19.5, 0.02], look: [0, 0, 0] },
    follow: { distance: 3.2, height: 1.1 },
    eye: { fov: 105, near: 0.012 },
    tourSeconds: 34,
  },

  studio: {
    room: { w: 24, d: 18, h: 9.5 },
    // world units are ~10 cm; the instrument is deliberately giant for the flies
    ukulele: { pos: [-4.1, 3.15, -1.8], rotY: 0.18, scale: 1.0 },
    keyboard: { pos: [3.4, 2.35, -4.6], rotY: -0.32 },
    drums: { pos: [6.8, 1.15, 1.7] },
    xylophone: { pos: [1.9, 2.5, 3.0], rotY: 0.16 },
    desk: { pos: [-7.6, 0, -5.4], rotY: 0.14 },
    stage: { pos: [6.6, 0, -3.4], rotY: -0.18 },
    chalkboard: { pos: [0.25, 4.6, -8.75] },
    hall: { pos: [-8.9, 4.4, -8.7] },
    couch: { pos: [-8.4, 0, 4.5] },
    plant: { pos: [10.3, 0, -7.2] },
    spawn: { x: 0, y: 5.0, z: 5.2 },
  },

  audio: {
    sampleRate: 44100,
    reverbSeconds: 1.9,
    stringDecay: 2.9,
    stringBrightness: 0.62,
    flyHumVolume: 0.028,
    flyHumOctave: 2,
    chordSpread: 0.055,
    maxPolyphony: 42,
  },

  ui: {
    showMonitors: true,
    showParticles: true,
    showTrails: true,
    showTooltips: true,
    hudHz: 12,
    monitorHz: 15,
    graphPoints: 90,
  },

  saves: {
    // real files when served by flymusic/server.mjs; IndexedDB otherwise
    apiBase: 'api',
    checkpointDir: 'checkpoints',
    recordingDir: 'recordings',
    logDir: 'logs',
    runDir: 'runs',
    keepSamples: 3,
    downloadFallback: true,
  },

  advanced: {
    rhythmGame: true,
    duet: true,
    choir: true,
    studioTour: true,
    speechBubbles: true,
    referenceMidi: true,
    concert: true,
  },
};

// Convenience: the first `count` configured flies.
export function activeFlies() {
  return CONFIG.band.flies.slice(0, Math.max(3, Math.min(6, CONFIG.band.count)));
}

export function cloneConfig() {
  return JSON.parse(JSON.stringify(CONFIG));
}
