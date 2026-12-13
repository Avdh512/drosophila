/* Saved best models, one per topic.  A model is accepted only when all 52
   policy parameters are finite and the reported accuracy is a real number. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookModels = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'flyalgebra.bestmodels/1';
  var PARAM_COUNT = 52;
  var KEYS = ['linear', 'system', 'quad', 'deriv', 'integ', 'partial', 'trig', 'complex', 'ncert'];

  function finite(v) { return Number.isFinite(v); }
  function cleanArray(value) {
    if (!Array.isArray(value) || value.length !== PARAM_COUNT) return null;
    var out = [];
    for (var i = 0; i < value.length; i++) {
      if (!finite(value[i])) return null;
      out.push(value[i]);
    }
    return out;
  }

  function cleanModel(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var mu = cleanArray(raw.mu);
    var sig = cleanArray(raw.sig);
    if (!mu || !sig) return null;
    if (!finite(raw.accuracy) || raw.accuracy < 0 || raw.accuracy > 1) return null;
    if (!finite(raw.range) || raw.range <= 0) return null;
    return {
      mu: mu,
      sig: sig,
      range: raw.range,
      accuracy: raw.accuracy,
      generation: finite(raw.generation) ? raw.generation : null,
      semester: finite(raw.semester) ? raw.semester : null,
      level: finite(raw.level) ? raw.level : null,
      date: typeof raw.date === 'string' ? raw.date.slice(0, 80) : '',
      weightsId: typeof raw.weightsId === 'string' ? raw.weightsId.slice(0, 120) : ''
    };
  }

  function cleanPayload(raw) {
    var source = raw && raw.models && typeof raw.models === 'object' ? raw.models : raw;
    var models = {};
    var errors = [];
    if (!source || typeof source !== 'object') return { models: models, errors: ['not a model document'] };
    for (var i = 0; i < KEYS.length; i++) {
      var key = KEYS[i];
      if (!source[key]) continue;
      var m = cleanModel(source[key]);
      if (m) models[key] = m;
      else errors.push(key + ': invalid model');
    }
    if (!Object.keys(models).length) errors.push('no usable models');
    return { models: models, errors: errors };
  }

  function better(existing, candidate) {
    if (!candidate) return false;
    if (!existing || !finite(existing.accuracy)) return true;
    return candidate.accuracy > existing.accuracy;
  }

  function payload(models, extra) {
    return Object.assign({
      format: FORMAT,
      exportedAt: new Date().toISOString(),
      note: 'Best test accuracy per topic. Weights, number range, accuracy, generation and date.'
    }, extra || {}, { models: models || {} });
  }

  return {
    FORMAT: FORMAT,
    PARAM_COUNT: PARAM_COUNT,
    KEYS: KEYS,
    cleanModel: cleanModel,
    cleanPayload: cleanPayload,
    better: better,
    payload: payload
  };
});
