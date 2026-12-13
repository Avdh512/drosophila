import test from 'node:test';
import assert from 'node:assert/strict';
import events from '../notebook/events.js';
import question from '../notebook/question.js';
import textbook from '../notebook/textbook.js';
import models from '../notebook/models.js';
import exporter from '../notebook/export.js';

const now = new Date('2026-12-13T10:00:00Z').toISOString();

function event(overrides = {}) {
  return events.normalize({
    eventId: 'ev-1',
    sessionId: 's-1',
    timestamp: now,
    source: 'training',
    kind: 'linear',
    curriculum: { subject: 'mathematics', topicId: 'linear', topicLabel: 'Linear equations' },
    problem: { problemId: 'linear-x', prompt: 'x + 3.0 = 0', expectedAnswer: 'x = -3.00' },
    attempt: { attemptNumber: 1, policyOutput: 'x = -2.90', actionTrace: null, isCorrect: false, reward: null },
    trainer: { generation: 25, step: 25 },
    coefficients: { a: 1, b: 3, R: 4 },
    error: 0.1,
    toleranceUsed: 0.45,
    ...overrides
  });
}

test('events stay answer-only and unknown fields are dropped', () => {
  const ev = event({ evil: '<script>alert(1)</script>', attempt: { isCorrect: false, policyOutput: 'x = -2.90', actionTrace: null } });
  assert.equal(ev.eventId, 'ev-1');
  assert.equal(ev.attempt.actionTrace, null);
  assert.equal(ev.attempt.isCorrect, false);
  assert.equal(ev.evil, undefined);
  assert.equal(events.pageType(ev), 'mistake');
});

test('progress and revision pages are classified explicitly', () => {
  const progress = event({ kind: 'progress', source: 'training', attempt: { isCorrect: true, policyOutput: '—' } });
  assert.equal(events.pageType(progress), 'progress');
  const revision = event({ source: 'revision', attempt: { isCorrect: true, policyOutput: 'x = -3.00' } });
  assert.equal(events.pageType(revision), 'revision');
});

test('validation rejects incomplete imports', () => {
  assert.equal(events.validateEvent(null).ok, false);
  assert.equal(events.validateEvent({ eventId: 'x' }).ok, false);
  assert.equal(events.validateEvent({
    eventId: 'x', timestamp: now, source: 'ask',
    curriculum: { topicId: 'linear' }, problem: { prompt: 'x = 0' },
    attempt: { isCorrect: true }
  }).ok, true);
});

test('all nine topics have a textbook method and reference example', () => {
  assert.equal(question.TOPICS.length, 9);
  for (const t of question.TOPICS) {
    const ref = textbook.referenceQuestion(t.key);
    assert.ok(ref, t.key);
    const steps = textbook.textbookSteps(ref);
    assert.ok(steps.length > 0, t.key + ' has working');
    assert.ok(steps.every((s) => typeof s.plain === 'string' && s.plain.length > 0));
  }
});

test('answer formatting is explicit and never invents steps', () => {
  assert.equal(question.answerPlain({ kind: 'linear' }, 6, 6), 'x = 6.00');
  assert.equal(question.answerPlain({ kind: 'system' }, 2, 3), 'x = 2.00,  y = 3.00');
  assert.equal(question.answerPlain({ kind: 'complex' }, 3, 4), '3.00 + 4.00i');
  const ev = event();
  assert.equal(ev.attempt.actionTrace, null);
});

test('model documents require 52 finite weights and replace only when better', () => {
  const mu = Array.from({ length: 52 }, () => 0.1);
  const sig = Array.from({ length: 52 }, () => 0.2);
  const a = models.cleanModel({ mu, sig, range: 4, accuracy: 0.7, generation: 10 });
  const b = models.cleanModel({ mu, sig, range: 4, accuracy: 0.8, generation: 11 });
  assert.ok(a);
  assert.ok(b);
  assert.equal(models.better(a, b), true);
  assert.equal(models.better(b, a), false);
  assert.equal(models.cleanModel({ mu: mu.slice(1), sig, range: 4, accuracy: 0.7 }), null);
  assert.equal(models.cleanModel({ mu, sig, range: 4, accuracy: 2 }), null);
});

test('export escapes imported text and includes every topic', () => {
  const html = exporter.notebookHtml([event({ problem: { prompt: '<img src=x onerror=alert(1)>', expectedAnswer: '<b>x</b>' } })], {
    gens: { linear: 25 }, models: {}, memory: []
  }, { date: '2026-12-13' });
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x onerror/);
  assert.match(html, /Linear equations/);
  assert.match(html, /NCERT · Quadratics/);
});

test('stats separate recorded accuracy from test accuracy', () => {
  const stats = exporter.buildStats([event({ attempt: { isCorrect: true, policyOutput: 'x = -3.00' } })], {
    gens: { linear: 25 },
    models: { linear: { accuracy: 0.86, range: 4, generation: 25, date: now } },
    memory: ['linear']
  });
  const linear = stats.topics.find((t) => t.key === 'linear');
  assert.equal(linear.attempts, 1);
  assert.equal(linear.correct, 1);
  assert.equal(linear.testAccuracy, 0.86);
  assert.equal(linear.generations, 25);
});
