// flyfootball/src/viewer/ui.js — DOM panel, controls, reward lab, brain view.

const $ = (id) => document.getElementById(id);

const ACTION_LABELS = ['FWD', 'STRAFE', 'TURN', 'WING (off)', 'PITCH (off)', 'ROLL (off)', 'CLIMB (off)', 'KICK', 'MODE (off)'];
const ACTION_COLORS = ['#e0705a', '#e0b23a', '#9dbb95', '#6f9fe0', '#c78fe0', '#c78fe0', '#5ad0c0', '#f3ead3', '#f3ead3'];

export class UI {
  constructor(app) {
    this.app = app;
    this.cb = app.callbacks || {};
    this.heatmap = null;
    this.lastCommentary = 0;
    this.deleteTarget = null;
    this.rewardDefaults = null;
    this._bindTabs();
    this._bindDock();
    this._bindFiles();
    this._bindLab();
    this._bindBrain();
  }

  init(heatmap) {
    this.heatmap = heatmap;
    this._buildRewardSliders();
    const note = $('storage-note');
    if (note) note.textContent = this.app.api ? 'server API connected — real-file saves enabled.' : 'static mode — browser storage (IndexedDB) only. Run node flyfootball/server.mjs for file saves.';
  }

  _bindTabs() {
    for (const tab of document.querySelectorAll('.tab')) {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        document.querySelectorAll('.tab-body').forEach((b) => b.classList.toggle('active', b.id === `tab-${tab.dataset.tab}`));
      });
    }
  }

  _bindDock() {
    for (const b of document.querySelectorAll('[data-cam]')) {
      b.addEventListener('click', () => this.cb.setCamera?.(b.dataset.cam));
    }
    $('btn-pause')?.addEventListener('click', () => this.cb.togglePause?.());
    $('btn-speed')?.addEventListener('click', () => this.cb.cycleSpeed?.());
    $('btn-replay')?.addEventListener('click', () => this.cb.instantReplay?.());
    $('btn-human')?.addEventListener('click', () => this.cb.toggleHuman?.());
    $('btn-cam-home')?.addEventListener('click', () => this.cb.resetCamera?.());
    $('btn-save-dock')?.addEventListener('click', () => this.cb.saveNow?.());
    $('btn-goal')?.addEventListener('click', () => this.cb.nextGoal?.());
    $('btn-mute')?.addEventListener('click', () => this.cb.toggleMute?.());
    const tl = $('timeline');
    tl?.addEventListener('input', () => this.cb.scrub?.(Number(tl.value) / 1000));
    $('toggle-commentary')?.addEventListener('change', (e) => { this.app.showCommentary = e.target.checked; });
    $('toggle-heatmap')?.addEventListener('change', (e) => { this.app.showHeatmap = e.target.checked; if (heatmapEl()) heatmapEl().style.display = e.target.checked ? '' : 'none'; });
  }

  _bindFiles() {
    $('btn-live')?.addEventListener('click', () => this.cb.playLive?.());
    $('btn-tournament')?.addEventListener('click', () => this.cb.tournament?.());
    $('btn-replay-load')?.addEventListener('click', () => this.cb.loadReplay?.($('replay-select')?.value));
    $('btn-delete')?.addEventListener('click', () => this.cb.deleteSelected?.(this.deleteTarget));
    $('btn-save')?.addEventListener('click', () => this.cb.saveNow?.());
    $('btn-clear-local')?.addEventListener('click', () => this.cb.clearLocal?.());
    $('home-select')?.addEventListener('change', () => this.cb.selectHome?.($('home-select').value));
    $('away-select')?.addEventListener('change', () => this.cb.selectAway?.($('away-select').value));
    $('autosave')?.addEventListener('change', (e) => this.cb.autosave?.(Number(e.target.value)));
  }

  _bindLab() {
    $('btn-train-one')?.addEventListener('click', () => this.cb.trainOne?.());
    $('btn-reset-rewards')?.addEventListener('click', () => this.cb.resetRewards?.());
    $('btn-highlight')?.addEventListener('click', () => this.cb.highlight?.());
    $('btn-snapshot')?.addEventListener('click', () => this.cb.snapshot?.());
    $('btn-reset-rewards')?.addEventListener('click', () => this._buildRewardSliders());
    for (const b of document.querySelectorAll('[data-stage]')) {
      b.addEventListener('click', () => this.cb.setStage?.(Number(b.dataset.stage)));
    }
    $('dr-toggle')?.addEventListener('change', (e) => this.cb.domainRandomization?.(e.target.checked));
    $('rain-toggle')?.addEventListener('change', (e) => this.cb.rain?.(e.target.checked));
    $('flybody-toggle')?.addEventListener('change', (e) => this.cb.flybodyHero?.(e.target.checked));
  }

  _bindBrain() {
    const el = $('brain-bars');
    if (!el) return;
    el.innerHTML = ACTION_LABELS.map((name, i) => `
      <div class="bar"><span>${name}</span><i><b data-b="${i}" style="background:${ACTION_COLORS[i]}"></b></i><span data-v="${i}">0.00</span></div>`).join('');
  }

  _buildRewardSliders() {
    const host = $('reward-sliders');
    if (!host) return;
    const r = this.app.cfg.rewards;
    const specs = [
      ['goal', 0, 30, 0.5], ['pass', 0, 4, 0.05], ['shot', 0, 3, 0.05],
      ['possession', 0, 0.3, 0.005], ['ballProgress', 0, 0.4, 0.005],
      ['energyWaste', 0, 0.2, 0.005], ['teamMix', 0, 1, 0.05],
    ];
    this.rewardDefaults = this.rewardDefaults || {};
    host.innerHTML = specs.map(([k, min, max, step]) => {
      if (this.rewardDefaults[k] == null) this.rewardDefaults[k] = r[k];
      return `<div class="slider"><label>${k}</label><input data-r="${k}" type="range" min="${min}" max="${max}" step="${step}" value="${r[k]}"><output data-ro="${k}">${Number(r[k]).toFixed(3)}</output></div>`;
    }).join('');
    for (const input of host.querySelectorAll('input[data-r]')) {
      input.addEventListener('input', () => {
        const k = input.dataset.r;
        const v = Number(input.value);
        this.app.cfg.rewards[k] = v;
        if (this.app.env) this.app.env.match.cfg.rewards[k] = v;
        const out = host.querySelector(`output[data-ro="${k}"]`);
        if (out) out.textContent = v.toFixed(3);
        this.cb.rewardChanged?.(k, v);
      });
    }
  }

  resetRewards() {
    if (!this.rewardDefaults) return;
    for (const [k, v] of Object.entries(this.rewardDefaults)) this.app.cfg.rewards[k] = v;
    this._buildRewardSliders();
  }

  setTeams(home, away) {
    $('home-name').textContent = String(home || 'HOME').slice(0, 16).toUpperCase();
    $('away-name').textContent = String(away || 'AWAY').slice(0, 16).toUpperCase();
    $('home-role').textContent = 'red · selected checkpoint';
    $('away-role').textContent = away === 'SCRIPTED BOT' ? 'blue · scripted' : 'blue · checkpoint';
    $('badge-seed').textContent = `SEED ${this.app.cfg.meta.seed}`;
  }

  setStatus({ stage, elo, seed }) {
    if (stage != null) $('badge-stage').textContent = `STAGE ${stage}`;
    if (elo != null) $('badge-elo').textContent = `ELO ${Math.round(elo)}`;
    if (seed != null) $('badge-seed').textContent = `SEED ${seed}`;
  }

  setCheckpoints(list) {
    this.checkpoints = list || [];
    for (const id of ['home-select', 'away-select']) {
      const sel = $(id);
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML = '<option value="">— scripted bot —</option>' + this.checkpoints.map((c) =>
        `<option value="${esc(c.name)}">${esc(c.name)} · it ${c.iteration ?? 0}${c.elo ? ` · ${Math.round(c.elo)}` : ''}${c.local ? ' · local' : ''}</option>`).join('');
      if (prev && this.checkpoints.some((c) => c.name === prev)) sel.value = prev;
    }
    this.renderFileList();
  }

  setSelection(home, away) {
    const h = $('home-select');
    const a = $('away-select');
    if (h && home && this.checkpoints?.some((c) => c.name === home)) h.value = home;
    if (a && away && this.checkpoints?.some((c) => c.name === away)) a.value = away;
  }

  setReplays(list) {
    this.replays = list || [];
    const sel = $('replay-select');
    if (sel) {
      const prev = sel.value;
      sel.innerHTML = '<option value="">— choose a replay —</option>' + this.replays.map((r) =>
        `<option value="${esc(r.name)}">${esc(r.name)}${r.score ? ` · ${r.score[0]}-${r.score[1]}` : ''}${r.local ? ' · local' : ''}</option>`).join('');
      if (prev && this.replays.some((r) => r.name === prev)) sel.value = prev;
    }
    this.renderFileList();
  }

  renderFileList() {
    const ul = $('file-list');
    if (!ul) return;
    const cps = this.checkpoints || [];
    const reps = this.replays || [];
    if (!cps.length && !reps.length) {
      ul.innerHTML = '<li>No saved files yet.</li>';
      return;
    }
    ul.innerHTML = [
      ...cps.slice(0, 8).map((c) => `<li data-kind="ckpt" data-name="${esc(c.name)}"><span>◆ <b>${esc(c.name)}</b></span><em>iter ${c.iteration ?? 0}${c.elo ? ` · ${Math.round(c.elo)}` : ''}</em></li>`),
      ...reps.slice(0, 8).map((r) => `<li data-kind="replay" data-name="${esc(r.name)}"><span>▶ <b>${esc(r.name)}</b></span><em>${r.score ? `${r.score[0]}-${r.score[1]}` : `${r.frames ?? 0}f`}</em></li>`),
    ].join('');
    for (const li of ul.querySelectorAll('li[data-kind]')) {
      li.style.cursor = 'pointer';
      li.addEventListener('click', () => {
        this.deleteTarget = { kind: li.dataset.kind, name: li.dataset.name };
        ul.querySelectorAll('li').forEach((x) => { x.style.background = ''; });
        li.style.background = 'rgba(224,178,58,.08)';
        if (li.dataset.kind === 'replay') this.cb.loadReplay?.(li.dataset.name);
        else {
          const home = $('home-select');
          if (home) home.value = li.dataset.name;
          this.cb.selectHome?.(li.dataset.name);
        }
      });
    }
  }

  setLeague(data) {
    const seasons = data?.seasons || [];
    const hall = data?.hall || [];
    $('league-seasons').textContent = seasons.length;
    $('league-policies').textContent = data?.policies ?? (this.checkpoints?.length || 0);
    const last = seasons[seasons.length - 1];
    $('league-top-elo').textContent = last?.table?.[0]?.elo ? Math.round(last.table[0].elo) : '—';
    const tbody = $('league-table')?.querySelector('tbody');
    if (tbody) {
      const table = last?.table || (this.checkpoints || []).slice(0, 8).map((c, i) => ({
        name: c.name, played: 0, wins: 0, draws: 0, losses: 0, elo: c.elo ?? 1200,
      }));
      tbody.innerHTML = table.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.played ?? 0}</td><td>${r.wins ?? 0}</td><td>${r.draws ?? 0}</td><td>${r.losses ?? 0}</td><td>${Math.round(r.elo ?? 1200)}</td></tr>`).join('') || '<tr><td colspan="7">No seasons yet.</td></tr>';
    }
    const ol = $('hall');
    if (ol) ol.innerHTML = (hall.length ? hall.slice(-8).reverse() : []).map((h) => `<li>S${h.season} — <b>${esc(h.champion)}</b> (${Math.round(h.elo ?? 1200)})</li>`).join('') || '<li>No champions yet. Run a season.</li>';
  }

  updateMatch(match, snapshot) {
    const s = match.score;
    $('score-home').textContent = s[0];
    $('score-away').textContent = s[1];
    const total = match.totalSeconds;
    const t = Math.min(match.time, total);
    $('clock').textContent = fmtClock(t);
    $('half-label').textContent = match.state === 'halftime' ? 'HALF TIME'
      : match.state === 'fulltime' ? 'FULL TIME'
        : `${match.half === 0 ? '1ST' : '2ND'} HALF · ${fmtClock(total)}`;
    const p = match.stats.possession;
    const pc = p[0] + p[1] > 0 ? p[0] / (p[0] + p[1]) : 0.5;
    $('poss-home').style.width = `${(pc * 100).toFixed(1)}%`;
    $('poss-home-label').textContent = `${Math.round(pc * 100)}%`;
    $('poss-away-label').textContent = `${Math.round((1 - pc) * 100)}%`;

    const st = match.metrics();
    $('st-shots').textContent = `${st.shots[0]} – ${st.shots[1]}`;
    $('st-passes').textContent = `${st.passes[0]} – ${st.passes[1]}`;
    $('st-saves').textContent = `${st.saves[0]} – ${st.saves[1]}`;
    $('st-touches').textContent = `${st.touches[0]} – ${st.touches[1]}`;
    const fl = st.flightTime[0] + st.flightTime[1];
    $('st-flight').textContent = '6 LEGS';
    $('st-distance').textContent = `${st.distance[0]} u`;

    if (snapshot && this.heatmap && this.app.showHeatmap) {
      this.heatmap.add(snapshot.flies);
      this.heatmap.draw();
    }
    this.updateFly(snapshot?.flies?.[this.app.selectedFly], this.app.selectedFly);
  }

  setTactics(tags) {
    const el = document.getElementById('tactics-line');
    if (el) el.textContent = `TACTICS · ${tags?.length ? tags.join(' · ') : 'collecting…'}`;
  }

  updateReplay(snapshot, player, meta = {}) {    if (!snapshot) return;
    const score = snapshot.score || [0, 0];
    $('score-home').textContent = score[0];
    $('score-away').textContent = score[1];
    $('clock').textContent = fmtClock(snapshot.t || 0);
    $('half-label').textContent = 'REPLAY · ' + (meta.note || 'saved match').slice(0, 34).toUpperCase();
    const m = meta.metrics || {};
    const poss = m.possession || [1, 1];
    const pc = poss[0] + poss[1] > 0 ? poss[0] / (poss[0] + poss[1]) : 0.5;
    $('poss-home').style.width = `${(pc * 100).toFixed(1)}%`;
    $('poss-home-label').textContent = `${Math.round(pc * 100)}%`;
    $('poss-away-label').textContent = `${Math.round((1 - pc) * 100)}%`;
    $('st-shots').textContent = `${m.shots?.[0] ?? 0} – ${m.shots?.[1] ?? 0}`;
    $('st-passes').textContent = `${m.passes?.[0] ?? 0} – ${m.passes?.[1] ?? 0}`;
    $('st-saves').textContent = `${m.saves?.[0] ?? 0} – ${m.saves?.[1] ?? 0}`;
    $('st-touches').textContent = `${m.touches?.[0] ?? 0} – ${m.touches?.[1] ?? 0}`;
    const ft = m.flightTime || [0, 0];
    $('st-flight').textContent = '6 LEGS';
    $('st-distance').textContent = `${m.distance?.[0] ?? 0} u`;
    if (this.heatmap && this.app.showHeatmap) {
      this.heatmap.add(snapshot.flies);
      this.heatmap.draw();
    }
    this.updateFly(snapshot.flies?.[this.app.selectedFly], this.app.selectedFly);
  }

  updateFly(f, index) {
    if (!f) return;
    const names = this.app.teamNames || ['HOME', 'AWAY'];
    $('fly-name').textContent = `${names[f.team] || 'FLY'} ${f.index ?? index}`;
    $('fly-mode').textContent = String(f.mode || 'walk').toUpperCase();
    $('fly-mode').className = `pill mode ${f.mode === 'fly' ? 'fly' : f.mode === 'stun' ? 'stun' : ''}`;
    $('fly-energy').style.width = `${Math.round((f.energy ?? 0) * 100)}%`;
    $('fly-alt').style.width = `${Math.min(100, ((f.p?.[1] ?? 0.2) / 12) * 100)}%`;
    const v = Math.hypot(f.vel?.[0] || 0, f.vel?.[2] || 0);
    $('fly-speed').style.width = `${Math.min(100, (v / 10) * 100)}%`;
  }

  updateBrain(dist, fly) {
    if (!dist) return;
    const name = this.app.teamNames?.[fly?.team] || 'FLY';
    $('brain-name').textContent = `${name} ${fly?.index ?? this.app.selectedFly} · ${String(fly?.mode || 'walk').toUpperCase()} · energy ${(fly?.energy ?? 0).toFixed(2)}`;
    for (let i = 0; i < 9; i++) {
      const b = document.querySelector(`[data-b="${i}"]`);
      const v = document.querySelector(`[data-v="${i}"]`);
      if (b) b.style.width = `${Math.round(((dist.mu[i] + 1) / 2) * 100)}%`;
      if (v) v.textContent = `${dist.mu[i] >= 0 ? '+' : ''}${dist.mu[i].toFixed(2)}`;
    }
  }

  commentary(item) {
    if (!item || !this.app.showCommentary) return;
    const el = $('commentary');
    if (!el) return;
    el.innerHTML = `<b>${esc(item.title)}</b><span>${esc(item.text)}</span>`;
    el.classList.add('show');
    this.lastCommentary = performance.now();
    clearTimeout(this._cTimer);
    this._cTimer = setTimeout(() => el.classList.remove('show'), 6500);
  }

  goal(team, score) {
    const el = $('goal-flash');
    if (!el) return;
    $('goal-sub').textContent = `${(this.app.teamNames?.[team] || 'GOAL').toUpperCase()} · ${score[0]} – ${score[1]}`;
    el.classList.add('show');
    clearTimeout(this._gTimer);
    this._gTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  toast(msg, err = false) {
    const host = $('toast');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast${err ? ' err' : ''}`;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  setTimeline(t, duration, mode) {
    const tl = $('timeline');
    if (!tl) return;
    const v = duration > 0 ? Math.round((t / duration) * 1000) : 0;
    if (document.activeElement !== tl) tl.value = v;
    $('timeline-label').textContent = mode === 'live' ? 'LIVE' : `${fmtClock(t)} / ${fmtClock(duration)}`;
  }

  setSpeedLabel(mult) {
    const e = $('btn-speed');
    if (e) e.textContent = `${mult}×`;
  }

  setPaused(p) {
    const e = $('btn-pause');
    if (e) e.textContent = p ? '▶' : '⏸';
  }

  setCamera(mode) {
    for (const b of document.querySelectorAll('[data-cam]')) b.classList.toggle('active', b.dataset.cam === mode);
  }

  setHuman(on) {
    const b = $('btn-human');
    if (b) b.classList.toggle('active', on);
  }

  setMuted(m) {
    const b = $('btn-mute');
    if (b) b.textContent = m ? '🔇' : '🔊';
  }

  setLoading(done, sub) {
    const el = $('loading');
    if (sub) $('loading-sub').textContent = sub;
    if (done) el?.classList.add('hide');
  }

  selectedAway() {
    return $('away-select')?.value || '';
  }

  selectedHome() {
    return $('home-select')?.value || '';
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtClock(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function heatmapEl() { return $('heatmap'); }
