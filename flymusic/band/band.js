// flymusic/band/band.js — the five (or six) musicians, scheduling and roles.
// All performance audio is scheduled ahead on the Web Audio clock; the visual
// queue fires on the animation frame so flies strike in sync with what you hear.

import * as THREE from '../../flycore/vendor/three.module.min.js';
import { DetailedFly, loadFlyTemplate, buildFallbackFly, FLY_DEFAULTS } from '../../flycore/fly.js';
import { noteName, quantize, scaleNotes, nearestPlayable, shapeForChord, CHORD_SHAPES } from '../audio/theory.js';
import { FlyMusician } from './musician.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function roleCompany(role, index) {
  return ['lead', 'strummer', 'bass', 'drummer', 'singer', 'percussion'][index % 6] === role;
}

export class Band {
  static async create(opts) {
    const { config, scene } = opts;
    const defs = config.band.flies.slice(0, Math.max(3, Math.min(6, config.band.count)));
    const flyCfg = { ...FLY_DEFAULTS, ...(config.fly || {}) };
    let template = null;
    try {
      template = await loadFlyTemplate(flyCfg.modelUrl || FLY_DEFAULTS.modelUrl);
    } catch (err) {
      opts.onWarn?.(`fly GLB unavailable (${err}); using cartoon fallback`);
    }
    const models = defs.map((def) => {
      if (template) {
        const m = new DetailedFly(template.scene.clone(true), {
          scale: flyCfg.scale,
          color: def.color,
          eyeFacets: flyCfg.eyeFacets,
        });
        m.setVisible(scene, true);
        return m;
      }
      // interactive fallback adapter with the same tiny API
      const root = buildFallbackFly({ color: new THREE.Color(def.color), scale: flyCfg.scale });
      scene.add(root);
      return {
        root,
        setVisible: () => {},
        setColor: () => {},
        setSelected: (v) => { root.scale.setScalar(flyCfg.scale * 2 * (v ? 1.08 : 1)); },
        setTransform: (pos, yaw, pitch, roll) => {
          root.position.copy(pos);
          root.rotation.order = 'YXZ';
          root.rotation.set(-pitch, yaw, roll);
        },
        dispose: () => { root.removeFromParent(); },
      };
    });
    return new Band({ ...opts, models });
  }

  constructor({ config, scene, synth, studio, stations, ukulele, models, onLog }) {
    this.config = config;
    this.scene = scene;
    this.synth = synth;
    this.studio = studio;
    this.stations = stations;
    this.ukulele = ukulele;
    this.models = models || [];
    this.onLog = onLog || ((...a) => console.log('[band]', ...a));
    this.flies = [];
    this.player = null;
    this.visualQueue = [];
    this.noteHistory = [];
    this.log = [];
    this.performance = null;
    this.idleT = 0;
    this.humT = 0;
    this.beat = 0;
    this.lastNoteByFly = new Map();
    this._buildFlies();
    this._assignHomes();
    this._buildMicContact();
    this._setupHum();
  }

  _buildFlies() {
    const defs = this.config.band.flies.slice(0, Math.max(3, Math.min(6, this.config.band.count)));
    defs.forEach((def, i) => {
      const fly = new FlyMusician({
        index: i, def, config: this.config, scene: this.scene, synth: this.synth,
        studio: this.studio, model: this.models[i], isPlayer: i === 0,
        onNote: (f, contact, opts) => this._note(f, contact, opts),
      });
      this.flies.push(fly);
      if (i === 0) this.player = fly;
    });
  }

  _assignHomes() {
    const u = this.ukulele;
    const byRole = {
      lead: u.getContact(0, 5),
      strummer: u.getContact(1, 0),
      bass: this.stations.keyboard.contacts.find((c) => c.midi === 60) || this.stations.keyboard.contacts[0],
      drummer: this.stations.drums.contacts.find((c) => c.kind === 'kick'),
      singer: u.getContact(3, 7),
      percussion: this.stations.xylophone.contacts.find((c) => c.midi === 67) || this.stations.xylophone.contacts[0],
    };
    for (const f of this.flies) {
      f.home = byRole[f.role] || u.getContact(2, 3);
    }
  }

  _buildMicContact() {
    const stage = this.config.studio.stage;
    const pos = new THREE.Vector3(stage.pos[0] + 1.6, 4.0, stage.pos[2] + 0.9);
    this.micContact = {
      index: -2, midi: null, position: pos, normal: new THREE.Vector3(0, 1, 0),
      label: 'microphone', station: 'mic', kind: 'mic',
    };
    const singer = this.flies.find((f) => f.role === 'singer');
    if (singer) singer.home = this.micContact;
  }

  _setupHum() {
    // Each fly hums a scale degree; the chord/role changes it during songs.
    if (!this.synth.ready) return;
    const pcs = scaleNotes(this.config.music.key, this.config.music.scale, 48, 72);
    for (let i = 0; i < this.flies.length; i++) {
      const note = pcs[(i * 2 + 1) % Math.max(1, pcs.length)] || 60;
      this.synth.humVoice(this.flies[i].id, { freq: 440 * Math.pow(2, (note - 69) / 12) });
    }
  }

  setPlayer(id) {
    const f = this.flies.find((x) => x.id === id);
    if (!f) return;
    for (const m of this.flies) m.isPlayer = m === f;
    this.player = f;
    f.takeOff();
    this.onLog(`player is now ${f.name}`);
  }

  solo(id) {
    for (const f of this.flies) f.setSolo(f.id === id);
    this.onLog(`solo ${id}`);
  }

  clearSolo() {
    for (const f of this.flies) f.setSolo(false);
  }

  mute(id, v) {
    const f = this.flies.find((x) => x.id === id);
    if (f) f.setMuted(v);
  }

  setVolume(id, v) {
    const f = this.flies.find((x) => x.id === id);
    if (f) f.setVolume(v);
  }

  byId(id) {
    return this.flies.find((f) => f.id === id);
  }

  /** The nearest playable contact to a fly (ukulele first). */
  nearestContact(fly, maxDist = 1.2) {
    let best = null;
    let bd = maxDist * maxDist;
    const all = [];
    for (const c of this.ukulele.contacts) all.push(c);
    for (const s of Object.values(this.stations)) for (const c of s.contacts) all.push(c);
    if (this.micContact) all.push(this.micContact);
    for (const c of all) {
      const d = c.position.distanceToSquared(new THREE.Vector3(fly.body.pos.x, fly.body.pos.y, fly.body.pos.z));
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /**
   * Player action: land on the nearest contact, or pluck/tap if already there.
   * Returns a description for the HUD.
   */
  playerAction() {
    const f = this.player;
    if (!f) return 'no player';
    if (f.mode === 'perch' && f.perchContact) {
      this.playContact(f, f.perchContact);
      return `plucked ${f.perchContact.label || f.perchContact.note || 'pad'}`;
    }
    const c = this.nearestContact(f, 1.4);
    if (c) {
      f.goToContact(c);
      f.say(c.label ? `landing ${c.label}` : 'landing', 1.6);
      return `flying to ${c.label || c.note || 'contact'}`;
    }
    f.say('where is the string?', 1.8);
    return 'no contact nearby';
  }

  playContact(fly, contact, opts = {}) {
    if (!contact) return;
    const when = opts.when ?? this.synth.now + 0.02;
    if (contact.station === 'keyboard' || this.stations.keyboard.contacts.includes(contact)) {
      this.stations.keyboard.play(contact, { when, flyId: fly.id, velocity: opts.velocity ?? 0.7 });
    } else if (contact.station === 'xylophone' || this.stations.xylophone.contacts.includes(contact)) {
      this.stations.xylophone.play(contact, { when, flyId: fly.id, velocity: opts.velocity ?? 0.6 });
    } else if (contact.station === 'drums' || this.stations.drums.contacts.includes(contact)) {
      this.stations.drums.play(contact, { when, flyId: fly.id, velocity: opts.velocity ?? 0.9 });
    } else if (contact.station === 'mic') {
      this.synth.setHum(fly.id, quantize(72, this.config.music.key, this.config.music.scale), 0.055);
      fly.say('laa~', 1.6);
    } else if (contact.string !== undefined) {
      this.ukulele.pluck(contact.string, contact.fret, { when, flyId: fly.id, velocity: opts.velocity ?? 0.85 });
    }
    fly.play(contact, { when });
    this._visual(fly, contact, when, 'play');
    this._remember(fly, contact, when);
  }

  strumChord(fly, chord, opts = {}) {
    const when = opts.when ?? this.synth.now + 0.02;
    const notes = this.ukulele.strum(chord, { when, flyId: fly.id, direction: opts.direction, velocity: opts.velocity });
    fly.strike = 1;
    this.studio.spawnParticles(this.ukulele.position, fly.color, 12);
    const c = this.ukulele.getContact(1, 0);
    if (c) this._visual(fly, c, when, 'strum');
    this._rememberChord(fly, chord, when);
    return notes;
  }

  _note(fly, contact, opts) {
    this.log.push({
      fly: fly.id, role: fly.role, midi: contact.midi, note: contact.note || null,
      string: contact.string, fret: contact.fret, when: opts?.when ?? this.synth.now,
      velocity: opts?.velocity ?? 0.8, kind: contact.kind || (contact.string !== undefined ? 'ukulele' : 'percussion'),
      chord: opts?.chord || null,
    });
    this.noteHistory.push({
      midi: contact.midi ?? 60, beat: this.currentBeat || 0, dur: 0.4, color: fly.color, fly: fly.id,
    });
    if (this.noteHistory.length > 80) this.noteHistory.shift();
  }

  _remember(fly, contact, when) {
    this.lastNoteByFly.set(fly.id, { contact, when });
  }

  _rememberChord(fly, chord, when) {
    const shape = CHORD_SHAPES[shapeForChord(chord)] || CHORD_SHAPES.C;
    const midi = shape.frets.map((f, i) => (f >= 0 ? this.ukulele.getContact(i, f)?.midi : null)).filter((n) => n != null);
    this.log.push({ fly: fly.id, role: fly.role, chord, midi: midi[0] ?? 60, notes: midi, when, kind: 'chord' });
    for (const m of midi) this.noteHistory.push({ midi: m, beat: this.currentBeat || 0, dur: 0.4, color: fly.color, fly: fly.id });
    if (this.noteHistory.length > 80) this.noteHistory.splice(0, this.noteHistory.length - 80);
  }

  _visual(fly, contact, when, kind) {
    this.visualQueue.push({ time: when, fly, contact, kind });
  }

  /** Schedule one curriculum attempt (audible) and return its duration. */
  performAttempt(result, opts = {}) {
    const fly = this.byId(result.flyId) || this.player;
    const tempo = result.tempo || this.config.music.tempo;
    const spb = 60 / tempo;
    const start = this.synth.now + 0.24;
    const events = result.events || [];
    for (const e of events) {
      const offset = (e.offsetMs || 0) / 1000;
      const when = start + (e.beat || 0) * spb + offset;
      if (e.voice === 'bass') {
        this.synth.bass(e.midi, { when, flyId: fly.id, velocity: e.velocity ?? 0.6 });
      } else if (e.voice === 'drum' || e.kind) {
        this.synth.drum(e.kind || 'kick', { when, flyId: fly.id, velocity: e.velocity ?? 0.8 });
        this._visual(fly, null, when, 'drum');
      } else if (e.voice === 'hum') {
        this.synth.setHum(fly.id, e.midi, 0.05);
      } else if (e.voice === 'xylophone') {
        this.synth.xylophone(e.midi, { when, flyId: fly.id, velocity: e.velocity ?? 0.6 });
      } else if (e.midi != null) {
        let string = e.string;
        let fret = e.fret;
        if (string == null || fret == null) {
          const n = nearestPlayable(e.midi);
          string = n.string;
          fret = n.fret;
        }
        this.ukulele.pluck(string, fret, { when, flyId: fly.id, velocity: e.velocity ?? 0.8, muted: e.muted });
        const c = this.ukulele.getContact(string, fret);
        if (c) this._visual(fly, c, when, 'play');
      }
    }
    // make the fly land at the first contact
    const first = events.find((e) => e.string != null && e.fret != null);
    if (first) {
      const c = this.ukulele.getContact(first.string, first.fret);
      if (c) {
        fly.goToContact(c);
        this.visualQueue.push({ time: start - 0.1, fly, contact: c, kind: 'perch' });
      }
    }
    const end = start + ((result.durationBeats || (events.reduce((a, e) => Math.max(a, e.beat || 0), 0) + 1)) * spb) + 0.4;
    this.performance = { start, end, result, fly, tempo };
    this.onLog(`${fly.name} performs stage ${result.stage}: ${result.narration}`);
    return { start, end, duration: end - start };
  }

  /** Play a song sheet with the whole band. */
  performSong(song, opts = {}) {
    this.cancelPerformance();
    const spb = 60 / (song.bpm || this.config.music.tempo);
    const start = this.synth.now + 0.45;
    const lead = this.byId('pipa') || this.flies.find((f) => f.role === 'lead') || this.flies[0];
    const strummer = this.flies.find((f) => f.role === 'strummer') || this.flies[1] || lead;
    const bass = this.flies.find((f) => f.role === 'bass') || this.flies[2] || lead;
    const drummer = this.flies.find((f) => f.role === 'drummer') || this.flies[3] || lead;
    const singer = this.flies.find((f) => f.role === 'singer') || this.flies[4] || lead;
    const perc = this.flies.find((f) => f.role === 'percussion') || this.flies[5] || lead;

    // chords
    for (const c of song.chords || []) {
      const when = start + c.beat * spb;
      this.ukulele.strum(c.shape || c.label, { when, flyId: strummer.id, velocity: 0.72, direction: 'down' });
      const contact = this.ukulele.getContact(1, 0);
      if (contact) this._visual(strummer, contact, when, 'strum');
      this._rememberChord(strummer, c.shape || c.label, when);
    }
    // lead / sheet
    for (const n of song.tracks?.lead || song.sheet || []) {
      const when = start + (n.beat || 0) * spb;
      const p = nearestPlayable(n.midi);
      this.ukulele.pluck(p.string, p.fret, { when, flyId: lead.id, velocity: n.velocity ?? 0.8 });
      const c = this.ukulele.getContact(p.string, p.fret);
      if (c) this._visual(lead, c, when, 'play');
      this._remember(lead, c, when);
    }
    // bass
    for (const n of song.tracks?.bass || []) {
      const when = start + (n.beat || 0) * spb;
      this.synth.bass(n.midi, { when, flyId: bass.id, velocity: n.velocity ?? 0.6, dur: (n.dur || 1) * spb });
      this._visual(bass, null, when, 'bass');
    }
    // drums
    for (const n of song.tracks?.drums || []) {
      const when = start + (n.beat || 0) * spb;
      this.synth.drum(n.kind || 'kick', { when, flyId: drummer.id, velocity: n.velocity ?? 0.8 });
      this._visual(drummer, null, when, 'drum');
    }
    // hum pad
    for (const n of song.tracks?.hum || []) {
      const when = start + (n.beat || 0) * spb;
      this.visualQueue.push({ time: when, fly: singer, kind: 'hum', midi: n.midi });
    }
    // flies go to their stations
    for (const f of [lead, strummer, bass, drummer, singer, perc]) {
      if (f && f.home) {
        f.goToContact(f.home);
        this.visualQueue.push({ time: start - 1.2, fly: f, contact: f.home, kind: 'perch' });
      }
    }
    const lastBeat = Math.max(
      ...(song.tracks?.lead || []).map((n) => n.beat + (n.dur || 1)),
      ...(song.chords || []).map((c) => c.beat + (c.dur || 4)),
      song.totalBeats || 0,
    );
    this.performance = { start, end: start + lastBeat * spb + 0.6, song, tempo: song.bpm, band: true };
    this.onLog(`performing “${song.title}” · ${song.bpm} BPM · ${song.key}`);
    return { start, end: this.performance.end, duration: this.performance.end - start };
  }

  /** Play a stored before/after event list (clumsy vs latest). */
  playEvents(events, { flyId, tempo, delay = 0.2 } = {}) {
    const fly = this.byId(flyId) || this.player;
    const spb = 60 / (tempo || this.config.music.tempo);
    const start = this.synth.now + delay;
    for (const e of events || []) {
      const when = start + (e.beat || 0) * spb + (e.offsetMs || 0) / 1000;
      let string = e.string;
      let fret = e.fret;
      if (string == null || fret == null) {
        const n = nearestPlayable(e.midi ?? 60);
        string = n.string;
        fret = n.fret;
      }
      if (e.midi != null) this.ukulele.pluck(string, fret, { when, flyId: fly?.id, velocity: e.velocity ?? 0.7, muted: e.muted });
      if (e.kind) this.synth.drum(e.kind, { when, flyId: fly?.id, velocity: e.velocity ?? 0.7 });
      if (e.voice === 'bass') this.synth.bass(e.midi, { when, flyId: fly?.id });
    }
    return start;
  }

  cancelPerformance() {
    this.visualQueue.length = 0;
    this.performance = null;
  }

  update(dt, time, ctx = {}) {
    const now = this.synth.now;
    this.currentBeat = ctx.beatFloat ?? this.currentBeat ?? 0;
    this.humT += dt;
    this.idleT += dt;
    if (this.performance && now > this.performance.end) {
      this.performance = null;
      this.onLog('performance complete');
    }
    // fire visual events (the queue is scheduled per-role, not globally sorted)
    const due = this.visualQueue.filter((q) => q.time <= now + 0.02);
    if (due.length) this.visualQueue = this.visualQueue.filter((q) => q.time > now + 0.02);
    for (const q of due) {
      const f = q.fly;
      if (!f) continue;
      if (q.kind === 'perch' && q.contact) f.goToContact(q.contact);
      else if (q.kind === 'play' && q.contact) {
        f.strike = 1;
        this.studio.spawnParticles(q.contact.position, f.color, 5);
      } else if (q.kind === 'strum') {
        f.strike = 1;
        this.studio.spawnParticles(this.ukulele.position, f.color, 10);
      } else if (q.kind === 'drum') {
        f.strike = 1;
        const dr = this.config.studio.drums.pos;
        this.studio.spawnParticles(new THREE.Vector3(dr[0], dr[1] + 0.5, dr[2]), f.color, 4);
      } else if (q.kind === 'hum') {
        if (q.midi) this.synth.setHum(f.id, q.midi, 0.06);
      }
    }
    // update each fly (music features also drive their real connectome)
    const music = {
      spectrum: ctx.spectrum, bands: ctx.bands, beatPulse: ctx.beatPulse,
      key: this.config.music.key, scale: this.config.music.scale,
    };
    for (const f of this.flies) {
      f.update(dt, time, {
        colliders: ctx.colliders || [],
        input: f.isPlayer ? ctx.input : null,
        music,
        beatFloat: ctx.beatFloat,
      });
    }
    // idle flies drift home every so often
    if (!this.performance && this.idleT > 6) {
      this.idleT = 0;
      for (const f of this.flies) {
        if (f === this.player && ctx.playerMode === 'free') continue;
        if (f.mode !== 'perch' && f.home) f.goToContact(f.home);
      }
    }
    // wing hums — quiet, in key, per fly
    if (this.synth.ready && this.humT > 0.25) {
      this.humT = 0;
      const pcs = scaleNotes(this.config.music.key, this.config.music.scale, 48, 76);
      for (let i = 0; i < this.flies.length; i++) {
        const f = this.flies[i];
        const target = pcs[(i * 2) % Math.max(1, pcs.length)] || 60;
        this.synth.setHum(f.id, target, f.muted ? 0 : this.config.audio.flyHumVolume);
      }
    }
  }

  /** MIDI tracks for the current session log. */
  exportMidiTracks() {
    const byFly = new Map();
    for (const e of this.log) {
      if (e.midi == null) continue;
      if (!byFly.has(e.fly)) byFly.set(e.fly, []);
      byFly.get(e.fly).push({
        beat: (e.when - (this.log[0]?.when || e.when)) * (this.config.music.tempo / 60),
        dur: 0.5, midi: e.midi, velocity: Math.round((e.velocity || 0.8) * 100),
      });
    }
    return [...byFly.entries()].map(([id, notes]) => ({ name: id, notes }));
  }

  resetLog() {
    this.log.length = 0;
    this.noteHistory.length = 0;
  }

  dispose() {
    for (const f of this.flies) f.dispose();
    for (const m of this.models) m.dispose?.();
  }
}
