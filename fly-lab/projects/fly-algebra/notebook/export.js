/* Notebook export: a standalone handwritten-style HTML document, a raw stats
   JSON file, and the print/PDF view (printing is triggered by the UI). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookExport = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TOPICS = [
    { key: 'linear', label: 'Linear equations', short: 'I · Linear' },
    { key: 'system', label: '2×2 systems', short: 'II · Systems' },
    { key: 'quad', label: 'Quadratics', short: 'III · Quadratics' },
    { key: 'deriv', label: 'Derivatives', short: 'IV · Derivatives' },
    { key: 'integ', label: 'Integrals', short: 'V · Integrals' },
    { key: 'partial', label: 'Partial derivatives', short: 'VI · Partial' },
    { key: 'trig', label: 'Trigonometry', short: 'VII · Trig' },
    { key: 'complex', label: 'Complex numbers', short: 'VIII · Complex' },
    { key: 'ncert', label: 'NCERT · Quadratics', short: 'IX · NCERT' }
  ];

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pct(v) { return Number.isFinite(v) ? Math.round(v * 100) + '%' : '—'; }
  function num(v, d) { return Number.isFinite(v) ? v.toFixed(d == null ? 2 : d) : '—'; }
  function dateOnly(iso) {
    var d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '—';
    return d.toISOString().slice(0, 10);
  }

  function sortEvents(events) {
    return events.slice().sort(function (a, b) {
      var ta = Date.parse(a.timestamp) || 0, tb = Date.parse(b.timestamp) || 0;
      return ta - tb || String(a.eventId).localeCompare(String(b.eventId));
    });
  }

  function buildStats(events, record) {
    var rows = sortEvents(events || []);
    var byTopic = {};
    for (var i = 0; i < TOPICS.length; i++) {
      byTopic[TOPICS[i].key] = { topic: TOPICS[i], events: [] };
    }
    for (var j = 0; j < rows.length; j++) {
      var ev = rows[j];
      if (!ev || ev.kind === 'progress') continue;
      var key = ev.curriculum && ev.curriculum.topicId;
      if (!byTopic[key]) byTopic[key] = { topic: { key: key, label: key, short: key }, events: [] };
      byTopic[key].events.push(ev);
    }
    var models = (record && record.models) || {};
    var gens = (record && record.gens) || {};
    var topics = TOPICS.map(function (t) {
      var list = byTopic[t.key] ? byTopic[t.key].events : [];
      var correct = list.filter(function (e) { return e.attempt && e.attempt.isCorrect; });
      var wrong = list.filter(function (e) { return e.attempt && e.attempt.isCorrect === false; });
      var early = list[0] || null;
      var best = null;
      for (var k = 0; k < list.length; k++) {
        var e = list[k];
        if (!Number.isFinite(e.error)) continue;
        if (!best || e.error < best.error) best = e;
      }
      var model = models[t.key] || null;
      var passed = list.find(function (e) { return e.kind === 'progress'; }) || null;
      return {
        key: t.key,
        label: t.label,
        short: t.short,
        attempts: list.length,
        correct: correct.length,
        wrong: wrong.length,
        accuracy: list.length ? correct.length / list.length : null,
        early: early,
        best: best,
        last: list.length ? list[list.length - 1] : null,
        generations: model && Number.isFinite(model.generation) ? model.generation : (Number.isFinite(gens[t.key]) ? gens[t.key] : null),
        testAccuracy: model && Number.isFinite(model.accuracy) ? model.accuracy : null,
        range: model && Number.isFinite(model.range) ? model.range : null,
        passedDate: model && model.date ? model.date : (passed ? passed.timestamp : null),
        learned: !!model || (record && Array.isArray(record.memory) && record.memory.indexOf(t.key) >= 0)
      };
    });
    return {
      generatedAt: new Date().toISOString(),
      topics: topics,
      totals: {
        events: rows.length,
        attempts: rows.filter(function (e) { return e.kind !== 'progress'; }).length,
        mistakes: rows.filter(function (e) { return e.attempt && e.attempt.isCorrect === false; }).length,
        topicsLearned: topics.filter(function (t) { return t.learned; }).length
      }
    };
  }

  function eventLine(label, ev, answer) {
    if (!ev) return '<p class="empty">' + esc(label) + ': no recording yet.</p>';
    return '<div class="try"><div class="try-label">' + esc(label) + '</div>' +
      '<div class="q">' + esc(ev.problem.prompt) + '</div>' +
      '<div class="a">' + esc(answer || ev.attempt.policyOutput || '—') + '</div>' +
      '<div class="meta">' + esc(dateOnly(ev.timestamp)) + ' · ' +
      (ev.attempt.isCorrect ? 'correct' : 'not yet') +
      (Number.isFinite(ev.error) ? ' · error ' + esc(num(ev.error, 3)) : '') + '</div></div>';
  }

  function notebookHtml(events, record, meta) {
    var stats = buildStats(events, record);
    var title = 'FlyAlgebra notebook';
    var summary = stats.topics.map(function (t) {
      return '<tr><td>' + esc(t.label) + '</td><td>' + (t.learned ? 'yes' : '—') +
        '</td><td>' + esc(pct(t.testAccuracy)) + '</td><td>' +
        esc(t.generations == null ? '—' : String(t.generations)) + '</td><td>' +
        esc(t.passedDate ? dateOnly(t.passedDate) : '—') + '</td></tr>';
    }).join('');
    var sections = stats.topics.map(function (t) {
      var early = t.early;
      var best = t.best || t.last;
      var correctAnswer = best && best.problem ? best.problem.expectedAnswer : '—';
      return '<section class="topic"><h2>' + esc(t.label) + '</h2>' +
        '<p class="note">' + (t.learned ? 'Learned. ' : 'Not passed yet. ') +
        'Test accuracy ' + esc(pct(t.testAccuracy)) + '. ' +
        'Generations ' + esc(t.generations == null ? '—' : String(t.generations)) + '. ' +
        'Date passed ' + esc(t.passedDate ? dateOnly(t.passedDate) : '—') + '.</p>' +
        eventLine('Early try', early, early ? early.attempt.policyOutput : '') +
        eventLine('Best try', best, best ? best.attempt.policyOutput : '') +
        '<div class="try answer"><div class="try-label">Correct answer</div><div class="a">' +
        esc(correctAnswer) + '</div></div></section>';
    }).join('');
    var note = meta && meta.note ? meta.note : 'The fly emits a final answer only; no symbolic steps are attributed to it.';
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title>' +
      '<link href="https://fonts.googleapis.com/css2?family=Caveat:wght@500;600;700&family=Nunito+Sans:wght@400;600;700&display=swap" rel="stylesheet">' +
      '<style>' +
      'body{margin:0;background:#e7dfca;color:#1d3b7a;font-family:"Nunito Sans",sans-serif}' +
      '.sheet{max-width:880px;margin:24px auto;padding:48px 52px;background:#fffdf2;' +
      'background-image:linear-gradient(rgba(70,110,160,.12) 1px,transparent 1px);' +
      'background-size:100% 30px;box-shadow:0 14px 50px rgba(40,35,20,.25)}' +
      'h1{font-family:Caveat,cursive;font-size:44px;margin:0 0 6px;color:#1f3f8f}' +
      'h2{font-family:Caveat,cursive;font-size:30px;margin:28px 0 8px;color:#1f3f8f}' +
      '.sub{color:#6b6250;margin:0 0 26px}.note{color:#6b6250;margin:0 0 12px}' +
      'table{border-collapse:collapse;width:100%;margin:10px 0 24px;font-size:14px}' +
      'th,td{text-align:left;padding:7px 8px;border-bottom:1px solid rgba(80,70,50,.22)}' +
      'th{font-family:Caveat,cursive;font-size:20px;color:#1f3f8f}' +
      '.try{border-left:3px solid #2f5fa8;padding:4px 0 4px 14px;margin:10px 0}' +
      '.try-label{font-family:Caveat,cursive;font-size:22px;color:#1f3f8f}' +
      '.q{font-family:"Nunito Sans",sans-serif;color:#4b4435;font-size:14px}' +
      '.a{font-family:"Caveat",cursive;font-size:26px;color:#1f3f8f;line-height:1.2}' +
      '.answer .a{color:#2f6b46}.meta{font-size:12px;color:#7a7160;margin-top:2px}' +
      '.empty{color:#8a806c}.topic{break-inside:avoid}' +
      '@media print{body{background:#fff}.sheet{box-shadow:none;margin:0;max-width:none;padding:18mm}@page{size:A4;margin:10mm}}' +
      '</style></head><body><main class="sheet">' +
      '<h1>' + esc(title) + '</h1>' +
      '<p class="sub">' + esc(meta && meta.date ? meta.date : new Date().toISOString().slice(0, 10)) +
      ' · ' + esc(meta && meta.session ? meta.session : '') + '</p>' +
      '<p class="note">' + esc(note) + '</p>' +
      '<h2>Summary</h2><table><thead><tr><th>Topic</th><th>Learned</th><th>Test accuracy</th><th>Generations</th><th>Date passed</th></tr></thead><tbody>' +
      summary + '</tbody></table>' +
      '<p class="note">' + esc(stats.totals.events + ' recorded events · ' + stats.totals.mistakes + ' mistakes · ' +
      stats.totals.topicsLearned + ' topics learned') + '</p>' +
      sections + '</main></body></html>';
  }

  function statsJson(events, record, meta) {
    var stats = buildStats(events, record);
    return {
      format: 'flyalgebra.stats/1',
      exportedAt: new Date().toISOString(),
      note: 'Raw FlyAlgebra statistics. The fly emits a final answer only; actionTrace stays null unless a future environment supplies real steps.',
      meta: meta || {},
      topics: stats.topics.map(function (t) {
        return {
          key: t.key, label: t.label, attempts: t.attempts, correct: t.correct,
          wrong: t.wrong, eventAccuracy: t.accuracy, testAccuracy: t.testAccuracy,
          generations: t.generations, range: t.range, passedDate: t.passedDate,
          learned: t.learned
        };
      }),
      totals: stats.totals,
      events: sortEvents(events || [])
    };
  }

  function download(filename, mime, content) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function downloadJson(filename, data) {
    download(filename, 'application/json', JSON.stringify(data, null, 2));
  }

  function downloadHtml(filename, html) {
    download(filename, 'text/html;charset=utf-8', html);
  }

  return {
    buildStats: buildStats,
    notebookHtml: notebookHtml,
    statsJson: statsJson,
    download: download,
    downloadJson: downloadJson,
    downloadHtml: downloadHtml,
    esc: esc
  };
});
