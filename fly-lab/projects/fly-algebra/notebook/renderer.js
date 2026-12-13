/* Notebook page renderer.
   Only the visible page is built.  Every user/imported string is inserted
   with textContent; math is rendered through KaTeX with a text fallback. */
(function (root) {
  'use strict';

  var E = root.FlyNotebookEvents;
  var Q = root.FlyNotebookQuestion;
  var M = root.FlyNotebookMath;
  var T = root.FlyNotebookTextbook;

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function math(latex, plain, display) {
    var el = h('span', 'nb-math-holder');
    M.render(el, latex, plain, display);
    return el;
  }

  function topicOf(event) {
    var key = event && event.curriculum ? event.curriculum.topicId : '';
    return Q.topicFor(key) || { key: key, label: key || 'Unknown topic', short: key || '—' };
  }

  function badge(text, cls) {
    return h('span', 'nb-badge ' + (cls || ''), text);
  }

  function sourceLabel(source) {
    return ({
      training: 'training', ask: 'asked', book: 'book', test: 'held-out test',
      revision: 'revision', forgetting: 'forgetting test'
    })[source] || source || 'attempt';
  }

  function pageHeader(page, title, kicker, meta, opts) {
    var head = h('header', 'nb-page-head');
    var left = h('div', 'nb-page-head-main');
    left.appendChild(h('div', 'nb-page-kicker', kicker));
    left.appendChild(h('h2', 'nb-page-title', title));
    var metaLine = h('div', 'nb-page-meta', meta);
    left.appendChild(metaLine);
    head.appendChild(left);
    if (opts && opts.bookmarkEvent) {
      var b = h('button', 'nb-bookmark' + (opts.bookmarkEvent.bookmarked ? ' is-on' : ''),
        opts.bookmarkEvent.bookmarked ? '★ saved' : '☆ save');
      b.type = 'button';
      b.setAttribute('aria-pressed', opts.bookmarkEvent.bookmarked ? 'true' : 'false');
      b.setAttribute('aria-label', opts.bookmarkEvent.bookmarked ? 'Remove bookmark' : 'Bookmark this page');
      b.addEventListener('click', function () { opts.onBookmark(opts.bookmarkEvent); });
      head.appendChild(b);
    }
    page.appendChild(head);
    page.appendChild(h('div', 'nb-page-rule'));
    var body = h('div', 'nb-page-body');
    page.appendChild(body);
    return body;
  }

  function line(body, label, node, cls) {
    var sec = h('section', 'nb-entry nb-write' + (cls ? ' ' + cls : ''));
    if (label) sec.appendChild(h('div', 'nb-hand-label', label));
    if (node && node.nodeType) sec.appendChild(node);
    else if (node != null) sec.appendChild(h('div', '', String(node)));
    body.appendChild(sec);
    return sec;
  }

  function textLine(body, label, text, cls) {
    return line(body, label, h('div', 'nb-hand-text' + (cls ? ' ' + cls : ''), text));
  }

  function resultBadge(ev) {
    if (ev.kind === 'progress') return badge('passed', 'nb-badge-good');
    if (ev.attempt && ev.attempt.isCorrect) return badge('correct', 'nb-badge-good');
    return badge('not yet', 'nb-badge-bad');
  }

  function eventPage(ev, opts) {
    var page = h('article', 'nb-page');
    var type = E.pageType(ev);
    if (type === 'mistake') page.classList.add('nb-mistake-page');
    else if (ev.attempt && ev.attempt.isCorrect) page.classList.add('nb-correct-page');
    var title = ({ attempt: 'Attempt page', mistake: 'Mistake page', progress: 'Progress page', revision: 'Revision page' })[type] || 'Attempt page';
    var meta = 'Page ' + opts.pageNumber + ' of ' + opts.total + ' · ' +
      E.displayDate(ev.timestamp) + ' · session ' + ev.sessionId + ' · attempt ' + (ev.attempt ? ev.attempt.attemptNumber : '—');
    var body = pageHeader(page, title, ev.curriculum.topicLabel + ' · ' + sourceLabel(ev.source), meta, {
      bookmarkEvent: ev, onBookmark: opts.onBookmark
    });

    if (ev.unseen) {
      var un = h('div', 'nb-flags');
      un.appendChild(badge('unseen question', 'nb-badge-unseen'));
      if (ev.source === 'forgetting') un.appendChild(badge('current weights', 'nb-badge-note'));
      body.appendChild(un);
    }

    if (ev.kind === 'progress') {
      renderProgress(body, ev, opts);
      return page;
    }

    line(body, 'Question', math(ev.problem.promptLatex, ev.problem.prompt), 'nb-question');
    line(body, 'My try', math(ev.attempt.policyOutputLatex, ev.attempt.policyOutput || '—'), 'nb-attempt');

    if (ev.attempt.actionTrace && ev.attempt.actionTrace.length) {
      var trace = h('ol', 'nb-trace');
      ev.attempt.actionTrace.forEach(function (s) {
        trace.appendChild(h('li', '', (s.op || 'step') + (Number.isFinite(s.value) ? ' ' + s.value : '') + (s.side ? ' · ' + s.side : '')));
      });
      line(body, 'Recorded actions', trace, 'nb-trace-entry');
    } else {
      textLine(body, '', 'answer-only attempt · the policy emits a final answer, not symbolic steps.', 'nb-note nb-answer-only');
    }

    line(body, 'Correct answer', math(ev.problem.expectedAnswerLatex, ev.problem.expectedAnswer || '—'), 'nb-answer');
    var result = h('div', 'nb-result');
    result.appendChild(resultBadge(ev));
    result.appendChild(h('span', 'nb-result-detail',
      (Number.isFinite(ev.error) ? 'error ' + ev.error.toFixed(3) : 'error —') +
      (Number.isFinite(ev.toleranceUsed) ? ' · tolerance ' + ev.toleranceUsed : '') +
      (ev.reference ? ' · ' + ev.reference : '')));
    line(body, 'Result', result, 'nb-result-entry');

    var facts = [
      'source ' + sourceLabel(ev.source),
      ev.trainer && Number.isFinite(ev.trainer.generation) ? 'generation ' + ev.trainer.generation : '',
      ev.weightsId ? 'weights ' + ev.weightsId : '',
      ev.verification && ev.verification.rule ? ev.verification.rule : ''
    ].filter(Boolean).join(' · ');
    if (facts) textLine(body, 'Record', facts, 'nb-facts');

    if (ev.source === 'revision' || ev.source === 'forgetting') {
      textLine(body, '', 'Asked with the current weights. This is a new measurement, not the original training attempt.', 'nb-note');
    }

    var steps = T.textbookSteps(ev);
    if (steps.length) {
      var working = h('div', 'nb-working');
      working.appendChild(h('p', 'nb-working-note', 'Reference method generated from the question. Not the fly’s output.'));
      var ol = h('ol', 'nb-steps');
      steps.forEach(function (s) {
        var li = h('li');
        li.appendChild(math(s.latex, s.plain));
        ol.appendChild(li);
      });
      working.appendChild(ol);
      line(body, T.LABEL, working, 'nb-textbook');
    }

    if (opts.stats) {
      var topicStat = null;
      for (var ti = 0; ti < opts.stats.topics.length; ti++) {
        if (opts.stats.topics[ti].key === ev.curriculum.topicId) { topicStat = opts.stats.topics[ti]; break; }
      }
      if (topicStat && (topicStat.early || topicStat.best)) {
        var hist = h('div', 'nb-topic-history');
        hist.appendChild(h('div', '', 'first try: ' + (topicStat.early ? topicStat.early.attempt.policyOutput : '—')));
        hist.appendChild(h('div', '', 'best try: ' + (topicStat.best ? topicStat.best.attempt.policyOutput : '—')));
        line(body, 'Topic history', hist, 'nb-history');
      }
    }

    if (type === 'mistake') {
      var later = opts.laterCorrect ? opts.laterCorrect(ev) : null;
      if (later) {
        var laterBox = h('div', 'nb-later');
        laterBox.appendChild(h('div', 'nb-later-label', 'Later retry · ' + E.displayDate(later.timestamp)));
        laterBox.appendChild(math(later.attempt.policyOutputLatex, later.attempt.policyOutput || '—'));
        line(body, 'Later attempt', laterBox, 'nb-later-entry');
      } else {
        var retry = h('button', 'nb-action', 'Retry this problem');
        retry.type = 'button';
        retry.addEventListener('click', function () { opts.onRetry(ev); });
        line(body, 'Revision', retry, 'nb-retry');
      }
    }
    return page;
  }

  function renderProgress(body, ev, opts) {
    var p = ev.progress || {};
    line(body, 'Topic', h('div', 'nb-hand-text nb-progress-topic', ev.curriculum.topicLabel), 'nb-progress');
    textLine(body, 'Held-out test accuracy', Number.isFinite(p.accuracy) ? Math.round(p.accuracy * 100) + '%' : '—', 'nb-progress-number');
    textLine(body, 'Generation', Number.isFinite(ev.trainer.generation) ? String(ev.trainer.generation) : '—');
    textLine(body, 'Passed', Number.isFinite(p.passed) ? String(p.passed) + ' time' + (p.passed === 1 ? '' : 's') : '—');
    textLine(body, '', p.modelSaved ? 'A new best model was saved for this topic.' : 'The saved best model for this topic was already better, so it was kept.', 'nb-note');
    textLine(body, '', 'Reward is a training signal. It is not the same measurement as held-out accuracy.', 'nb-note');
    var b = h('button', 'nb-action', 'Open report card');
    b.type = 'button';
    b.addEventListener('click', function () { opts.onReport(); });
    line(body, '', b, 'nb-progress-action');
  }

  function summaryFromStats(stats, record) {
    var table = h('table', 'nb-table');
    var thead = h('thead');
    var tr = h('tr');
    ['Topic', 'Attempts', 'Correct', 'Test accuracy', 'Generations', 'Passed'].forEach(function (t) { tr.appendChild(h('th', '', t)); });
    thead.appendChild(tr); table.appendChild(thead);
    var tbody = h('tbody');
    stats.topics.forEach(function (t) {
      var row = h('tr');
      row.appendChild(h('td', '', t.label));
      row.appendChild(h('td', '', String(t.attempts)));
      row.appendChild(h('td', '', String(t.correct)));
      row.appendChild(h('td', '', Number.isFinite(t.testAccuracy) ? Math.round(t.testAccuracy * 100) + '%' : '—'));
      row.appendChild(h('td', '', t.generations == null ? '—' : String(t.generations)));
      row.appendChild(h('td', '', t.learned ? 'yes' : '—'));
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    return table;
  }

  function renderReport(ctx) {
    var page = h('article', 'nb-page');
    var body = pageHeader(page, 'Report card',
      'FlyAlgebra · learning record',
      'Report · ' + E.displayDate(new Date().toISOString()),
      { bookmarkEvent: null });
    var live = ctx.live || {};
    var facts = h('div', 'nb-report-facts');
    facts.appendChild(h('span', '', 'topic ' + (live.topic ? live.topic.label : '—')));
    facts.appendChild(h('span', '', 'generation ' + (Number.isFinite(live.gen) ? live.gen : '—')));
    facts.appendChild(h('span', '', 'test accuracy ' + (Number.isFinite(live.accuracy) ? Math.round(live.accuracy * 100) + '%' : '—')));
    facts.appendChild(h('span', '', 'best training reward ' + (Number.isFinite(live.bestReward) ? live.bestReward.toFixed(2) : '—')));
    line(body, 'Current run', facts, 'nb-report-current');
    if (Array.isArray(live.rewardTrend) && live.rewardTrend.length) {
      var trend = live.rewardTrend.map(function (v) { return Number(v).toFixed(2); }).join(' → ');
      textLine(body, 'Reward trend (last ' + live.rewardTrend.length + ')', trend, 'nb-facts');
    }

    line(body, 'Topics', summaryFromStats(ctx.stats, ctx.record), 'nb-report-table');
    textLine(body, '', 'Test accuracy is held-out and separate from training reward. A high reward is not a claim of understanding.', 'nb-note');

    var first = h('div', 'nb-firstnow');
    if (ctx.firstNow && ctx.firstNow.length) {
      ctx.firstNow.forEach(function (t) {
        var row = h('div', 'nb-firstnow-row');
        row.appendChild(h('div', 'nb-firstnow-topic', t.label));
        row.appendChild(h('div', 'nb-firstnow-cell', 'first: ' + t.first.attempt.policyOutput));
        row.appendChild(h('div', 'nb-firstnow-cell', 'now: ' + t.now.output + (t.now.ok ? ' ✓' : '')));
        first.appendChild(row);
      });
      first.appendChild(h('p', 'nb-working-note', '“Now” is the same recorded question answered again with the current weights; nothing was trained by this check.'));
    } else {
      ctx.stats.topics.forEach(function (t) {
        if (!t.early && !t.last) return;
        var row = h('div', 'nb-firstnow-row');
        row.appendChild(h('div', 'nb-firstnow-topic', t.label));
        row.appendChild(h('div', 'nb-firstnow-cell', 'first: ' + (t.early ? t.early.attempt.policyOutput : '—')));
        row.appendChild(h('div', 'nb-firstnow-cell', 'now: ' + (t.last ? t.last.attempt.policyOutput : '—')));
        first.appendChild(row);
      });
    }
    line(body, 'First try vs now', first, 'nb-report-firstnow');

    var modelBox = h('div', 'nb-models');
    modelBox.appendChild(h('p', 'nb-working-note', 'One best model per topic, kept only when test accuracy improves. Weights, number range, accuracy, generation and date are stored.'));
    var modelButtons = h('div', 'nb-button-row');
    var dl = h('button', 'nb-action', 'Download best models');
    dl.type = 'button';
    dl.addEventListener('click', function () { ctx.onDownloadModels(); });
    modelButtons.appendChild(dl);
    var load = h('button', 'nb-action', 'Load models');
    load.type = 'button';
    load.addEventListener('click', function () { ctx.onLoadModels(); });
    modelButtons.appendChild(load);
    modelBox.appendChild(modelButtons);
    var modelList = h('div', 'nb-model-list');
    (ctx.models || []).forEach(function (m) {
      var row = h('div', 'nb-model-row');
      row.appendChild(h('span', '', m.label));
      row.appendChild(h('span', '', Number.isFinite(m.accuracy) ? Math.round(m.accuracy * 100) + '%' : '—'));
      row.appendChild(h('span', 'nb-model-gen', 'gen ' + (m.generation == null ? '—' : m.generation)));
      var use = h('button', 'nb-mini', 'Use');
      use.type = 'button';
      use.addEventListener('click', function () { ctx.onUseModel(m.key); });
      row.appendChild(use);
      var json = h('button', 'nb-mini', 'JSON');
      json.type = 'button';
      json.addEventListener('click', function () { ctx.onDownloadModel(m.key); });
      row.appendChild(json);
      modelList.appendChild(row);
    });
    if (!(ctx.models || []).length) modelList.appendChild(h('p', 'nb-note', 'No topic has passed yet.'));
    modelBox.appendChild(modelList);
    line(body, 'Best models', modelBox, 'nb-report-models');

    var forget = h('div', 'nb-forget');
    forget.appendChild(h('p', 'nb-working-note', 'Ask an old topic with the current weights. This records a fresh test, not a change to training.'));
    var frow = h('div', 'nb-button-row nb-wrap');
    ctx.stats.topics.forEach(function (t) {
      var fb = h('button', 'nb-mini', t.short);
      fb.type = 'button';
      fb.addEventListener('click', function () { ctx.onForgetting(t.key); });
      frow.appendChild(fb);
    });
    forget.appendChild(frow);
    line(body, 'Forgetting test', forget, 'nb-report-forget');

    var quiz = h('div', 'nb-quiz');
    quiz.appendChild(h('p', 'nb-working-note', 'Answer first. Then reveal what the fly recorded and the true answer.'));
    var qev = ctx.quizEvent;
    if (qev) {
      quiz.appendChild(h('div', 'nb-quiz-q', qev.problem.prompt));
      var input = h('input', 'nb-quiz-input');
      input.type = 'text';
      input.placeholder = 'your answer';
      input.setAttribute('aria-label', 'Your answer');
      var reveal = h('button', 'nb-action', 'Reveal');
      reveal.type = 'button';
      var out = h('div', 'nb-quiz-out');
      reveal.addEventListener('click', function () {
        var user = input.value;
        var expected = qev.problem.expectedAnswer || '';
        out.textContent = '';
        out.appendChild(h('div', '', 'You: ' + (compareAnswers(user, expected) ? 'same as the true answer' : 'not the same as the true answer')));
        out.appendChild(h('div', '', 'Fly: ' + (qev.attempt.policyOutput || '—')));
        out.appendChild(h('div', '', 'True: ' + expected));
      });
      quiz.appendChild(input); quiz.appendChild(reveal); quiz.appendChild(out);
    } else {
      quiz.appendChild(h('p', 'nb-note', 'No recorded question to quiz yet.'));
    }
    line(body, 'Quiz the fly vs you', quiz, 'nb-report-quiz');
    return page;
  }

  function numbers(value) {
    var m = String(value || '').replace(/[−–]/g, '-').match(/-?\d+(?:\.\d+)?/g) || [];
    return m.map(Number).filter(Number.isFinite).sort(function (a, b) { return a - b; });
  }

  function compareAnswers(user, expected) {
    var a = numbers(user), b = numbers(expected);
    if (!a.length || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.051) return false;
    return true;
  }

  function renderReference(topic, ctx) {
    var page = h('article', 'nb-page');
    var body = pageHeader(page, 'Reference page', 'Curriculum reference · not fly-discovered',
      'Reference · ' + topic.label, { bookmarkEvent: null });
    var note = h('div', 'nb-reference-note');
    note.appendChild(badge('reference material', 'nb-badge-ref'));
    note.appendChild(h('p', '', 'These formulas and the worked example are curriculum material. They are not steps the network produced.'));
    line(body, 'Note', note, 'nb-reference');
    line(body, 'Rule', math('', topic.rule), 'nb-rule-line');
    var ref = T.referenceQuestion(topic.key);
    if (ref) {
      var q = Object.assign({ text: '' }, ref.coefficients, { kind: ref.kind, R: ref.R });
      line(body, 'Example', math(Q.promptLatex(q), topic.label + ' reference example'), 'nb-reference-question');
      var steps = T.textbookSteps(ref);
      var working = h('div', 'nb-working');
      var ol = h('ol', 'nb-steps');
      steps.forEach(function (s) {
        var li = h('li');
        li.appendChild(math(s.latex, s.plain));
        ol.appendChild(li);
      });
      working.appendChild(ol);
      line(body, T.LABEL, working, 'nb-textbook');
    }
    return page;
  }

  function startWriting(container, options) {
    var opts = options || {};
    var lines = Array.prototype.slice.call(container.querySelectorAll('.nb-write'));
    var i = 0, timer = null, paused = false, speed = opts.speed || 1, done = false;
    container.style.setProperty('--nb-speed', String(speed));
    container.classList.remove('nb-paused');
    if (opts.reducedMotion) {
      container.classList.remove('nb-animating');
      container.classList.add('nb-reduced');
      lines.forEach(function (l) { l.classList.add('nb-visible'); });
      done = true;
      if (opts.onDone) opts.onDone();
      return {
        replay: function () {}, pause: function () {}, resume: function () {},
        setSpeed: function () {}, finish: function () {}, isDone: function () { return true; }
      };
    }
    container.classList.remove('nb-reduced');
    container.classList.add('nb-animating');
    function duration() { return (0.62 / speed).toFixed(2) + 's'; }
    function delay() { return 430 / speed; }
    function tick() {
      if (paused) return;
      if (i >= lines.length) {
        done = true;
        if (opts.onDone) opts.onDone();
        return;
      }
      var el = lines[i++];
      el.style.setProperty('--nb-dur', duration());
      el.classList.add('nb-visible');
      timer = setTimeout(tick, delay());
    }
    function start() {
      paused = false;
      container.classList.remove('nb-paused');
      timer = setTimeout(tick, 120);
    }
    start();
    return {
      replay: function () {
        clearTimeout(timer);
        lines.forEach(function (l) { l.classList.remove('nb-visible'); l.style.setProperty('--nb-dur', '0s'); });
        void container.offsetWidth;
        i = 0; done = false; paused = false;
        container.classList.remove('nb-paused');
        start();
      },
      pause: function () { paused = true; clearTimeout(timer); container.classList.add('nb-paused'); },
      resume: function () { if (!paused) return; paused = false; container.classList.remove('nb-paused'); timer = setTimeout(tick, 120); },
      setSpeed: function (s) { speed = s === 2 ? 2 : 1; container.style.setProperty('--nb-speed', String(speed)); },
      finish: function () { clearTimeout(timer); lines.forEach(function (l) { l.classList.add('nb-visible'); }); done = true; },
      isDone: function () { return done; }
    };
  }

  root.FlyNotebookRenderer = {
    eventPage: eventPage,
    reportPage: renderReport,
    referencePage: renderReference,
    startWriting: startWriting,
    compareAnswers: compareAnswers,
    sourceLabel: sourceLabel
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
