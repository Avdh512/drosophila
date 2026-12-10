// Fly Bob Ross — one place for every tunable.
// Units: 1 world unit ≈ 10 cm. The fly is stylised, roughly 1 unit nose-to-tail.

export const CONFIG = {
  version: 1,
  title: 'Fly Bob Ross',
  subtitle: 'Happy Little Flies',
  canvas: {
    width: 1024,
    height: 768,
    paper: '#f3ead8',
    paperWarm: '#efe2ca',
    signature: true,
  },
  gallery: {
    width: 1024,
    height: 768,
    maxFrames: 8,
    thumbWidth: 280,
  },
  brush: {
    defaultSize: 22,
    minSize: 2,
    maxSize: 96,
    defaultPressure: 0.62,
    minPressure: 0.05,
    maxPressure: 1,
    opacity: 0.9,
    smoothing: 0.42,
    spacing: 0.12,
    flow: 0.95,
    loadMax: 1,
    loadDrain: 0.00042,
    wetMix: 0.56,
    dipTime: 0.55,
    bristles: 13,
    tools: {
      round: { name: 'Round', glyph: '●', size: 22, opacity: 0.9, spread: 0.35, hardness: 0.55, load: 1 },
      flat: { name: 'Flat', glyph: '▬', size: 30, opacity: 0.92, spread: 0.65, hardness: 0.8, load: 1 },
      fan: { name: 'Fan', glyph: '☰', size: 36, opacity: 0.8, spread: 0.95, hardness: 0.3, load: 1 },
      knife: { name: 'Knife', glyph: '◢', size: 34, opacity: 0.96, spread: 0.15, hardness: 0.95, load: 1 },
      sponge: { name: 'Sponge', glyph: '▦', size: 30, opacity: 0.55, spread: 1, hardness: 0.12, load: 0.9 },
    },
  },
  training: {
    population: 10,
    elite: 3,
    sigma: 0.22,
    sigmaDecay: 0.994,
    learningRate: 0.42,
    generationsPerBatch: 6,
    maxGenerations: 90,
    evalSeeds: 2,
    checkpointEveryEpisodes: 50,
    lowRes: { width: 64, height: 48 },
    scoreRes: { width: 96, height: 72 },
    initScale: 0.32,
  },
  stages: [
    { id: 1, key: 'grip', name: 'Holding the Brush', pass: 0.58, minutes: 4 },
    { id: 2, key: 'strokes', name: 'Basic Strokes', pass: 0.62, minutes: 8 },
    { id: 3, key: 'colour', name: 'Colour Theory', pass: 0.66, minutes: 10 },
    { id: 4, key: 'shapes', name: 'Basic Shapes', pass: 0.68, minutes: 12 },
    { id: 5, key: 'composition', name: 'Composition', pass: 0.72, minutes: 15 },
    { id: 6, key: 'masterpiece', name: 'Masterpieces', pass: 0.76, minutes: 20 },
  ],
  palette: [
    { id: 'titanium', name: 'Titanium White', hex: '#f6f0e2', role: 'tint' },
    { id: 'yellow', name: 'Cadmium Yellow', hex: '#e8c23a', role: 'primary' },
    { id: 'ochre', name: 'Yellow Ochre', hex: '#c9973f', role: 'earth' },
    { id: 'orange', name: 'Cadmium Orange', hex: '#df7a35', role: 'secondary' },
    { id: 'red', name: 'Cadmium Red', hex: '#b8392f', role: 'primary' },
    { id: 'crimson', name: 'Alizarin Crimson', hex: '#8f2d45', role: 'primary' },
    { id: 'violet', name: 'Dioxazine Violet', hex: '#6b4a8f', role: 'secondary' },
    { id: 'ultramarine', name: 'Ultramarine', hex: '#315a9a', role: 'primary' },
    { id: 'phthalo', name: 'Phthalo Blue', hex: '#2b6e7a', role: 'primary' },
    { id: 'sap', name: 'Sap Green', hex: '#4f7a3a', role: 'secondary' },
    { id: 'sienna', name: 'Burnt Sienna', hex: '#8a5a3b', role: 'earth' },
    { id: 'umber', name: 'Van Dyke Brown', hex: '#4a3528', role: 'earth' },
    { id: 'black', name: 'Ivory Black', hex: '#201a16', role: 'shade' },
  ],
  staging: {
    masterSeed: 20261210,
    rng: { global: 0x5eed1234, episode: 0x1a2b3c4d },
  },
  autosaveSeconds: 45,
  audio: { volume: 0.3, enabled: true },
  camera: {
    default: 'wide',
    presets: {
      wide: { pos: [5.8, 4.2, 6.8], look: [0, 1.85, -2.2], fov: 48 },
      easel: { pos: [1.45, 2.45, 1.2], look: [0, 2.2, -3.7], fov: 38 },
      canvas: { pos: [0, 2.32, 0.9], look: [0, 2.2, -3.7], fov: 40 },
      top: { pos: [0, 5.5, -0.8], look: [0, 2.1, -3.7], fov: 44 },
      follow: { pos: [0, 2.45, -0.9], look: [0, 2.2, -3.7], fov: 42, fly: true },
      eye: { pos: [0, 2.25, -2.75], look: [0, 2.2, -3.7], fov: 88, fly: true },
      gallery: { pos: [3.6, 2.85, 2.65], look: [6.8, 2.55, -2.1], fov: 52 },
      teacher: { pos: [-0.1, 2.65, 1.9], look: [-3.0, 1.55, -0.8], fov: 46 },
      window: { pos: [2.4, 2.9, 1.2], look: [-4.4, 3.3, -5.6], fov: 52 },
    },
  },
  teacher: {
    tts: false,
    voiceRate: 0.86,
    voicePitch: 0.92,
    lines: {
      welcome: 'Welcome to the happy little studio. No mistakes here — only happy accidents.',
      stage: [
        'First we learn to hold the brush. Gentle grip. Gentle pressure. That is the whole lesson.',
        'Now let us make friends with the line. Straight, curved, dotted, zigzag — every one is welcome.',
        'Colour is just friendship between pigments. Mix a little, breathe, and see what happens.',
        'A circle, a square, a triangle. Suddenly the whole world is made of kind little shapes.',
        'Put the far things high and pale, the near things low and warm. That is composition, friend.',
        'Now we paint a whole world. Sky first, then mountains, then water, then one happy little cabin.',
      ],
      fail: [
        'That is not a mistake. That is a happy little cloud that arrived early.',
        'The brush went wandering. Let us walk it home, slowly.',
        'A wobble is just the painting finding its rhythm. Try once more.',
      ],
      pass: [
        'Look at that. A happy little painting, made by a happy little fly.',
        'You did it. Sign it proudly — tiny footprint and all.',
        'That deserves a warm cup of nectar. Beautiful work.',
      ],
      accident: 'We do not make mistakes. We make happy accidents.',
    },
  },
};

export const STAGE_BY_ID = Object.fromEntries(CONFIG.stages.map((s) => [s.id, s]));

export const PALETTE = CONFIG.palette;
export const PALETTE_BY_ID = Object.fromEntries(PALETTE.map((p) => [p.id, p]));

export function cloneConfig() {
  return JSON.parse(JSON.stringify(CONFIG));
}
