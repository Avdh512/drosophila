/* FlyAlgebra notebook events.
   One place that validates and normalises the structured record of an actual
   attempt.  It is deliberately conservative: unknown fields are dropped, text
   is bounded, and a missing action trace stays null. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookEvents = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SCHEMA_VERSION = 1;
  var SOURCES = ['training', 'ask', 'book', 'test', 'revision', 'forgetting'];
  var MAX_TEXT = 4000;
  var MAX_ID = 240;

  function text(value, fallback) {
    if (typeof value !== 'string') return fallback == null ? '' : fallback;
    return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
  }

  function id(value, fallback) {
    var s = typeof value === 'string' ? value.trim() : '';
    if (!s) s = fallback == null ? '' : String(fallback);
    return s.length > MAX_ID ? s.slice(0, MAX_ID) : s;
  }

  function finite(value, fallback) {
    return Number.isFinite(value) ? value : (fallback == null ? null : fallback);
  }

  function numArray(value, limit) {
    if (!Array.isArray(value)) return [];
    var out = [];
    for (var i = 0; i < value.length && out.length < (limit || 8); i++) {
      if (Number.isFinite(value[i])) out.push(value[i]);
    }
    return out;
  }

  function bool(value, fallback) {
    return typeof value === 'boolean' ? value : !!fallback;
  }

  function hashString(value) {
    var h = 2166136261 >>> 0;
    var s = String(value || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
  }

  function makeProblemId(topicId, prompt) {
    return String(topicId || 'topic') + '-' + hashString(prompt);
  }

  function makeEventId(prefix) {
    var p = prefix ? String(prefix).replace(/[^a-z0-9_.:-]+/gi, '-').slice(0, 80) : 'event';
    var uuid = '';
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) uuid = crypto.randomUUID();
    } catch (e) {}
    if (!uuid) uuid = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    return p + ':' + uuid;
  }

  function validTimestamp(value) {
    if (typeof value !== 'string' || !value) return false;
    var t = Date.parse(value);
    return Number.isFinite(t);
  }

  function timestamp(value) {
    if (validTimestamp(value)) return new Date(value).toISOString();
    return new Date().toISOString();
  }

  function allowedCoefficients(raw) {
    var keys = ['a', 'b', 'c', 'n', 's', 'd', 'th', 'R'];
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (Number.isFinite(raw[k])) out[k] = raw[k];
    }
    return out;
  }

  function allowedTrace(raw) {
    if (raw == null) return null;
    if (!Array.isArray(raw)) return null;
    var out = [];
    for (var i = 0; i < raw.length && out.length < 50; i++) {
      var step = raw[i];
      if (!step || typeof step !== 'object') continue;
      var op = text(step.op, '');
      if (!op) continue;
      out.push({
        op: op.slice(0, 80),
        value: finite(step.value),
        side: text(step.side, '').slice(0, 40)
      });
    }
    return out.length ? out : null;
  }

  function validateEvent(raw) {
    var errors = [];
    if (!raw || typeof raw !== 'object') return { ok: false, errors: ['event is not an object'] };
    if (!raw.eventId || typeof raw.eventId !== 'string') errors.push('missing eventId');
    if (!validTimestamp(raw.timestamp)) errors.push('invalid timestamp');
    if (!raw.curriculum || typeof raw.curriculum.topicId !== 'string' || !raw.curriculum.topicId) errors.push('missing curriculum.topicId');
    if (!raw.problem || typeof raw.problem.prompt !== 'string') errors.push('missing problem.prompt');
    if (!raw.attempt || typeof raw.attempt !== 'object') errors.push('missing attempt');
    else if (typeof raw.attempt.isCorrect !== 'boolean') errors.push('missing attempt.isCorrect');
    if (!raw.source || SOURCES.indexOf(raw.source) < 0) errors.push('unknown source');
    return { ok: errors.length === 0, errors: errors };
  }

  function normalize(raw) {
    var source = SOURCES.indexOf(raw && raw.source) >= 0 ? raw.source : 'training';
    var curriculum = (raw && raw.curriculum) || {};
    var problem = (raw && raw.problem) || {};
    var attempt = (raw && raw.attempt) || {};
    var trainer = (raw && raw.trainer) || {};
    var verification = (raw && raw.verification) || {};
    var topicId = id(curriculum.topicId, 'unknown');
    var prompt = text(problem.prompt, '');
    var isCorrect = typeof attempt.isCorrect === 'boolean' ? attempt.isCorrect : false;
    var event = {
      schemaVersion: SCHEMA_VERSION,
      eventId: id(raw && raw.eventId, makeEventId(source)),
      sessionId: id(raw && raw.sessionId, 'session'),
      timestamp: timestamp(raw && raw.timestamp),
      source: source,
      automatic: bool(raw && raw.automatic, source === 'training' || source === 'test'),
      bookmarked: bool(raw && raw.bookmarked, false),
      unseen: bool(raw && raw.unseen, source === 'test'),
      kind: text(raw && raw.kind, ''),
      curriculum: {
        subject: text(curriculum.subject, 'mathematics'),
        topicId: topicId,
        topicLabel: text(curriculum.topicLabel, topicId)
      },
      problem: {
        problemId: id(problem.problemId, makeProblemId(topicId, prompt)),
        prompt: prompt,
        promptLatex: text(problem.promptLatex, ''),
        expectedAnswer: text(problem.expectedAnswer, ''),
        expectedAnswerLatex: text(problem.expectedAnswerLatex, '')
      },
      attempt: {
        attemptNumber: Math.max(1, Math.round(finite(attempt.attemptNumber, 1))),
        policyOutput: text(attempt.policyOutput, ''),
        policyOutputLatex: text(attempt.policyOutputLatex, ''),
        actionTrace: allowedTrace(attempt.actionTrace),
        isCorrect: isCorrect,
        reward: finite(attempt.reward)
      },
      trainer: {
        algorithm: text(trainer.algorithm, 'CEM/ES policy search'),
        generation: finite(trainer.generation),
        step: finite(trainer.step),
        modelVersion: text(trainer.modelVersion, '')
      },
      verification: {
        status: text(verification.status, 'verified'),
        verifier: text(verification.verifier, 'existing-environment'),
        rule: text(verification.rule, '')
      },
      inputs: numArray(raw && raw.inputs),
      rawOutput: numArray(raw && raw.rawOutput),
      scales: numArray(raw && raw.scales),
      error: finite(raw && raw.error),
      toleranceUsed: finite(raw && raw.toleranceUsed),
      weightsId: text(raw && raw.weightsId, ''),
      coefficients: allowedCoefficients(raw && raw.coefficients),
      reference: text(raw && raw.reference, ''),
      purpose: text(raw && raw.purpose, ''),
      progress: raw && raw.progress && typeof raw.progress === 'object' ? {
        accuracy: finite(raw.progress.accuracy),
        passed: finite(raw.progress.passed),
        semester: finite(raw.progress.semester),
        modelSaved: bool(raw.progress.modelSaved, false)
      } : null
    };
    return event;
  }

  function pageType(event) {
    if (!event) return 'attempt';
    if (event.kind === 'progress' || event.purpose === 'progress') return 'progress';
    if (event.source === 'revision') return 'revision';
    if (event.attempt && event.attempt.isCorrect === false) return 'mistake';
    return 'attempt';
  }

  function displayDate(iso) {
    var d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return 'unknown time';
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function shortId(eventId) {
    return String(eventId || '').slice(-8);
  }

  function compare(a, b) {
    var ta = Date.parse(a && a.timestamp) || 0;
    var tb = Date.parse(b && b.timestamp) || 0;
    if (ta !== tb) return ta - tb;
    return String(a && a.eventId).localeCompare(String(b && b.eventId));
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    SOURCES: SOURCES,
    hashString: hashString,
    makeProblemId: makeProblemId,
    makeEventId: makeEventId,
    validateEvent: validateEvent,
    normalize: normalize,
    pageType: pageType,
    displayDate: displayDate,
    shortId: shortId,
    compare: compare
  };
});
