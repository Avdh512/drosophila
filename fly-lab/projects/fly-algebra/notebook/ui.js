/* Notebook controller: capture real attempts, navigate pages, filter history,
   run revision/forgetting retries, and export.  It never writes to the policy. */
(function (root) {
  'use strict';

  var E = root.FlyNotebookEvents;
  var Q = root.FlyNotebookQuestion;
  var M = root.FlyNotebookMath;
  var S = root.FlyNotebookStorage;
  var R = root.FlyNotebookRenderer;
  var X = root.FlyNotebookExport;
  var MODELS = root.FlyNotebookModels;

  var MAX_AUTO_PAGES = 500;
  var MISTAKE_GAP_MS = 10000;
  var MAX_IMPORT_BYTES = 8 * 1024 * 1024;

  var state = {
    ready: false,
    loading: false,
    events: [],
    byId: Object.create(null),
    pageIndex: 0,
    view: 'pages',
    filter: 'all',
    source: 'all',
    outcome: 'all',
    topicFilter: null,
    referenceKey: 'linear',
    controller: null,
    currentEvent: null,
    sessionId: E.makeEventId('session'),
    settings: S.getSettings(),
    reducedMotion: false,
    speed: 1,
    pending: [],
    lastMistakeAt: 0,
    problemCounts: Object.create(null),
    autoAdds: 0,
    live: {},
    writingPaused: false,
    toastTimer: null
  };

  var $ = function (id) { return document.getElementById(id); };
  var refs = {};

  function init() {
    refs = {
      overlay: $('nbOverlay'), close: $('nbClose'), paper: $('nbPaper'),
      prev: $('nbPrev'), next: $('nbNext'), pageInfo: $('nbPageInfo'),
      source: $('nbSource'), outcome: $('nbOutcome'), toast: $('nbToast'),
      writeAgain: $('nbWriteAgain'), writePause: $('nbWritePause'), writeSpeed: $('nbWriteSpeed'),
      reduced: $('nbReducedMotion'), status: $('nbStatus'), current: $('nbCurrent'),
      progress: $('nbProgress'), storage: $('nbStorage'), bottomMeta: $('nbBottomMeta'),
      trainPause: $('nbTrainPause'), topics: $('nbTopics'), refsNav: $('nbRefs'),
      countAll: $('nbCountAll'), countSaved: $('nbCountSaved'),
      countMistakes: $('nbCountMistakes'), countRevision: $('nbCountRevision')
    };
    if (!refs.overlay) return;

    state.speed = state.settings.speed === 2 ? 2 : 1;
    state.source = state.settings.source || 'all';
    state.outcome = state.settings.outcome || 'all';
    state.reducedMotion = !!state.settings.reducedMotion || reducedMotionMedia();
    refs.source.value = state.source;
    refs.outcome.value = state.outcome;
    refs.writeSpeed.value = String(state.speed);
    refs.reduced.checked = state.reducedMotion;

    buildTopicNav();
    buildReferenceNav();
    bind();
    load();
    setInterval(updateLive, 900);
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mq.addEventListener) mq.addEventListener('change', function () {
        state.reducedMotion = !!state.settings.reducedMotion || mq.matches;
        refs.reduced.checked = state.reducedMotion;
        if (isOpen()) render();
      });
    }
  }

  function reducedMotionMedia() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function bind() {
    $('openNotebook').addEventListener('click', open);
    refs.close.addEventListener('click', close);
    refs.prev.addEventListener('click', function () { movePage(-1); });
    refs.next.addEventListener('click', function () { movePage(1); });
    refs.source.addEventListener('change', function () {
      state.source = refs.source.value;
      S.setSettings({ source: state.source });
      state.pageIndex = Math.max(0, filteredEvents().length - 1);
      render();
    });
    refs.outcome.addEventListener('change', function () {
      state.outcome = refs.outcome.value;
      S.setSettings({ outcome: state.outcome });
      state.pageIndex = Math.max(0, filteredEvents().length - 1);
      render();
    });
    refs.writeAgain.addEventListener('click', replay);
    refs.writePause.addEventListener('click', toggleWritingPause);
    refs.writeSpeed.addEventListener('change', function () {
      state.speed = refs.writeSpeed.value === '2' ? 2 : 1;
      S.setSettings({ speed: state.speed });
      if (state.controller) state.controller.setSpeed(state.speed);
    });
    refs.reduced.addEventListener('change', function () {
      state.reducedMotion = refs.reduced.checked;
      S.setSettings({ reducedMotion: state.reducedMotion });
      render();
    });
    refs.trainPause.addEventListener('click', function () {
      var live = getLive();
      if (root.__dbg && root.__dbg.setRunning) root.__dbg.setRunning(!live.running);
      updateLive();
    });
    $('nbNextChallenge').addEventListener('click', function () {
      if (root.__dbg && root.__dbg.nextQuestion) root.__dbg.nextQuestion();
      toast('New question attempted.');
      updateLive();
    });
    $('nbReplay').addEventListener('click', replay);
    $('nbReportBottom').addEventListener('click', function () { setView('report'); });
    $('nbDownloadBackup').addEventListener('click', downloadBackup);
    $('nbDownloadStats').addEventListener('click', downloadStats);
    $('nbDownloadNotebook').addEventListener('click', downloadNotebook);
    $('nbDownloadNotebookBottom').addEventListener('click', downloadNotebook);
    $('nbPrint').addEventListener('click', function () { window.print(); });
    $('nbImport').addEventListener('click', function () { $('nbImportFile').click(); });
    $('nbImportFile').addEventListener('change', importNotebook);
    $('nbImportModelsFile').addEventListener('change', importModels);
    $('nbClear').addEventListener('click', clearNotebook);

    refs.overlay.addEventListener('click', function (e) {
      var nav = e.target && e.target.closest ? e.target.closest('.nb-nav-item') : null;
      if (!nav) return;
      if (nav.getAttribute('data-filter')) {
        state.view = 'pages';
        state.filter = nav.getAttribute('data-filter');
        state.topicFilter = null;
        state.pageIndex = Math.max(0, filteredEvents().length - 1);
        render();
      } else if (nav.getAttribute('data-view') === 'report') {
        setView('report');
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isOpen()) { e.preventDefault(); close(); return; }
      if (!isOpen()) {
        if ((e.key === 'b' || e.key === 'B') && !isTyping(e.target)) { e.preventDefault(); open(); }
        return;
      }
      if (isTyping(e.target)) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); movePage(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); movePage(1); }
    });
  }

  function isTyping(target) {
    if (!target) return false;
    var tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function buildTopicNav() {
    var host = refs.topics;
    host.textContent = '';
    Q.TOPICS.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'nb-nav-item nb-topic-nav';
      b.setAttribute('data-topic', t.key);
      b.textContent = t.short;
      var count = document.createElement('span');
      count.className = 'nb-topic-count';
      count.textContent = '0';
      b.appendChild(count);
      b.addEventListener('click', function () {
        state.filter = 'topic';
        state.topicFilter = t.key;
        state.view = 'pages';
        state.pageIndex = Math.max(0, filteredEvents().length - 1);
        render();
      });
      host.appendChild(b);
    });
  }

  function buildReferenceNav() {
    var host = refs.refsNav;
    host.textContent = '';
    Q.TOPICS.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'nb-nav-item';
      b.textContent = t.short.replace(/^[IVX]+ · /, '');
      b.addEventListener('click', function () { setView('reference', t.key); });
      host.appendChild(b);
    });
  }

  async function load() {
    if (state.loading) return;
    state.loading = true;
    try {
      await S.open();
      var rows = await S.all();
      state.events = rows.map(function (ev) { return E.normalize(ev); });
      state.events.sort(E.compare);
      var pruned = await S.pruneAutomatic(MAX_AUTO_PAGES);
      if (pruned && pruned.removed) {
        var gone = Object.create(null);
        pruned.ids.forEach(function (id) { gone[id] = true; });
        state.events = state.events.filter(function (ev) { return !gone[ev.eventId]; });
      }
      rebuildIndex();
      state.ready = true;
      state.pending.splice(0).forEach(function (d) {
        if (d && d.progress) captureProgress(d.progress);
        else capture(d);
      });
      if (S.isFallback()) {
        toast('Storage unavailable: pages are kept for this tab only. ' + (S.lastError() || ''), true);
      }
    } catch (e) {
      state.ready = true;
      toast('Could not load notebook storage: ' + (e && e.message ? e.message : e), true);
    }
    state.loading = false;
    updateStorageLabel();
    if (isOpen()) render();
  }

  function rebuildIndex() {
    state.byId = Object.create(null);
    state.problemCounts = Object.create(null);
    state.events.forEach(function (ev) {
      state.byId[ev.eventId] = ev;
      if (ev.kind !== 'progress') {
        var id = ev.problem.problemId;
        state.problemCounts[id] = (state.problemCounts[id] || 0) + 1;
      }
    });
  }

  function isOpen() { return refs.overlay && !refs.overlay.hidden; }

  function open() {
    if (!refs.overlay) return;
    refs.overlay.hidden = false;
    refs.overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('nb-open');
    var app = $('app');
    if (app) { app.inert = true; app.setAttribute('aria-hidden', 'true'); }
    if (window.innerWidth <= 900) {
      var left = refs.overlay.querySelector('.nb-left');
      if (left) left.open = false;
    }
    if (!state.currentEvent) state.pageIndex = Math.max(0, filteredEvents().length - 1);
    render();
    updateLive();
    setTimeout(function () { refs.close.focus(); }, 30);
  }

  function close() {
    if (!refs.overlay) return;
    refs.overlay.hidden = true;
    refs.overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('nb-open');
    var app = $('app');
    if (app) { app.inert = false; app.removeAttribute('aria-hidden'); }
    var opener = $('openNotebook');
    if (opener) opener.focus();
  }

  function setView(view, key) {
    state.view = view;
    if (key) state.referenceKey = key;
    state.pageIndex = Math.max(0, filteredEvents().length - 1);
    render();
  }

  function movePage(delta) {
    if (state.view !== 'pages') { setView('pages'); return; }
    var list = filteredEvents();
    if (!list.length) return;
    state.pageIndex = Math.max(0, Math.min(list.length - 1, state.pageIndex + delta));
    render();
    var paper = refs.paper;
    if (paper) paper.parentElement.scrollTop = 0;
  }

  function filteredEvents() {
    var out = state.events.slice();
    if (state.view === 'pages') {
      if (state.filter === 'topic') out = out.filter(function (e) { return e.curriculum.topicId === state.topicFilter; });
      else if (state.filter === 'saved') out = out.filter(function (e) { return e.bookmarked; });
      else if (state.filter === 'mistakes') out = out.filter(function (e) { return e.attempt && e.attempt.isCorrect === false; });
      else if (state.filter === 'revision') out = revisionEvents();
    }
    if (state.source !== 'all') out = out.filter(function (e) { return e.source === state.source; });
    if (state.outcome !== 'all') {
      out = out.filter(function (e) {
        if (!e.attempt) return false;
        return state.outcome === 'correct' ? e.attempt.isCorrect : e.attempt.isCorrect === false;
      });
    }
    return out;
  }

  function revisionEvents() {
    var byProblem = Object.create(null);
    state.events.forEach(function (ev) {
      if (ev.kind === 'progress') return;
      var id = ev.problem.problemId;
      if (!byProblem[id]) byProblem[id] = [];
      byProblem[id].push(ev);
    });
    var out = [];
    Object.keys(byProblem).forEach(function (id) {
      var list = byProblem[id].slice().sort(E.compare);
      var last = list[list.length - 1];
      if (last && last.attempt && last.attempt.isCorrect === false) out.push(last);
    });
    return out.sort(E.compare);
  }

  function render() {
    if (!refs.overlay) return;
    updateNav();
    if (!state.ready) {
      refs.paper.textContent = '';
      var loading = document.createElement('div');
      loading.className = 'nb-empty';
      loading.textContent = 'Loading the notebook…';
      refs.paper.appendChild(loading);
      refs.pageInfo.textContent = 'Loading';
      updateLive();
      return;
    }
    if (state.view === 'report') {
      var report = R.reportPage(reportContext());
      refs.paper.textContent = '';
      refs.paper.appendChild(report);
      state.controller = R.startWriting(refs.paper, writeOptions());
      refs.pageInfo.textContent = 'Report card';
      refs.prev.disabled = true;
      refs.next.disabled = true;
      updateLive();
      return;
    }
    if (state.view === 'reference') {
      var topic = Q.topicFor(state.referenceKey) || Q.TOPICS[0];
      var ref = R.referencePage(topic, {});
      refs.paper.textContent = '';
      refs.paper.appendChild(ref);
      state.controller = R.startWriting(refs.paper, writeOptions());
      refs.pageInfo.textContent = 'Reference · ' + topic.label;
      refs.prev.disabled = true;
      refs.next.disabled = true;
      updateLive();
      return;
    }

    var list = filteredEvents();
    if (!list.length) {
      refs.paper.textContent = '';
      var empty = document.createElement('div');
      empty.className = 'nb-empty';
      empty.appendChild(document.createTextNode(state.events.length ? 'No pages match this filter.' : 'No pages yet. The first saved attempt will appear here.'));
      refs.paper.appendChild(empty);
      state.currentEvent = null;
      refs.pageInfo.textContent = 'Page 0 of 0';
      refs.prev.disabled = true;
      refs.next.disabled = true;
      updateLive();
      return;
    }
    state.pageIndex = Math.max(0, Math.min(list.length - 1, state.pageIndex));
    var ev = list[state.pageIndex];
    state.currentEvent = ev;
    var page = R.eventPage(ev, Object.assign({
      pageNumber: state.pageIndex + 1,
      total: list.length,
      onBookmark: toggleBookmark,
      onRetry: retryEvent,
      laterCorrect: findLaterCorrect,
      onReport: function () { setView('report'); }
    }, reportContext()));
    refs.paper.textContent = '';
    refs.paper.appendChild(page);
    state.controller = R.startWriting(refs.paper, writeOptions());
    refs.pageInfo.textContent = 'Page ' + (state.pageIndex + 1) + ' of ' + list.length;
    refs.prev.disabled = state.pageIndex <= 0;
    refs.next.disabled = state.pageIndex >= list.length - 1;
    updateLive();
  }

  function writeOptions() {
    state.writingPaused = false;
    var onDone = function () { refs.writePause.textContent = 'Pause writing'; };
    refs.writePause.textContent = 'Pause writing';
    return { reducedMotion: state.reducedMotion, speed: state.speed, onDone: onDone };
  }

  function replay() {
    if (state.controller) state.controller.replay();
    else render();
    state.writingPaused = false;
    refs.writePause.textContent = 'Pause writing';
  }

  function toggleWritingPause() {
    if (!state.controller) return;
    state.writingPaused = !state.writingPaused;
    if (state.writingPaused) state.controller.pause();
    else state.controller.resume();
    refs.writePause.textContent = state.writingPaused ? 'Resume writing' : 'Pause writing';
  }

  function reportContext() {
    var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : { gens: {}, models: {} };
    var stats = X.buildStats(state.events, record);
    var models = Q.TOPICS.map(function (t) {
      var m = record.models && record.models[t.key];
      if (!m) return null;
      return { key: t.key, label: t.short, accuracy: m.accuracy, generation: m.generation };
    }).filter(Boolean);
    var quizEvent = state.currentEvent && state.currentEvent.kind !== 'progress' ? state.currentEvent : null;
    if (!quizEvent) {
      for (var i = state.events.length - 1; i >= 0; i--) {
        if (state.events[i].kind !== 'progress') { quizEvent = state.events[i]; break; }
      }
    }
    var firstNow = stats.topics.map(function (t) {
      if (!t.early || !root.__dbg || !root.__dbg.evaluateStored) return null;
      var now = root.__dbg.evaluateStored(t.early);
      if (!now) return null;
      return { key: t.key, label: t.label, first: t.early, now: now };
    }).filter(Boolean);
    return {
      stats: stats,
      record: record,
      models: models,
      live: getLive(),
      quizEvent: quizEvent,
      firstNow: firstNow,
      onBookmark: toggleBookmark,
      onRetry: retryEvent,
      onReport: function () { setView('report'); },
      onDownloadModels: downloadModels,
      onDownloadModel: downloadModel,
      onLoadModels: function () { $('nbImportModelsFile').click(); },
      onUseModel: useModel,
      onForgetting: forgettingTest
    };
  }

  function findLaterCorrect(ev) {
    var ta = Date.parse(ev.timestamp) || 0;
    var found = null;
    state.events.forEach(function (e) {
      if (e.problem.problemId !== ev.problem.problemId) return;
      if (Date.parse(e.timestamp) <= ta) return;
      if (!e.attempt || !e.attempt.isCorrect) return;
      if (!found || Date.parse(e.timestamp) < Date.parse(found.timestamp)) found = e;
    });
    return found;
  }

  function updateNav() {
    var all = state.events.length;
    var saved = state.events.filter(function (e) { return e.bookmarked; }).length;
    var mistakes = state.events.filter(function (e) { return e.attempt && e.attempt.isCorrect === false; }).length;
    var revision = revisionEvents().length;
    refs.countAll.textContent = String(all);
    refs.countSaved.textContent = String(saved);
    refs.countMistakes.textContent = String(mistakes);
    refs.countRevision.textContent = String(revision);
    document.querySelectorAll('.nb-nav-item[data-filter]').forEach(function (b) {
      b.classList.toggle('is-active', state.view === 'pages' && b.getAttribute('data-filter') === state.filter);
    });
    document.querySelectorAll('.nb-topic-nav').forEach(function (b) {
      var key = b.getAttribute('data-topic');
      var count = state.events.filter(function (e) { return e.curriculum.topicId === key; }).length;
      var c = b.querySelector('.nb-topic-count');
      if (c) c.textContent = String(count);
      b.classList.toggle('is-active', state.view === 'pages' && state.filter === 'topic' && state.topicFilter === key);
    });
    document.querySelectorAll('#nbRefs .nb-nav-item').forEach(function (b) {
      b.classList.toggle('is-active', state.view === 'reference' && b.textContent === (Q.topicFor(state.referenceKey) || {}).short.replace(/^[IVX]+ · /, ''));
    });
    var reportBtn = document.querySelector('.nb-nav-item[data-view="report"]');
    if (reportBtn) reportBtn.classList.toggle('is-active', state.view === 'report');
  }

  function updateLive() {
    if (!isOpen()) return;
    var live = getLive();
    if (refs.status) {
      refs.status.textContent = '';
      [['topic', live.topic ? live.topic.label : '—'],
       ['generation', Number.isFinite(live.gen) ? live.gen : '—'],
       ['test accuracy', Number.isFinite(live.accuracy) ? Math.round(live.accuracy * 100) + '%' : '—'],
       ['best reward', Number.isFinite(live.bestReward) ? live.bestReward.toFixed(2) : '—'],
       ['training', live.running ? 'running' : 'paused'],
       ['models', (live.models || []).length + ' saved']
      ].forEach(function (pair) {
        var row = document.createElement('div');
        row.className = 'nb-status-line';
        var k = document.createElement('span');
        k.textContent = pair[0];
        var v = document.createElement('b');
        v.textContent = String(pair[1]);
        row.appendChild(k); row.appendChild(v);
        refs.status.appendChild(row);
      });
    }
    if (refs.current) {
      refs.current.textContent = '';
      var cur = live.cur;
      if (!cur) {
        refs.current.appendChild(document.createTextNode('No live question yet.'));
      } else {
        var eq = document.createElement('div');
        eq.className = 'nb-current-eq';
        eq.textContent = cur.text || '—';
        refs.current.appendChild(eq);
        var detail = document.createElement('div');
        detail.className = 'nb-note';
        detail.textContent = 'fly: ' + ((cur.pred && cur.pred.length) ? cur.pred.map(function (v) { return Number(v).toFixed(2); }).join(', ') : '—') +
          ' · true: ' + (cur.trueAnswer || '—') +
          ' · error ' + (Number.isFinite(cur.err) ? cur.err.toFixed(3) : '—') +
          ' · ' + (cur.ok ? 'correct' : 'not yet');
        refs.current.appendChild(detail);
      }
    }
    if (refs.progress) {
      refs.progress.textContent = '';
      var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
      var gens = record.gens || {};
      var models = record.models || {};
      Q.TOPICS.forEach(function (t) {
        var row = document.createElement('div');
        row.className = 'nb-progress-row';
        var name = document.createElement('span');
        name.textContent = t.short;
        var value = document.createElement('span');
        var m = models[t.key];
        value.textContent = m && Number.isFinite(m.accuracy) ? Math.round(m.accuracy * 100) + '%' : (gens[t.key] ? 'gen ' + gens[t.key] : '—');
        row.appendChild(name); row.appendChild(value);
        refs.progress.appendChild(row);
      });
    }
    if (refs.trainPause) refs.trainPause.textContent = live.running ? 'Pause training' : 'Resume training';
    if (refs.bottomMeta) {
      refs.bottomMeta.textContent = 'session ' + state.sessionId.slice(-8) + ' · ' + state.events.length + ' pages · ' +
        (S.isFallback() ? 'temporary storage' : 'saved locally');
    }
    updateStorageLabel();
  }

  function getLive() {
    if (root.__dbg && root.__dbg.getContext) {
      try { state.live = root.__dbg.getContext(); } catch (e) {}
    }
    return state.live || {};
  }

  function updateStorageLabel() {
    if (!refs.storage) return;
    if (S.isFallback()) {
      refs.storage.textContent = 'memory only';
      refs.storage.className = 'nb-storage warn';
    } else {
      refs.storage.textContent = state.ready ? 'saved locally' : 'opening…';
      refs.storage.className = 'nb-storage';
    }
  }

  async function toggleBookmark(ev) {
    ev.bookmarked = !ev.bookmarked;
    var updated = await S.update(ev.eventId, { bookmarked: ev.bookmarked });
    if (updated) {
      var old = state.byId[ev.eventId];
      if (old) old.bookmarked = ev.bookmarked;
    }
    toast(ev.bookmarked ? 'Page bookmarked.' : 'Bookmark removed.');
    render();
  }

  function addEvent(event) {
    if (!event || state.byId[event.eventId]) return state.byId[event.eventId] || null;
    var listBefore = state.view === 'pages' ? filteredEvents() : [];
    var atLatest = state.view === 'pages' && (listBefore.length === 0 || state.pageIndex >= listBefore.length - 1);
    state.events.push(event);
    state.events.sort(E.compare);
    state.byId[event.eventId] = event;
    if (event.kind !== 'progress') {
      var pid = event.problem.problemId;
      state.problemCounts[pid] = (state.problemCounts[pid] || 0) + 1;
    }
    if (isOpen() && state.view === 'pages') {
      var listAfter = filteredEvents();
      if (atLatest && listAfter.length && evMatchesFilter(event)) state.pageIndex = listAfter.length - 1;
      render();
    } else {
      updateNav();
    }
    S.add(event).then(function (res) {
      if (!res.added) {
        // A duplicate raced in; keep the stored copy in view.
        state.byId[event.eventId] = res.event;
      }
      state.autoAdds++;
      if (event.automatic && state.autoAdds % 12 === 0) {
        S.pruneAutomatic(MAX_AUTO_PAGES).then(function (res) {
          if (!res || !res.ids || !res.ids.length) return;
          var gone = Object.create(null);
          res.ids.forEach(function (id) { gone[id] = true; });
          state.events = state.events.filter(function (ev) { return !gone[ev.eventId]; });
          rebuildIndex();
          if (isOpen()) render();
        }).catch(function () {});
      }
      updateStorageLabel();
    }).catch(function (e) {
      toast('Could not save this page: ' + (e && e.message ? e.message : e), true);
      updateStorageLabel();
    });
    return event;
  }

  function evMatchesFilter(event) {
    if (state.filter === 'saved' && !event.bookmarked) return false;
    if (state.filter === 'mistakes' && !(event.attempt && event.attempt.isCorrect === false)) return false;
    if (state.filter === 'topic' && event.curriculum.topicId !== state.topicFilter) return false;
    if (state.filter === 'revision') return false;
    if (state.source !== 'all' && event.source !== state.source) return false;
    if (state.outcome !== 'all') {
      if (!event.attempt) return false;
      if (state.outcome === 'correct' && !event.attempt.isCorrect) return false;
      if (state.outcome === 'wrong' && event.attempt.isCorrect !== false) return false;
    }
    return true;
  }

  function capture(desc) {
    if (!desc) return null;
    if (!state.ready) { state.pending.push(desc); return null; }
    var q = desc.q;
    if (!q) return null;
    var now = Date.now();
    var source = desc.source || 'training';
    var automatic = source === 'training' || source === 'test';
    if (automatic && desc.isCorrect === false && now - state.lastMistakeAt < MISTAKE_GAP_MS) return null;

    var topic = Q.topicFor(q.kind) || { key: q.kind, label: q.kind, short: q.kind };
    var scales = [q.s1 || q.R || levelRange(q), q.s2 || q.R || levelRange(q)];
    var pred = desc.pred || [0, 0];
    var raw = desc.rawOutput || [pred[0] / scales[0], pred[1] / scales[1]];
    var prompt = q.text || '';
    var problemId = E.makeProblemId(topic.key, prompt);
    var attemptNumber = (state.problemCounts[problemId] || 0) + 1;
    var gen = Number.isFinite(desc.gen) ? desc.gen : (getLive().gen || 0);
    var eventId = desc.eventId;
    if (!eventId) {
      if (automatic) eventId = source + ':' + state.sessionId + ':' + gen + ':' + problemId;
      else eventId = E.makeEventId(source);
    }
    var event = E.normalize({
      eventId: eventId,
      sessionId: state.sessionId,
      timestamp: desc.timestamp || new Date().toISOString(),
      source: source,
      automatic: automatic,
      unseen: !!desc.unseen,
      kind: q.kind,
      curriculum: { subject: 'mathematics', topicId: topic.key, topicLabel: topic.label },
      problem: {
        problemId: problemId,
        prompt: prompt,
        promptLatex: Q.promptLatex(q),
        expectedAnswer: Q.answerPlain(q, q.r1, q.r2),
        expectedAnswerLatex: Q.answerLatex(q, q.r1, q.r2)
      },
      attempt: {
        attemptNumber: attemptNumber,
        policyOutput: Q.answerPlain(q, pred[0], pred[1]),
        policyOutputLatex: Q.answerLatex(q, pred[0], pred[1]),
        actionTrace: q.actionTrace || null,
        isCorrect: !!desc.isCorrect,
        reward: Number.isFinite(desc.reward) ? desc.reward : null
      },
      trainer: {
        algorithm: 'CEM/ES policy search',
        generation: gen,
        step: gen,
        modelVersion: getLive().weightsId || ''
      },
      verification: {
        status: 'verified',
        verifier: 'existing-environment',
        rule: desc.tolerance === 0.11 ? 'held-out test, error < 0.11' : ('error < ' + desc.tolerance)
      },
      inputs: q.x ? q.x.slice(0, 8) : [],
      rawOutput: raw.slice(0, 8),
      scales: scales,
      error: Number.isFinite(desc.err) ? desc.err : null,
      toleranceUsed: Number.isFinite(desc.tolerance) ? desc.tolerance : null,
      weightsId: getLive().weightsId || '',
      coefficients: Q.coefficients(q),
      reference: desc.reference || '',
      purpose: desc.purpose || ''
    });
    if (automatic && desc.isCorrect === false) state.lastMistakeAt = now;
    return addEvent(event);
  }

  function levelRange(q) {
    if (Number.isFinite(q.R)) return q.R;
    return 4;
  }

  function captureProgress(desc) {
    if (!desc || !desc.topic) return null;
    if (!state.ready) { state.pending.push({ progress: desc }); return null; }
    var topic = Q.topicFor(desc.topic.key) || { key: desc.topic.key, label: desc.topic.name || desc.topic.key };
    var event = E.normalize({
      eventId: 'progress:' + topic.key + ':' + desc.generation + ':' + desc.passed,
      sessionId: state.sessionId,
      timestamp: new Date().toISOString(),
      source: 'training',
      automatic: false,
      unseen: false,
      kind: 'progress',
      curriculum: { subject: 'mathematics', topicId: topic.key, topicLabel: topic.label },
      problem: {
        problemId: E.makeProblemId(topic.key, 'progress:' + desc.generation),
        prompt: topic.label + ' — passed',
        promptLatex: '',
        expectedAnswer: Number.isFinite(desc.accuracy) ? Math.round(desc.accuracy * 100) + '% on the held-out test set' : '—',
        expectedAnswerLatex: ''
      },
      attempt: {
        attemptNumber: 1,
        policyOutput: '—',
        policyOutputLatex: '',
        actionTrace: null,
        isCorrect: true,
        reward: null
      },
      trainer: {
        algorithm: 'CEM/ES policy search',
        generation: desc.generation,
        step: desc.generation,
        modelVersion: topic.key + '-gen' + desc.generation
      },
      verification: { status: 'verified', verifier: 'held-out test set', rule: 'test accuracy >= 0.82' },
      error: null,
      toleranceUsed: 0.11,
      weightsId: topic.key + '-gen' + desc.generation,
      coefficients: {},
      progress: {
        accuracy: desc.accuracy,
        passed: desc.passed,
        semester: desc.semester,
        modelSaved: !!desc.modelSaved
      }
    });
    return addEvent(event);
  }

  function retryEvent(ev) {
    if (!root.__dbg || !root.__dbg.retryStored) return;
    var result = root.__dbg.retryStored(ev);
    if (!result) { toast('Could not rebuild that question.', true); return; }
    var made = capture({
      source: 'revision', q: result.q, pred: result.pred, err: result.err,
      tolerance: result.tolerance, isCorrect: result.ok, gen: (getLive().gen || 0),
      purpose: 'revision'
    });
    if (made) {
      state.filter = 'all';
      state.topicFilter = null;
      state.view = 'pages';
      var list = filteredEvents();
      state.pageIndex = Math.max(0, list.length - 1);
      render();
      toast('Revision attempt recorded with the current weights.');
    }
  }

  function forgettingTest(key) {
    if (!root.__dbg || !root.__dbg.forgettingTest) return;
    var result = root.__dbg.forgettingTest(key);
    if (!result) { toast('That topic could not be rebuilt.', true); return; }
    var made = capture({
      source: 'forgetting', q: result.q, pred: result.pred, err: result.err,
      tolerance: result.tolerance, isCorrect: result.ok, gen: (getLive().gen || 0),
      unseen: true, purpose: 'forgetting'
    });
    if (made) {
      state.filter = 'all';
      state.topicFilter = null;
      state.view = 'pages';
      var list = filteredEvents();
      state.pageIndex = Math.max(0, list.length - 1);
      render();
      toast('Forgetting test recorded. Training weights were not changed.');
    }
  }

  function downloadModels() {
    var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
    X.downloadJson('flyalgebra-best-models.json', MODELS.payload(record.models || {}));
    toast('Best models downloaded.');
  }

  function downloadModel(key) {
    var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
    var model = record.models && record.models[key];
    if (!model) { toast('No saved model for ' + key + '.', true); return; }
    var one = {};
    one[key] = model;
    X.downloadJson('flyalgebra-model-' + key + '.json', MODELS.payload(one));
    toast('Model ' + key + ' downloaded.');
  }

  async function importModels(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('Model file is too large.', true); return; }
    try {
      var raw = JSON.parse(await file.text());
      var clean = MODELS.cleanPayload(raw);
      if (!Object.keys(clean.models).length) { toast('No valid models in that file.', true); return; }
      var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
      var merged = Object.assign({}, record.models || {}, clean.models);
      if (root.__dbg && root.__dbg.setRecord) root.__dbg.setRecord({ models: merged });
      toast('Loaded ' + Object.keys(clean.models).length + ' model(s).' + (clean.errors.length ? ' ' + clean.errors.join('; ') : ''));
      render();
    } catch (e) {
      toast('Could not read models: ' + (e && e.message ? e.message : e), true);
    }
  }

  function useModel(key) {
    if (!root.__dbg || !root.__dbg.applyModel) return;
    var ok = root.__dbg.applyModel(key);
    if (ok) {
      toast('Loaded the saved ' + key + ' model with its number range.');
      updateLive();
      render();
    } else {
      toast('No saved model for ' + key + '.', true);
    }
  }

  function downloadBackup() {
    X.downloadJson('flyalgebra-notebook-' + new Date().toISOString().slice(0, 10) + '.json', {
      format: 'flyalgebra.notebook/1',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      events: state.events
    });
    toast('Notebook backup downloaded. Import restores these pages without touching weights.');
  }

  function downloadStats() {
    var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
    var data = X.statsJson(state.events, record, { session: state.sessionId });
    X.downloadJson('flyalgebra-stats-' + new Date().toISOString().slice(0, 10) + '.json', data);
    toast('Statistics JSON downloaded.');
  }

  function downloadNotebook() {
    var record = (root.__dbg && root.__dbg.getRecord) ? root.__dbg.getRecord() : {};
    var html = X.notebookHtml(state.events, record, {
      date: new Date().toISOString().slice(0, 10),
      session: state.sessionId.slice(-8)
    });
    X.downloadHtml('flyalgebra-notebook-' + new Date().toISOString().slice(0, 10) + '.html', html);
    toast('Notebook document downloaded. Open it and print to PDF.');
  }

  async function importNotebook(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { toast('Notebook file is too large.', true); return; }
    try {
      var raw = JSON.parse(await file.text());
      var list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.events) ? raw.events : null);
      if (!list) { toast('That file is not a notebook export.', true); return; }
      if (list.length > 5000) { toast('Too many events in that file.', true); return; }
      var valid = [];
      var bad = 0;
      list.forEach(function (r) {
        var check = E.validateEvent(r);
        if (!check.ok) { bad++; return; }
        valid.push(E.normalize(r));
      });
      if (!valid.length) { toast('No valid events in that file.', true); return; }
      var added = await S.addMany(valid);
      var rows = await S.all();
      state.events = rows.map(function (ev) { return E.normalize(ev); }).sort(E.compare);
      rebuildIndex();
      state.pageIndex = Math.max(0, filteredEvents().length - 1);
      render();
      toast('Imported ' + added + ' new page(s).' + (bad ? ' Skipped ' + bad + ' invalid event(s).' : ''));
    } catch (e) {
      toast('Could not import notebook: ' + (e && e.message ? e.message : e), true);
    }
  }

  async function clearNotebook() {
    if (!window.confirm('Clear notebook history only? Training weights and saved models will stay.')) return;
    try {
      await S.clear();
      state.events = [];
      state.byId = Object.create(null);
      state.problemCounts = Object.create(null);
      state.currentEvent = null;
      state.pageIndex = 0;
      render();
      toast('Notebook history cleared. Training weights were not touched.');
    } catch (e) {
      toast('Could not clear the notebook: ' + (e && e.message ? e.message : e), true);
    }
  }

  function toast(message, warn) {
    if (!refs.toast) return;
    refs.toast.textContent = String(message || '');
    refs.toast.className = 'nb-toast' + (warn ? ' warn' : '');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      if (refs.toast) refs.toast.textContent = '';
    }, 5000);
  }

  root.FlyNotebook = {
    open: open,
    close: close,
    capture: capture,
    captureProgress: captureProgress,
    render: render,
    toast: toast,
    getState: function () {
      return { ready: state.ready, events: state.events.length, view: state.view, filter: state.filter };
    },
    _state: state
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
