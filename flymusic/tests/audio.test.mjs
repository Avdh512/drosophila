import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeMidi, decodeMidi } from '../audio/midi.js';
import { noteName, quantize, chordStringNotes, scaleNotes } from '../audio/theory.js';
import { N_N, N_SENS, EDGE_SRC, POS, FlyBrain } from '../../flycore/connectomeBrain.js';

test('theory: scale quantizer, names and ukulele chord tones', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(69), 'A4');
  assert.equal(quantize(60.4, 'C', 'majorPentatonic'), 60);
  assert.deepEqual(chordStringNotes('C'), [67, 60, 64, 72]);
  assert.deepEqual(chordStringNotes('G'), [67, 62, 67, 71]);
  const notes = scaleNotes('C', 'majorPentatonic', 60, 72);
  assert.ok(notes.includes(60) && notes.includes(64) && notes.includes(67));
  assert.equal(notes.includes(61), false);
});

test('MIDI round-trips notes, tempo and track names', () => {
  const blob = encodeMidi({
    bpm: 92,
    name: 'test song',
    tracks: [
      { name: 'lead', channel: 0, program: 24, notes: [
        { beat: 0, dur: 1, midi: 60, velocity: 100 },
        { beat: 1, dur: 0.5, midi: 67, velocity: 90 },
        { beat: 2, dur: 1, midi: 72, velocity: 80 },
      ] },
      { name: 'drums', channel: 9, program: 0, notes: [
        { beat: 0, dur: 0.2, midi: 36, velocity: 110 },
      ] },
    ],
  });
  // Blob is available in Node 18+; read it through the standard API
  return blob.arrayBuffer().then((buf) => {
    const d = decodeMidi(buf);
    assert.equal(d.bpm, 92);
    assert.equal(d.ppq, 480);
    // the encoder emits a tempo track plus the two musical tracks
    assert.equal(d.tracks.length, 3);
    const lead = d.tracks.find((t) => t.name === 'lead');
    const drums = d.tracks.find((t) => t.name === 'drums');
    assert.ok(lead && drums);
    assert.equal(lead.notes.length, 3);
    assert.equal(drums.notes[0].midi, 36);
    assert.ok(d.noteCount >= 4);
    assert.ok(d.durationSeconds > 0);
  });
});

test('real MaleCNS connectome loads and spikes', () => {
  assert.equal(N_N, 720);
  assert.equal(EDGE_SRC.length, 360);
  assert.equal(POS.length, 1440);
  assert.ok(N_SENS >= 4);
  const b = new FlyBrain();
  const x = new Float32Array(16);
  for (let i = 0; i < 16; i++) x[i] = i % 2;
  for (let i = 0; i < 12; i++) b.think(x, 0.05);
  assert.equal(b.steps, 12);
  assert.ok(b.spikeCount > 0);
  assert.ok(b.activity() > 0 && b.activity() <= 1);
  b.reset();
  assert.equal(b.steps, 0);
  assert.equal(b.spikeCount, 0);
});
