/* Question metadata, stable coefficient capture and real LaTeX for display.
   Nothing here invents working; it only formats the numbers the environment
   actually used. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookQuestion = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TOPICS = [
    { key: 'linear', label: 'Linear equations', short: 'I · Linear', rule: 'a·x + b = 0   →   x = −b / a' },
    { key: 'system', label: '2×2 systems', short: 'II · Systems', rule: 'x + y = s ,  x − y = d   →   x = (s+d)/2' },
    { key: 'quad', label: 'Quadratics', short: 'III · Quadratics', rule: 'x² + bx + c = 0   →   x = (−b ± √Δ) / 2' },
    { key: 'deriv', label: 'Derivatives', short: 'IV · Derivatives', rule: 'd/dx ( a·xⁿ ) = n·a·xⁿ⁻¹' },
    { key: 'integ', label: 'Integrals', short: 'V · Integrals', rule: '∫ a·xⁿ dx = a/(n+1) · xⁿ⁺¹' },
    { key: 'partial', label: 'Partial derivatives', short: 'VI · Partial', rule: '∂/∂x (a·x² + b·y²) = 2a  ·  ∂/∂y = 2b' },
    { key: 'trig', label: 'Trigonometry', short: 'VII · Trig', rule: 'θ   →   ( sin θ , cos θ )' },
    { key: 'complex', label: 'Complex numbers', short: 'VIII · Complex', rule: '(a + bi)² = (a² − b²) + 2ab·i' },
    { key: 'ncert', label: 'NCERT · Quadratics', short: 'IX · NCERT', rule: 'a·x² + b·x + c = 0   →   ÷a, then (−b ± √Δ)/2' }
  ];

  function finite(v, fallback) { return Number.isFinite(v) ? v : (fallback == null ? 0 : fallback); }
  function f(v, d) {
    var n = finite(v, 0);
    if (!Number.isFinite(n)) return '—';
    if (Math.abs(n) < 5e-3 && (d == null || d <= 2)) n = 0;
    return n.toFixed(d == null ? 2 : d);
  }
  function sgn(v) { return v < 0 ? '-' : '+'; }
  function signed(v, d) { return sgn(v) + ' ' + f(Math.abs(v), d); }
  function lat(s) { return String(s).replace(/−/g, '-'); }
  function texNum(v, d) { return lat(f(v, d)); }

  function coefficients(q) {
    if (!q) return {};
    var out = { R: finite(q.R, 0) };
    if (q.kind === 'linear') { out.a = finite(q.a, 1); out.b = finite(q.b, 0); }
    else if (q.kind === 'system') { out.s = finite(q.s, 0); out.d = finite(q.d, 0); }
    else if (q.kind === 'quad') { out.b = finite(q.b, 0); out.c = finite(q.c, 0); }
    else if (q.kind === 'deriv' || q.kind === 'integ') { out.a = finite(q.a, 1); out.n = finite(q.n, 1); }
    else if (q.kind === 'partial') { out.a = finite(q.a, 0); out.b = finite(q.b, 0); }
    else if (q.kind === 'trig') { out.th = finite(q.th, 0); }
    else if (q.kind === 'complex') { out.a = finite(q.a, 0); out.b = finite(q.b, 0); }
    else if (q.kind === 'ncert') { out.a = finite(q.a, 1); out.b = finite(q.b, 0); out.c = finite(q.c, 0); }
    return out;
  }

  function promptLatex(q) {
    if (!q) return '';
    var c = coefficients(q);
    if (q.kind === 'linear') return texNum(c.a, 1) + 'x ' + signed(c.b, 1) + ' = 0';
    if (q.kind === 'system') return 'x + y = ' + texNum(c.s, 1) + ',\\quad x - y = ' + texNum(c.d, 1);
    if (q.kind === 'quad') return 'x^{2} ' + signed(c.b, 1) + 'x ' + signed(c.c, 1) + ' = 0';
    if (q.kind === 'deriv') return '\\frac{d}{dx}\\left(' + texNum(c.a, 1) + 'x^{' + Math.round(c.n) + '}\\right)';
    if (q.kind === 'integ') return '\\int ' + texNum(c.a, 1) + 'x^{' + Math.round(c.n) + '}\\,dx';
    if (q.kind === 'partial') return 'f = ' + texNum(c.a, 1) + 'x^{2} ' + signed(c.b, 1) + 'y^{2}\\quad\\text{at }(1,1)';
    if (q.kind === 'trig') return '\\sin\\theta,\\ \\cos\\theta\\quad\\text{at }\\theta = ' + texNum(c.th, 2) + '\\text{ rad}';
    if (q.kind === 'complex') return '\\left(' + texNum(c.a, 1) + ' + ' + texNum(c.b, 1) + 'i\\right)^{2}';
    if (q.kind === 'ncert') return texNum(c.a, 1) + 'x^{2} ' + signed(c.b, 1) + 'x ' + signed(c.c, 1) + ' = 0';
    return q.text || '';
  }

  function answerPlain(q, v0, v1) {
    if (!q) return '';
    if ((q.kind === 'quad' || q.kind === 'ncert') && (!Number.isFinite(v0) || !Number.isFinite(v1))) return 'no real roots';
    if (q.kind === 'linear') return 'x = ' + f(v0);
    if (q.kind === 'system') return 'x = ' + f(v0) + ',  y = ' + f(v1);
    if (q.kind === 'deriv' || q.kind === 'integ') return f(v0) + 'x^' + Math.round(finite(v1, 0));
    if (q.kind === 'partial') return '∂x ' + f(v0) + ' ,  ∂y ' + f(v1);
    if (q.kind === 'trig') return 'sin ' + f(v0, 3) + ' ,  cos ' + f(v1, 3);
    if (q.kind === 'ncert') return f(v0) + ' , ' + f(v1);
    if (q.kind === 'complex') return f(v0) + ' ' + sgn(v1) + ' ' + f(Math.abs(v1)) + 'i';
    return f(v0) + ' , ' + f(v1);
  }

  function answerLatex(q, v0, v1) {
    if (!q) return '';
    if ((q.kind === 'quad' || q.kind === 'ncert') && (!Number.isFinite(v0) || !Number.isFinite(v1))) return '\\text{no real roots}';
    if (q.kind === 'linear') return 'x = ' + texNum(v0);
    if (q.kind === 'system') return 'x = ' + texNum(v0) + ',\\quad y = ' + texNum(v1);
    if (q.kind === 'deriv' || q.kind === 'integ') return texNum(v0) + 'x^{' + Math.round(finite(v1, 0)) + '}';
    if (q.kind === 'partial') return '\\partial_x = ' + texNum(v0) + ',\\quad \\partial_y = ' + texNum(v1);
    if (q.kind === 'trig') return '\\sin\\theta = ' + texNum(v0, 3) + ',\\quad \\cos\\theta = ' + texNum(v1, 3);
    if (q.kind === 'complex') return texNum(v0) + ' ' + sgn(v1) + ' ' + texNum(Math.abs(v1)) + 'i';
    return 'x_1 = ' + texNum(v0) + ',\\quad x_2 = ' + texNum(v1);
  }

  function topicFor(key) {
    for (var i = 0; i < TOPICS.length; i++) if (TOPICS[i].key === key) return TOPICS[i];
    return null;
  }

  return {
    TOPICS: TOPICS,
    coefficients: coefficients,
    promptLatex: promptLatex,
    answerPlain: answerPlain,
    answerLatex: answerLatex,
    topicFor: topicFor,
    f: f,
    signed: signed
  };
});
