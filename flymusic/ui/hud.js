// flymusic/ui/hud.js — the cozy DOM shell: cards, drawer, mixer, files, Hall.

const $ = (id) => document.getElementById(id);

function el(tag, cls = '', text = '') {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== '') n.textContent = text;
  return n;
}
function clear(n) {
  while (n.firstChild) n.removeChild(n.firstChild);
}
function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso || '';
  }
}
function shortBytes(n) {
  if (!n) return '0 B';
  if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n > 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

export class HUD {
  constructor() {
    this.handlers = {};
    this.lesson = null;
    this.band = [];
    this.playerId = null;
    this.stage = 1;
    this.songs = [];
    this.filesData = { checkpoints: [], files: [], songs: [], backend: '—' };
    this.report = null;
    this.drawerPanel = null;
    this._bindStatic();
  }

  bind(handlers) {
    this.handlers = handlers || {};
  }

  _on(name, ...args) {
    const fn = this.handlers[name];
    if (typeof fn === 'function') return fn(...args);
    return undefined;
  }

  _bindStatic() {
    const click = (id, name, arg) => {
      const n = $(id);
      if (n) n.addEventListener('click', (e) => {
        e.preventDefault();
        this._on(name, arg);
      });
    };
    click('startBtn', 'start');
    click('startInline', 'start');
    click('freshBtn', 'fresh');
    click('tourBtn', 'tour');
    click('saveBtn', 'save');
    click('helpBtn', 'help');
    click('practiceBtn', 'practice');
    click('examBtn', 'exam');
    click('reportBtn', 'report');
    click('trainBtn', 'train');
    click('beforeAfterBtn', 'beforeAfter');
    click('playSongBtn', 'playSong');
    click('stopBtn', 'stop');
    click('bandPanelBtn', 'openPanel', 'band');
    click('drawerClose', 'closePanel');
    click('scrim', 'closePanel');
    click('celebrateClose', 'closeCelebration');
    click('midiInput', 'noop');

    document.querySelectorAll('.navPill').forEach((b) => {
      b.addEventListener('click', () => {
        const p = b.dataset.panel;
        if (p === 'studio') this._on('focusCanvas');
        else this._on('openPanel', p);
        this.setActiveNav(p);
      });
    });
    document.querySelectorAll('.miniLink').forEach((b) => {
      b.addEventListener('click', () => this._on('openPanel', b.dataset.panel));
    });
    document.querySelectorAll('.camBtn').forEach((b) => {
      b.addEventListener('click', () => this._on('camera', b.dataset.cam));
    });
    const start = $('startBtn');
    if (start) start.disabled = false;
  }

  setActiveNav(name) {
    document.querySelectorAll('.navPill').forEach((b) => b.classList.toggle('active', b.dataset.panel === name));
  }

  setBackend(label) {
    const b = $('backendChip');
    if (b) b.textContent = label;
    const f = $('footerStatus');
    if (f) f.textContent = label;
  }

  setStartStatus(text) {
    const n = $('startStatus');
    if (n) n.textContent = text;
  }

  hideStart() {
    const o = $('startOverlay');
    if (o) {
      o.style.transition = 'opacity .35s ease';
      o.style.opacity = '0';
      setTimeout(() => { o.hidden = true; o.style.display = 'none'; }, 360);
    }
  }

  showStart() {
    const o = $('startOverlay');
    if (o) {
      o.hidden = false;
      o.style.display = '';
      o.style.opacity = '1';
    }
  }

  setCamera(mode) {
    const c = $('cameraChip');
    if (c) c.textContent = mode;
    document.querySelectorAll('.camBtn').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
  }

  setMode(mode) {
    const m = $('modeChip');
    if (m) m.textContent = mode;
  }

  toast(message, kind = '', seconds = 3.6) {
    const box = $('toasts');
    if (!box) return;
    const t = el('div', `toast ${kind}`);
    const icon = kind === 'good' ? '✓ ' : kind === 'warn' ? '! ' : '';
    if (icon) t.appendChild(el('span', 'icon', icon));
    t.appendChild(document.createTextNode(message));
    box.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .25s, transform .25s';
      t.style.opacity = '0';
      t.style.transform = 'translateY(6px)';
      setTimeout(() => t.remove(), 280);
    }, seconds * 1000);
  }

  saveToast(detail = 'Saved ✓') {
    this.toast(detail, 'good', 2.4);
  }

  setLesson(data) {
    this.lesson = data;
    this.stage = data.stage || 1;
    const st = $('lessonStage');
    if (st) st.textContent = `Stage ${data.stage || 1}`;
    const title = $('chalkMini')?.querySelector('.chalkTitle');
    if (title) title.textContent = data.stageTitle || 'Touching the string';
    const lines = $('chalkMini')?.querySelectorAll('.chalkLine');
    if (lines && lines[0]) lines[0].textContent = data.lesson || '';
    if (lines && lines[1]) lines[1].textContent = data.examLine || '';
    const tempo = $('chalkTempo');
    if (tempo) tempo.textContent = `${data.key || 'C'} · ${data.tempo || 92} BPM`;
    const score = $('chalkScore');
    if (score) score.textContent = `${Math.round((data.best || 0) * 100)}%`;
    const gs = $('graphStage');
    if (gs) gs.textContent = `stage ${data.stage || 1}`;
    const ns = $('nowStageTag');
    if (ns) ns.textContent = `Stage ${data.stage || 1}`;
  }

  setNow({ stage, progress, songs, best, episodes, backend }) {
    if (stage != null) {
      const t = $('topStage');
      if (t) t.textContent = stage;
      const nt = $('nowStageTag');
      if (nt) nt.textContent = `Stage ${stage}`;
    }
    if (progress != null) {
      const p = $('nowProgress');
      if (p) p.textContent = `${progress} / 7`;
      const b = $('nowProgressBar');
      if (b) b.style.width = `${Math.max(4, (progress / 7) * 100)}%`;
    }
    if (songs != null) {
      const s = $('nowSongs');
      if (s) s.textContent = songs;
      const sc = $('songCount');
      if (sc) sc.textContent = songs;
    }
    if (best != null) {
      const b = $('nowBest');
      if (b) b.textContent = `${Math.round(best * 100)}%`;
    }
    if (episodes != null) {
      const e = $('nowEpisodes');
      if (e) e.textContent = episodes;
    }
    if (backend) this.setBackend(backend);
  }

  setBand(flies, playerId) {
    this.band = flies;
    this.playerId = playerId;
    const list = $('bandList');
    if (!list) return;
    clear(list);
    flies.forEach((f) => {
      const row = el('button', 'bandRow');
      row.type = 'button';
      row.title = `Select ${f.name} (${f.role})`;
      const dot = el('span', 'bandDot');
      dot.style.background = f.color;
      row.appendChild(dot);
      row.appendChild(el('span', 'bandName', f.name));
      row.appendChild(el('span', 'bandRole', f.role));
      row.appendChild(el('span', 'bandStage', `st ${f.currentStage || 1}`));
      row.appendChild(el('span', 'bandStatus', f.id === playerId ? 'player' : (f.muted ? 'muted' : 'ready')));
      if (f.muted) row.classList.add('muted');
      row.addEventListener('click', () => this._on('selectFly', f.id));
      list.appendChild(row);
    });
    const bs = $('bandStage');
    if (bs) bs.textContent = `stage ${this.stage}`;
  }

  setStageStrip(stages, current, passed, onSelect) {
    const strip = $('stageStrip');
    if (!strip) return;
    clear(strip);
    stages.forEach((s) => {
      const b = el('button', 'stageTile');
      b.type = 'button';
      if (s.id === current) b.classList.add('active');
      if (passed.includes(s.id)) b.classList.add('passed');
      const n = el('span', 'stNum');
      n.appendChild(el('span', '', String(s.id).padStart(2, '0')));
      b.appendChild(n);
      b.appendChild(el('span', 'stTitle', s.title));
      b.appendChild(el('span', 'stMeta', s.agent || ''));
      const bar = el('span', 'stBar');
      const i = el('i');
      i.style.width = passed.includes(s.id) ? '100%' : s.id === current ? '35%' : '0%';
      bar.appendChild(i);
      b.appendChild(bar);
      b.addEventListener('click', () => {
        this._on('selectStage', s.id);
        this._on('openPanel', 'school');
      });
      strip.appendChild(b);
    });
  }

  setGraph(curve, stage) {
    const canvas = $('learnGraph');
    if (canvas) this._on('drawGraph', canvas, curve || [], { label: `stage ${stage || 1}` });
    const gs = $('graphStage');
    if (gs) gs.textContent = `stage ${stage || 1}`;
  }

  setHall(songs, onPlay) {
    this.songs = songs || [];
    const mini = $('hallMini');
    if (mini) {
      clear(mini);
      for (let i = 0; i < 3; i++) {
        const s = this.songs[i];
        const b = el('button', `miniPoster ${s ? 'filled' : ''}`);
        b.type = 'button';
        b.title = s ? `${s.title} · ${Math.round((s.score || 0) * 100)}%` : 'No song yet';
        b.appendChild(el('span', '', s ? (s.title || 'song') : '♪'));
        if (s && onPlay) b.addEventListener('click', () => onPlay(s));
        mini.appendChild(b);
      }
    }
    const fs = $('fileSummary');
    if (fs && this.filesData?.backend) {
      const latest = this.filesData.checkpoints?.find((c) => c.name === 'latest.ckpt');
      fs.textContent = latest
        ? `Checkpoint: stage ${latest.stage}, episode ${latest.episode}, best ${Math.round((latest.bestScore || 0) * 100)}%.`
        : 'Auto-save is ready. Practice or press Save.';
    }
  }

  openPanel(name) {
    this.drawerPanel = name;
    const drawer = $('drawer');
    const scrim = $('scrim');
    if (!drawer || !scrim) return;
    drawer.hidden = false;
    scrim.hidden = false;
    const title = $('drawerTitle');
    const kicker = $('drawerKicker');
    const body = $('drawerBody');
    clear(body);
    const map = {
      school: ['School', 'curriculum · lessons · exams'],
      band: ['The band', 'musicians · mixer · voices'],
      files: ['Files', 'checkpoints · recordings · songs'],
      hall: ['Hall of Songs', 'every original, saved'],
      help: ['How it works', 'controls · modes · credits'],
    };
    const [t, k] = map[name] || ['Studio', 'the fly band studio'];
    if (title) title.textContent = t;
    if (kicker) kicker.textContent = k;
    this.setActiveNav(name);
    if (name === 'school') this._renderSchool(body);
    else if (name === 'band') this._renderBand(body);
    else if (name === 'files') { this._renderFiles(body); this._on('refreshFiles'); }
    else if (name === 'hall') { this._renderHall(body); this._on('refreshFiles'); }
    else this._renderHelp(body);
  }

  closePanel() {
    const drawer = $('drawer');
    const scrim = $('scrim');
    if (drawer) drawer.hidden = true;
    if (scrim) scrim.hidden = true;
    this.drawerPanel = null;
    this.setActiveNav('studio');
  }

  _section(body, title) {
    if (title) body.appendChild(el('h3', '', title));
    const s = el('div', 'drawerSection');
    body.appendChild(s);
    return s;
  }

  _renderSchool(body) {
    const d = this.lesson || {};
    const chalk = el('div', 'chalkBig');
    chalk.appendChild(el('h3', '', d.stageTitle || 'Touching the string'));
    chalk.appendChild(el('div', '', d.lesson || 'Land on the ukulele.'));
    chalk.appendChild(el('div', 'exam', d.examLine || 'Exam: land, pluck, listen.'));
    const report = d.reportLines?.length ? d.reportLines : [];
    if (report.length) {
      const r = el('div', 'report');
      report.forEach((line) => r.appendChild(el('div', '', line)));
      chalk.appendChild(r);
    }
    body.appendChild(chalk);

    const row = el('div', 'row wrap');
    [['practice', 'Practice once'], ['train', 'Train 10'], ['exam', 'Take exam'], ['beforeAfter', 'Before / after'], ['report', 'Report card']].forEach(([k, label]) => {
      const b = el('button', `btn tiny ${k === 'exam' ? 'solid' : 'ghost'}`, label);
      b.addEventListener('click', () => this._on(k));
      row.appendChild(b);
    });
    body.appendChild(row);

    body.appendChild(el('h4', '', 'Learning graph · this stage'));
    const graph = document.createElement('canvas');
    graph.className = 'bigGraph';
    graph.width = 620;
    graph.height = 180;
    body.appendChild(graph);
    setTimeout(() => this._on('drawGraph', graph, d.curve || [], { label: d.stageTitle }), 20);

    const reportData = this.report || d.report;
    if (reportData) {
      body.appendChild(el('h4', '', 'Report card'));
      const rc = el('div', 'reportCard');
      rc.appendChild(el('div', 'grade', reportData.grade || '—'));
      (reportData.lines || []).forEach((line) => rc.appendChild(el('div', '', line)));
      body.appendChild(rc);
    }

    body.appendChild(el('h4', '', 'Imitation · click a short melody'));
    const pr = el('div', 'pianoWrap');
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 260;
    pr.appendChild(canvas);
    body.appendChild(pr);
    const prRow = el('div', 'row wrap');
    const play = el('button', 'btn tiny solid', 'Hear it');
    const teach = el('button', 'btn tiny ghost', 'Teach this melody to the fly');
    const clearBtn = el('button', 'btn tiny ghost', 'Clear');
    prRow.append(play, teach, clearBtn);
    body.appendChild(prRow);
    this._on('mountPianoRoll', canvas, { play, teach, clear: clearBtn });

    body.appendChild(el('h4', '', 'Modes'));
    const grid = el('div', 'modeGrid');
    [
      ['free', 'Free play', 'you control a fly, the band jams'],
      ['generative', 'Generative', 'AI flies improvise on the scale'],
      ['rhythm', 'Rhythm game', 'notes fly at the ukulele'],
      ['duet', 'Duet', 'you vs one AI fly'],
      ['choir', 'Fly choir', 'wingbeats form a chord'],
      ['reference', 'Reference MIDI', 'load a .mid and try it'],
      ['concert', 'Concert', 'play the saved setlist'],
      ['tour', 'Studio tour', 'scripted camera flythrough'],
    ].forEach(([mode, title, sub]) => {
      const b = el('button', 'modeBtn');
      b.appendChild(el('b', '', title));
      b.appendChild(el('span', '', sub));
      b.addEventListener('click', () => this._on('setMode', mode));
      grid.appendChild(b);
    });
    body.appendChild(grid);
  }

  _renderBand(body) {
    body.appendChild(el('h3', '', 'Five tiny musicians'));
    const s = this._section(body);
    this.band.forEach((f) => {
      const row = el('div', 'listRow');
      const dot = el('span', 'bandDot');
      dot.style.background = f.color;
      row.appendChild(dot);
      const mid = el('div', 'grow');
      mid.appendChild(el('div', 'title', `${f.name} · ${f.role}${f.id === this.playerId ? ' · you' : ''}`));
      mid.appendChild(el('div', 'sub', `rhythm ${Math.round((f.personality?.rhythm || 0) * 100)} · creativity ${Math.round((f.personality?.creativity || 0) * 100)} · nerves ${Math.round((f.personality?.nervousness || 0) * 100)}`));
      row.appendChild(mid);
      const b = el('button', 'iconAction', f.id === this.playerId ? 'playing' : 'select');
      b.addEventListener('click', () => this._on('selectFly', f.id));
      row.appendChild(b);
      s.appendChild(row);
    });

    body.appendChild(el('h4', '', 'Mixer'));
    const mix = el('div');
    body.appendChild(mix);
    this.mountMixer(mix, true);

    body.appendChild(el('h4', '', 'Real brain · MaleCNS v1.0'));
    const brainWrap = el('div', 'brainWrap');
    const brainCanvas = document.createElement('canvas');
    brainCanvas.width = 460;
    brainCanvas.height = 210;
    brainWrap.appendChild(brainCanvas);
    const brainStats = el('div', 'brainStats', '720 neurons · 19,512 synapses · fixed connectome');
    brainWrap.appendChild(brainStats);
    body.appendChild(brainWrap);
    setTimeout(() => this._on('mountBrain', brainCanvas, brainStats), 20);

    body.appendChild(el('h4', '', 'Wing hum & choir'));
    const row = el('div', 'row wrap');
    const choir = el('button', 'btn tiny solid', 'Hum a C chord together');
    choir.addEventListener('click', () => this._on('choir'));
    const solo = el('button', 'btn tiny ghost', 'Clear solos');
    solo.addEventListener('click', () => this._on('clearSolo'));
    row.append(choir, solo);
    body.appendChild(row);
  }

  mountMixer(host, full = false) {
    if (!host) return;
    clear(host);
    host.className = 'mixer';
    this.band.forEach((f) => {
      const row = el('div', 'mixRow');
      const name = el('div', 'mixName');
      const dot = el('span', 'mixDot');
      dot.style.background = f.color;
      name.append(dot, document.createTextNode(f.name));
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.value = String(Math.round((f.volume ?? 0.85) * 100));
      range.title = `${f.name} volume`;
      range.addEventListener('input', () => this._on('setFlyVolume', f.id, Number(range.value) / 100));
      const val = el('div', 'mono small muted', `${Math.round((f.volume ?? 0.85) * 100)}%`);
      range.addEventListener('input', () => { val.textContent = `${range.value}%`; });
      const btns = el('div', 'mixBtns');
      const m = el('button', `mixBtn ${f.muted ? 'on' : ''}`, 'M');
      m.title = 'Mute';
      m.addEventListener('click', () => this._on('muteFly', f.id, !f.muted));
      const s = el('button', `mixBtn ${f.solo ? 'on' : ''}`, 'S');
      s.title = 'Solo';
      s.addEventListener('click', () => this._on('soloFly', f.id, !f.solo));
      btns.append(m, s);
      row.append(name, range, val, btns);
      host.appendChild(row);
    });
    const row = el('div', 'mixTempoRow');
    const tempo = document.createElement('input');
    tempo.type = 'number';
    tempo.min = '40';
    tempo.max = '180';
    tempo.value = String(this.handlers.getTempo?.() ?? 92);
    tempo.title = 'Tempo (BPM)';
    tempo.addEventListener('change', () => this._on('setTempo', Number(tempo.value)));
    const key = document.createElement('select');
    ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach((k) => {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = k;
      if (k === (this.handlers.getKey?.() ?? 'C')) o.selected = true;
      key.appendChild(o);
    });
    key.addEventListener('change', () => this._on('setKey', key.value));
    const scale = document.createElement('select');
    [['majorPentatonic', 'major pent'], ['major', 'major'], ['minorPentatonic', 'minor pent'], ['minor', 'minor'], ['dorian', 'dorian'], ['blues', 'blues'], ['mixolydian', 'mixolydian']].forEach(([v, l]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = l;
      if (v === (this.handlers.getScale?.() ?? 'majorPentatonic')) o.selected = true;
      scale.appendChild(o);
    });
    scale.addEventListener('change', () => this._on('setScale', scale.value));
    const rev = document.createElement('select');
    [0, 0.12, 0.24, 0.38, 0.55].forEach((v) => {
      const o = document.createElement('option');
      o.value = String(v);
      o.textContent = `rev ${Math.round(v * 100)}%`;
      if (Math.abs(v - (this.handlers.getReverb?.() ?? 0.24)) < 0.02) o.selected = true;
      rev.appendChild(o);
    });
    rev.addEventListener('change', () => this._on('setReverb', Number(rev.value)));
    row.append(tempo, key, scale, rev);
    host.appendChild(row);
  }

  _renderFiles(body) {
    const d = this.filesData;
    const top = el('div', 'row between');
    top.appendChild(el('span', 'badge', d.backend || 'storage'));
    const save = el('button', 'btn tiny solid', 'Save now');
    save.addEventListener('click', () => this._on('save'));
    top.appendChild(save);
    body.appendChild(top);
    body.appendChild(el('p', 'small muted', 'Checkpoints are written atomically to latest.ckpt, best.ckpt and permanent stage_N/song_N milestones. When the node server is used they are real files in flymusic/. Otherwise IndexedDB + downloads.'));

    body.appendChild(el('h4', '', 'Checkpoints'));
    const cp = el('div', '');
    body.appendChild(cp);
    if (!d.checkpoints?.length) cp.appendChild(el('div', 'empty', 'No checkpoint yet — practice once.'));
    for (const c of d.checkpoints || []) {
      const row = el('div', 'listRow');
      const mid = el('div', 'grow');
      mid.appendChild(el('div', 'title', c.name));
      mid.appendChild(el('div', 'sub', c.error ? c.error : `stage ${c.stage} · ep ${c.episode} · best ${Math.round((c.bestScore || 0) * 100)}% · ${fmtDate(c.savedAt)}`));
      row.appendChild(mid);
      const actions = el('div', 'actions');
      if (!c.error) {
        const load = el('button', 'iconAction', 'load');
        load.addEventListener('click', () => this._on('loadCheckpoint', c.name));
        const replay = el('button', 'iconAction', 'replay');
        replay.addEventListener('click', () => this._on('replayCheckpoint', c.name));
        actions.append(load, replay);
      }
      const del = el('button', 'iconAction', '×');
      del.addEventListener('click', () => this._on('deleteCheckpoint', c.name));
      actions.appendChild(del);
      row.appendChild(actions);
      cp.appendChild(row);
    }

    body.appendChild(el('h4', '', 'Recordings & logs'));
    const files = el('div', '');
    body.appendChild(files);
    if (!d.files?.length) files.appendChild(el('div', 'empty', 'No recordings yet. Play the band to create WAV/MIDI.'));
    for (const f of (d.files || []).slice(0, 30)) {
      const row = el('div', 'listRow');
      const mid = el('div', 'grow');
      mid.appendChild(el('div', 'title', f.name.split('/').pop()));
      mid.appendChild(el('div', 'sub', `${shortBytes(f.size)} · ${fmtDate(f.mtime ? new Date(f.mtime).toISOString() : '')}`));
      row.appendChild(mid);
      const actions = el('div', 'actions');
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      if (['wav', 'mp3'].includes(ext)) {
        const play = el('button', 'iconAction', 'play');
        play.addEventListener('click', () => this._on('playFile', f.name, 'recordings'));
        actions.appendChild(play);
      }
      const dl = el('button', 'iconAction', 'get');
      dl.addEventListener('click', () => this._on('downloadFile', f.name, 'recordings'));
      const del = el('button', 'iconAction', '×');
      del.addEventListener('click', () => this._on('deleteFile', f.name, 'recordings'));
      actions.append(dl, del);
      row.appendChild(actions);
      files.appendChild(row);
    }

    body.appendChild(el('h4', '', 'Songs'));
    const songs = el('div', '');
    body.appendChild(songs);
    if (!d.songs?.length) songs.appendChild(el('div', 'empty', 'The Hall is empty. Pass stage 7 to write a song.'));
    for (const s of (d.songs || []).slice(0, 20)) {
      const row = el('div', 'listRow');
      const mid = el('div', 'grow');
      mid.appendChild(el('div', 'title', s.title || s.base || 'song'));
      mid.appendChild(el('div', 'sub', `${s.key || 'C'} · ${s.bpm || 92} BPM · ${Math.round((s.score || 0) * 100)}% · seed ${s.seed ?? '—'}`));
      row.appendChild(mid);
      const actions = el('div', 'actions');
      const play = el('button', 'iconAction', 'play');
      play.addEventListener('click', () => this._on('playSongFile', s));
      const load = el('button', 'iconAction', 'load');
      load.addEventListener('click', () => this._on('loadSongFile', s));
      const del = el('button', 'iconAction', '×');
      del.addEventListener('click', () => this._on('deleteSongFile', s));
      actions.append(play, load, del);
      row.appendChild(actions);
      songs.appendChild(row);
    }

    body.appendChild(el('h4', '', 'Session'));
    const row = el('div', 'row wrap');
    const rec = el('button', 'btn tiny ghost', 'Record session');
    rec.addEventListener('click', () => this._on('recordSession'));
    const exportAll = el('button', 'btn tiny ghost', 'Download all');
    exportAll.addEventListener('click', () => this._on('downloadAll'));
    const reset = el('button', 'btn tiny ghost', 'Reset to beginner');
    reset.addEventListener('click', () => this._on('fresh'));
    row.append(rec, exportAll, reset);
    body.appendChild(row);
    body.appendChild(el('p', 'small muted', 'Ctrl+S saves now. Autosave: every 45 s and every 50 episodes.'));
  }

  setFilesData(data) {
    this.filesData = { ...this.filesData, ...data };
    const fs = $('fileSummary');
    if (fs) {
      const latest = data.checkpoints?.find((c) => c.name === 'latest.ckpt');
      fs.textContent = latest
        ? `latest.ckpt · stage ${latest.stage} · ep ${latest.episode} · best ${Math.round((latest.bestScore || 0) * 100)}%`
        : 'No checkpoint yet. Practice or press Save.';
    }
    if (this.drawerPanel === 'files') {
      const body = $('drawerBody');
      if (body) { clear(body); this._renderFiles(body); }
    }
  }

  _renderHall(body) {
    body.appendChild(el('p', '', 'Every original composition is saved as audio, MIDI, sheet JSON and metadata. Click a record to play it and watch the visual replay.'));
    const grid = el('div', 'modeGrid');
    if (!this.songs.length) grid.appendChild(el('div', 'empty', 'No songs yet. Reach stage 7.'));
    this.songs.forEach((s, i) => {
      const b = el('button', 'modeBtn');
      b.appendChild(el('b', '', `♪ ${s.title || 'Untitled'}`));
      b.appendChild(el('span', '', `${s.key || 'C'} · ${s.bpm || 92} BPM · ${Math.round((s.score || 0) * 100)}% · seed ${s.seed ?? '—'}`));
      b.addEventListener('click', () => this._on('playSongFile', s));
      grid.appendChild(b);
    });
    body.appendChild(grid);
    const row = el('div', 'row wrap');
    const concert = el('button', 'btn tiny solid', 'Start concert mode');
    concert.addEventListener('click', () => this._on('setMode', 'concert'));
    const preset = el('button', 'btn tiny ghost', 'Play a preset');
    preset.addEventListener('click', () => this._on('playSong'));
    const compose = el('button', 'btn tiny ghost', 'Compose + save');
    compose.addEventListener('click', () => this._on('composeNow'));
    row.append(concert, preset, compose);
    body.appendChild(row);
    body.appendChild(el('h4', '', 'Preset note sheets'));
    const pre = el('div', '');
    body.appendChild(pre);
    (this.handlers.getPresets?.() || []).forEach((s) => {
      const row = el('div', 'listRow');
      const mid = el('div', 'grow');
      mid.appendChild(el('div', 'title', s.title));
      mid.appendChild(el('div', 'sub', `stage ${s.level || 5} · ${s.bpm || 92} BPM · ${s.key || 'C'}`));
      row.appendChild(mid);
      const b = el('button', 'iconAction', 'play');
      b.addEventListener('click', () => this._on('playPreset', s));
      row.appendChild(b);
      pre.appendChild(row);
    });
  }

  _renderHelp(body) {
    body.appendChild(el('h3', '', 'The whole little school'));
    body.appendChild(el('p', '', 'The flies start by touching a string, then learn notes, rhythm, chords, melodies, band sync and finally write an original verse/chorus song. Every attempt updates a real learning graph and is saved.'));
    body.appendChild(el('h4', '', 'Controls'));
    const grid = el('div', 'helpGrid');
    [
      ['W A S D', 'fly (camera-relative)'], ['Q / R', 'down / up'], ['Shift', 'boost'],
      ['Space', 'land / pluck / hit'], ['Click', 'send fly / pick string / poster'], ['1–6', 'wide, uke, top, follow, eye, tour'],
      ['F', 'cycle camera'], ['T', 'studio tour'], ['Ctrl+S', 'save checkpoint'], ['Esc', 'close panel'],
      ['Mouse drag', 'orbit / look'], ['Wheel', 'zoom'],
    ].forEach(([k, v]) => {
      grid.appendChild(el('kbd', '', k));
      grid.appendChild(el('span', '', v));
    });
    body.appendChild(grid);
    body.appendChild(el('h4', '', 'Modes'));
    const modes = el('div', 'modeGrid');
    [['free', 'Free play'], ['generative', 'Generative'], ['rhythm', 'Rhythm game'], ['duet', 'Duet'], ['choir', 'Fly choir'], ['reference', 'Reference MIDI'], ['concert', 'Concert'], ['tour', 'Tour']].forEach(([m, l]) => {
      const b = el('button', 'modeBtn', l);
      b.addEventListener('click', () => this._on('setMode', m));
      modes.appendChild(b);
    });
    body.appendChild(modes);
    body.appendChild(el('h4', '', 'Files'));
    body.appendChild(el('p', 'small', 'With node flymusic/server.mjs, checkpoints/recordings/logs/runs are real files. Without it, IndexedDB + downloads. Checkpoints store per-fly weights/Q-tables, optimizer state, counters, RNG, config, history and timestamp.'));
    body.appendChild(el('p', 'small muted', 'Reused flycore: rng, math, collision, flight core, camera rig, the drosophila.glb at the flyhunt size (scale 0.46, body ≈1.0). Three.js r180. Audio is synthesized; no external samples.'));
    const row = el('div', 'row wrap');
    const midi = el('button', 'btn tiny ghost', 'Load reference MIDI…');
    midi.addEventListener('click', () => this._on('loadMidi'));
    row.appendChild(midi);
    body.appendChild(row);
  }

  setReport(report) {
    this.report = report;
    if (this.drawerPanel === 'school') this.openPanel('school');
    else this.toast(`${report.fly} · ${report.title} · grade ${report.grade}`, '', 4.2);
  }

  showRhythm(show) {
    const n = $('rhythmOverlay');
    if (n) n.hidden = !show;
  }

  updateRhythm({ score, combo, canvas }) {
    const s = $('rhythmScore');
    if (s) s.textContent = String(score ?? 0);
    const c = $('rhythmCombo');
    if (c) c.textContent = `combo ×${combo ?? 0}`;
    if (canvas) {
      const cv = $('rhythmCanvas');
      const ctx = cv?.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(canvas, 0, 0, cv.width, cv.height);
      }
    }
  }

  celebrate(title = 'Stage passed!', text = 'The band is very proud of you.') {
    const box = $('celebration');
    const t = $('celebrateTitle');
    const p = $('celebrateText');
    if (t) t.textContent = title;
    if (p) p.textContent = text;
    if (box) box.hidden = false;
    const conf = $('confetti');
    if (conf) {
      clear(conf);
      const colors = ['#e0705a', '#d9bd7f', '#9dbb95', '#6f9fe0', '#c58fff', '#e0a0b8'];
      for (let i = 0; i < 60; i++) {
        const c = el('i');
        c.style.left = `${Math.random() * 100}%`;
        c.style.background = colors[i % colors.length];
        c.style.animationDuration = `${2 + Math.random() * 2}s`;
        c.style.animationDelay = `${Math.random() * 0.8}s`;
        c.style.transform = `rotate(${Math.random() * 360}deg)`;
        conf.appendChild(c);
      }
    }
  }

  closeCelebration() {
    const box = $('celebration');
    if (box) box.hidden = true;
  }

  setStatus(text) {
    const f = $('footerStatus');
    if (f) f.textContent = text;
  }

  setSaveState(ok = true, text = 'Saved ✓') {
    const b = $('saveBtn');
    if (b) b.title = text;
    if (ok) this.saveToast(text);
  }
}
