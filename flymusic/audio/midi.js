// flymusic/audio/midi.js — Standard MIDI File writer and reader.
// Every performance is exported as a type-1 MIDI file, one track per fly.

function varLen(n) {
  const bytes = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    bytes.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return bytes;
}

function strBytes(s) {
  return Array.from(String(s), (c) => c.charCodeAt(0) & 0x7f);
}

function u32(n) {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u16(n) {
  return [(n >>> 8) & 0xff, n & 0xff];
}

class TrackBuilder {
  constructor(name, channel = 0, program = 0) {
    this.events = [];
    this.channel = channel;
    this.name = name;
    this.program = program;
    this.seq = 0;
  }

  add(tick, bytes, order = 1) {
    this.events.push({ tick: Math.max(0, Math.round(tick)), bytes, order, seq: this.seq++ });
  }

  note(tick, durTicks, midi, velocity = 90) {
    const ch = this.channel & 0x0f;
    this.add(tick, [0x90 | ch, midi & 0x7f, velocity & 0x7f], 2);
    this.add(tick + Math.max(1, Math.round(durTicks)), [0x80 | ch, midi & 0x7f, 0], 0);
  }

  build(ppq) {
    this.events.sort((a, b) => a.tick - b.tick || a.order - b.order || a.seq - b.seq);
    const bytes = [];
    // track name
    const nameBytes = strBytes(this.name);
    bytes.push(0x00, 0xff, 0x03, nameBytes.length, ...nameBytes);
    // program change
    bytes.push(0x00, 0xc0 | (this.channel & 0x0f), this.program & 0x7f);
    let last = 0;
    for (const e of this.events) {
      const delta = e.tick - last;
      last = e.tick;
      bytes.push(...varLen(delta), ...e.bytes);
    }
    bytes.push(0x00, 0xff, 0x2f, 0x00);
    return { bytes, length: bytes.length };
  }
}

/**
 * @param {{bpm:number, name?:string, ppq?:number,
 *   tracks:Array<{name:string, channel?:number, program?:number,
 *   notes:Array<{beat:number, dur:number, midi:number, velocity?:number}>}>}} song
 */
export function encodeMidi(song) {
  const ppq = song.ppq ?? 480;
  const bpm = song.bpm ?? 92;
  const header = [
    ...strBytes('MThd'), ...u32(6), ...u16(1), ...u16(song.tracks.length + 1), ...u16(ppq),
  ];
  const tempoTrack = new TrackBuilder(song.name || 'Fly Band Studio', 0, 0);
  const usPerQuarter = Math.round(60000000 / bpm);
  tempoTrack.add(0, [
    0xff, 0x51, 0x03,
    (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff,
  ]);
  tempoTrack.add(0, [0xff, 0x58, 0x04, 4, 2, 24, 8]);
  const chunks = [tempoTrack.build(ppq).bytes];
  for (const t of song.tracks) {
    const tb = new TrackBuilder(t.name || 'track', t.channel ?? 0, t.program ?? 0);
    for (const n of t.notes) {
      const tick = n.tick ?? n.beat * ppq;
      const dur = n.durTicks ?? n.dur * ppq;
      tb.note(tick, dur, n.midi, n.velocity ?? 90);
    }
    chunks.push(tb.build(ppq).bytes);
  }
  const total = 14 + chunks.reduce((a, c) => a + 8 + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  o = writeAll(out, o, header);
  for (const c of chunks) {
    o = writeAll(out, o, [...strBytes('MTrk'), ...u32(c.length)]);
    o = writeAll(out, o, c);
  }
  return new Blob([out], { type: 'audio/midi' });
}

function writeAll(out, off, arr) {
  for (let i = 0; i < arr.length; i++) out[off + i] = arr[i];
  return off + arr.length;
}

function readVarLenAt(bytes, index) {
  let value = 0;
  let b;
  do {
    b = bytes[index++];
    value = (value << 7) | (b & 0x7f);
  } while (b & 0x80);
  return [value, index];
}

function readU32(bytes, o) {
  return ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
}

function readU16(bytes, o) {
  return (bytes[o] << 8) | bytes[o + 1];
}

/** Parse a format 0/1 MIDI file. Tempo changes are averaged to the first BPM. */
export function decodeMidi(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (String.fromCharCode(...bytes.slice(0, 4)) !== 'MThd') throw new Error('not a MIDI file');
  const headerLen = readU32(bytes, 4);
  const format = readU16(bytes, 8);
  const nTracks = readU16(bytes, 10);
  const ppq = readU16(bytes, 12) || 480;
  let o = 8 + headerLen;
  const tracks = [];
  let bpm = 92;
  for (let t = 0; t < nTracks; t++) {
    if (String.fromCharCode(...bytes.slice(o, o + 4)) !== 'MTrk') break;
    const len = readU32(bytes, o + 4);
    const end = o + 8 + len;
    let i = o + 8;
    let tick = 0;
    let running = 0;
    let name = `track ${t + 1}`;
    const notes = [];
    const open = new Map();
    while (i < end) {
      {
        const [delta, ni] = readVarLenAt(bytes, i);
        tick += delta;
        i = ni;
      }
      let status = bytes[i++];
      if (status < 0x80) {
        i--;
        status = running;
      } else if (status < 0xf0) {
        running = status;
      }
      if (status === 0xff) {
        const type = bytes[i++];
        const [l, ni] = readVarLenAt(bytes, i);
        i = ni;
        if (type === 0x03) name = String.fromCharCode(...bytes.slice(i, i + l));
        if (type === 0x51 && l === 3) {
          const us = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
          if (us > 0) bpm = Math.round(60000000 / us);
        }
        i += l;
      } else if (status === 0xf0 || status === 0xf7) {
        const [l, ni] = readVarLenAt(bytes, i);
        i = ni + l;
      } else {
        const type = status & 0xf0;
        const ch = status & 0x0f;
        if (type === 0xc0 || type === 0xd0) {
          i += 1;
        } else {
          const d1 = bytes[i++];
          const d2 = bytes[i++];
          if (type === 0x90 && d2 > 0) {
            open.set(`${ch}:${d1}`, { tick, midi: d1, velocity: d2 });
          } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
            const key = `${ch}:${d1}`;
            const n = open.get(key);
            if (n) {
              notes.push({
                tick: n.tick, durTicks: Math.max(1, tick - n.tick), midi: n.midi, velocity: n.velocity, channel: ch,
              });
              open.delete(key);
            }
          }
        }
      }
    }
    for (const [, n] of open) {
      notes.push({ tick: n.tick, durTicks: 1, midi: n.midi, velocity: n.velocity, channel: 0 });
    }
    notes.sort((a, b) => a.tick - b.tick);
    tracks.push({ name, notes });
    o = end;
  }
  const endTick = Math.max(0, ...tracks.flatMap((t) => t.notes.map((n) => n.tick + n.durTicks)));
  return {
    format, ppq, bpm, tracks, endTick,
    durationSeconds: (endTick / ppq) * (60 / bpm),
    noteCount: tracks.reduce((a, t) => a + t.notes.length, 0),
  };
}

/** Convert decoded MIDI to the app's beat-based note sheet. */
export function midiToSheet(decoded, maxNotes = 96) {
  const spb = 60 / decoded.bpm;
  const notes = [];
  for (const t of decoded.tracks) {
    for (const n of t.notes) {
      notes.push({
        beat: n.tick / decoded.ppq,
        dur: n.durTicks / decoded.ppq,
        midi: n.midi,
        velocity: n.velocity / 127,
        track: t.name,
      });
    }
  }
  notes.sort((a, b) => a.beat - b.beat);
  return { bpm: decoded.bpm, ppq: decoded.ppq, spb, notes: notes.slice(0, maxNotes) };
}
