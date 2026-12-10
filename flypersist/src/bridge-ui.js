// flypersist/src/ui.js — a tiny, isolated status pill + resume banner. It is
// deliberately small and shadow-DOM scoped so it cannot disturb a module's own
// interface.

const CSS = `
:host { all: initial; }
.pill {
  position: fixed; right: 14px; bottom: 14px; z-index: 2147483000;
  display: flex; gap: 6px; align-items: center; flex-wrap: wrap;
  font: 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace;
  background: #14161a; color: #e9e4d4; border: 1px solid #3a3f47;
  border-radius: 10px; padding: 7px 9px; box-shadow: 0 6px 22px rgba(0,0,0,.35);
  max-width: min(92vw, 560px);
}
.dot { width: 7px; height: 7px; border-radius: 50%; background: #8b949e; }
.dot.running { background: #6ee7a8; box-shadow: 0 0 8px #6ee7a8; }
.dot.paused { background: #f5c451; }
.dot.stopped { background: #8b949e; }
.dot.error { background: #ff6b6b; box-shadow: 0 0 8px #ff6b6b; }
.name { font-weight: 700; letter-spacing: .04em; }
.meta { color: #aab2bd; }
button {
  font: inherit; color: #e9e4d4; background: #232830; border: 1px solid #414852;
  border-radius: 6px; padding: 3px 7px; cursor: pointer;
}
button:hover { background: #2e343e; }
button.on { background: #2f5d46; border-color: #4c8f6d; }
.warn { color: #ff9b9b; }
.banner {
  position: fixed; left: 50%; top: 14px; transform: translateX(-50%);
  z-index: 2147483001; max-width: min(92vw, 700px);
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  background: #10231b; color: #d8f5e6; border: 1px solid #3f7a5c;
  border-radius: 10px; padding: 9px 12px; box-shadow: 0 8px 26px rgba(0,0,0,.35);
  display: flex; gap: 10px; align-items: center;
}
.banner b { color: #9af0c2; }
.banner button { background: #1b3a2c; border-color: #4c8f6d; }
.banner .x { margin-left: auto; }
.hidden { display: none; }
`;

export class PersistUI {
  constructor(name, handlers = {}) {
    this.name = name;
    this.handlers = handlers;
    this.host = null;
    this.root = null;
    this.bannerEl = null;
    this.continuous = false;
    if (typeof document === 'undefined') return;
    this._build();
  }

  _build() {
    const host = document.createElement('div');
    host.id = `flypersist-ui-${this.name}`;
    host.setAttribute('data-flypersist', this.name);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    const pill = document.createElement('div');
    pill.className = 'pill';
    pill.setAttribute('data-testid', 'flypersist-pill');
    pill.innerHTML = `
      <span class="dot stopped"></span>
      <span class="name"></span>
      <span class="meta">starting…</span>
      <button data-act="save" title="Save a checkpoint now">Save</button>
      <button data-act="pause" title="Pause / resume training">Pause</button>
      <button data-act="cont" title="Keep training continuously">Keep on</button>
      <button data-act="speed" title="Cycle speed">1×</button>
      <button data-act="fresh" title="Start fresh (keeps old checkpoints)">Fresh</button>
    `;
    pill.querySelector('.name').textContent = this.name;
    pill.querySelector('[data-act="save"]').onclick = () => this.handlers.onSave?.();
    pill.querySelector('[data-act="pause"]').onclick = () => this.handlers.onPauseToggle?.();
    pill.querySelector('[data-act="cont"]').onclick = () => this.handlers.onContinuousToggle?.();
    pill.querySelector('[data-act="speed"]').onclick = () => this.handlers.onSpeed?.();
    pill.querySelector('[data-act="fresh"]').onclick = () => this.handlers.onFresh?.();

    const banner = document.createElement('div');
    banner.className = 'banner hidden';
    banner.setAttribute('data-testid', 'flypersist-banner');
    banner.innerHTML = `<span class="msg"></span><button class="x">×</button>`;
    banner.querySelector('.x').onclick = () => banner.classList.add('hidden');

    root.append(style, pill, banner);
    document.body.appendChild(host);
    this.host = host;
    this.root = root;
    this.pill = pill;
    this.bannerEl = banner;
    this.dot = pill.querySelector('.dot');
    this.metaEl = pill.querySelector('.meta');
    this.saveBtn = pill.querySelector('[data-act="save"]');
    this.pauseBtn = pill.querySelector('[data-act="pause"]');
    this.contBtn = pill.querySelector('[data-act="cont"]');
    this.speedBtn = pill.querySelector('[data-act="speed"]');
  }

  setStatus(st = {}, extra = {}) {
    if (!this.pill) return;
    const state = st.state || 'stopped';
    this.dot.className = `dot ${state === 'running' ? 'running' : state === 'paused' ? 'paused' : state === 'error' ? 'error' : 'stopped'}`;
    const saved = st.lastSaveAt ? new Date(st.lastSaveAt).toLocaleTimeString() : '—';
    const save = st.lastError
      ? `<span class="warn">save failed: ${escape(String(st.lastError)).slice(0, 60)}</span>`
      : `Saved ✓ ${saved}`;
    const stage = extra.stage ?? st.stage;
    const step = extra.step ?? st.steps ?? st.step;
    const bits = [];
    if (stage != null) bits.push(`stage ${stage}`);
    if (step != null) bits.push(`step ${Number(step).toLocaleString()}`);
    if (st.lockedElsewhere) bits.push('locked in another tab');
    else if (st.hidden) bits.push('tab hidden (throttled)');
    bits.push(save);
    this.metaEl.innerHTML = bits.join(' · ');
    this.pauseBtn.textContent = st.paused ? 'Resume' : 'Pause';
    this.pauseBtn.classList.toggle('on', !!st.paused);
    this.contBtn.classList.toggle('on', !!this.continuous);
    this.contBtn.textContent = this.continuous ? 'Keep on' : 'Run once';
    if (st.speed) this.speedBtn.textContent = `${Number(st.speed).toFixed(st.speed < 1 ? 2 : 0)}×`;
    this.pill.dataset.state = state;
  }

  setContinuous(v) {
    this.continuous = !!v;
    this.contBtn?.classList.toggle('on', this.continuous);
    if (this.contBtn) this.contBtn.textContent = this.continuous ? 'Keep on' : 'Run once';
  }

  banner(html) {
    if (!this.bannerEl) return;
    this.bannerEl.querySelector('.msg').innerHTML = html;
    this.bannerEl.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.bannerEl?.classList.add('hidden'), 9000);
  }

  error(msg) {
    if (!this.metaEl) return;
    this.metaEl.innerHTML = `<span class="warn">${escape(String(msg))}</span>`;
  }

  destroy() {
    this.host?.remove();
    this.host = null;
  }
}

export function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
